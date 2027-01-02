import { execute, executeBound, type PageInput, type PageOutput } from './page.js'
import { minimizeOnReturnDefault, protocolLimits } from './limits.js'
import {
  pattern,
  random,
  safeNavigation,
  type Slot,
  type Identity,
  type Reason,
  type PageIssue,
} from './protocol.js'
import { executeUpload } from './upload.js'
import { sites } from './sites.js'
import { webProtocol } from './web.js'
import { cancelInput, drivePointer } from './pointer.js'

export class Unsafe extends Error {
  constructor(public readonly reason: Reason) {
    super(reason)
  }
}

export type Guard = () => void
export interface PageBridge {
  cancelInput?(page: Identity): void
  begin(url: string, guard: Guard, title: string): Promise<Identity>
  watch(page: Identity, guard: Guard): Promise<void>
  show(page: Identity, guard: Guard): Promise<void>
  // Always validate and release human control, even when keeping the window open.
  minimize(page: Identity, origin: string, guard: Guard, minimizeOnReturn?: boolean): Promise<void>
  check(page: Identity, origin: string): Promise<void>
  render?(page: Identity, origin: string, guard: Guard, wait: () => Promise<void>): Promise<PageIssue>
  close(page: Identity, origin: string, guard: Guard, discardRedirect?: boolean): Promise<void>
  execute(
    page: Identity,
    input: PageInput,
    guard: Guard,
    documentId?: string,
    url?: string,
  ): Promise<PageOutput & { documentId: string }>
}

function sameOrigin(address: string | undefined, origin: string) {
  if (!address) return false
  try {
    const url = new URL(address)
    return url.origin === origin && !url.username && !url.password && webProtocol(url.protocol)
  } catch {
    return false
  }
}

// Keep tab selection, identity checks and dispatch in the same turn. Do not
// hold this queue across page reads, load waits, whole batches or transfers.
let strip = Promise.resolve()
function withStrip<T>(fn: () => Promise<T>): Promise<T> {
  const result = strip.then(fn)
  strip = result.then(
    () => {},
    () => {},
  )
  return result
}

const members = new Map<number, Identity>()
const retired = new WeakSet<Identity>()
// Only an acknowledged ungroup of this exact binding can change its expected
// group. A manually ungrouped tab must still fail every ownership check.
const releasing = new WeakSet<Identity>()
const released = new WeakSet<Identity>()
const groupFor = (page: Identity) => (released.has(page) ? -1 : page.group)
export function expectedGroup(page: Identity, group: number) {
  return group === groupFor(page) || (group === -1 && releasing.has(page))
}
// Preview keeps a task running. Ownership changes only
// through the task driver, independently of Chrome's active tab and focus.
let selection: { page: Identity } | undefined
const controlled = new Map<number, Identity>()
const raisedForTakeover = new Set<number>()
const hasController = (win: number) => [...controlled.values()].some((p) => p.win === win)
function releaseControl(page: Identity) {
  if (controlled.get(page.tab) !== page) return
  controlled.delete(page.tab)
  if (!hasController(page.win)) raisedForTakeover.delete(page.win)
}

export function agentTab(page: Identity, tab: chrome.tabs.Tab) {
  return !controlled.has(page.tab) && taskTab(page, tab)
}

// Identity for the handoff UI, including while the human owns the tab.
// Page reads and actions must still pass the stricter agentTab gate.
export function taskTab(page: Identity, tab: chrome.tabs.Tab) {
  return (
    members.get(page.tab) === page &&
    !retired.has(page) &&
    page.group >= 0 &&
    tab.id === page.tab &&
    tab.windowId === page.win &&
    tab.groupId === groupFor(page) &&
    !tab.pinned &&
    !tab.incognito &&
    !tab.discarded &&
    !tab.frozen
  )
}
export function retirePage(page: Identity) {
  cancelInput(page)
  // Keep the tab for the user. It can be a neighbor, never an action target.
  retired.add(page)
  releaseControl(page)
}
export function forgetTab(tab: number) {
  const bound = members.get(tab)
  if (bound) cancelInput(bound)
  const page = controlled.get(tab)
  if (page) releaseControl(page)
  members.delete(tab)
}
export function knownTab(tab: number) {
  return members.has(tab)
}
export const taskTabs = () => members.size

// Session recovery may restore only previously bound tab/group pairs.
// Group names and colors are cosmetic and never confer ownership.
export function recoverMembers(pages: Identity[], human: Identity[] = []) {
  if (selection) cancelInput(selection.page)
  selection = undefined
  members.clear()
  controlled.clear()
  raisedForTakeover.clear()
  for (const page of pages) {
    if (
      Number.isSafeInteger(page.group) &&
      (page.group >= 0 || (page.group === -1 && retired.has(page)))
    )
      members.set(page.tab, page)
  }
  for (const page of human) {
    if (members.get(page.tab) !== page || retired.has(page)) continue
    controlled.set(page.tab, page)
  }
}

