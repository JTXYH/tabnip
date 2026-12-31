import { lang, type Language, type Step } from './protocol.js'
import { strings } from './words.js'

export const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
export const button = (id: string) => el<HTMLButtonElement>(id)
export const input = (id: string) => el<HTMLInputElement>(id)
export const select = (id: string) => el<HTMLSelectElement>(id)
export function node<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', value = '') {
  const element = document.createElement(tag)
  if (cls) element.className = cls
  if (value) element.textContent = value
  return element
}
export function put(id: string, value: string) {
  const target = el(id)
  if (target.textContent !== value) target.textContent = value
}
export function label(id: string, value: string) {
  el(id).setAttribute('aria-label', value)
  el(id).title = value
}
export function pressed(id: string, active: boolean) {
  const item = el(id)
  if (item.getAttribute('aria-pressed') !== String(active))
    item.setAttribute('aria-pressed', String(active))
}
export function click(target: HTMLElement | string, run: () => void) {
  const element = typeof target === 'string' ? el(target) : target
  element.addEventListener('click', (event) => {
    if (event.isTrusted && element.isConnected) run()
  })
}
export function notice(id: string, message = '') {
  put(id, message)
  el(id).hidden = !message
}

export let language = lang(chrome.i18n.getUILanguage())
export let words = strings(language)
export const tr = (zh: string, en: string) => (language === 'zh' ? zh : en)
export const daysText = (days: number) => tr(days + ' 天', days + (days === 1 ? ' day' : ' days'))

const labels: Record<string, [string, string]> = {
  settings: ['设置', 'Settings'],
  current: ['当前任务', 'Active tasks'],
  history: ['操作历史', 'Activity history'],
  host: ['本机通信进程', 'Local host process'],
  scope: ['不含 Chrome 网页和扩展后台', 'Excludes Chrome tabs and extension workers'],
  memory: ['常驻内存', 'Resident memory'],
  cpu: ['CPU · 单核', 'CPU · one core'],
  minute: ['1 分钟前', '1 min ago'],
  half: ['30 秒前', '30s ago'],
  now: ['现在', 'Now'],
  session: ['本次连接', 'This connection'],
  tabs: ['任务标签页', 'Task tabs'],
  commands: ['页面命令', 'Page commands'],
  latency: ['上次命令耗时', 'Last command'],
  clients: ['CLI 连接', 'CLI connections'],
  storage: ['扩展本地存储', 'Extension storage'],
  common: ['常用设置', 'General'],
  advanced: ['高级设置', 'Advanced'],
  taskLimits: ['任务与等待', 'Tasks and timeouts'],
  activityLimits: ['历史与性能', 'History and performance'],
  defaults: ['恢复本页默认值', 'Reset this tab'],
  durationTask: ['任务有效期', 'Task duration'],
  durationCustom: ['自定义时长（分钟）', 'Custom duration (minutes)'],
  includeCurrent: [
    '同时应用到当前任务，从各自开始时计算',
    'Apply to active tasks, counting from each start time',
  ],
  blocked: ['禁止访问的网站', 'Blocked sites'],
  duration: ['记录保留时长', 'Keep activity for'],
  customDays: ['自定义天数', 'Custom days'],
  privacy: [
    '仅在本机保存任务名、助手、域名、动作和时间。',
    'Task names, agents, domains, actions and times stay on this Mac.',
  ],
  automation: ['任务与通知', 'Tasks and notifications'],
  auto: ['自动执行任务', 'Run tasks automatically'],
  autoHint: [
    '已配对的 Agent 可读取和操作所选范围内未被禁止的网站。',
    'Allow your paired agent to read and interact with unblocked sites in the selected scope.',
  ],
  autoScope: ['自动执行范围', 'Automatic access'],
  https: ['仅 HTTPS', 'HTTPS only'],
  http: ['仅 HTTP', 'HTTP only'],
  insecure: ['HTTP 传输不加密，请勿输入敏感信息。', 'HTTP is unencrypted. Avoid sensitive data.'],
  notify: ['需要我时提醒', 'Notify me when needed'],
  minimizeOnReturn: ['交还后最小化窗口', 'Minimize the window on return'],
  minimizeOnReturnHint: [
    '保存后从下次交还生效，包括正在接管的任务。',
    'Applies the next time you return control, including for a task you already control.',
  ],
  autoCloseWindow: ['任务完成后自动关闭窗口', 'Close the window after tasks finish'],
  autoCloseHint: [
    '最后一个任务完成后关闭空窗口。下次有任务时自动打开。',
    'Close the empty window after the last task finishes. The next task opens a new one.',
  ],
  notifyHint: [
    '登录、验证或任务暂停时通知我。',
    'Get alerts for sign-in, verification or paused tasks.',
  ],
  add: ['＋ 添加网站', '+ Add site'],
  insert: ['加入名单', 'Add to list'],
  blockHint: ['包含子域名 · 仅限制 Agent', 'Subdomains included · Agent only'],
  undo: ['撤销', 'Undo'],
  cancel: ['取消', 'Cancel'],
  save: ['保存设置', 'Save settings'],
}
export function stepText(step: Step) {
  switch (step) {
    case 'pause':
      return tr('任务暂停', 'Task paused')
    case 'take':
      return tr('人工接管', 'Manual takeover')
    case 'give':
      return tr('交还给 Agent', 'Returned to agent')
    case 'resume':
      return tr('Agent 已继续', 'Agent resumed')
    case 'expect':
      return tr('已核对结果', 'Verified result')
    default:
      return words.latest[step]
  }
}

