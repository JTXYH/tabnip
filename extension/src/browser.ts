import { execute, type PageInput, type PageOutput } from './page.js'
import { pattern, random, type Slot, type Identity, type Reason } from './protocol.js'
import { sites } from './sites.js'

export class Unsafe extends Error {
  constructor(public readonly reason: Reason) {
    super(reason)
  }
}

export type Guard = () => void
export interface PageBridge {
  begin(url: string, guard: Guard): Promise<Identity>
  show(page: Identity, guard: Guard): Promise<void>
  minimize(page: Identity, origin: string, guard: Guard): Promise<void>
  check(page: Identity, origin: string): Promise<void>
  close(page: Identity, origin: string, guard: Guard): Promise<void>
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
    return url.origin === origin && !url.username && !url.password && url.protocol === 'https:'
  } catch {
    return false
  }
}

async function identity(page: Slot | Identity, minimized = true) {
  const win = await chrome.windows.get(page.win, { populate: true })
  const active = 'tab' in page ? page.tab : page.anchor
  const anchor = win.tabs?.find((tab) => tab.id === page.anchor)
  const tab = win.tabs?.find((tab) => tab.id === active)
  if (
    win.id !== page.win ||
    win.type !== 'normal' ||
    win.incognito ||
    !anchor ||
    (anchor.pendingUrl && anchor.pendingUrl !== page.url) ||
    anchor.discarded ||
    !tab ||
    win.tabs?.length !== ('tab' in page ? 2 : 1) ||
    !tab.active ||
    win.tabs.some((t) => t.windowId !== page.win || t.pinned || t.groupId !== -1)
  )
    throw new Unsafe('moved')
  if (minimized && (win.state !== 'minimized' || win.focused)) throw new Unsafe('window')
  return tab
}

async function ownAnchor(slot: Slot) {
  const contexts = await chrome.runtime.getContexts({ tabIds: [slot.anchor], windowIds: [slot.win] })
  if (!contexts.some((c) => c.documentUrl === slot.url && c.frameId === 0)) throw new Unsafe('moved')
}