async function identity(
  page: Slot | Identity,
  mode: 'minimized' | 'manual' | 'task' | 'retire' = 'minimized',
  blank?: number,
) {
  const win = await chrome.windows.get(page.win, { populate: true })
  const tabs = win.tabs
  const anchor = tabs?.find((tab) => tab.id === page.anchor)
  const active = tabs?.find((t) => t.active)
  const tab = 'tab' in page ? tabs?.find((t) => t.id === page.tab) : anchor
  if (
    win.id !== page.win ||
    win.type !== 'normal' ||
    win.incognito ||
    !tabs ||
    !anchor ||
    anchor.groupId !== -1 ||
    (anchor.pendingUrl && anchor.pendingUrl !== page.url) ||
    anchor.discarded ||
    !tab ||
    ('tab' in page && (members.get(page.tab) !== page || (mode !== 'retire' && retired.has(page)))) ||
    !active ||
    tabs.length !== members.size + (blank === undefined ? 1 : 2) ||
    tabs.some((t) => {
      if (t.windowId !== page.win || t.pinned || t.id === undefined) return true
      if (t.id === page.anchor) return false
      if (t.id === blank) return t.groupId !== -1
      const member = members.get(t.id)
      return (
        !member ||
        groupFor(member) !== t.groupId ||
        member.win !== page.win ||
        member.anchor !== page.anchor ||
        member.url !== page.url
      )
    })
  )
    throw new Unsafe('moved')
  const minimized = win.state === 'minimized'
  const visible = !minimized || win.focused
  if (mode === 'minimized' && visible) throw new Unsafe('window')
  if (mode === 'task' && 'tab' in page && controlled.has(page.tab)) throw new Unsafe('window')
  if ('tab' in page && !released.has(page)) {
    if (page.group < 0 || tabs.some((t) => t.id !== page.tab && t.groupId === page.group))
      throw new Unsafe('moved')
    const group = await chrome.tabGroups.get(page.group)
    if (group.id !== page.group || group.windowId !== page.win || group.shared) throw new Unsafe('moved')
  }
  // Select tabs inside the task window only. Never replace a live preview
  // or a human's tab, even if they minimized it during a handoff.
  const canSelect = !selection && (!visible || anchor.active) && !hasController(page.win)
  return { tab, active, visible, minimized, canSelect }
}

async function ownAnchor(slot: Slot) {
  const contexts = await chrome.runtime.getContexts({ tabIds: [slot.anchor], windowIds: [slot.win] })
  if (!contexts.some((c) => c.documentUrl === slot.url && c.frameId === 0)) throw new Unsafe('moved')
}

// Closing grouped tabs can leave saved groups in Chrome's menu. Dissolve
// only the verified task groups, using their tab IDs while holding withStrip.
async function ungroup(pages: Identity[]) {
  const targets = pages.filter((p) => !released.has(p))
  const [first, ...rest] = targets
  if (!first) return
  for (const p of targets) releasing.add(p)
  try {
    await withinDeadline(chrome.tabs.ungroup([first.tab, ...rest.map((p) => p.tab)]))
    for (const p of targets) released.add(p)
  } finally {
    for (const p of targets) releasing.delete(p)
  }
}

async function releaseKeptGroup(page: Identity) {
  if (members.get(page.tab) !== page || released.has(page) || page.group < 0) return
  const [{ tab }] = await withinDeadline(Promise.all([identity(page, 'retire'), ownAnchor(page)]))
  if (members.get(page.tab) !== page || tab.incognito || tab.discarded || tab.frozen) return
  await ungroup([page])
}

export async function keepPage(page: Identity) {
  retirePage(page)
  if (members.get(page.tab) !== page) return
  // Stopping must revoke access even if Chrome refuses a group change.
  await withStrip(() => releaseKeptGroup(page)).catch(() => {})
  if (members.get(page.tab) !== page) return
  return { ...page, group: groupFor(page) }
}

// Readiness is about the verified workspace. Restoring a prepared window
// to watch a task does not revoke that approval or authorize a different tab.
let slot: Slot | undefined
let ready = false
let visible = false
let revision = 0
// A window can outlive its standby document or an extension reload. Its ID
// can veto creation, never authorize reading, adopting or closing a tab.
let opening: number | undefined
export const standby = () => slot
export const prepared = () => (ready ? slot : undefined)
export const preparedFor = (page: Identity) => prepared()?.win === page.win
export const windowVisible = () => visible
async function park(next?: Slot, minimized = true) {
  revision++
  if (!next) {
    for (const tab of members.keys()) controlled.delete(tab)
    members.clear()
    if (slot) raisedForTakeover.delete(slot.win)
  }
  slot = next
  ready = !!next && (minimized || members.size > 0)
  visible = !!next && !minimized
  if (next) {
    await Promise.all([
      chrome.storage.session.set({ slot: next }),
      opening !== next.win && chrome.storage.local.set({ taskWindowId: next.win }),
    ])
    opening = undefined
  } else await chrome.storage.session.remove('slot')
}

