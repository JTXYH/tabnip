import {
  browser,
  agentTab,
  windowVisible,
  preparedFor,
  recoverMembers,
  retirePage,
  keepPage,
  expectedGroup,
  knownTab,
  taskTabs,
  forgetTab,
  forgetWindow,
  idleAddress,
  invalidateSlot,
  minimizeStandby,
  planWindowClosure,
  planWindowRecovery,
  prepareSlot,
  prepared,
  releaseSlot,
  restoreSlot,
  standby,
} from './browser.js'
import { stripState, TaskGlow } from './glow.js'
import { motionFor } from './motion.js'
import { Tasks } from './tasks.js'
import {
  autoCloseDefault,
  expired,
  minimizeOnReturnDefault,
  readAutoClose,
  readMinimizeOnReturn,
  readLimits,
  limitKeys,
  protocolLimits,
} from './limits.js'
import { ActivityHistory, validDays } from './history.js'
import { DashboardFeed, popupAlternate, primaryAction } from './dashboard-feed.js'
import { safeAgentName } from './driver.js'
import { pageTitle, PopupFeed } from './popup-feed.js'
import {
  HOST,
  PROTOCOL,
  isRequest,
  lang,
  random,
  safeNavigation,
  safeSummary,
  taskUrl,
  type Identity,
  type PopupState,
  type SettingsState,
  type Slot,
  type Task,
} from './protocol.js'
import { strings } from './words.js'
import { sites } from './sites.js'
import {
  afterRevocation,
  covers,
  defaultScope,
  legacyScope,
  originsFor,
  revokedOrigin,
  siteLabel,
  validScope,
  type SiteScope,
} from './web.js'

const views = new Set<chrome.runtime.Port>()
const feeds = new WeakMap<chrome.runtime.Port, PopupFeed>()
const titles = new WeakMap<Identity, string>()
const groupColors = new Map<number, string>()
const preferences = new Set<chrome.runtime.Port>()
const watching = new WeakMap<chrome.runtime.Port, object>()
const notices = new Set<string>()
const sessionKey = (id: string) => 'task:' + id
const retained = new Set<number>()
const retainedKey = (tab: number) => 'kept:' + tab

async function releaseWorkspace(win: number) {
  const keys = [...retained].map(retainedKey)
  retained.clear()
  await Promise.all([invalidateSlot(win), keys.length && chrome.storage.session.remove(keys)])
}

const manifest = chrome.runtime.getManifest()
let revision = 0
const log = new ActivityHistory(
  (data) => chrome.storage.local.set(data),
  () => {
    for (const port of dashboard.ports) sendHistory(port)
    dashboard.flush()
  },
)
const tasks = new Tasks(
  browser,
  {
    limits: () => log.limits,
    minimizeOnReturn: () => minimizeOnReturn,
    access(url) {
      if (sites.denies(url.hostname)) return 'blocked'
      if (!automatic || !covers(automaticScope, url.protocol)) return 'ask'
      if (
        connection !== 'connected' ||
        preparing ||
        !prepared() ||
        !safeNavigation(url.href, url.origin)
      )
        return 'attention'
      return 'auto'
    },
    async save(id, task, ended) {
      if (task?.page && task.phase !== 'running' && task.phase !== 'verify') titles.delete(task.page)
      if (task) return chrome.storage.session.set({ [sessionKey(id)]: task })
      // Even the last stopped page remains an inert neighbor. Retain its
      // binding so the next task can use the same verified window.
      const keep = ended && (await keepPage(ended))
      if (keep) retained.add(keep.tab)
      await Promise.all([
        keep && chrome.storage.session.set({ [retainedKey(keep.tab)]: keep }),
        chrome.storage.session.remove(sessionKey(id)),
        ended && sites.unbind(ended.tab),
      ])
    },
    returnReceipt({ id, grant }, ticket) {
      if (host && connection === 'connected' && supportsReturn)
        post(host, { v: PROTOCOL, op: 'return', task: id, grant, ticket })
    },
    record: (task, step) => log.record(task, step),
    archive: (task) => log.finish(task),
    saveFinished: (finishedTasks) => chrome.storage.session.set({ finishedTasks }),
    finished({ id, round }) {
      for (const port of views) post(port, { type: 'finished', task: id, round })
    },
    changed: (kind) => (kind === 'activity' ? activity() : broadcast()),
    notify(id, kind) {
      if (!notify || notices.has(id)) return
      notices.add(id)
      const words = strings(language)
      void chrome.notifications
        .create('task-' + id, {
          type: 'basic',
          iconUrl: 'icons/128.png',
          title: manifest.name,
          message: kind === 'approval' ? words.approvalNotice : words.manualNotice,
        })
        .catch(() => {})
    },
  },
  manifest.version,
)

let connection: PopupState['connection'] = 'offline'
let profile = '',
  proof = '',
  pairRequest: string | undefined
let language = lang(chrome.i18n.getUILanguage())
let automaticScope: SiteScope = defaultScope
// Only an empty, newly initialized profile may carry the default through its
// first pairing. Re-pairing an existing profile must still revoke past grants.
let firstPairing = false
let minimizeOnReturn: boolean = minimizeOnReturnDefault
let autoCloseWindow: boolean = autoCloseDefault
let disconnecting = false
let notify = true,
  automatic = false,
  metrics = false,
  enabled = false
let lastSample = -Infinity
// Aggregate timings only. Do not retain URLs, input, command payloads or results.
let pageCommands = 0
let lastPageMs: number | undefined
const pageOps = new Set([
  'read',
  'receipt',
  'terminal',
  'batch',
  'click',
  'cdpClick',
  'hover',
  'enter',
  'upload',
  'fill',
  'select',
  'scroll',
  'open',
  'expect',
])
let preparing: Promise<void> | undefined
let host: chrome.runtime.Port | undefined
let supportsReturn = false
let clientLimits = false
let retries = 0
let reconnect: ReturnType<typeof setTimeout> | undefined
let pairingTimeout: ReturnType<typeof setTimeout> | undefined
let booted: Promise<void>
let currentBadge = ''
let openTask: string | undefined
const glow = new TaskGlow({
  state: (task) => stripState(task, language, tasks.get(task.id)),
  async intent(intent) {
    const page = tasks.get(intent.task)?.task?.page
    if (connection !== 'connected' || !page || !preparedFor(page) || !windowVisible())
      return { ok: false }
    const result = await tasks.intent(intent)
    if (result.ok && intent.op === 'give') await runPending()
    return result
  },
})

