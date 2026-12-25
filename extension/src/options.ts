import { lang, type SettingsState } from './protocol.js'
import { allSites, hostname } from './sites.js'
import { strings } from './words.js'

const labels = {
  zh: {
    title: '设置',
    autoTitle: '自动执行任务',
    autoHint:
      '一次授权所有 HTTPS 网站。已配对的 Agent 可以在独立窗口里读取和操作网页，禁止访问的网站除外。',
    notifyHint: '登录、验证或任务暂停时提醒，不显示网址和网页内容。',
    windowTitle: '任务窗口',
    windowHint: '仅复用最小化窗口，不操作你的其他标签。',
    blockTitle: '禁止访问的网站',
    blockHint: '输入域名或网址，同时禁止其子域名。只影响 Agent 的任务。',
    add: '添加',
    remove: '移除',
    invalidSite: '请输入有效的域名，例如 example.com。',
    duplicate: '这个域名已在名单中。',
    runtimeTitle: '后台运行',
    memory: '常驻内存',
    scope: '本机通信进程 · 页面可见时每 3 秒更新',
    stateTitle: '任务状态',
    tabsTitle: '任务窗口标签',
    clientTitle: 'CLI 连接',
    waitingTitle: 'Agent 正在等待',
    commandsTitle: '本次运行的页面命令',
    latencyTitle: '上次命令耗时',
    storageTitle: '扩展本地存储',
    yes: '是',
    no: '否',
    empty: '空闲',
    ready: '待命中',
    anchor: '含待命页',
    noConnection: '请先在工具栏中连接并配对 DriveMyTab。',
    noMetrics: '本机程序未提供性能数据，请更新后重新连接。',
    permission: '未获得全部 HTTPS 网站的访问权限，自动执行未开启。',
    active: '关掉自动执行会停止当前任务并保留页面。',
    first: '启用时会准备一个最小化窗口。',
    close: '关闭窗口',
    prepare: '准备窗口',
    gap: '未连接，暂无本机进程数据。',
    refresh: '扩展已更新或断开，请刷新此页。',
  },
  en: {
    title: 'Settings',
    autoTitle: 'Run tasks automatically',
    autoHint:
      'Grant access to all HTTPS sites once. Your paired agent can read and interact with pages in its own window, except on blocked sites.',
    notifyHint: 'Get a private reminder for sign-in, verification or a paused task.',
    windowTitle: 'Task window',
    windowHint: 'Only the minimized task window is used. Your other tabs stay separate.',
    blockTitle: 'Blocked sites',
    blockHint: 'Enter a domain or URL. Subdomains are included. Only agent tasks are affected.',
    add: 'Add',
    remove: 'Remove',
    invalidSite: 'Enter a valid domain such as example.com.',
    duplicate: 'This domain is already listed.',
    runtimeTitle: 'Background activity',
    memory: 'Resident memory',
    scope: 'Local host process only. Refreshes every 3 seconds while this page is visible.',
    stateTitle: 'Task status',
    tabsTitle: 'Task window tabs',
    clientTitle: 'CLI connections',
    waitingTitle: 'Agent waiting',
    commandsTitle: 'Page commands',
    latencyTitle: 'Last command',
    storageTitle: 'Extension storage',
    yes: 'Yes',
    no: 'No',
    empty: 'Idle',
    ready: 'Ready',
    anchor: 'incl. standby',
    noConnection: 'Connect and pair DriveMyTab in the toolbar first.',
    noMetrics: 'Update the local host and reconnect to see resource usage.',
    permission: 'Access to all HTTPS sites was not granted. Automatic tasks remain off.',
    active: 'Turning this off stops your current task and keeps the page.',
    first: 'Enabling this prepares a minimized window.',
    close: 'Close window',
    prepare: 'Prepare window',
    gap: 'Connect the host to see resource usage.',
    refresh: 'The extension updated or disconnected. Reload this page.',
  },
}
const port = chrome.runtime.connect({ name: 'settings' })
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const auto = el<HTMLInputElement>('automatic')
const notify = el<HTMLInputElement>('notify')
const site = el<HTMLInputElement>('site')
const error = el('error')
const feedback = el('feedback')
let current: SettingsState | undefined
let language = lang(chrome.i18n.getUILanguage())
let words = labels[language]
let pending = ''
let prior: { cpuUs: number; elapsedMs: number } | undefined
let timer: ReturnType<typeof setTimeout> | undefined
let closed = false
let selected = false
const visible = () => selected && !closed && !document.hidden