// Chrome clears session storage on extension reload. Look only at our own
// top-level standby documents, never a URL or title from regular web tabs.
export function idleAddress(url?: string): url is string {
  const prefix = chrome.runtime.getURL('idle.html') + '?slot='
  return !!url && url.startsWith(prefix) && /^[a-f0-9]{24}$/.test(url.slice(prefix.length))
}
async function idleWindows(): Promise<Slot[]> {
  const own = await chrome.runtime.getContexts({ contextTypes: ['TAB'], frameIds: [0] })
  const candidates: Slot[] = []
  for (const c of own) {
    const url = c.documentUrl
    if (c.incognito || c.frameId !== 0 || c.windowId < 0 || c.tabId < 0 || !idleAddress(url)) continue
    candidates.push({ win: c.windowId, anchor: c.tabId, url })
  }
  return candidates
}

export function restoreSlot(value = slot, discover = false) {
  const ticket = ++revision
  return withStrip(async () => {
    const candidates = value ? [value] : discover ? await idleWindows() : []
    await refresh(candidates, ticket)
  })
}

async function refresh(candidates: Slot[], ticket: number) {
  let open: Slot | undefined
  for (const candidate of candidates) {
    let state
    try {
      if (candidate.win !== slot?.win) await checkWindowLimit(candidate.win)
      ;[state] = await Promise.all([identity(candidate, 'manual'), ownAnchor(candidate)])
    } catch {
      continue
    }
    if (ticket !== revision) return
    if (!state.visible) {
      if (slot !== candidate) await park(candidate)
      else {
        ready = true
        visible = false
      }
      return
    }
    open ??= candidate
  }
  if (ticket !== revision) return
  // An invalid live window must not be replaced underneath another task.
  if (!open && members.size) {
    ready = false
    visible = false
    return
  }
  if (open !== slot || (!open && candidates.length)) await park(open, false)
  else visible = !!open
}
export async function invalidateSlot(win: number) {
  if (win === slot?.win) await park()
}

// Losing a tab is not evidence of a closed window. Only the actual window
// removal can clear its reservation, and never that of a newer window.
export function forgetWindow(win: number) {
  return withStrip(async () => {
    if (opening === win) opening = undefined
    const { taskWindowId } = await chrome.storage.local.get('taskWindowId')
    if (taskWindowId === win) await chrome.storage.local.remove('taskWindowId')
  })
}

export async function releaseSlot(onFinish?: () => boolean) {
  const s = slot
  if (!s) return
  await withStrip(async () => {
    if (slot !== s || members.size) throw new Unsafe('moved')
    await ownAnchor(s)
    await identity(s, onFinish ? 'manual' : 'minimized')
    if (slot !== s || members.size || (onFinish && !onFinish())) throw new Unsafe('moved')
    await chrome.tabs.remove(s.anchor)
    if (slot === s) await park()
  })
}

// Chrome may restore several standby documents. Only a singleton extension
// tab, or the current workspace with its original groups, can be closed.
// A stopped task belongs to the user even if its group is still present.
async function disconnectTargets(pages: Identity[]) {
  const candidates = await idleWindows()
  const targets = await Promise.all(
    candidates.map(async (s) => {
      try {
        const current = slot?.win === s.win
        if (current && (slot?.anchor !== s.anchor || slot.url !== s.url)) return
        const active = pages.filter((p) => current && p.win === s.win)
        const win = await chrome.windows.get(s.win, { populate: true })
        const tabs = win.tabs
        if (
          win.id !== s.win ||
          win.type !== 'normal' ||
          win.incognito ||
          !tabs ||
          tabs.length !== active.length + 1
        )
          return
        const anchor = tabs.find((tab) => tab.id === s.anchor)
        if (
          !anchor ||
          anchor.windowId !== s.win ||
          anchor.groupId !== -1 ||
          anchor.pinned ||
          anchor.incognito ||
          anchor.discarded ||
          anchor.frozen ||
          (anchor.pendingUrl && anchor.pendingUrl !== s.url)
        )
          return
        for (const p of active) {
          const tab = tabs.find((tab) => tab.id === p.tab)
          if (!tab || p.anchor !== s.anchor || p.url !== s.url || !taskTab(p, tab)) return
          if (!released.has(p)) {
            if (tabs.some((t) => t.id !== p.tab && t.groupId === p.group)) return
            const group = await chrome.tabGroups.get(p.group)
            if (group.id !== p.group || group.windowId !== s.win || group.shared) return
          }
        }
        await ownAnchor(s)
        const ids = active.map((p) => p.tab).sort((a, b) => a - b)
        return { ...s, ids: [...ids, s.anchor] }
      } catch {
        // An unverifiable or already closed window is never a deletion target.
        return
      }
    }),
  )
  return targets.filter((target) => target !== undefined).sort((a, b) => a.win - b.win)
}

export async function planWindowClosure(pages: Identity[]) {
  const targets = await withStrip(() => disconnectTargets(pages))
  return {
    count: targets.length,
    tabs: targets.reduce((n, target) => n + target.ids.length - 1, 0),
    close(begin: () => void, validate?: () => void) {
      return withStrip(async () => {
        const current = await disconnectTargets(pages)
        if (JSON.stringify(current) !== JSON.stringify(targets)) throw Error('stale')
        const ids = current.flatMap((target) => target.ids)
        const before = slot
        const owned = pages.filter((p) => ids.includes(p.tab))
        if (owned.length) {
          validate?.()
          await ungroup(owned)
          if (JSON.stringify(await disconnectTargets(pages)) !== JSON.stringify(targets))
            throw Error('stale')
        }
        begin()
        if (!ids.length) return
        // Never use windows.remove: it could also close a new personal tab.
        await chrome.tabs.remove(ids)
        if (before && before === slot && ids.includes(before.anchor)) await park()
      })
    },
  }
}