function state(focusTask?: string): PopupState {
  const reserved = new Set<number>()
  const main = standby()
  if (main) reserved.add(main.win)
  const list = tasks.list.map((t) => {
    if (t.page) reserved.add(t.page.win)
    const driver = tasks.get(t.id)
    const active = connection === 'connected' && (t.phase === 'running' || t.phase === 'verify')
    return {
      id: t.id,
      name: t.name,
      agent: t.agent,
      color: t.page && groupColors.get(t.page.group),
      title: t.page && active ? titles.get(t.page) : undefined,
      motion: motionFor(t),
      progress: active ? driver?.progress : undefined,
      waiting: !!driver?.waiting,
      path: driver?.requestedPath,
      // An automatic start may be held for a missing workspace. Asking for
      // site approval cannot repair a replaced or unverified standby tab.
      needsWindow:
        t.phase === 'approval' &&
        automatic &&
        !prepared() &&
        !!driver?.requestedPath &&
        covers(automaticScope, new URL(t.origin).protocol) &&
        safeNavigation(t.origin + driver.requestedPath, t.origin),
      origin: t.origin,
      summary: t.summary,
      interact: t.interact,
      phase: t.phase,
      round: t.round,
      reason: t.reason,
      hasPage: !!t.page,
    }
  })
  return {
    connection,
    reserved: [...reserved],
    windowVisible: windowVisible(),
    language,
    profile,
    pairRequest: connection === 'pair' ? pairRequest : undefined,
    automatic,
    focusTask,
    tasks: list,
    prepared: !!prepared(),
    preparing: !!preparing,
    returnReceipt: supportsReturn,
  }
}

function post(port: chrome.runtime.Port, msg: unknown) {
  try {
    port.postMessage(msg)
  } catch {
    watching.delete(port)
    views.delete(port)
    preferences.delete(port)
    dashboard.forget(port)
  }
}

const dashboard = new DashboardFeed<chrome.runtime.Port>(
  (expanded) =>
    tasks.list.map((t) => {
      const active = connection === 'connected' && (t.phase === 'running' || t.phase === 'verify')
      const driver = active ? tasks.get(t.id) : undefined
      const trace = log.current(t)
      const preview = driver?.preview
      return {
        id: t.id,
        round: t.round,
        phase: t.phase,
        reason: t.reason,
        hasPage: !!t.page,
        name: t.name ?? (active && t.page ? titles.get(t.page) : undefined),
        agent: t.agent,
        domain: siteLabel(t.origin),
        progress: driver?.progress,
        count: t.id === expanded ? (trace?.count ?? 0) : 0,
        last:
          trace?.steps.at(-1)?.[1] ??
          (preview?.action === 'scroll' ? preview.direction : preview?.action),
        steps: t.id === expanded ? trace?.steps : undefined,
      }
    }),
  post,
)

function sendHistory(port: chrome.runtime.Port) {
  post(port, { type: 'history', rows: log.rows, problem: log.problem })
}

function settings(): SettingsState {
  return {
    language,
    connection,
    automatic,
    automaticScope,
    notify,
    minimizeOnReturn,
    autoCloseWindow,
    profile,
    metrics,
    clientLimits,
    windowVisible: windowVisible(),
    prepared: !!prepared(),
    preparing: !!preparing,
    busy: tasks.busy,
    taskCount: tasks.list.length,
    phase: tasks.first?.phase ?? 'idle',
    waiting: tasks.all.some((d) => d.waiting),
    tabs: taskTabs() + Number(!!standby()),
    anchor: !!standby(),
    revision,
    days: log.days,
    limits: log.limits,
  }
}

let lastSettings = ''
function updateSettings() {
  if (!preferences.size) return
  const value = settings()
  const key = JSON.stringify([
    value.connection,
    value.language,
    value.automatic,
    value.automaticScope,
    value.notify,
    value.minimizeOnReturn,
    value.autoCloseWindow,
    value.prepared,
    value.windowVisible,
    value.preparing,
    value.phase,
    value.taskCount,
    value.busy,
    value.waiting,
    value.tabs,
    value.metrics,
    value.clientLimits,
    value.anchor,
    value.revision,
    value.days,
  ])
  if (key === lastSettings) return
  lastSettings = key
  for (const port of dashboard.ports) post(port, { type: 'settings', value })
}

function updateGlow(force = false) {
  glow.update(connection === 'connected' && windowVisible() ? prepared() : undefined, tasks.list, force)
}

function sendView(port: chrome.runtime.Port, focusTask?: string) {
  const message = feeds.get(port)?.next(state(focusTask))
  if (message) post(port, message)
}

// Keep brief actions visible even in fast batches. Both view feeds suppress
// identical states without sending page geometry or querying Chrome again.
function activity() {
  dashboard.activity()
  if (glow.attached) glow.publish()
  if (views.size) publishViews()
}
function publishViews() {
  for (const port of views) sendView(port)
}

function broadcast() {
  updateGlow()
  updateSettings()
  dashboard.flush()
  publishViews()
  const list = tasks.list
  const running = list.filter((t) => t.phase === 'running' || t.phase === 'verify').length
  const badge = !list.length
    ? ''
    : list.some((t) => ['approval', 'paused', 'manual', 'returned'].includes(t.phase))
      ? '!'
      : !running
        ? 'Ⅱ'
        : list.length > 1
          ? String(running)
          : '•'
  if (currentBadge !== badge) {
    currentBadge = badge
    void chrome.action.setBadgeBackgroundColor({ color: badge === '!' ? '#b3261e' : '#0b57d0' })
    void chrome.action.setBadgeText({ text: badge })
  }
  for (const id of notices) {
    const phase = tasks.get(id)?.task?.phase
    if (notify && phase && ['manual', 'approval', 'paused'].includes(phase)) continue
    void chrome.notifications.clear('task-' + id).catch(() => {})
    notices.delete(id)
  }
}

function detach() {
  clearTimeout(pairingTimeout)
  clearTimeout(reconnect)
  host?.disconnect()
  host = undefined
  connection = 'offline'
  metrics = false
  pairRequest = undefined
}

