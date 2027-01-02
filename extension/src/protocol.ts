import type { Motion } from './motion.js'
import type { Limits } from './limits.js'
import { webProtocol, type SiteScope } from './web.js'
export const PROTOCOL = 1
export const HOST = 'com.tabnip.host'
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
  | 'page_unavailable'
export type Action = 'open' | 'click' | 'hover' | 'enter' | 'fill' | 'select' | 'scroll'
export type ScrollResult =
  'page' | 'region' | 'frame' | 'top' | 'bottom' | 'none' | 'ambiguous' | 'unavailable'
export function scrolled(result: ScrollResult) {
  return result === 'page' || result === 'region' || result === 'frame'
}
export type BatchProgress = { step: number; total: number; op: Action | 'read' | 'expect' }
type ExpectedControl = { control: string; role?: string }
export type Evidence =
  | { account: string }
  | { saved: string; fields: Array<{ control: string; value: string | boolean }> }
  | { submitted: string }
  | { uploaded: string }
export type Expectation = string | ExpectedControl | Evidence
export function evidence(value: unknown): value is Evidence {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj)
  if (keys.length === 1 && ['account', 'submitted', 'uploaded'].includes(keys[0]!))
    return boundedText(obj[keys[0]!], 128)
  if (
    keys.length !== 2 ||
    !boundedText(obj.saved, 128) ||
    !Array.isArray(obj.fields) ||
    !obj.fields.length
  )
    return false
  const seen = new Set<string>()
  for (const item of obj.fields) {
    if (
      !item ||
      typeof item !== 'object' ||
      Array.isArray(item) ||
      Object.keys(item).length !== 2 ||
      !boundedText(item.control, 96) ||
      seen.has(item.control) ||
      !(typeof item.value === 'boolean' || (typeof item.value === 'string' && item.value.length <= 4096))
    )
      return false
    seen.add(item.control)
  }
  return true
}
export function evidenceKind(value: Evidence) {
  if ('account' in value) return 'account'
  if ('saved' in value) return 'saved'
  return 'submitted' in value ? 'submitted' : 'uploaded'
}
export type OperationPhase =
  | 'loading'
  | 'dispatched'
  | 'ready'
  | 'committed'
  | 'transferring'
  | 'selected'
  | 'attached'
  | 'uploaded'
  | 'submitted'
  | 'saved'
  | 'failed'
  | 'timeout'
  | 'cancelled'
  | 'unknown'
export type Operation = BatchProgress['op'] | 'upload' | 'receipt'
// Effects are narrow UI facts, never evidence of a save, upload or submission.
export type UIEffect =
  | 'navigated'
  | 'expanded'
  | 'collapsed'
  | 'pressed'
  | 'released'
  | 'tab_selected'
  | 'panel_shown'
  | 'panel_hidden'
export interface MouseInput {
  effect?: UIEffect
  inputMode?: 'dom' | 'cdp'
  fallback?: true
  // Last attempted event for an incomplete CDP gesture. Delivery is unknown.
  pointerPhase?: 'move' | 'press' | 'release'
}
export interface OperationStep extends MouseInput {
  op: Operation
  phase: OperationPhase
}
export interface Checkpoint extends OperationStep {
  done: number
  at?: number
  dispatched?: number[]
}
const controlRoles = new Set([
  'button',
  'link',
  'textbox',
  'searchbox',
  'select',
  'checkbox',
  'radio',
  'file',
  'terminal',
])

export function isExpectation(value: unknown): value is Expectation {
  if (typeof value === 'string') return boundedText(value, 128)
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  if (evidence(value)) return true
  const { control, role } = value as Record<string, unknown>
  return (
    Object.keys(value).every((key) => key === 'control' || key === 'role') &&
    boundedText(control, 96) &&
    (role === undefined || (typeof role === 'string' && controlRoles.has(role)))
  )
}

// Closed vocabulary: event payloads must never contain control labels, values or URLs.
export type Step =
  | Exclude<Action, 'scroll'>
  | 'upload'
  | 'up'
  | 'down'
  | 'read'
  | 'expect'
  | 'pause'
  | 'take'
  | 'give'
  | 'resume'