// Hiding a verified window is independent of task ownership. Keep the same
// anchor, groups and handoffs, even when the native host is disconnected.
export function minimizeStandby(selected: Slot) {
  const current = slot
  return withStrip(async () => {
    if (
      !idleAddress(selected.url) ||
      (current
        ? current.win !== selected.win ||
          current.anchor !== selected.anchor ||
          current.url !== selected.url
        : members.size > 0)
    )
      throw new Unsafe('moved')
    if (!current) await checkWindowLimit(selected.win)
    const [state] = await Promise.all([identity(selected, 'manual'), ownAnchor(selected)])
    if (slot !== current || !state.tab.active) throw new Unsafe('moved')
    if (state.visible) await chrome.windows.update(selected.win, { state: 'minimized' })
    await waitMinimized(selected)
    await ownAnchor(selected)
    if (slot !== current) throw new Unsafe('moved')
    // Recovery after an unpacked extension reload, only for an empty window.
    if (!current) return park(selected)
    ready = true
    visible = false
  })
}

// Discovery and creation share the tab queue. A failed identity check does
// not mean the old window has closed, even when no task is running.
export async function prepareSlot(automatic = false) {
  const minimize = await withStrip(async () => {
    if (members.size) throw new Unsafe('moved')
    if (slot) await refresh([slot], ++revision)
    if (!slot) {
      const candidates = await idleWindows()
      if (!candidates.length) {
        await park(await createSlot(await checkWindowLimit()))
        return
      }
      await refresh(candidates, ++revision)
      if (!slot) throw new Unsafe('window')
    }
    if (ready && (!visible || automatic)) return
    if (automatic) throw new Unsafe('window')
    return slot
  })
  if (minimize) await minimizeStandby(minimize)
}

// A standby tab dragged to another window cannot overwrite the original
// reservation. Window metadata alone suffices, including after a reload.
async function checkWindowLimit(candidate?: number) {
  const [before, { taskWindowId }] = await Promise.all([
    chrome.windows.getAll(),
    chrome.storage.local.get('taskWindowId'),
  ])
  if (before.some((w) => w.id !== candidate && (w.id === taskWindowId || w.id === opening)))
    throw new Unsafe('window')
  return before
}