function syncClientLimit() {
  // Older hosts interpret unknown messages as malformed command replies.
  if (host && connection === 'connected' && clientLimits)
    post(host, { v: PROTOCOL, op: 'limits', maxClients: log.limits.maxClients })
}

function connect(user = false) {
  if (disconnecting || host || connection === 'connecting') return
  clearTimeout(reconnect)
  if (user) retries = 0
  connection = 'connecting'
  metrics = false
  pageCommands = 0
  lastPageMs = undefined
  lastSample = -Infinity
  broadcast()
  let port: chrome.runtime.Port
  try {
    port = chrome.runtime.connectNative(HOST)
  } catch {
    connection = 'offline'
    broadcast()
    return
  }
  host = port
  supportsReturn = false
  clientLimits = false
  const { maxClients } = log.limits
  pairRequest = undefined
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError
    if (host !== port) return
    host = undefined
    metrics = false
    clearTimeout(pairingTimeout)
    pairRequest = undefined
    const blocked = connection === 'version' || connection === 'mismatch'
    if (!blocked) connection = 'offline'
    void tasks.interrupt('offline')
    broadcast()
    if (enabled && !blocked && retries < 3) {
      const delay = [500, 1800, 5000][retries++]!
      reconnect = setTimeout(() => connect(), delay)
    }
  })
  port.onMessage.addListener(async (msg: unknown) => {
    if (host !== port || !msg || typeof msg !== 'object') return
    if ('event' in msg) {
      const event = msg as Record<string, unknown>
      if (event.v === PROTOCOL && event.event === 'metrics' && connection === 'connected') {
        const { rss, cpuUs, elapsedMs, clients } = event
        for (const view of dashboard.ports)
          post(view, { type: 'metrics', rss, cpuUs, elapsedMs, clients, pageCommands, lastPageMs })
        return
      }
      if (event.v === PROTOCOL && event.event === 'cancel_wait' && typeof event.id === 'string') {
        void tasks.cancel(event.id)
        return
      }
      if (event.v === PROTOCOL && event.event === 'pair_failed' && connection === 'pair') {
        detach()
        broadcast()
        return
      }
      if (event.event === 'blocked' || event.v !== PROTOCOL) {
        connection = event.code === 'pair_mismatch' ? 'mismatch' : 'version'
      } else if (event.event === 'ready' || event.event === 'paired') {
        if (event.event === 'ready') {
          metrics = event.metrics === true
          supportsReturn = event.returnReceipt === true
          clientLimits = event.clientLimits === true
        }
        if ((event.language === 'en' || event.language === 'zh') && language !== event.language) {
          language = event.language
          void chrome.storage.local.set({ language })
        }
        if (event.paired === true || event.event === 'paired') {
          connection = 'connected'
          if (log.limits.maxClients !== maxClients) syncClientLimit()
          pairRequest = undefined
          retries = 0
          clearTimeout(pairingTimeout)
          if (!enabled) {
            enabled = true
            firstPairing = false
            void chrome.storage.local.set({ enabled, firstPairing: false })
          }
        } else {
          // Forgetting the native pairing must not carry the previous
          // user's automatic access into a new pairing.
          if (automatic && !firstPairing) void disableAutomatic()
          if (typeof event.pairRequest !== 'string' || !/^[a-f0-9]{32}$/.test(event.pairRequest)) {
            detach()
            connection = 'version'
            broadcast()
            return
          }
          pairRequest = event.pairRequest
          connection = 'pair'
          pairingTimeout = setTimeout(() => {
            if (connection === 'pair' && host === port) {
              detach()
              broadcast()
            }
          }, protocolLimits.pairingMs)
        }
      }
      broadcast()
      return
    }
    if (connection !== 'connected' || !isRequest(msg)) return
    // Recheck an idle slot even if Chrome has not delivered its close event yet.
    if (
      (msg.op === 'start' && (!prepared() || taskTabs() === retained.size)) ||
      (msg.op === 'status' && !msg.task)
    ) {
      await syncStandby(true)
      if (port !== host || connection !== 'connected') return
      // Preparing the local standby page never grants access to the requested
      // URL. The driver still checks the user's policy before opening a site.
      if (
        msg.op === 'start' &&
        !standby() &&
        !tasks.list.some((t) => t.page) &&
        !tasks.get(msg.task!) &&
        tasks.canStart
      ) {
        const url = taskUrl(msg.args.url)
        if (
          url &&
          !sites.denies(url.hostname) &&
          safeSummary(msg.args.summary) &&
          (msg.args.agent === undefined || safeAgentName(msg.args.agent)) &&
          (msg.args.name === undefined || safeAgentName(msg.args.name)) &&
          typeof msg.args.interact === 'boolean'
        )
          await configureWindow('demand').catch(() => {})
      }
      if (port !== host || connection !== 'connected') return
    }
    const started = performance.now()
    const finishing = msg.op === 'finish' ? standby() : undefined
    void tasks.dispatch(msg).then(async (result) => {
      if (
        finishing &&
        result.ok &&
        !result.alreadyFinished &&
        autoCloseWindow &&
        !tasks.busy &&
        !taskTabs() &&
        standby() === finishing
      ) {
        // A successful finish is independent of closing an empty window.
        // Never let a late reply take down the next task's workspace.
        await configureWindow('finish', finishing).catch(() => {})
      }
      if (port !== host) return
      if (result.ok && pageOps.has(msg.op)) {
        pageCommands++
        lastPageMs = performance.now() - started
      }
      if (msg.op === 'status' && !msg.task && result.ok)
        Object.assign(result, {
          ...(clientLimits && { maxClients: log.limits.maxClients }),
          automatic,
          automaticScope: automatic ? automaticScope : null,
          prepared: !!prepared(),
          windowVisible: windowVisible(),
          notifications: notify,
        })
      // Only a complete list from the connected extension can identify
      // inactive CLI grants. Long-running tasks have no file-age cutoff.
      if (msg.op === 'start' && result.ok)
        Object.assign(result, {
          activeTaskIds: tasks.list.map((t) => t.id),
          ...(msg.args.interact === true && { cdpClick: true }),
        })
      post(port, { v: PROTOCOL, id: msg.id, result })
    })
  })
  post(port, { v: PROTOCOL, op: 'hello', profile, proof, confirmPair: true, maxClients, cdpClick: true })
}