export function localize(value: Language) {
  language = value
  words = strings(language)
  document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en'
  put('pageTitle', 'Tabnip · ' + tr('任务与设置', 'Tasks and settings'))
  for (const tag of document.querySelectorAll<HTMLElement>('[data-text]')) {
    const pair = labels[tag.dataset.text!]
    if (pair) tag.textContent = tr(...pair)
  }
  put('version', 'v' + chrome.runtime.getManifest().version)
  label('list', tr('任务与操作历史', 'Tasks and history'))
  label('settings', words.preferences)
  label('close', tr('关闭设置', 'Close settings'))
  label('switchView', tr('切换任务和性能视图', 'Switch between tasks and performance'))
  label('range', tr('历史时间范围', 'History period'))
  for (const [id, hint] of [
    ['site', tr('搜索域名或粘贴网址', 'Search domains or paste a URL')],
    ['query', tr('搜索当前任务', 'Search active tasks')],
    ['historyQuery', tr('搜索操作历史', 'Search history')],
    ['domains', tr('每行一个域名或网址', 'One domain or URL per line')],
  ] as const) {
    input(id).placeholder = hint
    label(id, hint)
  }
  put('disconnect', words.disconnect)
}

export function explain(code?: string) {
  switch (code) {
    case 'permission':
      return tr('未获得所需的网站访问权限，请检查 Chrome 权限。', 'Check site access in Chrome.')
    case 'window':
      return words.window
    case 'scope':
      return words.scope
    case 'review':
      return tr('请在工具栏打开 Tabnip 审核任务。', 'Open Tabnip in the toolbar to review this request.')
    case 'conflict':
      return tr(
        '设置已在其他页面更改，请关闭后重新打开。',
        'Settings changed elsewhere. Close this dialog and reopen it.',
      )
    case 'stale':
      return tr('任务状态已变化，请重新选择。', 'Task changed. Select it again.')
    case 'closeFailed':
      return tr(
        '连接已断开，部分窗口未能关闭，请在 Chrome 中检查。',
        'Disconnected. Check Chrome for any windows that stayed open.',
      )
    case 'offline':
      return words.offline
    default:
      return words.error
  }
}

// Native modal focus trapping. Closing or Escape never commits anything.
export function confirmAction(
  title: string,
  description: string,
  action: string,
  run: () => void,
  closeLabel = '',
) {
  const box = el<HTMLDialogElement>('confirmation')
  if (box.open) return
  put('question', title)
  put('consequences', description)
  put('continue', action)
  el('closeChoice').hidden = !closeLabel
  put('closeLabel', closeLabel)
  input('closeWindows').checked = !!closeLabel
  box.showModal()
  button('reject').onclick = () => box.close()
  button('continue').onclick = (event) => {
    if (!event.isTrusted || !box.open) return
    box.close()
    run()
  }
}