// Recovery is shared by an authorized start and the manual dashboard fallback.
// Do not inspect, navigate, minimize or close the former window or any of its tabs.
// A real standby (even a moved one) still blocks recovery, as does a pending creation.
async function orphanedWindow() {
  const [windows, { taskWindowId }, contexts] = await Promise.all([
    chrome.windows.getAll(),
    chrome.storage.local.get('taskWindowId'),
    chrome.runtime.getContexts({ contextTypes: ['TAB'], frameIds: [0] }),
  ])
  const idle = chrome.runtime.getURL('idle.html')
  if (
    slot ||
    members.size ||
    opening !== undefined ||
    typeof taskWindowId !== 'number' ||
    !Number.isSafeInteger(taskWindowId) ||
    taskWindowId < 0 ||
    !windows.some((w) => w.id === taskWindowId && w.type === 'normal' && !w.incognito) ||
    contexts.some((c) => !c.documentUrl || c.documentUrl.split(/[?#]/, 1)[0] === idle)
  )
    return
  return { win: taskWindowId, windows }
}

export function planWindowRecovery() {
  return withStrip(async () => {
    const previous = await orphanedWindow()
    if (!previous) return
    return (valid: () => boolean) =>
      withStrip(async () => {
        const current = await orphanedWindow()
        if (!current || current.win !== previous.win || !valid()) throw Error('stale')
        // Keep the reservation until Chrome has actually created a new window.
        await park(await createSlot(current.windows))
      })
  })
}

async function createSlot(before: chrome.windows.Window[]): Promise<Slot> {
  const focused = before.find((w) => w.focused)
  const url = chrome.runtime.getURL('idle.html') + '?slot=' + random(12)
  const win = await chrome.windows.create({
    type: 'normal',
    url,
    state: 'minimized',
    focused: false,
  })
  if (win?.id === undefined || before.some((w) => w.id === win.id)) throw new Unsafe('window')
  // Reserve before any further checks. Even a focused or half-loaded
  // window counts against the one-window limit on the next attempt.
  opening = win.id
  await chrome.storage.local.set({ taskWindowId: win.id })
  const anchor = win.tabs?.[0]?.id
  if (anchor === undefined || win.tabs?.length !== 1 || win.incognito || win.focused)
    throw new Unsafe('window')
  const fresh: Slot = { win: win.id, anchor, url }
  if (win.state !== 'minimized') {
    // Some macOS builds initially return a normal unfocused window.
    await identity(fresh, 'manual')
    if ((await chrome.windows.get(win.id)).focused) throw new Unsafe('window')
    await chrome.windows.update(win.id, { state: 'minimized' })
  }
  await waitMinimized(fresh)
  const after = (await chrome.windows.getAll()).find((w) => w.focused)
  if (after && (after.id !== focused?.id || after.id === fresh.win)) throw new Unsafe('window')
  for (let i = 0; i < 20; i++) {
    try {
      await ownAnchor(fresh)
      break
    } catch {
      if (i === 19) throw new Unsafe('moved')
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  }
  await identity(fresh)
  return fresh
}
async function access(origin: string) {
  if (sites.denies(new URL(origin).hostname)) throw new Unsafe('site_blocked')
  if (!(await chrome.permissions.contains({ origins: [pattern(origin)] })))
    throw new Unsafe('permission')
}

async function check(page: Identity, origin: string, displayOnly = false) {
  const [state] = await Promise.all([
    identity(page, displayOnly ? 'manual' : 'task'),
    access(origin),
    ownAnchor(page),
  ])
  const { tab } = state
  const shown = !state.minimized
  // Reuse this verified window snapshot on the next broadcast. Chrome may
  // restore the same active tab without emitting a focus or bounds event.
  if (slot?.win === page.win && slot.anchor === page.anchor) visible = shown
  if (displayOnly && (!shown || !tab.active)) throw new Unsafe('window')
  if (tab.discarded || tab.frozen) throw new Unsafe('blocked')
  // An inactive new tab can go from loading to unloaded and back while
  // Chrome starts its renderer. It has no committed document to inspect yet.
  if (tab.pendingUrl) throw new Unsafe('loading')
  // A committed document can be interactive long before images or video finish.
  if (tab.status !== 'complete' && !(tab.status === 'loading' && tab.url)) throw new Unsafe('loading')
  if (!sameOrigin(tab.url, origin)) throw new Unsafe('scope')
  return state
}

// Some empty applications paint only once their tab is selected. Real mouse
// gestures also need a stable selection. Neither may raise a window or borrow
// the tab of a live preview. Do not hold the dispatch queue across the work.
async function withSelection<T>(
  page: Identity,
  origin: string,
  guard: Guard,
  href: string | undefined,
  work: (verify: () => Promise<boolean>) => Promise<T>,
): Promise<{ issue: PageIssue } | { value: T }> {
  const token = { page }
  let previous: { tab: number; owner?: Identity; url: string } | undefined
  let minimized = false
  const verify = async () => {
    guard()
    const state = await check(page, origin)
    guard()
    if (!agentTab(page, state.tab) || (href && state.tab.url !== href)) throw new Unsafe('scope')
    return (
      selection === token &&
      state.tab.active &&
      (!minimized || !state.visible) &&
      !hasController(page.win)
    )
  }
  try {
    const issue = await withStrip(async (): Promise<PageIssue | undefined> => {
      guard()
      const state = await check(page, origin)
      guard()
      if (hasController(page.win)) return 'handoff_in_use'
      if (selection) return 'foreground_busy'
      if (state.tab.active && !href) return 'needs_preview'
      if (!state.tab.active) {
        if (state.visible) return 'preview_in_use'
        const tab = state.active
        if (tab.id === undefined) throw new Unsafe('moved')
        if (!tab.url || tab.pendingUrl) return 'foreground_busy'
        const owner = members.get(tab.id)
        if (tab.id !== page.anchor && (!owner || !agentTab(owner, tab))) return 'foreground_busy'
        previous = { tab: tab.id, owner, url: tab.url }
      }
      minimized = !state.visible
      selection = token
      if (previous) await chrome.tabs.update(page.tab, { active: true })
      if (!(await verify())) return 'foreground_busy'
      return
    })
    if (issue) return { issue }
    return { value: await work(verify) }
  } finally {
    if (selection === token)
      await withStrip(async () => {
        if (selection !== token) return
        try {
          if (!previous || hasController(page.win)) return
          // Restoration changes selection only, never a URL. A user switch,
          // takeover, moved group, closed tab or new foreground takes priority.
          const { tab, owner } = previous
          const { win, anchor, url } = page
          const [state] = await Promise.all([identity(owner ?? { win, anchor, url }), ownAnchor(page)])
          if (
            selection !== token ||
            hasController(win) ||
            state.active.id !== page.tab ||
            !agentTab(page, state.active) ||
            state.tab.id !== tab ||
            state.tab.url !== previous.url ||
            state.tab.pendingUrl ||
            (owner && !agentTab(owner, state.tab))
          )
            return
          await chrome.tabs.update(tab, { active: true })
        } catch {
          // A failed restore cannot change the outcome of an input already sent.
        } finally {
          if (selection === token) selection = undefined
        }
      })
  }
}

export function checkStrip(page: Identity, origin: string) {
  return withStrip(() => check(page, origin, true))
}

async function waitMinimized(page: Slot | Identity) {
  for (let i = 0; i < 10; i++) {
    try {
      await identity(page)
      return
    } catch (e) {
      if (!(e instanceof Unsafe) || e.reason !== 'window') throw e
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Unsafe('window')
}

export async function withinDeadline<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Unsafe('unknown')), 4000)
  })
  try {
    return await Promise.race([work, limit])
  } finally {
    clearTimeout(timer)
  }
}

const colors = ['blue', 'green', 'purple', 'orange', 'cyan', 'pink', 'yellow', 'red'] as const
let nextColor = 0

// A new tab can report complete while its first document is provisional.
// Require a committed extension page in the exact task tab. Neither a
// missing URL nor a complete status alone proves the intended page won.
async function openingDocument(page: Identity, url: string) {
  const frames = (
    await chrome.runtime.getContexts({ tabIds: [page.tab], windowIds: [page.win] })
  ).filter((c) => c.frameId === 0)
  const frame = frames[0]
  if (!frame) return
  if (frames.length !== 1 || frame.tabId !== page.tab || frame.windowId !== page.win)
    throw new Unsafe('moved')
  // A provisional frame can exist before Chrome supplies the URL. It
  // cannot complete the first check or satisfy the final identity check.
  if (!frame.documentUrl || frame.documentUrl === 'about:blank') return
  if (frame.documentUrl !== url) throw new Unsafe('moved')
  return frame.documentId || undefined
}

async function readyBlank(page: Identity, url: string, guard: Guard) {
  for (const delay of [10, 20, 40, 80, 160, 320, 400, 0]) {
    const [{ tab }, doc] = await Promise.all([identity(page, 'task'), openingDocument(page, url)])
    guard()
    if (tab.discarded || tab.frozen) throw new Unsafe('blocked')
    if (
      (tab.url && tab.url !== url && tab.url !== 'about:blank') ||
      (tab.pendingUrl && tab.pendingUrl !== url && tab.pendingUrl !== 'about:blank')
    )
      throw new Unsafe('moved')
    if (doc && tab.status === 'complete' && !tab.pendingUrl && (!tab.url || tab.url === url)) return doc
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay))
  }
  throw new Unsafe('loading')
}

