import { ActivityList } from './activity-list.js'
import { Metrics } from './metrics.js'
import { Preferences } from './preferences.js'
import { click, confirmAction, el, explain, localize, notice, tr } from './options-ui.js'
import type { SettingsState } from './protocol.js'

// Always connect from the canonical options URL, including when opened by the gear.
function settingsRequested() {
  if (document.location.hash !== '#settings') return false
  document.defaultView!.history.replaceState(null, '', chrome.runtime.getURL('options.html'))
  return true
}
let openPreferences = settingsRequested()
const port = chrome.runtime.connect({ name: 'settings' })
let current: SettingsState | undefined
let selected = false
let observing = false
let closed = false
let pending = false
let errorTimer: ReturnType<typeof setTimeout> | undefined

function error(code?: string) {
  clearTimeout(errorTimer)
  notice('error', code ? explain(code) : '')
  if (code) errorTimer = setTimeout(() => notice('error'), 5500)
}
function send(msg: Record<string, unknown>) {
  if (closed) return
  error()
  port.postMessage(msg)
}

const list = new ActivityList(send)
const metrics = new Metrics(() => port.postMessage({ op: 'metrics' }))
const preferences = new Preferences((message) =>
  message.op === 'sites' ? send(message) : edit(message),
)
function edit(msg: Record<string, unknown>) {
  if (closed || pending || !current) return
  pending = true
  render(current)
  send(msg)
}
function render(value: SettingsState) {
  if (current?.language !== value.language) localize(value.language)
  current = value
  list.settings(value, pending || closed)
  preferences.update(value, pending, closed)
  metrics.update(value, observing && !closed)
  document.querySelector('main')!.hidden = false
}

function visibilityChanged() {
  const visible = selected && !document.hidden && !closed
  if (!current || visible === observing) return
  observing = visible
  if (!visible) preferences.cancelLoad()
  port.postMessage({ op: 'observe', visible, expanded: list.expanded })
  metrics.update(current, observing)
  if (visible && openPreferences) {
    openPreferences = false
    preferences.show()
  }
}

document.defaultView!.addEventListener('hashchange', () => {
  if (!settingsRequested()) return
  if (observing) preferences.show()
  else openPreferences = true
})

let sizeRequest = 0
async function storageSize() {
  if (!observing || closed) return
  const request = ++sizeRequest
  const bytes = await chrome.storage.local.getBytesInUse(null).catch(() => undefined)
  if (request !== sizeRequest || !observing || closed) return
  el('storage').textContent = bytes === undefined ? '—' : (bytes / 1024).toFixed(1) + ' KiB'
}

click('window', () => {
  if (current && !current.busy)
    edit({ op: current.prepared && !current.windowVisible ? 'release' : 'prepare' })
})
click('switchView', () => {
  const show = document.body.classList.toggle('showStats')
  el('switchView').setAttribute('aria-expanded', String(show))
})
port.onMessage.addListener((msg) => {
  if (closed) return
  switch (msg.type) {
    case 'settings': {
      const resized = current && current.revision !== msg.value.revision
      render(msg.value)
      visibilityChanged()
      if (resized) void storageSize()
      break
    }
    case 'live':
      if (observing) list.tasks(msg.rows)
      break
    case 'history':
      if (observing) {
        list.archive(msg.rows, msg.problem)
        preferences.counter(msg.rows.length)
        void storageSize()
      }
      break
    case 'details':
      list.details(msg.key, msg.steps)
      break
    case 'sites':
      preferences.open(msg.blocked, msg.revision, msg.active)
      break
    case 'metrics':
      if (observing) metrics.receive(msg)
      break
    case 'controlled':
      list.controlled()
      if (msg.code) error(msg.code)
      break
    case 'windowRecovery':
      pending = false
      if (current) render(current)
      if (observing && !current?.busy)
        confirmAction(
          tr('重新准备任务窗口？', 'Prepare a new task window?'),
          tr(
            '原窗口已没有待命页。Tabnip 会保留原窗口和所有标签，在后台新建一个空的任务窗口。',
            'The original standby page is missing. Tabnip will leave that window and all its tabs untouched and prepare a new empty window in the background.',
          ),
          tr('重新准备', 'Prepare new window'),
          () => edit({ op: 'recoverWindow', token: msg.token }),
        )
      break
    case 'disconnectPlan':
      pending = false
      if (current) render(current)
      preferences.confirmDisconnect(msg)
      break
    case 'saved':
      pending = false
      if (!preferences.saved(msg.code) && msg.code) error(msg.code)
      if (current) render(current)
      break
  }
})

port.onDisconnect.addListener(() => {
  closed = true
  observing = false
  pending = false
  clearTimeout(errorTimer)
  if (current) {
    render({
      ...current,
      connection: 'offline',
      busy: false,
      prepared: false,
      windowVisible: false,
      tabs: 0,
      anchor: false,
    })
    list.tasks([])
  }
  notice(
    'error',
    tr('扩展已更新或断开，请刷新此页。', 'The extension updated or disconnected. Reload this page.'),
  )
})

document.addEventListener('visibilitychange', visibilityChanged)
// Some Chrome versions keep background documents visible. Track this
// options tab only, without querying the user's other tabs.
void chrome.tabs.getCurrent().then((tab) => {
  if (!tab || closed) return
  selected = tab.active
  visibilityChanged()
  chrome.tabs.onActivated.addListener(({ windowId, tabId }) => {
    if (tabId === tab.id) tab.windowId = windowId
    if (windowId !== tab.windowId || selected === (tabId === tab.id)) return
    selected = tabId === tab.id
    visibilityChanged()
  })
})
