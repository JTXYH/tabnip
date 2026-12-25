import {
  browser,
  idleAddress,
  invalidateSlot,
  prepareSlot,
  prepared,
  releaseSlot,
  restoreSlot,
  standby,
} from './browser.js'
import { Driver } from './driver.js'
import {
  HOST,
  PROTOCOL,
  isRequest,
  lang,
  pattern,
  random,
  safeNavigation,
  type PopupState,
  type SettingsState,
  type Slot,
  type Task,
} from './protocol.js'
import { strings } from './words.js'
import { allSites, hostname, sites } from './sites.js'

const views = new Set<chrome.runtime.Port>()
const preferences = new Set<chrome.runtime.Port>()
const sessionKey = 'active'
const manifest = chrome.runtime.getManifest()
const driver = new Driver(
  browser,
  {
    access(url) {
      if (sites.denies(url.hostname)) return 'blocked'
      if (!automatic) return 'ask'
      if (
        connection !== 'connected' ||
        preparing ||
        !prepared() ||
        !safeNavigation(url.href, url.origin)
      )
        return 'attention'
      return 'auto'
    },
    async save(task) {
      if (task) await chrome.storage.session.set({ [sessionKey]: task })
      else await Promise.all([chrome.storage.session.remove(sessionKey), sites.bind()])
    },
    changed: broadcast,
    notify(kind) {
      if (!notify || !driver.task || notificationTask === driver.task.id) return
      notificationTask = driver.task.id
      const words = strings(language)
      void chrome.notifications
        .create('task-' + driver.task.id, {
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
  code: string | undefined
let language = lang(chrome.i18n.getUILanguage())
let notify = true,
  automatic = false,
  metrics = false,
  enabled = false
let lastSample = -Infinity
// Aggregate timings only. Do not retain URLs, input, command payloads or results.
let pageCommands = 0
let lastPageMs: number | undefined
const pageOps = new Set(['read', 'batch', 'click', 'fill', 'select', 'scroll', 'open', 'expect'])
let preparing = false
let host: chrome.runtime.Port | undefined
let retries = 0
let reconnect: ReturnType<typeof setTimeout> | undefined
let pairingTimeout: ReturnType<typeof setTimeout> | undefined
let booted: Promise<void>
let currentBadge = ''
let notificationTask = ''

function state(): PopupState {
  const t = driver.task
  const task = t
    ? {
        id: t.id,
        origin: t.origin,
        summary: t.summary,
        interact: t.interact,
        phase: t.phase,
        round: t.round,
        reason: t.reason,
        hasPage: !!t.page,
      }
    : undefined
  return {
    connection,
    reserved: t?.page?.win ?? standby()?.win,
    windowVisible: !!standby() && !prepared(),
    language,
    profile,
    code: connection === 'pair' ? code : undefined,
    automatic,
    task,
    prepared: !!prepared(),
    preparing,
    waiting: driver.waiting,
    preview: driver.preview,
    path: driver.requestedPath,
  }
}

function post(port: chrome.runtime.Port, msg: unknown) {
  try {
    port.postMessage(msg)
  } catch {
    views.delete(port)
    preferences.delete(port)
  }
}

function settings(): SettingsState {
  return {
    language,
    connection,
    automatic,
    notify,
    profile,
    metrics,
    windowVisible: !!standby() && !prepared(),
    prepared: !!prepared(),
    preparing,
    busy: !!driver.task,
    phase: driver.task?.phase ?? 'idle',
    waiting: driver.waiting,
    tabs: driver.task?.page ? 2 : standby() ? 1 : 0,
    blocked: sites.list,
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
    value.notify,
    value.prepared,
    value.windowVisible,
    value.preparing,
    value.phase,
    value.waiting,
    value.tabs,
    value.metrics,
  ])
  if (key === lastSettings) return
  lastSettings = key
  for (const port of preferences) post(port, { type: 'settings', value })
}

function broadcast() {
  updateSettings()
  if (views.size) {
    const snapshot = state()
    for (const port of views) post(port, { type: 'state', value: snapshot })
  }
  const t = driver.task
  const badge = !t
    ? ''
    : t.phase === 'running' || t.phase === 'verify'
      ? '•'
      : t.phase === 'human'
        ? 'Ⅱ'
        : '!'
  if (currentBadge !== badge) {
    currentBadge = badge
    void chrome.action.setBadgeBackgroundColor({ color: badge === '!' ? '#b3261e' : '#0b57d0' })
    void chrome.action.setBadgeText({ text: badge })
  }
  if (
    notificationTask &&
    (!notify || !t || t.id !== notificationTask || !['manual', 'approval', 'paused'].includes(t.phase))
  ) {
    void chrome.notifications.clear('task-' + notificationTask).catch(() => {})
    notificationTask = ''
  }
}

function detach() {
  clearTimeout(pairingTimeout)
  clearTimeout(reconnect)
  host?.disconnect()
  host = undefined
  connection = 'offline'
  metrics = false
  code = undefined
}

function connect(user = false) {
  if (host || connection === 'connecting') return
  clearTimeout(reconnect)
  if (user) retries = 0
  connection = 'connecting'
  metrics = false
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
  const pin = crypto.getRandomValues(new Uint32Array(1))[0]! % 100000000
  code = String(pin).padStart(8, '0')
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError
    if (host !== port) return
    host = undefined
    metrics = false
    clearTimeout(pairingTimeout)
    code = undefined
    const blocked = connection === 'version' || connection === 'mismatch'
    if (!blocked) connection = 'offline'
    void driver.interrupt('offline')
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
        for (const view of preferences)
          post(view, { type: 'metrics', rss, cpuUs, elapsedMs, clients, pageCommands, lastPageMs })
        return
      }
      if (event.v === PROTOCOL && event.event === 'cancel_wait' && typeof event.id === 'string') {
        void driver.cancelWait(event.id)
        return
      }
      if (event.event === 'blocked' || event.v !== PROTOCOL) {
        connection = event.code === 'pair_mismatch' ? 'mismatch' : 'version'
      } else if (event.event === 'ready' || event.event === 'paired') {
        if (event.event === 'ready') metrics = event.metrics === true
        if ((event.language === 'en' || event.language === 'zh') && language !== event.language) {
          language = event.language
          void chrome.storage.local.set({ language })
        }
        if (event.paired === true || event.event === 'paired') {
          connection = 'connected'
          code = undefined
          retries = 0
          clearTimeout(pairingTimeout)
          if (!enabled) {
            enabled = true
            void chrome.storage.local.set({ enabled })
          }
        } else {
          // Forgetting the native pairing must not carry the previous
          // user's automatic access into a new pairing.
          if (automatic) void disableAutomatic()
          connection = 'pair'
          pairingTimeout = setTimeout(() => {
            if (connection === 'pair' && host === port) {
              detach()
              broadcast()
            }
          }, 120000)
        }
      }
      broadcast()
      return
    }
    if (connection !== 'connected' || !isRequest(msg)) return
    if ((msg.op === 'start' && !prepared()) || (msg.op === 'status' && !msg.task)) {
      await syncStandby(true)
      if (port !== host || connection !== 'connected') return
    }
    const started = performance.now()
    void driver.dispatch(msg).then((result) => {
      if (port !== host) return
      if (result.ok && pageOps.has(msg.op)) {
        pageCommands++
        lastPageMs = performance.now() - started
      }
      if (msg.op === 'status' && !msg.task && result.ok)
        Object.assign(result, {
          automatic,
          prepared: !!prepared(),
          windowVisible: !!standby() && !prepared(),
          notifications: notify,
        })
      post(port, { v: PROTOCOL, id: msg.id, result })
    })
  })
  post(port, { v: PROTOCOL, op: 'hello', profile, proof, code })
}