function busyControls() {
  if (!current) return
  const busy = !!pending || closed
  auto.disabled = busy || (!current.automatic && current.connection !== 'connected')
  notify.disabled = busy
  el<HTMLButtonElement>('window').disabled =
    busy ||
    current.busy ||
    current.preparing ||
    (!current.prepared && current.connection !== 'connected')
  el<HTMLButtonElement>('disconnect').disabled = busy || current.busy || current.preparing
  el<HTMLButtonElement>('add').disabled = busy
  site.disabled = busy
  for (const b of el('blocked').querySelectorAll('button')) b.disabled = busy
}

function send(op: string, args: Record<string, unknown> = {}) {
  if (closed) return
  pending = op
  busyControls()
  port.postMessage({ op, ...args })
}
function blockList(domains: readonly string[]) {
  const list = el('blocked')
  list.replaceChildren()
  for (const domain of domains) {
    const item = document.createElement('li')
    const text = document.createElement('bdi')
    text.textContent = domain
    const remove = document.createElement('button')
    remove.className = 'quiet'
    remove.textContent = words.remove
    remove.setAttribute('aria-label', words.remove + ' ' + domain)
    remove.addEventListener('click', (e) => {
      if (!e.isTrusted || pending) return
      feedback.textContent = error.textContent = ''
      send('remove', { site: domain })
    })
    item.append(text, remove)
    list.append(item)
  }
}

function value(id: string, number: string, unit = '') {
  const dest = el(id)
  dest.textContent = number
  if (unit) {
    const suffix = document.createElement('span')
    suffix.textContent = unit
    dest.append(suffix)
  }
}

function sample() {
  clearTimeout(timer)
  if (!visible() || current?.connection !== 'connected' || !current.metrics) {
    prior = undefined
    for (const id of ['cpu', 'rss', 'clients', 'commands', 'latency']) value(id, '—')
    return
  }
  port.postMessage({ op: 'metrics' })
  timer = setTimeout(sample, 3000)
}

// Only request the size of the extension's own persistent settings. No
// history, permission inventory or stored values are needed to show it.
async function storageSize() {
  if (!visible()) return
  const bytes = await chrome.storage.local.getBytesInUse(null).catch(() => undefined)
  if (bytes !== undefined && visible()) value('storage', (bytes / 1024).toFixed(1), 'KiB')
}

function render(s: SettingsState) {
  const previous = current
  current = s
  language = s.language
  words = labels[language]
  const w = strings(language)
  const online = s.connection === 'connected'
  if (previous?.language !== language) {
    document.documentElement.lang = language
    el('pageTitle').textContent = words.title + ' · DriveMyTab'
    for (const key of [
      'title',
      'autoTitle',
      'notifyHint',
      'windowTitle',
      'windowHint',
      'blockTitle',
      'blockHint',
      'add',
      'runtimeTitle',
      'memory',
      'stateTitle',
      'tabsTitle',
      'clientTitle',
      'waitingTitle',
      'commandsTitle',
      'latencyTitle',
      'storageTitle',
    ] as const)
      el(key).textContent = words[key]
    el('notifyTitle').textContent = w.notifications
    el('version').textContent = 'v' + chrome.runtime.getManifest().version
    el('disconnect').textContent = w.disconnect
  }
  if (previous?.language !== language || previous?.blocked.join(',') !== s.blocked.join(','))
    blockList(s.blocked)
  el('connection').textContent = w[s.connection]
  el('connection').dataset.live = String(online)
  el('autoHint').textContent =
    words.autoHint +
    ' ' +
    (!online
      ? words.noConnection
      : s.automatic && s.busy
        ? words.active
        : !s.automatic && !s.prepared && !s.busy
          ? words.first
          : '')
  el('profile').textContent = w.profile + ' · ' + s.profile
  el('disconnect').hidden = s.connection === 'offline'
  el('scope').textContent = online ? (s.metrics ? words.scope : words.noMetrics) : words.gap
  el('windowHint').textContent = s.windowVisible ? w.minimizeHint : words.windowHint
  el('window').textContent = s.preparing
    ? w.preparing
    : s.prepared
      ? words.close
      : s.windowVisible
        ? w.minimize
        : words.prepare
  el('window').hidden = s.busy
  el('state').textContent =
    s.phase === 'idle'
      ? s.prepared
        ? words.ready
        : s.windowVisible
          ? w.restored
          : words.empty
      : w[s.phase]
  el('tabs').textContent = s.tabs + (s.tabs ? ' · ' + words.anchor : '')
  el('waiting').textContent = s.waiting ? words.yes : words.no
  if (pending !== 'automatic') auto.checked = s.automatic
  if (pending !== 'notify') notify.checked = s.notify
  busyControls()
  document.querySelector('main')!.hidden = false
  if (
    previous?.connection !== s.connection ||
    previous.automatic !== s.automatic ||
    previous.notify !== s.notify ||
    previous.blocked.join(',') !== s.blocked.join(',')
  )
    void storageSize()
  if (previous?.connection !== s.connection || previous?.metrics !== s.metrics) sample()
}