// An owned standby window can be visible without being available for a
// background task. Focus and size changes must not erase its identity.
let slot: Slot | undefined
let ready = false
let revision = 0
export const standby = () => slot
export const prepared = () => (ready ? slot : undefined)
async function park(next?: Slot, minimized = true) {
  revision++
  slot = next
  ready = !!next && minimized
  if (next) await chrome.storage.session.set({ slot: next })
  else await chrome.storage.session.remove('slot')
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

async function minimized(s: Slot) {
  const [available] = await Promise.all([
    identity(s).then(
      () => true,
      (e) => {
        if (e instanceof Unsafe && e.reason === 'window') return false
        throw e
      },
    ),
    ownAnchor(s),
  ])
  return available
}

export async function restoreSlot(value = slot, discover = false) {
  const ticket = ++revision
  const candidates = value ? [value] : discover ? await idleWindows() : []
  let visible: Slot | undefined
  for (const candidate of candidates) {
    let background
    try {
      background = await minimized(candidate)
    } catch {
      continue
    }
    if (ticket !== revision) return
    if (background) {
      if (slot !== candidate) await park(candidate)
      else ready = true
      return
    }
    visible ??= candidate
  }
  if (ticket !== revision) return
  if (visible !== slot || (!visible && value)) await park(visible, false)
  else ready = false
}
export async function invalidateSlot(win: number) {
  if (win === slot?.win) await park()
}
export async function releaseSlot() {
  const s = slot
  if (!s) return
  await ownAnchor(s)
  await identity(s)
  if (slot !== s) throw new Unsafe('moved')
  await park()
  await chrome.tabs.remove(s.anchor)
}

// Only an explicit setup action can prepare a window. CLI commands cannot
// create a window. Reuse this inert extension tab after each successful finish.
export async function prepareSlot(selected?: Slot) {
  if (selected) {
    // A recovery click can only minimize the exact local document clicked.
    if (
      !idleAddress(selected.url) ||
      (slot && (slot.win !== selected.win || slot.anchor !== selected.anchor))
    )
      throw new Unsafe('moved')
    await restoreSlot(selected)
    if (slot !== selected) throw new Unsafe('moved')
  } else await restoreSlot()
  if (!slot) await restoreSlot(undefined, true)
  if (slot) {
    if (ready) return
    // Only a user clicking "Minimize & resume" can minimize this window.
    const s = slot
    await Promise.all([ownAnchor(s), identity(s, false)])
    if (slot !== s) throw new Unsafe('moved')
    await chrome.windows.update(s.win, { state: 'minimized' })
    await waitMinimized(s)
    await ownAnchor(s)
    if (slot !== s) throw new Unsafe('moved')
    ready = true
    return
  }
  const before = await chrome.windows.getLastFocused()
  const url = chrome.runtime.getURL('idle.html') + '?slot=' + random(12)
  const win = await chrome.windows.create({ type: 'normal', url, state: 'minimized', focused: false })
  const anchor = win?.tabs?.[0]?.id
  if (
    win?.id === undefined ||
    anchor === undefined ||
    win.tabs?.length !== 1 ||
    win.id === before.id ||
    win.incognito ||
    win.focused
  )
    throw new Unsafe('window')
  const fresh = { win: win.id, anchor, url }
  if (win.state !== 'minimized') {
    // Some macOS builds initially return a normal unfocused window.
    await identity(fresh, false)
    if ((await chrome.windows.get(win.id)).focused) throw new Unsafe('window')
    await chrome.windows.update(win.id, { state: 'minimized' })
  }
  await waitMinimized(fresh)
  const after = await chrome.windows.getLastFocused()
  if (after.focused && (after.id !== before.id || after.id === fresh.win)) throw new Unsafe('window')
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
  await park(fresh)
}
async function access(origin: string) {
  if (sites.denies(new URL(origin).hostname)) throw new Unsafe('site_blocked')
  if (!(await chrome.permissions.contains({ origins: [pattern(origin)] })))
    throw new Unsafe('permission')
}

async function check(page: Identity, origin: string) {
  const [tab] = await Promise.all([identity(page), access(origin), ownAnchor(page)])
  if (tab.status === 'loading' || tab.pendingUrl) throw new Unsafe('loading')
  if (!sameOrigin(tab.url, origin)) throw new Unsafe('scope')
  if (tab.discarded || tab.frozen) throw new Unsafe('blocked')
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

async function withinDeadline<T>(work: Promise<T>): Promise<T> {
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

export const browser: PageBridge = {
  async begin(url, guard) {
    const s = prepared()
    if (!s) throw new Unsafe('window')
    const origin = new URL(url).origin
    const [before] = await Promise.all([
      chrome.windows.getLastFocused(),
      access(origin),
      ownAnchor(s),
      identity(s),
    ])
    guard()
    if (prepared() !== s) throw new Unsafe('moved')
    await park()
    guard()
    const tab = await chrome.tabs.create({ windowId: s.win, url: 'about:blank', active: true })
    if (tab.id === undefined || tab.windowId !== s.win) throw new Unsafe('moved')
    const page = { ...s, tab: tab.id }
    // Do not navigate unless the new, still empty window is really in the background.
    await waitMinimized(page)
    const after = await chrome.windows.getLastFocused()
    if (after.id !== before.id || (after.id === page.win && after.focused)) throw new Unsafe('window')
    await Promise.all([sites.bind(page.tab), access(origin), ownAnchor(page), identity(page)])
    guard()
    if (sites.denies(new URL(origin).hostname)) throw new Unsafe('site_blocked')
    await chrome.tabs.update(page.tab, { url })
    return page
  },
  async show(page, guard) {
    await Promise.all([ownAnchor(page), identity(page, false)])
    guard()
    await chrome.windows.update(page.win, { state: 'normal', focused: true })
  },
  async minimize(page, origin, guard) {
    const [tab] = await Promise.all([identity(page, false), ownAnchor(page), access(origin)])
    if (!sameOrigin(tab.url, origin) || tab.pendingUrl || tab.status === 'loading')
      throw new Unsafe('scope')
    guard()
    await chrome.windows.update(page.win, { state: 'minimized' })
    await waitMinimized(page)
  },
  check,
  async close(page, origin, guard) {
    await check(page, origin)
    guard()
    await chrome.tabs.remove(page.tab)
    const s = { win: page.win, anchor: page.anchor, url: page.url }
    await restoreSlot(s)
  },
  async execute(page, input, guard, documentId, url) {
    // The isolated reader checks top-level origin before it touches the DOM.
    // Bind writes only to the exact document returned by that read.
    const reading = input.mode === 'read' || input.mode === 'check'
    if (!reading && !documentId) throw new Unsafe('scope')
    await check(page, input.origin)
    guard()
    // A frozen tab must never replay a queued write when it wakes. The page
    // checks the deadline before acting, including after a delayed injection.
    const [done] = await withinDeadline(
      chrome.scripting.executeScript({
        target: documentId
          ? { tabId: page.tab, documentIds: [documentId] }
          : { tabId: page.tab, frameIds: [0] },
        world: 'ISOLATED',
        func: execute,
        args: [{ ...input, deadline: Date.now() + 3000 }],
      }),
    )
    if (
      !done?.result ||
      !done.documentId ||
      done.frameId !== 0 ||
      (documentId && done.documentId !== documentId) ||
      done.result.code === 'scope'
    )
      throw new Unsafe('scope')
    if (input.mode === 'open' && done.result.ok && url) {
      await check(page, input.origin)
      guard()
      await chrome.tabs.update(page.tab, { url })
    }
    guard()
    return { ...done.result, documentId: done.documentId }
  },
}