async function begin(url: string, guard: Guard, title: string) {
  guard()
  const s = prepared()
  if (!s) throw new Unsafe('window')
  const origin = new URL(url).origin
  const [state] = await Promise.all([identity(s, 'task'), access(origin), ownAnchor(s)])
  guard()
  if (prepared() !== s) throw new Unsafe('moved')
  // The renderer inherits visibility at creation. Activating a previously
  // inactive tab in a minimized window may never deliver visibilitychange.
  const blank = chrome.runtime.getURL('start.html')
  const tab = await chrome.tabs.create({ windowId: s.win, url: blank, active: state.canSelect })
  const id = tab.id
  if (id === undefined || tab.windowId !== s.win) throw new Unsafe('moved')
  let created: Identity | undefined
  try {
    guard()
    await identity(s, 'task', id)
    guard()
    const group = await chrome.tabs.group({ tabIds: id, createProperties: { windowId: s.win } })
    if (
      !Number.isSafeInteger(group) ||
      group < 0 ||
      [...members.values()].some((p) => p.group === group)
    )
      throw new Unsafe('moved')
    const page = { ...s, tab: id, group }
    created = page
    members.set(id, page)
    await identity(page, 'task')
    guard()
    await chrome.tabGroups.update(group, {
      title,
      color: colors[nextColor++ % colors.length],
    })
    const [, documentId] = await Promise.all([sites.bind(id), readyBlank(page, blank, guard)])
    const [ready, current] = await Promise.all([
      identity(page, 'task'),
      openingDocument(page, blank),
      access(origin),
      ownAnchor(page),
    ])
    guard()
    if (ready.tab.discarded || ready.tab.frozen) throw new Unsafe('blocked')
    if (
      prepared() !== s ||
      members.get(id) !== page ||
      current !== documentId ||
      ready.tab.pendingUrl ||
      ready.tab.status !== 'complete' ||
      (ready.tab.url && ready.tab.url !== blank)
    )
      throw new Unsafe('moved')
    if (sites.denies(new URL(origin).hostname)) throw new Unsafe('site_blocked')
    await chrome.tabs.update(id, {
      url,
      ...(!ready.tab.active && ready.canSelect ? { active: true } : {}),
    })
    return page
  } catch (e) {
    if (created) await releaseKeptGroup(created).catch(() => {})
    if (created && members.get(id) === created) members.delete(id)
    await sites.unbind(id).catch(() => {})
    // Never remove a tab whose identity or contents are now uncertain.
    // A leftover tab prevents further automated access until removed.
    throw e
  }
}

// Showing a verified group and changing who controls it are separate operations.
async function reveal(page: Identity, guard: Guard) {
  const [state] = await Promise.all([identity(page, 'manual'), ownAnchor(page)])
  guard()
  if (selection) {
    cancelInput(selection.page)
    selection = undefined
  }
  if (!state.tab.active) {
    await chrome.tabs.update(page.tab, { active: true })
    const [selected] = await Promise.all([identity(page, 'manual'), ownAnchor(page)])
    if (!selected.tab.active) throw new Unsafe('moved')
    guard()
  }
  await chrome.windows.update(page.win, {
    ...(state.visible ? {} : { state: 'normal' as const }),
    focused: true,
  })
  visible = true
  return state.visible
}