auto.addEventListener('change', async (e) => {
  if (!e.isTrusted || pending || !current) return
  const enabled = auto.checked
  error.textContent = ''
  pending = 'automatic'
  busyControls()
  try {
    if (enabled && !(await chrome.permissions.request({ origins: [allSites] })))
      throw Error('permission')
    send('automatic', {
      value: enabled,
      profile: current.profile,
      prepare: enabled && !current.prepared && !current.busy,
    })
  } catch {
    pending = ''
    error.textContent = words.permission
    auto.checked = current.automatic
    busyControls()
  }
})
notify.addEventListener('change', (e) => {
  if (!e.isTrusted || pending) return
  error.textContent = ''
  send('notify', { value: notify.checked })
})
el('addSite').addEventListener('submit', (e) => {
  e.preventDefault()
  if (!e.isTrusted || pending || !current) return
  error.textContent = ''
  const domain = hostname(site.value)
  if (!domain || current.blocked.includes(domain)) {
    feedback.textContent = domain ? words.duplicate : words.invalidSite
    site.focus()
    return
  }
  feedback.textContent = ''
  send('add', { site: domain })
})
site.addEventListener('input', () => {
  feedback.textContent = ''
})
el('window').addEventListener('click', (e) => {
  if (!e.isTrusted || pending || !current) return
  error.textContent = ''
  send(current.prepared ? 'release' : 'prepare')
})
el('disconnect').addEventListener('click', (e) => {
  if (!e.isTrusted || pending) return
  error.textContent = ''
  send('disconnect')
})
port.onMessage.addListener((msg) => {
  if (msg.type === 'settings') render(msg.value)
  else if (msg.type === 'saved' && current) {
    const added = pending === 'add' && !error.textContent
    pending = ''
    auto.checked = current.automatic
    notify.checked = current.notify
    busyControls()
    if (added) {
      site.value = ''
      site.focus()
    }
  } else if (msg.type === 'error') {
    const w = strings(language)
    error.textContent =
      msg.code === 'permission' ? words.permission : msg.code === 'window' ? w.window : w.error
  } else if (msg.type === 'metrics' && visible() && current?.connection === 'connected') {
    const { rss, cpuUs, elapsedMs, clients } = msg
    if (Number.isSafeInteger(clients)) value('clients', String(clients))
    if (Number.isSafeInteger(msg.pageCommands)) value('commands', String(msg.pageCommands))
    if (Number.isFinite(msg.lastPageMs)) value('latency', msg.lastPageMs.toFixed(1), 'ms')
    else value('latency', '—')
    if (!Number.isSafeInteger(cpuUs) || !Number.isSafeInteger(elapsedMs) || !Number.isSafeInteger(rss)) {
      prior = undefined
      value('cpu', '—')
      value('rss', '—')
      return
    }
    value('rss', (rss / 1048576).toFixed(1), 'MiB')
    if (prior && elapsedMs > prior.elapsedMs && cpuUs >= prior.cpuUs) {
      const load = (cpuUs - prior.cpuUs) / ((elapsedMs - prior.elapsedMs) * 10)
      value('cpu', load > 0 && load < 0.1 ? '<0.1' : load.toFixed(1), '%')
    }
    prior = { cpuUs, elapsedMs }
  }
})
port.onDisconnect.addListener(() => {
  closed = true
  sample()
  busyControls()
  el('connection').textContent = strings(language).offline
  el('connection').dataset.live = 'false'
  document.querySelector('main')!.hidden = false
  error.textContent = words.refresh
})
function visibilityChanged() {
  sample()
  void storageSize()
}
document.addEventListener('visibilitychange', visibilityChanged)
// In some Chrome configurations background tabs report "visible". Check
// only this settings tab's active state, without reading any other page.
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