async function boot() {
  await Promise.all([
    chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }),
    chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }),
  ])
  const [saved, value] = await Promise.all([
    chrome.storage.local.get([
      'profile',
      'proof',
      'language',
      'enabled',
      'notify',
      'minimizeOnReturn',
      'autoCloseWindow',
      'automaticFor',
      'automaticScope',
      'firstPairing',
      'blocked',
      'limits',
      'activityDays',
      'activityHistory',
    ]),
    chrome.storage.session.get(null),
  ])
  profile =
    typeof saved.profile === 'string' && /^[a-f0-9]{12}$/.test(saved.profile) ? saved.profile : random(6)
  proof =
    typeof saved.proof === 'string' && /^[a-f0-9]{64}$/.test(saved.proof) ? saved.proof : random(32)
  if (saved.language === 'zh' || saved.language === 'en') language = saved.language
  const fresh = Object.keys(saved).length === 0 && Object.keys(value).length === 0
  if (saved.profile !== profile || saved.proof !== proof) {
    // Persist identity and first-run access together. No automaticFor in an
    // existing profile means per-task approval (including an explicit opt-out).
    firstPairing = fresh && (await chrome.permissions.contains({ origins: originsFor(defaultScope) }))
    await chrome.storage.local.set({
      profile,
      proof,
      ...(firstPairing && { firstPairing, automaticFor: profile, automaticScope: defaultScope }),
    })
  }
  notify = saved.notify !== false
  minimizeOnReturn = readMinimizeOnReturn(saved.minimizeOnReturn)
  autoCloseWindow = readAutoClose(saved.autoCloseWindow)
  log.restore(saved.activityDays, saved.activityHistory, readLimits(saved.limits))
  const scope = saved.automaticScope === undefined ? legacyScope : saved.automaticScope
  if (firstPairing) automatic = true
  else if (
    saved.automaticFor === profile &&
    saved.proof === proof &&
    validScope(scope) &&
    (await chrome.permissions.contains({ origins: originsFor(scope) }))
  ) {
    firstPairing = saved.firstPairing === true && saved.enabled === undefined
    automatic = true
    automaticScope = scope
  } else if (saved.automaticFor || saved.automaticScope !== undefined)
    await chrome.storage.local.remove(['automaticFor', 'automaticScope'])
  const recovered = Object.entries(value)
    .filter(([key, t]) => /^task:[0-9a-f]{12}$/.test(key) && key === sessionKey((t as Task)?.id))
    .map(([, t]) => t as Task)
  // Pre-group sessions cannot safely resume. Leave their pages untouched.
  if (value.active) await chrome.storage.session.remove('active')
  const pages = recovered.flatMap((t) => (t.page ? [t.page] : []))
  const savedSlot = value.slot as Slot | undefined
  const recorded = Object.entries(value)
    .filter(([key, p]) => /^kept:\d+$/.test(key) && key === retainedKey((p as Identity)?.tab))
    .map(([, p]) => p as Identity)
  const kept: Identity[] = []
  if (recorded.length) {
    // The user may have closed the window or moved a stopped tab while
    // the worker slept. Stale neighbors must not block future preparation.
    const tabs = savedSlot ? await chrome.tabs.query({ windowId: savedSlot.win }).catch(() => []) : []
    const live = new Map(tabs.map((tab) => [tab.id, tab.groupId]))
    const stale: string[] = []
    for (const page of recorded) {
      if (
        !savedSlot ||
        page.win !== savedSlot.win ||
        page.anchor !== savedSlot.anchor ||
        page.url !== savedSlot.url ||
        !live.has(page.anchor) ||
        live.get(page.tab) !== page.group
      ) {
        stale.push(retainedKey(page.tab))
        continue
      }
      retirePage(page)
      retained.add(page.tab)
      kept.push(page)
    }
    if (stale.length) await chrome.storage.session.remove(stale)
  }
  recoverMembers(
    [...kept, ...pages],
    recovered.flatMap((t) => (t.phase === 'human' && t.page ? [t.page] : [])),
  )
  await sites.restore(
    saved.blocked,
    pages.map((p) => p.tab),
  )
  await restoreSlot(savedSlot, true)
  await tasks.recover(recovered, value.finishedTasks)
  await stopBlocked()
  enabled = saved.enabled === true
  if (enabled) connect()
  else broadcast()
}

let checkingSlot: Promise<void> | undefined
async function syncStandby(discover = false) {
  if (preparing) return preparing.catch(() => {})
  if (!checkingSlot) {
    const previous = standby()
    const wasReady = prepared()
    const wasVisible = windowVisible()
    checkingSlot = restoreSlot(previous, discover)
      .catch(() => {})
      .finally(() => {
        checkingSlot = undefined
        if (standby() !== previous || prepared() !== wasReady || windowVisible() !== wasVisible)
          broadcast()
      })
  }
  await checkingSlot
}

async function configureWindow(
  action: 'prepare' | 'release' | 'automatic' | 'demand' | 'finish',
  expected?: Slot,
) {
  const auto = action === 'automatic' || action === 'demand'
  const source = host
  const create = action === 'prepare' || auto
  // Concurrent starts share the same preparation, including one started in Settings.
  if (auto && preparing) return preparing
  if (preparing || tasks.list.some((t) => t.phase !== 'approval') || (!create && tasks.busy))
    throw Error('window')
  if (create && connection !== 'connected') throw Error('offline')
  await prepareWindow(async () => {
    await checkingSlot
    if (auto && (connection !== 'connected' || standby())) return
    if (create) {
      try {
        await prepareSlot(auto)
      } catch (error) {
        // Only a real start or an approval can retire a lost reservation.
        // A settings change, doctor or passive reconnect never does this.
        const safe = () =>
          action === 'demand' &&
          source === host &&
          connection === 'connected' &&
          !disconnecting &&
          !tasks.list.some((t) => t.page || t.phase !== 'approval')
        if (!(error instanceof Error) || error.message !== 'window' || !safe()) throw error
        const recover = await planWindowRecovery()
        if (!recover) throw error
        await recover(safe)
      }
    } else if (action === 'finish') {
      const safe = () => standby() === expected && autoCloseWindow && !tasks.busy && !taskTabs()
      if (safe()) await releaseSlot(safe)
    } else await releaseSlot()
  })
  // On-demand setup belongs to the requesting task. It must not restart
  // other pending approvals just because a new window became available.
  if (action === 'prepare') await runPending()
}