async function boot() {
  await Promise.all([
    chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }),
    chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }),
  ])
  const [saved, value, granted] = await Promise.all([
    chrome.storage.local.get([
      'profile',
      'proof',
      'language',
      'enabled',
      'notify',
      'automaticFor',
      'blocked',
    ]),
    chrome.storage.session.get([sessionKey, 'slot']),
    chrome.permissions.contains({ origins: [allSites] }),
  ])
  profile =
    typeof saved.profile === 'string' && /^[a-f0-9]{12}$/.test(saved.profile) ? saved.profile : random(6)
  proof =
    typeof saved.proof === 'string' && /^[a-f0-9]{64}$/.test(saved.proof) ? saved.proof : random(32)
  if (saved.language === 'zh' || saved.language === 'en') language = saved.language
  if (saved.profile !== profile || saved.proof !== proof)
    await chrome.storage.local.set({ profile, proof })
  notify = saved.notify !== false
  automatic = saved.automaticFor === profile && granted && saved.proof === proof
  if (saved.automaticFor && !automatic) await chrome.storage.local.remove('automaticFor')
  const recovered = value[sessionKey] as Task | undefined
  await sites.restore(saved.blocked, recovered?.page?.tab)
  await driver.recover(recovered)
  if (driver.task && sites.denies(new URL(driver.task.origin).hostname))
    await driver.interrupt('permission', true)
  if (!driver.task?.page) await restoreSlot(value.slot as Slot | undefined, true)
  enabled = saved.enabled === true
  if (enabled) connect()
  else broadcast()
}

