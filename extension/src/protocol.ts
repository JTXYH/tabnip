export const PROTOCOL = 1
export const HOST = 'com.drivemytab.host'
export const lifetime = 2 * 60 * 60 * 1000
export type Language = 'en' | 'zh'
export type Phase = 'approval' | 'running' | 'verify' | 'manual' | 'human' | 'returned' | 'paused'
export type Reason =
  | 'login'
  | 'confirm'
  | 'blocked'
  | 'site_blocked'
  | 'other'
  | 'unknown'
  | 'scope'
  | 'interrupted'
  | 'window'
  | 'moved'
  | 'permission'
  | 'offline'
  | 'expired'
  | 'loading'
export type Action = 'open' | 'click' | 'fill' | 'select' | 'scroll'
export function allowsRole(action: Action, role: string) {
  return (
    (action === 'click' && (role === 'button' || role === 'link')) ||
    (action === 'fill' && role === 'searchbox') ||
    (action === 'select' && role === 'select')
  )
}
export type Box = { x: number; y: number; w: number; h: number }
export interface Preview {
  aspect: number
  boxes: Box[]
  lines?: Box[]
  target?: Box
  action: Action | 'read'
  sequence: number
  time: number
}
export interface Slot {
  win: number
  anchor: number
  url: string
}
export interface Identity extends Slot {
  tab: number
}
export interface Task {
  id: string
  grant: string
  origin: string
  summary: string
  interact: boolean
  phase: Phase
  round: number
  until: number
  reason?: Reason
  page?: Identity
  actions: string[]
}
export interface Control {
  ref: string
  role: string
  label: string
  options?: string[]
  box?: Box
}
export interface Snapshot {
  incompleteControls?: boolean
  view: string
  text: string
  controls: Control[]
  next?: number
  truncated: boolean
  aspect: number
}
export interface Reply {
  ok: boolean
  done?: number
  at?: number
  text?: string
  controls?: string[][]
  more?: boolean
  code?: string
  task?: string
  state?: Phase | 'idle'
  ticket?: string
  round?: number
  reason?: Reason
  page?: Snapshot
  extensionVersion?: string
  kept?: boolean
}
export interface Request {
  id: string
  v: number
  op:
    | 'start'
    | 'status'
    | 'wait'
    | 'ack'
    | 'batch'
    | 'read'
    | Action
    | 'expect'
    | 'handoff'
    | 'finish'
    | 'stop'
  task?: string
  grant?: string
  args: Record<string, unknown>
}
export interface PopupState {
  automatic: boolean
  reserved?: number
  windowVisible: boolean
  path?: string
  prepared: boolean
  preparing: boolean
  connection: 'offline' | 'connecting' | 'pair' | 'connected' | 'version' | 'mismatch'
  profile?: string
  code?: string
  language: Language
  task?: Pick<Task, 'id' | 'origin' | 'summary' | 'interact' | 'phase' | 'round' | 'reason'> & {
    hasPage: boolean
  }
  preview?: Preview
  waiting: boolean
}
export interface SettingsState {
  language: Language
  connection: PopupState['connection']
  automatic: boolean
  notify: boolean
  windowVisible: boolean
  prepared: boolean
  preparing: boolean
  busy: boolean
  phase: Phase | 'idle'
  waiting: boolean
  metrics: boolean
  tabs: number
  blocked: readonly string[]
  profile: string
}
export interface Intent {
  op: 'approve' | 'take' | 'give' | 'stop'
  task: string
  round: number
}

export function random(bytes: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
}

export function lang(locale: string): Language {
  return /^zh(?:$|[-_])/i.test(locale) ? 'zh' : 'en'
}

export function validUrl(value: unknown): URL | undefined {
  if (
    typeof value !== 'string' ||
    value.length > 2048 ||
    !/^https:\/\/[^/]/i.test(value) ||
    /[\\?#\s\u0000-\u001f\u007f]/u.test(value)
  )
    return
  try {
    const url = new URL(value)
    if (
      url.username ||
      url.password ||
      url.protocol !== 'https:' ||
      !url.hostname ||
      url.hostname.endsWith('.') ||
      url.hostname.includes('*') ||
      /%0[ad]/i.test(value)
    )
      return
    return url
  } catch {
    return
  }
}

// Chrome grants HTTPS access by host. The driver additionally binds each task
// to its full origin, including any non-default port.
export const pattern = (origin: string) => 'https://' + new URL(origin).hostname + '/*'

const operations = new Set([
  'start',
  'status',
  'wait',
  'ack',
  'batch',
  'read',
  'open',
  'click',
  'fill',
  'select',
  'scroll',
  'expect',
  'handoff',
  'finish',
  'stop',
])
export function isRequest(raw: unknown): raw is Request {
  if (!raw || typeof raw !== 'object') return false
  const m = raw as Request
  if (
    m.v !== PROTOCOL ||
    typeof m.id !== 'string' ||
    !/^[a-f0-9]{24}$/.test(m.id) ||
    !operations.has(m.op) ||
    !m.args ||
    typeof m.args !== 'object' ||
    Array.isArray(m.args)
  )
    return false
  if (m.op === 'status' && m.grant === undefined && m.task === undefined) return true
  return (
    typeof m.task === 'string' &&
    /^[a-f0-9]{12}$/.test(m.task) &&
    typeof m.grant === 'string' &&
    /^[a-f0-9]{64}$/.test(m.grant)
  )
}

export function boundedText(s: unknown, size: number): s is string {
  return (
    typeof s === 'string' &&
    s.trim().length > 0 &&
    s.length <= size &&
    !/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(s)
  )
}

export function safeValue(value: unknown): value is string {
  return (
    boundedText(value, 256) &&
    !/(?:\b(?:bearer|basic)\s|[a-z0-9_-]{32,}|\b\d{6,}\b|passw(?:or)?d|(?:token|secret|api.?key)\s*[:=：]|密码|密钥|验证码)/i.test(
      value,
    )
  )
}

// An approved start may lead to a login page. A later, unattended navigation
// must stay on the approved origin and avoid sensitive or destructive paths.
export function safeNavigation(value: unknown, origin: string): boolean {
  const dest = validUrl(value)
  if (!dest || dest.origin !== origin) return false
  try {
    return !/(?:%[0-9a-f]{2}|[\u0000-\u001f\\?#]|passw(?:or)?d|token|secret|session.?id|api.?key|oauth|sign.?in|sign.?out|log.?in|log.?out|submit|delete|remove|approve|allow|grant|purchase|checkout|payment|confirm|reset|revoke|transfer|authorize|download|upload|密码|凭证|密钥|支付|购买|登录|登出|注销|退出|授权|确认|提交|删除|重置|转账|下载|上传)/iu.test(
      decodeURIComponent(dest.pathname),
    )
  } catch {
    return false
  }
}

export function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
}

export const fail = (code: string): Reply => ({ ok: false, code })
export function safeSummary(value: unknown): value is string {
  return (
    boundedText(value, 96) &&
    !/(?:[a-z]+:\/\/|www\.|@|(?:passw(?:or)?d|token|secret|key|密码|密钥|验证码)\s*[:=：]|[a-z0-9_-]{32,})/i.test(
      value,
    )
  )
}