async function prepareWindow(run: () => Promise<void>) {
  preparing = run()
  broadcast()
  try {
    await preparing
  } finally {
    preparing = undefined
    broadcast()
  }
}

async function runPending() {
  // Each pending request must independently qualify for automatic access.
  if (automatic && connection === 'connected' && prepared()) {
    await Promise.all(
      tasks.all.map(async (driver) => {
        const t = driver.task,
          path = driver.requestedPath
        if (!t || !path) return
        const site = new URL(t.origin)
        if (
          covers(automaticScope, site.protocol) &&
          safeNavigation(t.origin + path, t.origin) &&
          !sites.denies(site.hostname)
        )
          await tasks.intent({ op: 'approve', task: t.id, round: t.round })
      }),
    )
  }
}

function stopBlocked() {
  return tasks.interrupt('permission', true, (t) => sites.denies(new URL(t.origin).hostname))
}

async function disableAutomatic() {
  automatic = false
  automaticScope = defaultScope
  revision++
  await tasks.interrupt('permission', true)
  await chrome.storage.local.remove(['automaticFor', 'automaticScope'])
  broadcast()
}

// Serialize edits from different settings tabs. No setting can be changed by
// the CLI, a task page or a frame embedded in another document.
let edits = Promise.resolve()
async function applyPreferences(msg: Record<string, unknown>) {
  if (msg.revision !== revision || msg.profile !== profile) throw Error('conflict')
  const { automatic: auto, notify: reminders, days, clear, blocked } = msg
  const minimize = msg.minimizeOnReturn === undefined ? minimizeOnReturn : msg.minimizeOnReturn
  const closeAfter = msg.autoCloseWindow === undefined ? autoCloseWindow : msg.autoCloseWindow
  const scope = msg.automaticScope === undefined ? automaticScope : msg.automaticScope
  if (
    typeof auto !== 'boolean' ||
    !validScope(scope) ||
    typeof reminders !== 'boolean' ||
    typeof minimize !== 'boolean' ||
    typeof closeAfter !== 'boolean' ||
    !validDays(days) ||
    typeof clear !== 'boolean' ||
    (blocked !== undefined && !Array.isArray(blocked))
  )
    throw Error('settings')
  const options = msg.limits === undefined ? log.limits : readLimits(msg.limits, true)
  const changed = limitKeys.some((k) => log.limits[k] !== options[k])
  const clientsChanged = log.limits.maxClients !== options.maxClients
  const applyTo = msg.applyTo ?? []
  if (
    !Array.isArray(applyTo) ||
    new Set(applyTo).size !== applyTo.length ||
    applyTo.some((id) => typeof id !== 'string' || !/^[a-f0-9]{12}$/.test(id)) ||
    (applyTo.length && options.taskMinutes === log.limits.taskMinutes)
  )
    throw Error('settings')
  const enabling = auto && (!automatic || scope !== automaticScope)
  const grants = { origins: originsFor(scope) }
  if (enabling && (connection !== 'connected' || !(await chrome.permissions.contains(grants))))
    throw Error('permission')
  if (msg.revision !== revision) throw Error('conflict')
  // Narrow automation before applying other settings. Required Chrome host
  // access belongs to the browser and is never changed by profile settings.
  // Invalidate other open drafts even if a subsequent storage write fails.
  revision++
  if (!auto && automatic) {
    await disableAutomatic()
  } else if (enabling && automatic) {
    const removed = originsFor(automaticScope).filter((x) => !grants.origins.includes(x))
    if (removed.length) {
      automatic = false
      automaticScope = defaultScope
      await chrome.storage.local.remove(['automaticFor', 'automaticScope'])
      await tasks.interrupt('permission', true, (t) => !covers(scope, new URL(t.origin).protocol))
    }
  }
  if (blocked !== undefined) {
    try {
      await sites.replace(blocked)
    } catch (e) {
      await tasks.interrupt('permission', true)
      throw e
    }
    await stopBlocked()
  }
  if (
    days !== log.days ||
    clear ||
    log.problem ||
    log.limits.historyRows !== options.historyRows ||
    log.limits.historySteps !== options.historySteps
  )
    await log.configure(days, clear, changed ? options : undefined, () => tasks.list)
  else if (changed) {
    await chrome.storage.local.set({ limits: options })
    log.limits = options
  }
  if (clientsChanged) syncClientLimit()
  if (applyTo.length) await tasks.applyDuration(applyTo)
  if (reminders !== notify) {
    await chrome.storage.local.set({ notify: reminders })
    notify = reminders
  }
  if (minimize !== minimizeOnReturn || closeAfter !== autoCloseWindow) {
    await chrome.storage.local.set({ minimizeOnReturn: minimize, autoCloseWindow: closeAfter })
    minimizeOnReturn = minimize
    autoCloseWindow = closeAfter
  }
  if (enabling) {
    if (connection !== 'connected' || !(await chrome.permissions.contains(grants)))
      throw Error('permission')
    await chrome.storage.local.set({ automaticFor: profile, automaticScope: scope })
    automaticScope = scope
    automatic = true
    if (!(await chrome.permissions.contains(grants))) {
      await disableAutomatic()
      throw Error('permission')
    }
    // Saving the permission succeeded even if an old window prevents
    // prewarming. A later start still requires a verified workspace.
    if (!standby() && !tasks.busy) await configureWindow('automatic').catch(() => {})
  }
}

// The dialog gets counts and a one-use token. Tab IDs and the actual closure
// plan stay in the worker and cannot be supplied by a page or by the CLI.
const confirmations = new WeakMap<
  chrome.runtime.Port,
  {
    op: 'disconnect' | 'recoverWindow'
    token: string
    execute: (close: boolean) => Promise<void>
  }
>()
const editsAllowed = ['save', 'prepare', 'release', 'disconnectPlan', 'disconnect', 'recoverWindow']