let checkingSlot: Promise<void> | undefined
async function syncStandby(discover = false) {
  if (preparing || driver.task?.page || (driver.task && !standby())) return
  if (!checkingSlot) {
    const previous = standby()
    const wasReady = prepared()
    checkingSlot = restoreSlot(previous, discover)
      .catch(() => {})
      .finally(() => {
        checkingSlot = undefined
        if (standby() !== previous || prepared() !== wasReady) broadcast()
      })
  }
  await checkingSlot
}

async function configureWindow(create: boolean, selected?: Slot) {
  if (preparing || (driver.task && driver.task.phase !== 'approval')) throw Error('window')
  if (create && connection !== 'connected') throw Error('offline')
  preparing = true
  broadcast()
  try {
    await checkingSlot
    if (create) await prepareSlot(selected)
    else await releaseSlot()
  } finally {
    preparing = false
    broadcast()
  }
  // Preparation can satisfy the last requirement for an already authorized task.
  const t = driver.task
  const path = driver.requestedPath
  if (
    create &&
    automatic &&
    connection === 'connected' &&
    t &&
    path &&
    safeNavigation(t.origin + path, t.origin) &&
    !sites.denies(new URL(t.origin).hostname)
  )
    await driver.intent({ op: 'approve', task: t.id, round: t.round })
}

async function disableAutomatic() {
  automatic = false
  if (driver.task) await driver.interrupt('permission', true)
  await chrome.storage.local.remove('automaticFor')
  broadcast()
}

// Serialize edits from different settings tabs. No setting can be changed by
// the CLI, a task page or a frame embedded in another document.
let edits = Promise.resolve()
async function change(msg: Record<string, unknown>) {
  switch (msg.op) {
    case 'automatic':
      if (msg.value === true) {
        if (
          connection !== 'connected' ||
          msg.profile !== profile ||
          !(await chrome.permissions.contains({ origins: [allSites] }))
        )
          throw Error('permission')
        await chrome.storage.local.set({ automaticFor: profile })
        automatic = true
        if (!(await chrome.permissions.contains({ origins: [allSites] }))) {
          await disableAutomatic()
          throw Error('permission')
        }
        if (msg.prepare === true && !prepared() && !driver.task) await configureWindow(true)
      } else if (msg.value === false) {
        await disableAutomatic()
        await chrome.permissions.remove({ origins: [allSites] })
      }
      break
    case 'notify':
      if (typeof msg.value !== 'boolean') return
      await chrome.storage.local.set({ notify: msg.value })
      notify = msg.value
      break
    case 'add':
    case 'remove': {
      const site = hostname(msg.site)
      if (!site) throw Error('invalidSite')
      try {
        await sites.edit(site, msg.op === 'add')
      } catch (e) {
        if (driver.task) await driver.interrupt('permission', true)
        throw e
      }
      if (driver.task && sites.denies(new URL(driver.task.origin).hostname))
        await driver.interrupt('permission', true)
      break
    }
    case 'prepare':
    case 'release':
      await configureWindow(msg.op === 'prepare')
      break
    case 'disconnect':
      if (!driver.task && !preparing) {
        enabled = false
        detach()
        await chrome.storage.local.set({ enabled })
      }
      break
  }
}

// A user can reopen the local standby page after an unpacked extension update.
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  const tab = sender.tab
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
    .then(() => configureWindow(true, selected))
    .then(
      () => respond({ ok: true }),
      () => respond({ ok: false, offline: connection !== 'connected' }),
    )
  return true
})

chrome.runtime.onConnect.addListener((port) => {
  const sender = port.sender
  const popup =
    port.name === 'task-card' && !sender?.tab && sender?.url === chrome.runtime.getURL('popup.html')
  const options =
    port.name === 'settings' &&
    sender?.tab &&
    sender.frameId === 0 &&
    sender.url === chrome.runtime.getURL('options.html')
  if (sender?.id !== chrome.runtime.id || (!popup && !options)) {
    port.disconnect()
    return
  }
  let closed = false
  port.onDisconnect.addListener(() => {
    closed = true
    views.delete(port)
    preferences.delete(port)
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
        views.add(port)
        post(port, { type: 'state', value: state() })
      }
    },
    () => port.disconnect(),
  )
  port.onMessage.addListener(async (msg) => {
    await booted
    if (!msg || typeof msg !== 'object') return
    if (options && preferences.has(port)) {
      if (msg.op === 'metrics') {
        if (connection === 'connected' && metrics && performance.now() - lastSample >= 800) {
          lastSample = performance.now()
          host?.postMessage({ op: 'metrics', v: PROTOCOL })
        }
        return
      }
      edits = edits
        .then(() => change(msg))
        .catch((e) => {
          const code = e instanceof Error ? e.message : 'error'
          post(port, { type: 'error', code })
        })
        .finally(() => {
          lastSettings = ''
          broadcast()
          post(port, { type: 'saved' })
        })
      return
    }
    if (!popup || !views.has(port)) return
    if (msg.op === 'prepare') {
      try {
        await configureWindow(true)
      } catch {
        post(port, { type: 'error', code: 'window' })
      }
    } else if (msg.op === 'connect' && !host) connect(true)
    else if (['approve', 'give', 'take', 'stop'].includes(msg.op)) {
      if (msg.op === 'approve' && (preparing || !prepared()))
        return post(port, { type: 'error', code: 'window' })
      if (connection !== 'connected' && msg.op !== 'stop')
        return post(port, { type: 'error', code: 'offline' })
      const result = await driver.intent(msg)
      if (!result.ok) post(port, { type: 'error', code: result.code })
    }
  })
})

