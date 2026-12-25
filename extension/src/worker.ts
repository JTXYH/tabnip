import { browser, invalidateSlot, prepareSlot, prepared, releaseSlot, restoreSlot } from './browser.js'
import { Driver } from './driver.js'
import {
  HOST,
  PROTOCOL,
  isRequest,
  lang,
  pattern,
  random,
  type PopupState,
  type Slot,
  type Task,
} from './protocol.js'
import { strings } from './words.js'

const views = new Set<chrome.runtime.Port>()
const sessionKey = 'active'
const manifest = chrome.runtime.getManifest()
const driver = new Driver(
  browser,
  {
    async save(task) {
      if (task) await chrome.storage.session.set({ [sessionKey]: task })
      else await chrome.storage.session.remove(sessionKey)
    },
    changed: broadcast,
    notify(kind) {
      if (!notify || !driver.task) return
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
let notify = false,
  enabled = false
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
    language,
    profile,
    code: connection === 'pair' ? code : undefined,
    notify,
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
  }
}

function broadcast() {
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
    (!t || t.id !== notificationTask || !['manual', 'approval', 'paused'].includes(t.phase))
  ) {
    if (notify) void chrome.notifications.clear('task-' + notificationTask).catch(() => {})
    notificationTask = ''
  }
  if (t && ['manual', 'approval', 'paused'].includes(t.phase)) notificationTask = t.id
}

function detach() {
  clearTimeout(pairingTimeout)
  clearTimeout(reconnect)
  host?.disconnect()
  host = undefined
  connection = 'offline'
  code = undefined
}

function connect(user = false) {
  if (host || connection === 'connecting') return
  clearTimeout(reconnect)
  if (user) retries = 0
  connection = 'connecting'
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
  port.onMessage.addListener((msg: unknown) => {
    if (host !== port || !msg || typeof msg !== 'object') return
    if ('event' in msg) {
      const event = msg as Record<string, unknown>
      if (event.v === PROTOCOL && event.event === 'cancel_wait' && typeof event.id === 'string') {
        void driver.cancelWait(event.id)
        return
      }
      if (event.event === 'blocked' || event.v !== PROTOCOL) {
        connection = event.code === 'pair_mismatch' ? 'mismatch' : 'version'
      } else if (event.event === 'ready' || event.event === 'paired') {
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
    void driver.dispatch(msg).then((result) => {
      if (port === host) post(port, { v: PROTOCOL, id: msg.id, result })
    })
  })
  post(port, { v: PROTOCOL, op: 'hello', profile, proof, code })
}

async function boot() {
  await Promise.all([
    chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }),
    chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }),
  ])
  const [saved, value, notifications] = await Promise.all([
    chrome.storage.local.get(['profile', 'proof', 'language', 'enabled']),
    chrome.storage.session.get([sessionKey, 'slot']),
    chrome.permissions.contains({ permissions: ['notifications'] }),
  ])
  profile =
    typeof saved.profile === 'string' && /^[a-f0-9]{12}$/.test(saved.profile) ? saved.profile : random(6)
  proof =
    typeof saved.proof === 'string' && /^[a-f0-9]{64}$/.test(saved.proof) ? saved.proof : random(32)
  if (saved.language === 'zh' || saved.language === 'en') language = saved.language
  if (saved.profile !== profile || saved.proof !== proof)
    await chrome.storage.local.set({ profile, proof })
  notify = notifications
  await driver.recover(value[sessionKey] as Task | undefined)
  if (!driver.task?.page) await restoreSlot(value.slot as Slot | undefined)
  enabled = saved.enabled === true
  if (enabled) connect()
  else broadcast()
}