// A failed manual preparation is the only way to request recovery. Never
// issue this capability to the toolbar, a task, a page or the native host.
async function offerRecovery(port: chrome.runtime.Port) {
  const source = host
  const valid = () =>
    preferences.has(port) &&
    dashboard.has(port) &&
    !tasks.busy &&
    !disconnecting &&
    connection === 'connected' &&
    source === host
  if (preparing || !valid()) return
  const recover = await planWindowRecovery()
  if (!recover || preparing || !valid()) return
  const token = random(12)
  confirmations.set(port, {
    op: 'recoverWindow',
    token,
    async execute() {
      if (preparing || !valid()) throw Error('stale')
      await prepareWindow(() => recover(valid))
    },
  })
  return { type: 'windowRecovery', token }
}

function ownershipStamp() {
  return JSON.stringify(tasks.list.map((t) => [t.id, t.round, t.phase, t.page?.tab, t.page?.group]))
}

async function planDisconnect(port: chrome.runtime.Port) {
  confirmations.delete(port)
  const active = tasks.list
  const stamp = ownershipStamp()
  const source = host
  const state = connection
  const validate = () => {
    if (
      !preferences.has(port) ||
      !dashboard.has(port) ||
      preparing ||
      disconnecting ||
      source !== host ||
      state !== connection ||
      state === 'offline' ||
      tasks.all.length !== active.length ||
      ownershipStamp() !== stamp ||
      active.some((t) => tasks.isTaking(t.id))
    )
      throw Error('stale')
  }
  validate()
  const pages = active.flatMap((t) => (t.page ? [t.page] : []))
  const plan = await planWindowClosure(pages)
  validate()
  const token = random(12)
  confirmations.set(port, {
    op: 'disconnect',
    token,
    async execute(close) {
      let ending: Promise<unknown> | undefined
      const begin = () => {
        validate()
        disconnecting = true
        enabled = false
        detach()
        ending = tasks.interrupt('window', true)
        broadcast()
      }
      try {
        if (close) await plan.close(begin, validate)
        else begin()
      } catch (error) {
        if (ending) throw Error('closeFailed')
        throw error
      } finally {
        if (ending) {
          try {
            await Promise.all([ending, chrome.storage.local.set({ enabled: false })])
          } finally {
            disconnecting = false
          }
        }
      }
    },
  })
  return {
    type: 'disconnectPlan',
    token,
    tasks: active.length,
    windows: plan.count,
    kept: pages.length - plan.tabs,
  }
}

async function change(port: chrome.runtime.Port, msg: Record<string, unknown>) {
  const plan = confirmations.get(port)
  confirmations.delete(port)
  if (msg.op === 'save') return applyPreferences(msg)
  if (msg.op === 'prepare' || msg.op === 'release') return configureWindow(msg.op)
  if (!plan || msg.op !== plan.op || msg.token !== plan.token) throw Error('stale')
  if (plan.op === 'disconnect' && typeof msg.closeWindows !== 'boolean') throw Error('stale')
  await plan.execute(msg.closeWindows === true)
}

async function control(port: chrome.runtime.Port, msg: Record<string, unknown>) {
  const { task, round, action } = msg
  if (typeof task !== 'string' || typeof round !== 'number') throw Error('stale')
  const t = tasks.get(task)?.task
  const selected = () => dashboard.has(port) && connection === 'connected' && tasks.get(task)?.task === t
  if (!t || t.round !== round || !dashboard.has(port)) throw Error('stale')
  if (action !== 'stop') {
    if (!selected()) throw Error('offline')
    if (primaryAction({ phase: t.phase, reason: t.reason, hasPage: !!t.page }) !== action)
      throw Error('stale')
  }
  if (action === 'review') {
    // Display the existing full review, including site and permission details.
    // The dashboard is never an approval or permission-granting surface.
    openTask = task
    try {
      await chrome.action.openPopup()
    } catch {
      if (openTask === task) openTask = undefined
      throw Error('review')
    }
    return
  }
  if (action === 'watch') {
    const reply = await tasks.watch(task, round, selected)
    if (!reply.ok) throw Error(reply.code || 'window')
    broadcast()
    return
  }
  if (action !== 'stop' && action !== 'take' && action !== 'give') throw Error('stale')
  const result = await tasks.intent({ op: action, task, round })
  if (!result.ok) throw Error(result.code || 'stale')
  if (action === 'give') await runPending()
}

chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  const tab = sender.tab
  if (msg?.op === 'task-access') {
    const task = tasks.list.find((t) => t.page && t.page.tab === tab?.id)
    respond(
      !!(
        sender.id === chrome.runtime.id &&
        sender.frameId === 0 &&
        tab &&
        task?.page &&
        !expired(task) &&
        (msg.fillId === undefined || tasks.get(task.id)?.fillId === msg.fillId) &&
        (msg.refreshId === undefined ||
          (task.phase === 'verify' && tasks.get(task.id)?.refreshId === msg.refreshId)) &&
        !tasks.isTaking(task.id) &&
        task.origin === sender.origin &&
        (task.phase === 'running' || task.phase === 'verify') &&
        preparedFor(task.page) &&
        agentTab(task.page, tab)
      ),
    )
    return false
  }
  // Only the clicked standby document may hide its own window. Never
  // prepare another one, approve pending work or transfer a task here.
  if (
    msg?.op !== 'park' ||
    sender.id !== chrome.runtime.id ||
    sender.frameId !== 0 ||
    !tab?.active ||
    tab.id === undefined ||
    tab.incognito ||
    !idleAddress(sender.url)
  )
    return false
  const selected = { win: tab.windowId, anchor: tab.id, url: sender.url }
  void booted
    .then(() => minimizeStandby(selected))
    .then(
      () => {
        broadcast()
        respond({ ok: true })
      },
      () => respond({ ok: false }),
    )
  return true
})