export const browser: PageBridge = {
  cancelInput,
  begin(url, guard, title) {
    return withStrip(() => begin(url, guard, title))
  },
  watch(page, guard) {
    return withStrip(async () => {
      await reveal(page, guard)
      // An explicit request to watch keeps the window open after any pending returns.
      raisedForTakeover.delete(page.win)
    })
  },
  show(page, guard) {
    return withStrip(async () => {
      const wasVisible = await reveal(page, guard)
      // If the user was watching already, keep their window open on return.
      if (!wasVisible && !hasController(page.win)) raisedForTakeover.add(page.win)
      controlled.set(page.tab, page)
    })
  },
  minimize(page, origin, guard, minimizeOnReturn = minimizeOnReturnDefault) {
    return withStrip(async () => {
      const [{ tab }] = await Promise.all([identity(page, 'manual'), ownAnchor(page), access(origin)])
      if (
        controlled.get(page.tab) !== page ||
        !sameOrigin(tab.url, origin) ||
        tab.pendingUrl ||
        tab.status !== 'complete'
      )
        throw new Unsafe('scope')
      guard()
      const other = [...controlled.values()].reverse().find((p) => p.win === page.win && p !== page)
      // A return for an inactive tab must never hide the tab being watched.
      if (tab.active && other) {
        await identity(other, 'manual')
        guard()
        await chrome.tabs.update(other.tab, { active: true })
      } else if (minimizeOnReturn && tab.active && raisedForTakeover.has(page.win)) {
        await chrome.windows.update(page.win, { state: 'minimized' })
        await waitMinimized(page)
        visible = false
      }
      releaseControl(page)
    })
  },
  async check(page, origin) {
    await withStrip(() => check(page, origin))
  },
  async render(page, origin, guard, wait) {
    const result = await withSelection(page, origin, guard, undefined, async () => wait())
    return 'issue' in result ? result.issue : 'needs_preview'
  },
  close(page, origin, guard, discardRedirect = false) {
    return withStrip(async () => {
      const verify = async () => {
        guard()
        // Time out the lookup itself so a late reply cannot trigger a mutation.
        const [{ tab }] = await withinDeadline(
          Promise.all([identity(page, 'task'), ownAnchor(page), access(origin)]),
        )
        if (!agentTab(page, tab) || page.tab === page.anchor) throw new Unsafe('moved')
        if (!discardRedirect) {
          const blank = !tab.url || tab.url === 'about:blank'
          if (
            (tab.pendingUrl && !sameOrigin(tab.pendingUrl, origin)) ||
            (blank ? !tab.pendingUrl && tab.status !== 'loading' : !sameOrigin(tab.url, origin))
          )
            throw new Unsafe('scope')
        }
        guard()
      }
      await verify()
      if (!released.has(page)) {
        await ungroup([page])
        await verify()
      }
      // A beforeunload prompt can leave the tab alive even after removal.
      await withinDeadline(chrome.tabs.remove(page.tab))
      const win = await withinDeadline(chrome.windows.get(page.win, { populate: true }))
      if (win.id !== page.win || !win.tabs || win.tabs.some((t) => t.id === page.tab))
        throw new Unsafe('unknown')
      members.delete(page.tab)
    })
  },
  async execute(page, input, guard, documentId, url) {
    // The isolated reader checks top-level origin before it touches the DOM.
    // Bind writes only to the exact document returned by that read.
    const reading = input.mode === 'read' || input.mode === 'check' || input.mode === 'receipt'
    if (!reading && !documentId) throw new Unsafe('scope')
    const { pending, initialUrl } = await withStrip(async () => {
      guard()
      const { tab } = await check(page, input.origin)
      guard()
      const initialUrl = tab.url
      // Dispatch by exact tab and document, independently of selection.
      // Wait outside the strip queue so slow pages cannot stall other tasks.
      const pending = withinDeadline(
        chrome.scripting.executeScript({
          target: documentId
            ? { tabId: page.tab, documentIds: [documentId] }
            : { tabId: page.tab, frameIds: [0] },
          world: 'ISOLATED',
          injectImmediately: true,
          func:
            input.mode === 'upload'
              ? executeUpload
              : documentId && (input.ref || input.mode === 'scroll' || input.mode === 'open')
                ? executeBound
                : execute,
          args: [
            {
              ...input,
              checkOwnership: true,
              deadline: Math.min(input.deadline ?? Infinity, Date.now() + protocolLimits.injectionMs),
            },
          ],
        }),
      )
      return { pending, initialUrl }
    })
    const [done] = await pending.catch((error: unknown) => {
      // Chrome can reject an injection on its own network error page. The
      // exception may contain a private URL. Never pass its message through.
      guard()
      if (reading && !(error instanceof Unsafe)) throw new Unsafe('page_unavailable')
      throw error
    })
    // A same-origin navigation can destroy the old execution context.
    // Retry only unbound observations. A write may already have happened.
    if (done?.frameId === 0 && done.documentId && done.result === null) {
      const current = await withStrip(async () => {
        guard()
        const { tab } = await check(page, input.origin)
        guard()
        return tab.url
      }).catch((error: unknown) => {
        // Loading here is after injection. The page may have navigated in
        // response to the write, so keep its pending receipt and never retry.
        if (!reading && error instanceof Unsafe && error.reason === 'loading')
          throw new Unsafe('unknown')
        throw error
      })
      // The one-shot Studio list navigation deliberately keeps its URL.
      // Losing its own frame is inconclusive even if the GET already finished.
      if (
        input.mode === 'refreshStudio' &&
        initialUrl &&
        initialUrl === current &&
        documentId === done.documentId
      )
        throw new Unsafe('unknown')
      // A null script result alone is not evidence of a redirect.
      if (input.mode !== 'check' || documentId) {
        if (
          !initialUrl ||
          !current ||
          initialUrl === current ||
          (documentId && documentId !== done.documentId)
        )
          throw new Unsafe('scope')
        if (!reading) throw new Unsafe('unknown')
        if (documentId) return { ok: false, code: 'stale', documentId }
      }
      throw new Unsafe('loading')
    }
    if (
      !done?.result ||
      !done.documentId ||
      done.frameId !== 0 ||
      (documentId && done.documentId !== documentId) ||
      done.result.code === 'scope'
    )
      throw new Unsafe('scope')
    if (reading && done.result.code === 'loading') throw new Unsafe('loading')
    if (done.result.pointer) {
      if (!documentId || !done.result.ok || (input.mode !== 'click' && input.mode !== 'hover'))
        throw new Unsafe('scope')
      // Attach only after the unprivileged page preflight. Bind each step to
      // this document and task, including after the warning bar changes layout.
      const mode = input.mode
      const attempt = await withSelection(page, input.origin, guard, initialUrl, async (verify) => {
        let guardedUntil: number | undefined
        return drivePointer(
          page,
          mode,
          async (pointerPhase, deadline) => {
            if (!(await verify())) return { ok: false, code: 'blocked', issues: ['foreground_busy'] }
            const [frame] = await chrome.scripting.executeScript({
              target: { tabId: page.tab, documentIds: [documentId] },
              world: 'ISOLATED',
              injectImmediately: true,
              func: executeBound,
              args: [{ ...input, checkOwnership: true, pointerPhase, deadline }],
            })
            if (
              frame?.frameId !== 0 ||
              frame.documentId !== documentId ||
              !frame.result ||
              frame.result.code === 'scope'
            )
              throw new Unsafe('scope')
            if (frame.result.guarded) guardedUntil = deadline
            if (!(await verify())) return { ok: false, code: 'blocked', issues: ['foreground_busy'] }
            return frame.result
          },
          guard,
        ).finally(async () => {
          // A canceled or interrupted gesture must not leave a pending release.
          // This cleanup can only revoke a grant in the same isolated document.
          if (guardedUntil === undefined) return
          await chrome.scripting
            .executeScript({
              target: { tabId: page.tab, documentIds: [documentId] },
              world: 'ISOLATED',
              injectImmediately: true,
              func: (until: number, hover: boolean) => {
                const locks = globalThis as typeof globalThis & {
                  [key: symbol]: import('./strip.js').InputShield | undefined
                }
                locks[Symbol.for('Tabnip.inputShield')]?.close(until, hover)
              },
              args: [guardedUntil, input.mode === 'hover'],
            })
            .catch(() => {})
        })
      })
      guard()
      const result: PageOutput =
        'issue' in attempt ? { ok: false, code: 'blocked', issues: [attempt.issue] } : attempt.value
      return {
        ...result,
        documentId,
        ...(result.ok && done.result.effectWatch ? { effectWatch: done.result.effectWatch } : {}),
        inputMode: 'cdp',
        ...(done.result.fallback ? { fallback: true as const } : {}),
      }
    }
    if (input.mode === 'open' && done.result.ok && url) {
      await withStrip(async () => {
        guard()
        const { tab } = await check(page, input.origin)
        guard()
        if (tab.url !== initialUrl) throw new Unsafe('scope')
        await chrome.tabs.update(page.tab, { url })
        if (input.watch && initialUrl && initialUrl !== url)
          done.result!.effectWatch = { destination: url }
      })
    }
    guard()
    // A click still checks the exact cached href in the isolated document.
    // Only expose references that passed the same URL policy as open.
    const { links, ...result } = done.result
    if ((input.mode === 'receipt' || input.mode === 'check') && result.urls) {
      result.urls = result.urls.filter((url) => !sites.denies(new URL(url).hostname))
      if (result.currentUrl && !result.urls.includes(result.currentUrl)) delete result.currentUrl
      if (!result.urls.length) return { ok: false, code: 'no_public_link', documentId: done.documentId }
    }
    if (result.page)
      result.page.controls = result.page.controls.filter(
        (c) => c.role !== 'link' || safeNavigation(links?.[c.ref], input.origin),
      )
    return { ...result, documentId: done.documentId }
  },
}