// Only our packaged popup can change ownership. Content scripts have no
// message handlers or externally_connectable entry points.
chrome.runtime.onConnect.addListener((port) => {
  if (
    port.name !== 'task-card' ||
    port.sender?.id !== chrome.runtime.id ||
    port.sender.url !== chrome.runtime.getURL('popup.html') ||
    port.sender.tab
  ) {
    port.disconnect()
    return
  }
  let closed = false
  port.onDisconnect.addListener(() => {
    closed = true
    views.delete(port)
  })
  void booted.then(
    () => {
      if (closed) return
      views.add(port)
      post(port, { type: 'state', value: state() })
    },
    () => port.disconnect(),
  )
  port.onMessage.addListener(async (msg) => {
    await booted
    if (!views.has(port) || !msg || typeof msg !== 'object') return
    if (msg.op === 'prepare' || msg.op === 'release') {
      if (preparing || (driver.task && driver.task.phase !== 'approval')) return
      if (msg.op === 'prepare' && connection !== 'connected') return
      preparing = true
      broadcast()
      let failed = false
      try {
        if (msg.op === 'prepare') await prepareSlot()
        else await releaseSlot()
      } catch {
        failed = true
      } finally {
        preparing = false
        broadcast()
      }
      if (failed) post(port, { type: 'error', code: 'window' })
    } else if (msg.op === 'connect' && !host) connect(true)
    else if (msg.op === 'disconnect' && !driver.task) {
      enabled = false
      detach()
      await chrome.storage.local.set({ enabled })
      broadcast()
    } else if (msg.op === 'permissions') {
      notify = await chrome.permissions.contains({ permissions: ['notifications'] })
      broadcast()
    } else if (['approve', 'give', 'take', 'stop'].includes(msg.op)) {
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
  if (removed.permissions?.includes('notifications')) {
    notify = false
    broadcast()
  }
  const t = driver.task
  if (t && removed.origins?.includes(pattern(t.origin))) void driver.interrupt('permission')
})
function lost(win?: number) {
  if (win !== undefined && prepared()?.win === win) void invalidateSlot(win).then(broadcast)
}
chrome.tabs.onRemoved.addListener((id) => {
  if (id === prepared()?.anchor) lost(prepared()?.win)
  if (id === driver.task?.page?.anchor) void driver.interrupt('moved')
  if (id === driver.task?.page?.tab) void driver.interrupt('window', true)
})
chrome.tabs.onReplaced.addListener((_newId, old) => {
  if (old === prepared()?.anchor) lost(prepared()?.win)
  if (old === driver.task?.page?.tab || old === driver.task?.page?.anchor) void driver.interrupt('moved')
})
chrome.tabs.onDetached.addListener((id) => {
  if (id === prepared()?.anchor) lost(prepared()?.win)
  if (id === driver.task?.page?.tab || id === driver.task?.page?.anchor) void driver.interrupt('moved')
})
chrome.tabs.onAttached.addListener((id, info) => {
  lost(info.newWindowId)
  const p = driver.task?.page
  if (p && (id === p.tab || p.win === info.newWindowId)) void driver.interrupt('moved')
})
chrome.tabs.onCreated.addListener((tab) => {
  if (tab.id !== prepared()?.anchor) lost(tab.windowId)
  const p = driver.task?.page
  if (p && ((tab.windowId === p.win && tab.id !== p.tab) || tab.openerTabId === p.tab))
    void driver.interrupt('moved')
})
chrome.tabs.onActivated.addListener(({ windowId, tabId }) => {
  const p = driver.task?.page
  if (p && p.win === windowId && p.tab !== tabId) void driver.interrupt('moved')
})
chrome.tabs.onUpdated.addListener((id, change, tab) => {
  if (id === prepared()?.anchor && (change.status === 'loading' || change.pinned || change.discarded))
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
chrome.windows.onFocusChanged.addListener((id) => {
  lost(id)
  const t = driver.task
  if (t?.page?.win === id && t.phase !== 'human') void driver.interrupt('window')
})
chrome.windows.onBoundsChanged.addListener((win) => {
  if (win.state !== 'minimized') lost(win.id)
  const t = driver.task
  if (t?.page && t.page.win === win.id && t.phase !== 'human' && win.state !== 'minimized')
    void driver.interrupt('window')
})

booted = boot()