chrome.runtime.onConnect.addListener((port) => {
  if (port.name.startsWith('task-glow-')) return glow.connect(port)
  const sender = port.sender
  const popup =
    port.name === 'task-card' && !sender?.tab && sender?.url === chrome.runtime.getURL('popup.html')
  const options =
    port.name === 'settings' &&
    sender?.tab &&
    !sender.tab.incognito &&
    sender.frameId === 0 &&
    // Chrome can report the original navigation even after replaceState.
    (sender.url === chrome.runtime.getURL('options.html') ||
      sender.url === chrome.runtime.getURL('options.html#settings'))
  if (sender?.id !== chrome.runtime.id || (!popup && !options)) {
    port.disconnect()
    return
  }
  let closed = false
  port.onDisconnect.addListener(() => {
    closed = true
    confirmations.delete(port)
    feeds.delete(port)
    watching.delete(port)
    views.delete(port)
    if (!views.size) groupColors.clear()
    preferences.delete(port)
    dashboard.forget(port)
  })
  void booted.then(
    async () => {
      await syncStandby(true)
      if (closed) return
      if (options) {
        if (!preferences.size) lastSettings = ''
        preferences.add(port)
        post(port, { type: 'settings', value: settings() })
      } else {
        // A notification identifies an explicit task. Otherwise, opening
        // the toolbar while watching should point to the visible group.
        let preferred = openTask
        openTask = undefined
        const win = standby()?.win
        if (!preferred && win !== undefined && windowVisible()) {
          const [active] = await chrome.tabs.query({ windowId: win, active: true }).catch(() => [])
          if (closed) return
          if (active?.id !== undefined) preferred = tasks.list.find((t) => t.page?.tab === active.id)?.id
        }
        views.add(port)
        feeds.set(port, new PopupFeed())
        sendView(port, preferred ?? tasks.first?.id)
        if (win !== undefined && views.size === 1 && tasks.list.some((t) => t.page)) {
          // Fetch colors once per open popup, without delaying the first frame.
          const groups = await chrome.tabGroups.query({ windowId: win }).catch(() => [])
          if (!closed) for (const g of groups) rememberColor(g)
        }
      }
    },
    () => port.disconnect(),
  )
  port.onMessage.addListener(async (msg) => {
    await booted
    if (!msg || typeof msg !== 'object') return
    if (options && preferences.has(port)) {
      if (msg.op === 'observe') {
        if (msg.visible !== true) {
          confirmations.delete(port)
          return dashboard.forget(port)
        }
        post(port, { type: 'settings', value: settings() })
        dashboard.observe(port, typeof msg.expanded === 'string' ? msg.expanded : undefined)
        sendHistory(port)
        return
      }
      if (msg.op === 'control') {
        try {
          await control(port, msg)
          post(port, { type: 'controlled' })
        } catch (e) {
          post(port, { type: 'controlled', code: e instanceof Error ? e.message : 'stale' })
        }
        return
      }
      if (!dashboard.has(port)) {
        if (editsAllowed.includes(msg.op)) post(port, { type: 'saved', code: 'stale' })
        return
      }
      if (msg.op === 'expand') {
        dashboard.observe(port, typeof msg.task === 'string' ? msg.task : undefined)
        return
      }
      if (msg.op === 'details' && typeof msg.key === 'string') {
        post(port, { type: 'details', key: msg.key, steps: log.lookup(msg.key) })
        return
      }
      if (msg.op === 'sites') {
        post(port, { type: 'sites', blocked: sites.list, revision, active: tasks.list.map((t) => t.id) })
        return
      }
      if (msg.op === 'metrics') {
        if (connection === 'connected' && metrics && performance.now() - lastSample >= 800) {
          lastSample = performance.now()
          host?.postMessage({ op: 'metrics', v: PROTOCOL })
        }
        return
      }
      if (!editsAllowed.includes(msg.op)) return
      edits = edits.then(async () => {
        let reply: Record<string, unknown> = { type: 'saved', code: undefined }
        try {
          if (!preferences.has(port)) return
          if (msg.op === 'disconnectPlan') reply = await planDisconnect(port)
          else await change(port, msg)
        } catch (e) {
          reply.code = e instanceof Error ? e.message : 'error'
          if (msg.op === 'prepare' && reply.code === 'window')
            reply = (await offerRecovery(port).catch(() => undefined)) ?? reply
        } finally {
          lastSettings = ''
          broadcast()
          post(port, reply)
        }
      })
      return
    }
    if (!popup || !views.has(port)) return
    if (msg.op === 'prepare') {
      try {
        await configureWindow('prepare')
      } catch {
        post(port, { type: 'error', code: 'window' })
      }
      return
    }
    if (msg.op === 'connect' && !host) return connect(true)
    if (msg.op === 'confirmPair' || msg.op === 'cancelPair') {
      if (connection !== 'pair' || !host || !pairRequest || msg.request !== pairRequest) return
      if (msg.op === 'cancelPair') {
        detach()
        broadcast()
        return
      }
      const request = pairRequest
      pairRequest = undefined
      post(host, { v: PROTOCOL, op: 'confirmPair', request })
      return
    }
    const { op, task, round } = msg
    if (!['watch', 'approve', 'take', 'give', 'stop'].includes(op)) return
    const fail = (code = 'stale') => post(port, { type: 'error', code, task, round })
    const current = tasks.get(task)?.task
    if (!current || current.round !== round || !feeds.get(port)?.includes(task, round)) return fail()
    if (op !== 'stop') {
      if (connection !== 'connected') return fail('offline')
      const permitted = msg.alternate === true ? popupAlternate : primaryAction
      const action = permitted({
        phase: current.phase,
        reason: current.reason,
        hasPage: !!current.page,
      })
      if (action !== (op === 'approve' ? 'review' : op)) return fail()
    }
    // A new action supersedes any in-flight preview from this popup only.
    watching.delete(port)
    if (op === 'watch') {
      watching.set(port, msg)
      const chosen = () => views.has(port) && connection === 'connected' && watching.get(port) === msg
      const result = await tasks.watch(task, round, chosen)
      if (!chosen()) return
      watching.delete(port)
      if (!result.ok) return fail(result.code)
      broadcast()
      post(port, { type: 'shown', task, round })
      return
    }
    if (op === 'approve') {
      // The user may have closed the empty window while reviewing this request.
      // Keep their approval tied to this exact task and control round.
      if (!standby()) await configureWindow('demand').catch(() => {})
      if (connection !== 'connected' || !views.has(port) || tasks.get(task)?.task !== current)
        return fail()
      if (preparing || !prepared()) return fail('window')
    }
    const result = await tasks.intent({ op, task, round })
    if (result.ok && op === 'give') await runPending()
    if (!result.ok) fail(result.code)
  })
})