export type RecordedStep = [time: number, kind: Step]
// Start of a consecutive run, never a timestamp or page-provided text.
export type CardRun = [first: number, kind: Step]
export interface TaskLabel {
  name?: string
  agent?: string
  domain: string
}
export interface ArchiveRow extends TaskLabel {
  unresolved?: 'upload' | 'submission'
  key: string
  ended: number
  count: number
  last: Step
}
export interface LiveRow extends TaskLabel {
  id: string
  round: number
  phase: Phase
  reason?: Reason
  hasPage: boolean
  progress?: BatchProgress
  last?: Step
  count: number
  steps?: RecordedStep[]
}
export function allowsRole(action: Action, role: string) {
  return (
    ((action === 'click' || action === 'hover') && (role === 'button' || role === 'link')) ||
    ((action === 'enter' || action === 'fill') && role === 'terminal') ||
    (action === 'fill' && (role === 'searchbox' || role === 'textbox')) ||
    (action === 'select' && (role === 'select' || role === 'checkbox' || role === 'radio'))
  )
}
export type Box = {
  x: number
  y: number
  w: number
  h: number
  kind?: 'button' | 'link' | 'input' | 'check' | 'select'
}
export interface Preview {
  direction?: 'up' | 'down'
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
  group: number
}
export interface Task {
  id: string
  grant: string
  origin: string
  summary: string
  agent?: string
  name?: string
  interact: boolean
  phase: Phase
  round: number
  started?: number
  until: number
  maxActions?: number
  reason?: Reason
  page?: Identity
  actions: string[]
  // Only counts and closed enums. Never persist page values, labels or URLs.
  lastOperation?: Checkpoint
  // Other than task-scoped digests, proof stays in the original document.
  // A legacy flag with no binding still protects the task, even after restart.
  pendingSubmission?:
    | true
    | ({ view: string; documentId: string; publication?: string } & (
        { studio: string; refreshed?: true } | { receipt: true; draftDigest?: string; editorPath?: true }
      ))
  submittedVideos?: string[]
  submittedItems?: string[]
  submittedDrafts?: string[]
  // Only task-scoped duplicate vetoes, never a grant or an upload receipt.
  reconciledFiles?: string[]
  // Old sessions only set a flag and have no document-bound proof to resume.
  pendingUpload?:
    | true
    | {
        view: string
        documentId: string
        count: number
        completionRequired?: true
        // A new independent check must still belong to the same control
        // round and operation. Never save an account, filename or object ID.
        round?: number
        action?: string
        streamDigest?: string
        resourceDigest?: string
        independentRequired?: true
        // A stable local attachment is still pending. A later independent
        // observation must also match the original single-file decision.
        localAttachment?: true
        localVeto?: 'conflict' | 'rejected'
        resourceRejected?: true
        resourceConflict?: true
        pinDraft?: string
        pinAssetDigest?: string
      }
}
export interface Control {
  ref: string
  role: string
  label: string
  checked?: boolean
  // An explicit final action cannot be weakened by a different expectation.
  // A POST form can also be used for a typed save or account switch.
  submitter?: true | 'post-form' | 'check-label'
  accountSwitch?: true
  pinField?: 'aiDisclosure' | 'syntheticPerformer'
  inDialog?: true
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
export function matchingControls(page: Snapshot, target: ExpectedControl) {
  return page.controls.filter(
    (c) => c.label === target.control && (!target.role || c.role === target.role),
  )
}
export interface MediaInfo {
  kind: 'video' | 'audio'
  currentTime: number
  duration: number
  paused: boolean
  ended: boolean
  width?: number
  height?: number
}
export type PinField =
  | {
      status: 'value'
      value: string | boolean
      disabled?: boolean
      source?: 'save_picker' | 'page_text'
    }
  | { status: 'empty' | 'present' }
  | {
      status: 'unavailable'
      reason:
        | 'not_exposed'
        | 'not_visible'
        | 'collapsed'
        | 'loading'
        | 'ambiguous'
        | 'redacted'
        | 'unsupported'
    }
export type FieldReceipt =
  PinField | { status: 'value'; value: string[] } | { status: 'present'; count: number }
// A visual observation cannot resolve an upload or a publication.
export interface AttachmentReceipt {
  status: 'preview' | 'busy' | 'ambiguous' | 'unavailable' | 'empty'
  kind?: 'image' | 'canvas' | 'audio' | 'video' | 'background' | 'control' | 'file'
  width?: number
  height?: number
  duration?: number
  pixels?: 'match' | 'different' | 'unavailable'
  // A previously matched original and the current, different render share
  // one independently observed object ID. This is not transfer evidence.
  asset?: 'same_id'
}
// Descriptive evidence only. No member of this union can grant a write.
export type IndicatorObservation = {
  owner: 'text' | 'playback' | 'transfer' | 'unknown'
  basis: 'unit' | 'remaining' | 'field' | 'clock' | 'transfer' | 'range' | 'none'
  confidence: 'supported' | 'hint' | 'conflict' | 'unknown'
  scope: 'attachment' | 'group' | 'toolbar' | 'editor'
  history: 'prior' | 'new' | 'untracked'
}

// Structural facts for the current read only. No page contents or IDs are
// stored for diagnostics, and none of these fields are verification inputs.
export interface AttachmentCheck {
  scope: 'document' | 'dialog' | 'selection' | 'ambiguous'
  conflict?: 'dialog' | 'editor' | 'picker' | 'preview'
  editors?: number
  pickers?: number
  previews?: number
  selection?: 'retained' | 'cleared' | 'removed' | 'replaced' | 'changed'
  owner?: 'same' | 'changed' | 'unavailable'
  draft?: 'same' | 'new' | 'changed' | 'anonymous'
  resource?: 'observed' | 'matched' | 'different' | 'same_id' | 'conflict'
  video?: 'processing' | 'ready' | 'failed' | 'conflict' | 'unconfirmed'
  meters?: number
  independent?: number
  playback?: number
  unbound?: number
  related?: number
  quotas?: number
  terminal?: number
  blocked?: number
  meter?: {
    type: 'busy' | 'native' | 'value' | 'spinner'
    location: 'attachment' | 'toolbar' | 'editor'
    history: 'prior' | 'new' | 'untracked'
    label: 'transfer' | 'other' | 'none'
    value: 'complete' | 'incomplete' | 'unspecified'
    // Closed diagnostic categories; never emit raw meter values, field
    // contents, arbitrary attributes, object IDs or URLs.
    range?: 'percent' | 'numeric' | 'invalid' | 'absent'
    position?: 'minimum' | 'partial' | 'maximum' | 'unspecified'
    boundary?: 'declared_attachment' | 'group' | 'toolbar' | 'editor'
    nearby?: 'text' | 'media' | 'mixed' | 'none'
  }
  otherMeters?: NonNullable<AttachmentCheck['meter']>[]
  indicators?: IndicatorObservation[]
  draftControl?: 'candidate' | 'continuous' | 'changed' | 'ambiguous'
  namedControls?: number
  activity?: 'file' | 'notice' | 'label' | 'text'
  receipts?: number
}
export interface PinReceipt {
  view: 'detail' | 'edit' | 'create'
  asset?:
    | { status: 'unknown' | 'failed' }
    | { status: 'preview' | 'uploaded'; width: number; height: number; id?: string }
  title: PinField
  description: PinField
  altText: PinField
  board: PinField
  destination: PinField
  aiDisclosure: PinField
  syntheticPerformer: PinField
  renderedLater?: string[]
}
// Navigation milestones are elapsed milliseconds, never wall clock times,
// resource names, page contents or a performance entry serialized wholesale.
export interface PinNavigation {
  state: DocumentReadyState
  observedMs: number
  responseStartMs?: number
  responseEndMs?: number
  interactiveMs?: number
  contentLoadedMs?: number
  loadMs?: number
  firstContentfulPaintMs?: number
}
export interface PinTiming {
  elapsedMs: number
  probes: number
  probeMs: number
  firstDocumentMs?: number
  navigation?: PinNavigation
}
export interface TagReceipt {
  committed?: string[]
  uncommitted?: string[]
  unconfirmed?: string[]
}
// Private extension-to-host data for an explicit terminal read only.
// The host consumes canvas pixels locally and returns only the recognized text.
export type TerminalFrame =
  | { source: 'rows' | 'accessibility'; text: string; truncated: boolean }
  | { source: 'canvas'; bits: string; width: number; height: number; truncated: boolean }

// Only fixed categories from the isolated script. Never include DOM, selectors,
// prompt text, field values, addresses or identifiers in failure diagnostics.
export type PageIssue =
  | 'background'
  | 'needs_preview'
  | 'preview_in_use'
  | 'handoff_in_use'
  | 'foreground_busy'
  | 'shared_session'
  | 'hidden_focus'
  | 'dialog_hidden'
  | 'dialog_parent_hidden'
  | 'dialog_exposed'
  | 'dialog_focused'
  | 'aria_modal'
  | 'editor_exposed'
  | 'editor_focused'
  | 'editor_hidden'
  | 'editor_parent_hidden'
  | 'editor_in_dialog'
  | 'editor_in_overlay'
  | 'overlay_hidden'
  | 'overlay_parent_hidden'
  | 'overlay_controls'
  | 'overlay_backdrop'
  | 'code_editor'
  | 'frame'
  | 'offscreen'
  | 'covered'
  | 'target_busy'
  | 'target_moving'
  | 'value_unstable'
  | 'attachment_mismatch'
  | 'identity_loading'
  | 'identity_mismatch'
  | 'identity_conflict'
  | 'identity_scope_changed'
  | 'publication_receipt_missing'
  | 'public_row_missing'
  | 'source_changed'
  | 'source_readonly_required'
  | 'resource_missing'
  | 'resource_conflict'
  | 'resource_pending'
  | 'resource_rejected'
  | 'resource_row_missing'
  | 'focus_moved'
  | 'not_editable'
  | 'nested_editor'
  | 'nested_control'
  | 'protected_region'
  | 'empty_paragraph'
  | 'sibling_widget'
  | 'selection_unavailable'
  | 'input_cancelled'
  | 'edit_rejected'
  | 'upload_picker_cleared'
  | 'upload_picker_removed'
  | 'upload_record_missing'
  | 'upload_context_changed'
  | 'upload_file_changed'
  | 'upload_busy'
  | 'attachment_busy'
  | 'editor_busy'
  | 'transfer_active'
  | 'progress_unbound'
  | 'preview_loading'
  | 'upload_unconfirmed'
  | 'video_processing'
  | 'video_mismatch'
  | 'pin_media_ambiguous'
  | 'pin_preview_unreadable'
  | 'pin_preview_missing'
  | 'pin_pixels_match'
  | 'pin_pixels_differ'
  | 'pin_pixels_unavailable'

export interface Reply extends TagReceipt, MouseInput {
  evidence?: import('./evidence.js').OperationEvidence
  // An explicit receipt for closing a page, never confirmation of a write.
  unresolved?: 'upload' | 'submission'
  issues?: PageIssue[]
  outcome?: OperationPhase
  steps?: OperationStep[]
  lastOperation?: Checkpoint
  submission?: 'unknown' | 'submitted'
  sameDraft?: true
  publicRow?: true
  videoId?: string
  visibility?: 'public'
  selected?: number
  alreadyFinished?: true
  upload?: 'unknown'
  field?: FieldReceipt
  terminalFrame?: TerminalFrame
  ok: boolean
  urls?: string[]
  currentUrl?: string
  pin?: PinReceipt
  timing?: PinTiming
  media?: MediaInfo[]
  attachment?: AttachmentReceipt
  attachmentCheck?: AttachmentCheck
  dispatched?: number[]
  unmatched?: Expectation
  seconds?: number
  expectUntil?: number
  readError?: string
  scroll?: ScrollResult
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
  expiresAt?: number | null
  maxActions?: number
  card?:
    | {
        activity: Motion
        latest?: Step
        count: number
        recent?: CardRun[]
        progress?: BatchProgress
        preview?: string
      }
    | { handoff?: string }
}
export interface Request {
  id: string
  // The caller understands read-only recovery receipts. This changes no
  // grant, action limit, file binding or underlying operation.
  autoVerify?: true
  v: number
  op:
    | 'start'
    | 'status'
    | 'cardTake'
    | 'cardWatch'
    | 'cdpClick'
    | 'activity'
    | 'wait'
    | 'ack'
    | 'batch'
    | 'read'
    | 'receipt'
    | 'terminal'
    | 'cancel'
    | 'upload'
    | Action
    | 'expect'
    | 'expectFrom'
    | 'handoff'
    | 'finish'
    | 'stop'
  task?: string
  grant?: string
  args: Record<string, unknown>
}
export interface PopupTask extends Pick<
  Task,
  'id' | 'origin' | 'summary' | 'name' | 'agent' | 'interact' | 'phase' | 'round' | 'reason'
> {
  hasPage: boolean
  title?: string
  color?: string
  progress?: BatchProgress
  motion: Motion
  path?: string
  waiting?: boolean
  needsWindow?: boolean
}
export interface PopupState {
  tasks: PopupTask[]
  automatic: boolean
  reserved?: number[]
  windowVisible: boolean
  focusTask?: string
  prepared: boolean
  preparing: boolean
  connection: 'offline' | 'connecting' | 'pair' | 'connected' | 'version' | 'mismatch'
  profile?: string
  pairRequest?: string
  language: Language
  returnReceipt?: boolean
}
export interface SettingsState {
  taskCount: number
  language: Language
  connection: PopupState['connection']
  automatic: boolean
  automaticScope: SiteScope
  notify: boolean
  minimizeOnReturn: boolean
  autoCloseWindow: boolean
  windowVisible: boolean
  prepared: boolean
  preparing: boolean
  busy: boolean
  phase: Phase | 'idle'
  waiting: boolean
  metrics: boolean
  clientLimits: boolean
  tabs: number
  revision: number
  days: number
  limits: Limits
  anchor: boolean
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
    !/^https?:\/\/[^/?#]/i.test(value) ||
    /^https?:\/\/[^/?#]*[@%*]/i.test(value) ||
    /^https?:\/\/[^/?#]*:(?:[/?#]|$)/i.test(value) ||
    /[\\\s\p{Cc}\p{Cf}\p{Cs}]|%(?:[01][0-9a-f]|7f)/iu.test(value)
  )
    return
  try {
    const url = new URL(value)
    if (
      url.username ||
      url.password ||
      !webProtocol(url.protocol) ||
      url.port === '0' ||
      !url.hostname ||
      url.hostname.endsWith('.') ||
      url.hostname.includes('*')
    )
      return
    return url
  } catch {
    return
  }
}

// Resolve the bare host of an explicit YouTube permalink *before*
// prompting or granting access. Never treat hosts as interchangeable
// in a running task, or rewrite a nonstandard port or arbitrary route.
export function taskUrl(value: unknown): URL | undefined {
  const url = validUrl(value)
  if (
    url?.origin === 'https://youtube.com' &&
    typeof value === 'string' &&
    url.href === value &&
    /^https:\/\/youtube\.com\/(?:(?:shorts|live)\/[\w-]{11}|watch\?v=[\w-]{11})$/.test(value)
  )
    url.hostname = 'www.youtube.com'
  return url
}

// Check site access for this task, including a non-default port.
// The driver independently verifies the exact origin on every operation.
export function pattern(origin: string) {
  const url = new URL(origin)
  if (!webProtocol(url.protocol) || url.origin !== origin || url.hostname.includes('*'))
    throw Error('origin')
  return url.origin + '/*'
}

const operations = new Set([
  'start',
  'status',
  'cardTake',
  'cardWatch',
  'cdpClick',
  'activity',
  'wait',
  'ack',
  'batch',
  'read',
  'receipt',
  'terminal',
  'cancel',
  'upload',
  'open',
  'click',
  'hover',
  'enter',
  'fill',
  'select',
  'scroll',
  'expect',
  'expectFrom',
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
  if (m.autoVerify !== undefined && m.autoVerify !== true) return false
  if (
    m.op === 'finish' &&
    Object.keys(m.args).length &&
    (Object.keys(m.args).length !== 1 || m.args.closeUnconfirmed !== true)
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

// A field value can include any user-provided text.
export function safeValue(value: unknown): value is string {
  return typeof value === 'string'
}

// Keep in sync with the isolated page's tag editor. Only forward evidence
// from the page, never infer the missing values from the original input.
export function tagReceipt(value: unknown, result: TagReceipt, commit: unknown, label?: string) {
  if (
    typeof value !== 'string' ||
    (!commit &&
      !result.committed &&
      !result.uncommitted &&
      !result.unconfirmed &&
      !/^(?:(?:add |video )?tags?|(?:添加|新增|视频|影片)?(?:标签|標籤))$/iu.test(label ?? ''))
  )
    return
  const requested = new Set(
    value
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean),
  )
  const tags: TagReceipt = {}
  const classified = new Map<string, keyof TagReceipt>()
  let valid = requested.size > 0
  for (const key of ['committed', 'uncommitted', 'unconfirmed'] as const) {
    const reported = result[key]
    if (reported === undefined) continue
    if (!Array.isArray(reported)) {
      valid = false
      continue
    }
    tags[key] = []
    for (const part of reported) {
      if (!requested.has(part)) valid = false
      else classified.set(part, classified.has(part) ? 'unconfirmed' : key)
    }
  }
  for (const part of requested) {
    const key = classified.get(part)
    if (key) (tags[key] ??= []).push(part)
  }
  const confirmed = valid && tags.committed?.length === requested.size
  return { tags, confirmed }
}

// The full origin is the task boundary. Route names do not describe the action.
export function safeNavigation(value: unknown, origin: string): boolean {
  return validUrl(value)?.origin === origin
}

export function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
}

export const fail = (code: string): Reply => ({ ok: false, code })
export function safeSummary(value: unknown): value is string {
  return boundedText(value, 96)
}