chrome.runtime.onStartup.addListener(() => {
  void booted
})
chrome.runtime.onInstalled.addListener(() => {
  void booted
})
chrome.notifications?.onClicked.addListener((id) => {
  if (driver.task && id === 'task-' + driver.task.id) void chrome.action.openPopup().catch(() => {})
})
chrome.permissions.onRemoved.addListener((removed) => {
  if (!removed.origins?.length) return
  const t = driver.task
  if (automatic) {
    // A user change to website access ends automatic grants. Broad access
    // must be explicitly enabled again, even if Chrome restores a permission.
    void disableAutomatic().catch(() => broadcast())
  } else if (t && (removed.origins.includes(allSites) || removed.origins.includes(pattern(t.origin)))) {
    void driver.interrupt('permission')
  }
})
function lost(win?: number) {
  if (win !== undefined && standby()?.win === win) void invalidateSlot(win).then(broadcast)
}
chrome.tabs.onRemoved.addListener((id) => {
  if (id === standby()?.anchor) lost(standby()?.win)
  if (id === driver.task?.page?.anchor) void driver.interrupt('moved')
  if (id === driver.task?.page?.tab) void driver.interrupt('window', true)
})
chrome.tabs.onReplaced.addListener((_newId, old) => {
  if (old === standby()?.anchor) lost(standby()?.win)
  if (old === driver.task?.page?.tab || old === driver.task?.page?.anchor) void driver.interrupt('moved')
})
chrome.tabs.onDetached.addListener((id) => {
  if (id === standby()?.anchor) lost(standby()?.win)
  if (id === driver.task?.page?.tab || id === driver.task?.page?.anchor) void driver.interrupt('moved')
})
chrome.tabs.onAttached.addListener((id, info) => {
  lost(info.newWindowId)
  const p = driver.task?.page
  if (p && (id === p.tab || p.win === info.newWindowId)) void driver.interrupt('moved')
})
chrome.tabs.onCreated.addListener((tab) => {
  if (tab.id !== standby()?.anchor) lost(tab.windowId)
  const p = driver.task?.page
  if (p && ((tab.windowId === p.win && tab.id !== p.tab) || tab.openerTabId === p.tab))
    void driver.interrupt('moved')
})
chrome.tabs.onActivated.addListener(({ windowId, tabId }) => {
  const p = driver.task?.page
  if (p && p.win === windowId && p.tab !== tabId) void driver.interrupt('moved')
})
chrome.tabs.onUpdated.addListener((id, change, tab) => {
  if (id === standby()?.anchor && (change.status === 'loading' || change.pinned || change.discarded))
    lost(tab.windowId)
  const t = driver.task
  if (id === t?.page?.anchor && (change.status === 'loading' || change.pinned || change.discarded))
    void driver.interrupt('moved')
  if (
    !t?.page ||
    id !== t.page.tab ||
    t.phase === 'human' ||
    t.phase === 'paused' ||
    t.phase === 'manual'
  )
    return
  if (change.discarded || change.frozen || change.pinned) void driver.interrupt('blocked')
  else if (change.status === 'complete' && (!tab.url || !tab.url.startsWith(t.origin + '/'))) {
    void driver.interrupt('scope')
  } else if (change.status === 'complete') driver.loaded(id)
})
// macOS can report a focus transition before the new window state settles.
// Refresh this one owned window after the event burst. No idle polling.
let boundsTimer: ReturnType<typeof setTimeout> | undefined
function scheduleCheck() {
  clearTimeout(boundsTimer)
  boundsTimer = setTimeout(() => void syncStandby(), 120)
}
chrome.windows.onFocusChanged.addListener((id) => {
  if (standby() && (id === standby()?.win || !prepared())) scheduleCheck()
  const t = driver.task
  if (t?.page?.win === id && t.phase !== 'human') void driver.interrupt('window')
})
chrome.windows.onBoundsChanged.addListener((win) => {
  if (standby() && win.id === standby()?.win) scheduleCheck()
  const t = driver.task
  if (t?.page && t.page.win === win.id && t.phase !== 'human' && win.state !== 'minimized')
    void driver.interrupt('window')
})

booted = boot()