chrome.runtime.onStartup.addListener(() => {
  void booted
})
chrome.runtime.onInstalled.addListener(() => {
  void booted
})
chrome.notifications?.onClicked.addListener((id) => {
  if (!id.startsWith('task-') || !tasks.get(id.slice(5))) return
  openTask = id.slice(5)
  void chrome.action.openPopup().catch(() => {
    openTask = undefined
  })
})
chrome.permissions.onRemoved.addListener((removed) => {
  const origins = removed.origins
  if (!origins?.length) return
  // Respect site-access changes made in Chrome without interrupting other protocols.
  const remaining = afterRevocation(automaticScope, origins)
  const narrow = automatic && remaining !== automaticScope
  if (narrow) {
    automatic = !!remaining
    automaticScope = remaining ?? defaultScope
    revision++
    const update = remaining
      ? chrome.storage.local.set({ automaticScope: remaining })
      : chrome.storage.local.remove(['automaticFor', 'automaticScope'])
    void update.catch(() => {}).finally(() => broadcast())
  }
  void tasks.interrupt('permission', narrow, (t) => revokedOrigin(t.origin, origins))
})

function lost(win: number) {
  if (standby()?.win === win) void releaseWorkspace(win).then(broadcast)
  void tasks.interrupt('moved', false, (t) => t.page?.win === win)
}

function removed(id: number, closed: boolean) {
  const slot = standby()
  if (slot?.anchor === id) lost(slot.win)
  glow.forget(id)
  forgetTab(id)
  if (retained.delete(id)) {
    void chrome.storage.session.remove(retainedKey(id))
    broadcast()
  }
  void tasks.interrupt(closed ? 'window' : 'moved', closed, (t) => t.page?.tab === id)
}
// A removal can be the event that woke the worker. Apply it to the restored
// bindings even if Chrome delivered it during the session storage read.
chrome.tabs.onRemoved.addListener((id) => void booted.then(() => removed(id, true)))
chrome.tabs.onReplaced.addListener((_newId, old) => void booted.then(() => removed(old, false)))
chrome.tabs.onDetached.addListener((id) => void booted.then(() => removed(id, false)))
chrome.windows.onRemoved.addListener((win) => void booted.then(() => forgetWindow(win)))

function rememberColor(group: chrome.tabGroups.TabGroup) {
  if (!views.size || group.windowId !== standby()?.win || groupColors.get(group.id) === group.color)
    return
  groupColors.set(group.id, group.color)
  activity()
}
chrome.tabGroups.onUpdated.addListener(rememberColor)
chrome.tabGroups.onRemoved.addListener((group) => groupColors.delete(group.id))

// onCreated and onActivated can precede the reply to tabs.create. Validate
// after the strip mutation settles, before classifying a tab as foreign.
async function added(win: number, id?: number) {
  const s = standby()
  if (!s || s.win !== win || id === s.anchor || (id !== undefined && knownTab(id))) return
  await restoreSlot(s)
  if (id !== undefined && knownTab(id)) return
  if (!prepared()) lost(win)
}
chrome.tabs.onAttached.addListener((id, info) => void added(info.newWindowId, id))
chrome.tabs.onCreated.addListener((tab) => {
  void added(tab.windowId, tab.id)
  if (tab.openerTabId !== undefined)
    void tasks.interrupt('moved', false, (t) => t.page?.tab === tab.openerTabId)
})
chrome.tabs.onActivated.addListener(({ windowId, tabId }) => {
  void added(windowId, tabId)
  // When restoring a minimized window, Chrome can report an active tab
  // without a separate focus or bounds change.
  if (windowId === standby()?.win) void syncStandby().then(() => updateGlow(true))
})
chrome.tabs.onUpdated.addListener((id, change, tab) => {
  const altered = change.pinned || change.discarded || change.status === 'loading'
  if (id === standby()?.anchor && (altered || (change.groupId !== undefined && change.groupId !== -1)))
    return lost(tab.windowId)
  const driver = tasks.all.find((d) => d.task?.page?.tab === id)
  const t = driver?.task
  if (!t?.page || !driver) return
  if (altered || change.frozen) glow.forget(id)
  if (change.status === 'loading') driver.loading(id)
  if (change.groupId !== undefined && !expectedGroup(t.page, change.groupId))
    return void driver.interrupt('moved')
  // Protect an interactive document even if an image or video is still loading.
  if (
    tab.active &&
    tab.status === 'loading' &&
    !tab.pendingUrl &&
    (change.status || change.url || change.title) &&
    tab.url?.startsWith(t.origin + '/')
  )
    updateGlow(true)
  if (['human', 'paused', 'manual'].includes(t.phase)) {
    // A login can navigate away. Reattach controls only after returning
    // to the approved origin. No preview, title or page read while paused.
    if (change.status === 'complete' && tab.active) updateGlow(true)
    return
  }
  if (
    (t.phase === 'running' || t.phase === 'verify') &&
    (altered || change.url !== undefined || change.title !== undefined || change.status === 'complete')
  ) {
    const title =
      !altered && tab.url?.startsWith(t.origin + '/') && agentTab(t.page, tab)
        ? pageTitle(tab.title)
        : undefined
    if (title !== titles.get(t.page)) {
      if (title) titles.set(t.page, title)
      else titles.delete(t.page)
      activity()
    }
  }
  if (change.discarded || change.frozen || change.pinned) void driver.interrupt('blocked')
  else if (change.status === 'complete' && (!tab.url || !tab.url.startsWith(t.origin + '/')))
    void driver.interrupt('scope')
  else if (change.status === 'complete') {
    driver.loaded(id)
    if (tab.active) updateGlow(true)
  }
})

// macOS may report focus before window state settles. No idle polling.
let boundsTimer: ReturnType<typeof setTimeout> | undefined
function windowChanged(win: number) {
  const s = standby()
  if (!s || (s.win !== win && !windowVisible())) return
  clearTimeout(boundsTimer)
  boundsTimer = setTimeout(() => void syncStandby().then(() => updateGlow(true)), 100)
}
chrome.windows.onFocusChanged.addListener(windowChanged)
chrome.windows.onBoundsChanged.addListener((win) => {
  if (win.id !== undefined) windowChanged(win.id)
})

booted = boot()
