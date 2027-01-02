import type { Resource, ResourceRow, UploadFacts } from './evidence.js'
import type { PrepareUpload, UploadChunk } from './upload.js'
import type { InputShield } from './strip.js'
import type {
  Action,
  AttachmentCheck,
  AttachmentReceipt,
  Box,
  Control,
  Expectation,
  FieldReceipt,
  MediaInfo,
  MouseInput,
  PageIssue,
  PinField,
  PinNavigation,
  PinReceipt,
  ScrollResult,
  Snapshot,
  TagReceipt,
  TerminalFrame,
  UIEffect,
} from './protocol.js'

// Internal only; never take an expected URL, DOM state or wait policy from the page.
export type EffectWatch = { destination: string } | { control: true }
export type ImageSample = { w: number; h: number; digest: string }
// Internal row identities. Never accepted as task arguments or as a URL.
export type PublicationItem = { id: string; kind: string; scope: string }
export interface PageInput {
  publication?: 'receipt' | 'rows' | 'bound'
  observeUpload?: true
  resourceRows?: true
  sample?: true
  watch?: boolean
  checkEffect?: EffectWatch
  settle?: { interval: number; budget: number }
  positioned?: true
  // These flags are set by the task driver, never read from a page.
  forcePointer?: boolean
  submission?: boolean
  draftScope?: string
  studioVideoId?: string
  refreshId?: string
  retryView?: string
  // Internal re-check only. The native protocol never accepts a pixel position.
  pointerPhase?: MouseInput['pointerPhase']
  deadline?: number
  checkOwnership?: boolean
  viewport?: boolean
  controlsOnly?: boolean
  textOnly?: boolean
  textLimit?: number
  filter?: string
  refs?: boolean
  forAction?: boolean
  matchLabel?: string
  lookup?: string
  expected?: Expectation
  mode: 'read' | 'check' | 'receipt' | 'upload' | 'refreshStudio' | Action
  detail?: 'links' | 'media' | 'pin' | 'field' | 'terminal' | 'attachments'
  timing?: boolean
  inspect?: boolean
  upload?: UploadChunk
  uploadCount?: number
  resumeUpload?: boolean
  pinDraft?: string
  pinView?: string
  origin: string
  view: string
  ref?: string
  value?: string
  commit?: 'enter' | 'comma'
  fillId?: string
  direction?: 'up' | 'down'
  offset?: number
}
export interface PageOutput extends TagReceipt, MouseInput {
  binding?: PublicationItem
  acknowledgement?: PublicationItem
  publicRows?: PublicationItem[]
  publicationRows?: ResourceRow[]
  resourceRows?: ResourceRow[]
  resultScope?: string
  uploadFacts?: UploadFacts
  rowScope?: string
  attachment?: AttachmentReceipt
  attachmentCheck?: AttachmentCheck
  // For local comparison only. Never forwarded to a CLI or page.
  sample?: ImageSample
  assetKey?: string
  ok: boolean
  effectWatch?: EffectWatch
  pointer?: true
  guarded?: true
  point?: { x: number; y: number }
  scroll?: ScrollResult
  // Internal candidates for the worker's navigation policy, never CLI data.
  links?: Record<string, string>
  // Internal Studio evidence. The worker compares the reserved video's
  // digest before reporting a result. Other video IDs never reach the CLI.
  studioVideoId?: string
  studioPublic?: string[]
  studioFailed?: string[]
  studioRefresh?: string
  draftDigest?: string
  editorPath?: true
  code?:
    | 'scope'
    | 'stale'
    | 'blocked'
    | 'unknown'
    | 'loading'
    | 'unconfirmed'
    | 'no_public_link'
    | 'not_pin'
    | 'pin_unavailable'
    | 'pin_ambiguous'
    | 'pin_changed'
    | 'duplicate'
    | 'duplicate_file'
    | 'submission_failed'
    | 'upload_failed'
    | 'no_media'
    | 'media_unavailable'
    | 'terminal_unavailable'
  urls?: string[]
  sameDraft?: true
  field?: FieldReceipt
  terminalFrame?: TerminalFrame
  verified?: 'account' | 'submitted' | 'saved' | 'uploaded' | 'attached'
  localIdentity?: true
  rebound?: true
  currentUrl?: string
  pin?: PinReceipt
  // Internal, bound to a single selection. Never forwarded to the CLI.
  pinDraft?: string
  pinObject?: { view: string; id: string }
  pinCheck?: Pick<PageOutput, 'ok' | 'code' | 'verified' | 'pinDraft' | 'pinObject'>
  expanded?: boolean
  assetLoading?: true
  assetSettling?: true
  // A parser-blocking script can hold readyState at loading after the
  // visible Pin is complete. This flag is internal and never a write grant.
  parsing?: boolean
  navigation?: PinNavigation
  media?: MediaInfo[]
  outsideViewport?: boolean
  incompleteText?: boolean
  // Internal signal for an empty observation, not an authorization decision.
  visibility?: DocumentVisibilityState
  unreadable?: 'restricted_frame' | 'unreadable_dialog' | 'hidden_content'
  issues?: PageIssue[]
  // A filtered read can legitimately have zero matches on a nonempty page.
  filteredOut?: boolean
  lookupPending?: true
  page?: Snapshot
  target?: Box
  lines?: Box[]
}

// A bound action can reuse the code already installed by its read. Chrome
// targets the exact document, and the function below still checks permission,
// task ownership and the live element. Never retry a missing binding.
export function executeBound(input: PageInput): PageOutput | Promise<PageOutput> {
  const world = globalThis as typeof globalThis & { [key: symbol]: typeof execute | undefined }
  const run = world[Symbol.for('Tabnip.executor')]
  return run ? run({ ...input, checkOwnership: true }) : { ok: false, code: 'stale' }
}

// Chrome serializes this function. Keep all runtime helpers inside its body,
// never reference worker variables, and never evaluate page-supplied code.
export function execute(
  input: PageInput,
  recheckOwnership = false,
  localImage?: Blob,
): PageOutput | Promise<PageOutput> {
  // This branch runs in the extension worker only. Chrome injects a
  // single PageInput, never a local file or filename, for a preview check.
  if (localImage) return imageIdentity(localImage).then((sample) => ({ ok: !!sample, sample }))
  if (input.deadline !== undefined && Date.now() > input.deadline) return { ok: false, code: 'stale' }
  const inputShield = () =>
    (globalThis as typeof globalThis & { [key: symbol]: InputShield | undefined })[
      Symbol.for('Tabnip.inputShield')
    ]
  // The debugger's own infobar animates the visible viewport. Wait only on
  // this path, before the first input, and recheck ownership after the wait.
  async function stableViewport() {
    if (input.pointerPhase !== 'move' || !inputShield() || !input.deadline) return true
    const size = () => innerWidth + 'x' + innerHeight
    let last = size(),
      stable = 0
    while (stable < 2 && !document.hidden && Date.now() < input.deadline) {
      await new Promise<void>((resolve) => {
        const frame = requestAnimationFrame(() => {
          clearTimeout(timer)
          resolve()
        })
        const timer = setTimeout(
          () => {
            cancelAnimationFrame(frame)
            resolve()
          },
          Math.max(0, input.deadline! - Date.now()),
        )
      })
      const next = size()
      stable = last === next ? stable + 1 : 0
      last = next
    }
    return stable >= 2 && Date.now() < input.deadline
  }
  // A delayed injection can arrive after the user asked to take over. Ask Chrome
  // about this exact sender before touching the document. No page data leaves.
  const checkAccess = () =>
    chrome.runtime.sendMessage({ op: 'task-access', fillId: input.fillId, refreshId: input.refreshId })
  if (input.checkOwnership) {
    const access =
      input.pointerPhase === 'move'
        ? stableViewport().then((ready) => (ready ? checkAccess() : null))
        : checkAccess()
    return access.then((allowed): PageOutput | Promise<PageOutput> => {
      if (input.pointerPhase === 'move' && allowed === null) return { ok: false, code: 'blocked' }
      if (allowed !== true) return { ok: false, code: 'scope' }
      if (
        (input.mode === 'check' || input.mode === 'read' || input.mode === 'receipt') &&
        (!document.body ||
          (document.readyState === 'loading' && !(input.mode === 'receipt' && input.detail === 'pin')))
      )
        return { ok: false, code: 'loading' }
      if (
        input.mode === 'read' &&
        !input.inspect &&
        window.top === window &&
        location.origin === input.origin
      ) {
        const world = globalThis as typeof globalThis & { [key: symbol]: typeof execute | undefined }
        world[Symbol.for('Tabnip.executor')] = execute
      }
      return execute({ ...input, checkOwnership: false }, true)
    })
  }
  if (
    (location.protocol !== 'https:' && location.protocol !== 'http:') ||
    location.origin !== input.origin ||
    window.top !== window ||
    !document.body
  ) {
    return { ok: false, code: 'scope' }
  }
  type Entry = {
    readBinding?: ReadBinding
    publication?: PublicationItem
    anchor: ReturnType<typeof controlAnchor>
    element: HTMLElement
    initialBounds?: Box
    scope?: ReadScope
    terminal?: Terminal
    model?: CodeEditor
    studioVideoId?: string
    account?: string | null
    signature: string
    proxy?: HTMLLabelElement
    isCurrent?: (checkAccount?: boolean) => boolean
    prepareUpload?: PrepareUpload
  }
  type Proof = {
    view: string
    href: string
    form: Element | null
    dialog: Element | null
    draft: Element | null
    draftId: string | null
    composer?: Element
  }
  type SubmissionProof = Proof & {
    priorLinks: Set<string>
    anonymous?: { control: WeakRef<Element>; signature: string }
    notice?: string
    account?: string | null
    hadSuccess: boolean
    hadFailure: boolean
    confirmed?: true
  }
  type UploadProof = Proof & {
    picker: HTMLInputElement
    files: WeakRef<File>[]
    keys: Set<string>
    recovered?: true
    previousCompletionGone?: true
    scope?: string
    priorObjects?: Set<string>
    opened?: WeakRef<HTMLElement>
    replacement?: { key: string; context: Proof }
    events?: AbortController
    video: boolean
    audio?: boolean
    file?: { name: string; size: number }
    mediaKey?: string
    mediaNode?: WeakRef<HTMLMediaElement>
    meter?: {
      node: WeakRef<HTMLElement>
      group: WeakRef<Element>
      player: WeakRef<HTMLMediaElement>
      max: string
    }
    fileObject?: string
    resource?: Resource
    resourceConflict?: true
    assigned?: Resource
    videoName?: string
    sawVideoName?: true
    studioObject?: string
    studioConfirmed?: string
    imageName?: string
    renewed?: WeakRef<HTMLInputElement>
    shell?: HTMLElement
    mixedPicker?: true
    initialRoot?: HTMLElement
    priorDrafts?: Set<string>
    photoDraft?: {
      root: HTMLElement
      id: string
      href: string
      resource?: string
      exact?: ImageBinding
      stable?: true
      conflict?: true
    }
    pinObject?: string
    originalImage?: ReturnType<typeof imageIdentity>
    identifiedImage?: ImageBinding
    mismatchedCompletion?: true
    rejected?: true
    wasInvalid?: boolean
    notice?: string
    before: ReturnType<typeof uploadSignals>
  }
  type Cache = {
    view: string
    href: string
    entries: Map<string, Entry>
    readObserver?: MutationObserver
  }
  const isolated = globalThis as typeof globalThis & {
    __tabnipPublication?: { view: string; item: PublicationItem; notice?: string }
    __tabnipLookup?: {
      key: string
      href: string
      account?: string
      modal: HTMLElement | null
      drafts: string
    }
    __tabnipAttachment?: ImageBinding & { view: string; href: string; account?: string }
    __tabnipEffect?: {
      view: string
      href: string
      target: WeakRef<HTMLElement>
      account?: string | null
      anchor: ReturnType<typeof controlAnchor>
      details?: WeakRef<HTMLDetailsElement>
      key: string
      attr?: 'aria-expanded' | 'aria-pressed' | 'aria-selected'
      prior?: boolean
      controls?: string
      shown?: boolean
    }
    __tabnipView?: Cache
    __tabnipOverlay?: {
      href: string
      root: WeakRef<HTMLElement>
      field: WeakRef<HTMLElement>
      backdrop: WeakRef<Element>
    }
    __tabnipDomClick?: {
      view: string
      href: string
      signature: string
      element: WeakRef<HTMLElement>
      dialog?: WeakRef<Element>
    }
    __tabnipPointer?: {
      cache: Cache
      ref: string
      mode: 'hover' | 'click'
      phase: PageInput['pointerPhase']
      anchor: HTMLElement
    }
    __tabnipProof?: Proof
    __tabnipSubmission?: SubmissionProof
    __tabnipSubmitted?: WeakMap<Element, { href: string; signature: string }>
    __tabnipStudio?: { view: string; href: string; id: string; scope?: string }
    __tabnipUpload?: UploadProof
    __tabnipOwner?:
      { node: WeakRef<HTMLElement>; identity: string; pendingSince?: number } | { invalid: true }
    __tabnipPinSelection?: { view: string; account?: string }
    __tabnipDraft?: {
      probe: string
      href: string
      draft?: string
      root?: WeakRef<HTMLElement>
      account?: string | null
    }
  }
  const omittedTags = 'script,style,noscript,template,svg,canvas,iframe,object,embed,video,audio,option'
  const hiddenAria = '[aria-hidden="true"]'
  const hidden = '[hidden],[inert],' + hiddenAria
  let exposedOverlay: HTMLElement | undefined
  const editor = '[contenteditable="true" i],[contenteditable=""],[contenteditable="plaintext-only" i]'
  const designBody = (el: Element) =>
    el === el.ownerDocument.body && el.ownerDocument.designMode === 'on'
  const actionTarget = [
    'button',
    'input',
    'textarea',
    'select',
    'a[href]',
    'summary',
    '[onclick]',
    '[tabindex]:not([tabindex="-1"])',
    editor,
    '[role="button"]',
    '[role="link"]',
    '[role="tab"]',
    '[role="menuitem"]',
    '[role="menuitemcheckbox"]',
    '[role="menuitemradio"]',
    '[role="option"]',
    '[role="switch"]',
    '[role="checkbox"]',
    '[role="radio"]',
    '[role="combobox"]',
    '[role="treeitem"]',
  ].join(',')
  // A ref from a dialog must not follow the element into a different
  // dialog or the background page. Expose only the location flag.
  const dialogSelector = 'dialog,[role="dialog"],[role="alertdialog"]'
  // DOM constructors belong to their own window. In particular a child
  // password input must not fall through as a generic clickable element.
  function isNode<T extends Node>(
    node: Node | null | undefined,
    type: { new (...args: never[]): T; name: string },
  ): node is T {
    if (node instanceof type) return true
    const win = node?.ownerDocument?.defaultView
    if (!win || win === window) return false
    const local = (win as unknown as Record<string, typeof type>)[type.name]
    return typeof local === 'function' && node instanceof local
  }
  // Match the open shadow trees visited by refs. A control inherits its
  // host's visibility, busy state and modal boundary.
  const closest = (el: Element, selector: string): Element | null => {
    for (let node: Element = el; ;) {
      const match = node.closest(selector)
      if (match) return match
      const tree = node.getRootNode()
      if (!isNode(tree, ShadowRoot)) return null
      node = tree.host
    }
  }
  function dialogOf(el: HTMLElement): Element | null {
    for (;;) {
      const dialog = closest(el, dialogSelector)
      if (dialog) return dialog
      if (el.ownerDocument === document) return exposedOverlay?.contains(el) ? exposedOverlay : null
      const frame = el.ownerDocument.defaultView?.frameElement
      if (!isNode(frame, HTMLIFrameElement)) return null
      el = frame
    }
  }
  const formOf = (el: HTMLElement) =>
    ((isNode(el, HTMLInputElement) ||
      isNode(el, HTMLTextAreaElement) ||
      isNode(el, HTMLSelectElement) ||
      isNode(el, HTMLButtonElement)) &&
      el.form) ||
    closest(el, 'form,[role="form"]')
  function sameDialog(entry: Entry) {
    let node = entry.element
    for (let scope = entry.scope; scope; scope = scope.parent) {
      const { doc, frame, modal } = scope
      if (
        !node.isConnected ||
        node.ownerDocument !== doc ||
        (frame && (childDocument(frame) !== doc || !frameExposed(frame))) ||
        doc.URL !== scope.href ||
        activeModal(doc) !== modal ||
        (modal && !inside(modal, node))
      )
        return false
      if (frame) node = frame
    }
    return node.ownerDocument === document && anchored(entry.element, entry.anchor)
  }
  const omit = omittedTags + ',' + hidden
  const width = innerWidth,
    height = innerHeight
  const clip = (text: string, limit: number) => text.slice(0, limit).replace(/[\ud800-\udfff]/gu, '')
  const imageFileLabel = /\.(?:png|jpe?g|webp|gif|avif|heic|svg)(?:\s*(?:的\s*)?(?:预览|預覽))?\s*$/iu
  // Layout whitespace and command delimiters are structural. Do not infer
  // privacy from the contents of an authorized page or change its identifiers.
  const lineText = (text: string): string =>
    text
      .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim()
  // Exempt only the stale ARIA bit on the proven overlay itself. Hidden
  // descendants, inert trees and all other exclusions still apply.
  const excludedBy = (el: Element, selector: string) => {
    const hit = closest(el, selector)
    return hit && hit === exposedOverlay && selector.includes(hiddenAria)
      ? closest(el, selector.replace(hiddenAria, ':not(*)'))
      : hit
  }
  const visible = (el: HTMLElement, excluded = omit): boolean => {
    if (!el.isConnected || excludedBy(el, excluded)) return false
    if (
      typeof el.checkVisibility === 'function' &&
      !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    )
      return false
    return el.getClientRects().length > 0
  }
  type ReadScope = {
    doc: Document
    href: string
    modal: HTMLElement | null
    frame?: HTMLIFrameElement
    parent?: ReadScope
  }
  function childDocument(frame: HTMLIFrameElement) {
    if (
      frame.hasAttribute('sandbox') ||
      !visible(frame, hidden) ||
      !frame.clientWidth ||
      !frame.clientHeight
    )
      return
    const doc = frame.contentDocument
    const win = doc?.defaultView
    if (!doc?.body || !win || win.frameElement !== frame || win.origin !== input.origin) return
    // about:blank and srcdoc inherit the embedding origin. Check the
    // effective origin above even though their URL origin is null.
    const url = new URL(doc.URL)
    if (
      (url.origin === input.origin &&
        /^https?:$/.test(url.protocol) &&
        !url.username &&
        !url.password) ||
      (url.protocol === 'about:' && (url.pathname === 'blank' || url.pathname === 'srcdoc'))
    )
      return doc
    return
  }
  function inside(root: Element, el: Element) {
    while (!root.contains(el)) {
      const tree = el.getRootNode()
      if (!isNode(tree, ShadowRoot)) return false
      el = tree.host
    }
    return true
  }
  function frameExposed(frame: HTMLIFrameElement) {
    const bounds = box(frame)
    // A whole-document read can include offscreen content. In the viewport
    // at least one point must reach the frame through the embedding page.
    return !bounds || editableHit(frame, bounds)
  }
  // Some portal libraries implement an actual modal with role=dialog and
  // a named focused panel, but omit aria-modal. Only *narrow* the action
  // scope when layout and the background's isolation independently agree.
  // A focused floating inspector or ordinary non-modal dialog is not enough.
  function implicitPortalModal(el: HTMLElement, focus: Element | null) {
    if (
      el.ownerDocument !== document ||
      el.getAttribute('aria-modal') !== null ||
      !focus ||
      !inside(el, focus) ||
      !(el.getAttribute('aria-label')?.trim() || el.getAttribute('aria-labelledby')?.trim())
    )
      return false
    // The portal may use display:contents and pointer-events:none wrappers;
    // neither makes a hit-tested, visible descendant itself hidden.
    let layer: HTMLElement | undefined
    for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
      if (getComputedStyle(node).position !== 'fixed' || !visible(node, hidden)) continue
      const r = node.getBoundingClientRect()
      if (r.left <= 1 && r.top <= 1 && r.right >= width - 1 && r.bottom >= height - 1) {
        layer = node
        break
      }
    }
    if (!layer) return false
    // A real backdrop catches a point outside the panel, or a rendered
    // sibling application is explicitly inaccessible. Do not read hidden
    // content or relax any visibility or hit-test checks for controls.
    const backdrop = overlayBackdrop(el)
    if (backdrop && !backdrop.closest(actionTarget) && !backdrop.querySelector(actionTarget)) return true
    for (let node: HTMLElement | null = layer; node?.parentElement; node = node.parentElement) {
      for (const sibling of node.parentElement.children) {
        if (
          sibling !== node &&
          isNode(sibling, HTMLElement) &&
          sibling.matches('[inert],' + hiddenAria) &&
          visible(sibling, omit.replace(hiddenAria, ':not(*)').replace('[inert]', ':not(*)')) &&
          sibling.querySelector(actionTarget)
        ) {
          const r = sibling.getBoundingClientRect()
          if (r.width >= width * 0.5 && r.height >= height * 0.5) return true
        }
      }
      if (node.parentElement === document.body) break
    }
    return false
  }
  // A role alone is not modal. Ignore hidden templates, covered dialogs
  // and empty overlay divs. The browser's top layer wins over stale focus.
  function activeModal(doc: Document): HTMLElement | null {
    if (doc === document) exposedOverlay = undefined
    let active: HTMLElement | null = null
    let focus = doc.activeElement
    const candidates = Array.from(doc.querySelectorAll<HTMLElement>(dialogSelector))
    while (focus?.shadowRoot) {
      candidates.push(...focus.shadowRoot.querySelectorAll<HTMLElement>(dialogSelector))
      focus = focus.shadowRoot.activeElement
    }
    let priority = 0
    for (const el of candidates) {
      if (!visible(el)) continue
      const native = el.localName === 'dialog' && el.matches(':modal')
      const declared = el.getAttribute('aria-modal') === 'true'
      if (!native && !el.textContent.trim() && !el.querySelector(actionTarget + ',iframe')) continue
      const implicit = !native && !declared && implicitPortalModal(el, focus)
      if (!native && !declared && !implicit) continue
      const bounds = box(el)
      if (!bounds || !editableHit(el, bounds)) continue
      // Native and explicit modals take priority over an inferred portal.
      const score = (native ? 4 : declared ? 2 : 0) + (focus && inside(el, focus) ? 1 : 0)
      if (score < priority) continue
      priority = score
      active = el
    }
    if (doc === document) {
      if (active) delete isolated.__tabnipOverlay
      else if ((exposedOverlay = focusedOverlay())) return exposedOverlay
    }
    return active
  }
  function frameRect(frame: HTMLIFrameElement) {
    const r = frame.getBoundingClientRect()
    if (!frame.offsetWidth || !frame.offsetHeight || !r.width || !r.height) return
    const sx = r.width / frame.offsetWidth,
      sy = r.height / frame.offsetHeight
    return { x: r.left + frame.clientLeft * sx, y: r.top + frame.clientTop * sy, sx, sy }
  }
  function box(el: HTMLElement): Box | undefined {
    let { left, top, right, bottom } = el.getBoundingClientRect()
    for (let doc = el.ownerDocument; doc !== document;) {
      const frame = doc.defaultView?.frameElement
      if (!isNode(frame, HTMLIFrameElement)) return
      const r = frameRect(frame)
      if (!r) return
      left = r.x + Math.max(0, left) * r.sx
      top = r.y + Math.max(0, top) * r.sy
      right = r.x + Math.min(frame.clientWidth, right) * r.sx
      bottom = r.y + Math.min(frame.clientHeight, bottom) * r.sy
      if (right <= left || bottom <= top) return
      doc = frame.ownerDocument
    }
    const x = Math.max(0, left),
      y = Math.max(0, top)
    const w = Math.min(width, right) - x,
      h = Math.min(height, bottom) - y
    if (w < 1 || h < 1) return
    return { x: x / width, y: y / height, w: w / width, h: h / height }
  }
  function insertText(el: HTMLElement, text: string) {
    const lock = inputShield()
    if (lock) lock.edit = el
    try {
      return el.ownerDocument.execCommand('insertText', false, text)
    } finally {
      if (lock?.edit === el) delete lock.edit
    }
  }
  function pageHit(x: number, y: number, pointer = false) {
    let top = document.elementFromPoint(x, y)
    // A browser gesture may look through the guard, never through its controls.
    const overlays = globalThis as typeof globalThis & { [key: symbol]: HTMLElement | undefined }
    const strip = overlays[Symbol.for('Tabnip.strip')]
    if (
      strip &&
      top === strip &&
      (strip.parentNode === document.documentElement || inputShield()?.mounted(strip)) &&
      (!pointer || inputShield()?.covers(x, y))
    )
      top = document.elementsFromPoint(x, y).find((hit) => hit !== strip) ?? null
    return top
  }
  function hitTest(
    el: HTMLElement,
    target: Box,
    proxy?: HTMLLabelElement,
    point?: { x: number; y: number },
  ) {
    let x = point?.x ?? (target.x + target.w / 2) * innerWidth
    let y = point?.y ?? (target.y + target.h / 2) * innerHeight
    let top = pageHit(x, y, !!point)
    // A hit in the child alone cannot tell whether the embedding frame
    // is covered. Descend only along the actual hit path.
    for (;;) {
      while (top?.shadowRoot && !el.contains(top)) {
        const inner = top.shadowRoot.elementFromPoint(x, y)
        if (!inner || inner === top) break
        top = inner
      }
      if (!isNode(top, HTMLIFrameElement) || top.ownerDocument === el.ownerDocument) break
      const doc = childDocument(top),
        r = frameRect(top)
      if (!doc || !r) return false
      x = (x - r.x) / r.sx
      y = (y - r.y) / r.sy
      top = doc.elementFromPoint(x, y)
    }
    if (!top) return false
    if (point) {
      // A browser input must not land on an embedded document, nested action,
      // file chooser or a label that would activate another control.
      const inner = top.closest(actionTarget + ',iframe,object,embed,label')
      const label = el.closest('label')
      return (
        el.contains(top) &&
        (!label?.control || label.control === el) &&
        (!inner || inner === el || !el.contains(inner))
      )
    }
    if (el.contains(top)) return true
    // A styled checkbox may be underneath its own label. Never accept
    // a sibling, another label, or a link/button inside that label.
    if (!proxy || proxy.control !== el || !proxy.contains(top)) return false
    const nested = top.closest(actionTarget)
    return !nested || nested === proxy || !proxy.contains(nested)
  }
  // Editors often have inline validation tips at the center. An alternative
  // point must still belong to this editor, never another interactive child.
  function editableHit(el: HTMLElement, bounds: Box) {
    if (hitTest(el, bounds)) return true
    for (const [u, v] of [
      [0.2, 0.25],
      [0.8, 0.25],
      [0.2, 0.75],
      [0.8, 0.75],
    ] as const) {
      const x = (bounds.x + bounds.w * u) * width,
        y = (bounds.y + bounds.h * v) * height
      if (hitTest(el, bounds, undefined, { x, y })) return true
    }
    return false
  }

  // A small badge or clipping edge can cover just the center. Only accept
  // a point where the browser itself hits this control. Never hide an
  // overlay, click through one, or transfer the click to a nested action.
  function pointerPoint(el: HTMLElement, bounds: Box) {
    for (const [u, v] of [
      [0.5, 0.5],
      [0.25, 0.5],
      [0.75, 0.5],
      [0.5, 0.25],
      [0.5, 0.75],
    ] as const) {
      const point = {
        // Normalized boxes can drift by an ulp when the debugger resizes
        // the viewport. Compare and send the same CSS subpixel we hit-tested.
        x: Math.round((bounds.x + bounds.w * u) * width * 64) / 64,
        y: Math.round((bounds.y + bounds.h * v) * height * 64) / 64,
      }
      if (hitTest(el, bounds, undefined, point)) return point
    }
    return
  }
  const codeWidgets = '.CodeMirror,.monaco-editor,.ace_editor'
  const overlayButton = 'button,[role="button"],input[type="button"],input[type="submit"]'
  function overlayBackdrop(root: HTMLElement) {
    const outside = pageHit(width * 0.05, height / 2)
    if (
      !outside ||
      outside === document.body ||
      outside === document.documentElement ||
      root.contains(outside) ||
      !['absolute', 'fixed'].includes(getComputedStyle(outside).position)
    )
      return
    const rect = outside.getBoundingClientRect()
    if (
      rect.left <= width / 2 &&
      rect.right >= width / 2 &&
      rect.top <= height / 2 &&
      rect.bottom >= height / 2
    )
      return outside
    return
  }
  // Some custom modals keep aria-hidden on their own positioned container
  // while showing a real, focused editor above a separate blocking layer.
  // Establish the exception from a hit on the editor, never from ARIA alone.
  // After blur the same editor, container and backdrop must all still match.
  function focusedOverlay() {
    const focus = document.activeElement
    const last = isolated.__tabnipOverlay
    delete isolated.__tabnipOverlay
    const previous = last?.href === location.href ? last.root.deref() : undefined
    const current = focus?.closest<HTMLElement>('textarea,' + editor)
    const field =
      current ??
      (previous && (focus === document.body || (focus && previous.contains(focus)))
        ? last?.field.deref()
        : undefined)
    if (
      !field ||
      field.ownerDocument !== document ||
      field.matches(':disabled,[readonly],[aria-readonly="true"],' + hiddenAria) ||
      !visible(field, '[hidden],[inert]')
    )
      return
    const root = field.closest<HTMLElement>(hiddenAria)
    if (
      !root ||
      root === document.body ||
      root === document.documentElement ||
      root.parentElement?.closest(hiddenAria) ||
      !['absolute', 'fixed'].includes(getComputedStyle(root).position) ||
      !root.querySelector(overlayButton)
    )
      return
    const bounds = box(field)
    if (!bounds || !editableHit(field, bounds)) return
    const backdrop = overlayBackdrop(root)
    if (!backdrop || (!current && (root !== previous || backdrop !== last?.backdrop.deref()))) return
    isolated.__tabnipOverlay = {
      href: location.href,
      root: new WeakRef(root),
      field: new WeakRef(field),
      backdrop: new WeakRef(backdrop),
    }
    return root
  }
  // A page can focus a dialog while marking one of its ancestors aria-hidden.
  // Restrict this to structural flags on the focus and hit paths. No values,
  // text, identifiers, frame contents or live references are returned.
  function visibilityIssues(): PageIssue[] {
    const issues = new Set<PageIssue>()
    if (document.hidden) issues.add('background')
    const focus = document.activeElement
    const aria = '[aria-hidden="true"]'
    if (focus?.closest(aria)) issues.add('hidden_focus')
    for (const node of [focus, pageHit(width / 2, height / 2)]) {
      if (!isNode(node, HTMLElement) || !visible(node, '[hidden],[inert]')) continue
      const dialog = node.closest<HTMLElement>(dialogSelector)
      if (dialog) {
        if (dialog.matches(aria)) issues.add('dialog_hidden')
        if (dialog.parentElement?.closest(aria)) issues.add('dialog_parent_hidden')
        if (dialog.matches('[aria-modal="true"]')) issues.add('aria_modal')
        if (dialog.contains(focus)) issues.add('dialog_focused')
        const bounds = box(dialog)
        if (bounds && editableHit(dialog, bounds)) issues.add('dialog_exposed')
      }
      const field = node.closest<HTMLElement>('textarea,iframe,' + editor + ',' + codeWidgets)
      if (!field) continue
      if (field.matches('iframe')) issues.add('frame')
      if (field.closest(codeWidgets)) issues.add('code_editor')
      if (field.matches(aria)) issues.add('editor_hidden')
      if (field.parentElement?.closest(aria)) issues.add('editor_parent_hidden')
      if (field.contains(focus)) issues.add('editor_focused')
      const bounds = box(field)
      if (bounds && editableHit(field, bounds)) issues.add('editor_exposed')
      if (dialog) issues.add('editor_in_dialog')
      let depth = 0
      for (let el = field.parentElement; el && ++depth <= 24; el = el.parentElement) {
        const mode = getComputedStyle(el).position
        if (mode === 'fixed' || mode === 'absolute') {
          issues.add('editor_in_overlay')
          if (el.matches(aria)) issues.add('overlay_hidden')
          if (el.parentElement?.closest(aria)) issues.add('overlay_parent_hidden')
          if (!el.querySelector(overlayButton)) continue
          issues.add('overlay_controls')
          if (overlayBackdrop(el)) issues.add('overlay_backdrop')
          break
        }
      }
    }
    return [...issues]
  }
  // Never use a textarea's initial contents or options to name its field.
  const excludeLabel = omit + ',input,textarea,select,.xterm,' + codeWidgets + ',' + editor
  function labelText(el: Element | null) {
    if (!el || excludedBy(el, excludeLabel)) return ''
    if (!el.querySelector(excludeLabel))
      return isNode(el, HTMLElement) ? el.innerText : (el.textContent ?? '')
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    let text = '',
      count = 0
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (++count > 64 || text.length > 256) return ''
      if (n.parentElement && !excludedBy(n.parentElement, excludeLabel)) text += n.nodeValue ?? ''
    }
    return text
  }

  // Do not return SVG markup, paths, IDs or CSS classes. Many icon buttons
  // have no accessible name at all. Recognize a simple filled plus by its
  // silhouette in the path's own coordinates, independent of the icon set.
  function iconName(el: HTMLElement) {
    if (!el.matches('button,[role="button"]')) return ''
    const icon = el.querySelector('svg')
    if (!icon || icon.closest('button,[role="button"]') !== el) return ''
    const title = icon.getAttribute('aria-label') || icon.querySelector('title')?.textContent?.trim()
    if (title) return title
    const path = icon.querySelector('path')
    if (
      !path?.isPointInFill ||
      icon.querySelectorAll('path,rect,circle,polygon,line,polyline,use').length !== 1 ||
      path.closest('[transform],defs,clipPath,mask') ||
      !icon.getClientRects().length
    )
      return ''
    try {
      const { x, y, width, height } = path.getBBox()
      if (!width || !height || Math.abs(width / height - 1) > 0.15) return ''
      for (const a of [0.15, 0.5, 0.85])
        for (const b of [0.15, 0.5, 0.85])
          if (path.isPointInFill({ x: x + a * width, y: y + b * height }) !== (a === 0.5 || b === 0.5))
            return ''
      return '+'
    } catch {
      return ''
    }
  }

  // Use one accessible name for refs, targeted receipts and assertions. Never
  // use the draft itself to name a contenteditable or a native input.
  function controlLabel(el: HTMLElement, role = '', caption?: string, fallback?: string) {
    const field =
      isNode(el, HTMLInputElement) || isNode(el, HTMLSelectElement) || isNode(el, HTMLTextAreaElement)
    const root = el.getRootNode() as Document | ShadowRoot
    const named = el.getAttribute('aria-labelledby')?.trim().split(/\s+/) ?? []
    const labels = [
      ...named.map((id) => labelText(root.getElementById(id))),
      ...(field ? Array.from(el.labels ?? [], labelText) : []),
    ]
    return (
      el.getAttribute('aria-label') ||
      [...new Set(labels.filter(Boolean))].join(' ') ||
      el.getAttribute('placeholder') ||
      el.getAttribute('aria-placeholder') ||
      el.getAttribute('title') ||
      caption ||
      (!field && !designBody(el) && labelText(el)) ||
      (el.matches(editor) || designBody(el)
        ? el === el.ownerDocument.body &&
          el.ownerDocument.defaultView?.frameElement?.getAttribute('title')
        : el.querySelector('img[alt]')?.getAttribute('alt')) ||
      (!field && iconName(el)) ||
      fallback ||
      el.getAttribute('name') ||
      role
    ).trim()
  }

  // A framed editing host can have an empty, non-editable sibling next to
  // the editable paragraph. Never include that sibling in a replacement.
  function framedParagraph(el: HTMLElement) {
    if (
      el.ownerDocument === document ||
      el !== el.ownerDocument.body ||
      !el.querySelector(':scope > [contenteditable="false" i]')
    )
      return
    let paragraph: HTMLElement | undefined
    for (const child of el.childNodes) {
      if (child.nodeType === Node.COMMENT_NODE || (isNode(child, Text) && !child.data.trim())) continue
      if (!isNode(child, HTMLElement)) return
      if (child.matches('[contenteditable="false" i]') && !child.textContent.trim()) continue
      if (paragraph || child.localName !== 'p' || child.hasAttribute('contenteditable')) return
      paragraph = child
    }
    return paragraph && visible(paragraph) ? paragraph : undefined
  }
  // A lone <br> in an empty block is a caret placeholder. Draft and
  // paragraph editors store line breaks between blocks, not in textContent.
  const draftBlock = '[data-block="true"][data-offset-key]'
  function editorText(el: HTMLElement): string {
    const text = (node: HTMLElement) => {
      const value = node.innerText ?? node.textContent ?? ''
      return value === '\n' && node.querySelector('br:only-child') ? '' : value.replace(/\r\n?/g, '\n')
    }
    const framed = framedParagraph(el)
    if (framed) return text(framed)
    const paragraphs =
      el.childNodes.length === el.childElementCount && !el.querySelector(':scope > :not(p)')
    const blocks = Array.from(el.querySelectorAll<HTMLElement>(paragraphs ? ':scope > p' : draftBlock))
    if (blocks.length && blocks.every((block) => visible(block))) return blocks.map(text).join('\n')
    // Chrome can leave the first line as a bare text node (or <br>),
    // followed by one div per line. innerText counts a blank div twice.
    if (el.querySelector(':scope > div')) {
      const [first, ...rest] = Array.from(el.childNodes)
      if (isNode(first, HTMLDivElement)) rest.unshift(first)
      else if (!(isNode(first, Text) || isNode(first, HTMLBRElement))) return text(el)
      const lines = isNode(first, HTMLDivElement) ? [] : [first.textContent ?? '']
      for (const line of rest) {
        if (!isNode(line, HTMLDivElement) || !visible(line)) return text(el)
        lines.push(text(line))
      }
      return lines.join('\n')
    }
    return text(el)
  }

  function optionLabel(o: HTMLOptionElement) {
    return lineText(o.label)
  }
  function allowedOption(o: HTMLOptionElement) {
    return !o.disabled && !excludedBy(o, 'optgroup[disabled],' + hidden)
  }

  // Use the effective submitter destination, including form-level overrides.
  // The signature never includes values entered in this or other fields.
  function destination(doc: Document, url: string, target: string | null) {
    const where = target || doc.querySelector('base[target]')?.getAttribute('target') || '_self'
    if (where.toLowerCase() !== '_self') return
    try {
      const dest = new URL(url, doc.baseURI)
      if (
        dest.protocol === location.protocol &&
        dest.origin === input.origin &&
        !dest.username &&
        !dest.password
      )
        return dest.href
    } catch {
      return
    }
    return
  }

  function toggleState(el: HTMLElement) {
    if (isNode(el, HTMLInputElement) && el.type === 'checkbox')
      return el.indeterminate ? undefined : el.checked
    const state = el.getAttribute('aria-checked') ?? el.getAttribute('aria-pressed')
    return state === 'true' ? true : state === 'false' ? false : undefined
  }

  const x = /^https:\/\/(?:www\.)?(?:x|twitter)\.com$/.test(input.origin)
  const pinterest = /^https:\/\/(?:www\.)?pinterest\.com$/.test(input.origin)
  const textControl = 'input,textarea,' + editor
  const pinPath = /^\/pin\/[1-9]\d{0,19}\/?$/
  const creating = /^\/(?:pin-creation-tool|pin-builder)\/?$/.test(location.pathname)
  const editMarker =
    '#TitleField,[data-test-id="story-pin-description"],[data-test-id="save-pin-button"]'
  const draftForm = '[data-test-id="pin-draft"],[data-test-id="pin-creation-form"],[data-draft-id]'
  const switches = ':is(input[type="checkbox"],[role="switch"],[role="checkbox"],button[aria-pressed])'
  const disclosure = switches + '[id*="ai-disclosure-switch"]'
  const pinSwitches = {
    aiDisclosure:
      disclosure +
      ':not([id*="synthetic-performer"]), [data-test-id="ai-disclosure-switch"] ' +
      switches +
      ':not([id*="synthetic-performer"])',
    syntheticPerformer: disclosure + '[id*="synthetic-performer"]',
  }
  const find = (root: HTMLElement, selector: string) =>
    Array.from(root.querySelectorAll<HTMLElement>(selector))
  const shown = (el: HTMLElement) => visible(el)
  // Only explicit editor and verification reads traverse open components.
  // Discover each root once per injected script, retaining no cross-read list.
  const components = new Map<HTMLElement, ShadowRoot[]>()
  function findControls(root: HTMLElement, selector: string) {
    let roots = components.get(root)
    if (!roots) {
      roots = []
      const scan = (part: HTMLElement | ShadowRoot) => {
        const walker = document.createTreeWalker(part, NodeFilter.SHOW_ELEMENT)
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          if (n instanceof HTMLElement && n.shadowRoot && shown(n) && !closest(n, editor))
            roots!.push(n.shadowRoot)
        }
      }
      if (root.shadowRoot && shown(root)) roots.push(root.shadowRoot)
      scan(root)
      for (const tree of roots) scan(tree)
      components.set(root, roots)
    }
    const matches = find(root, selector)
    for (const tree of roots)
      for (const el of tree.querySelectorAll<HTMLElement>(selector)) matches.push(el)
    return matches
  }
  const draftKeyOf = (root: Element) => root.getAttribute('data-draft-id') ?? root.id
  const editPinLabel = /^(?:edit pin|编辑\s*pin(?:\s*图)?|編輯\s*pin(?:\s*圖)?)$/iu
  const creationImageLabel =
    /^(?:(?:image|photo) uploaded (?:for pin creation|(?:for creating|to create) (?:a |the )?pin)|uploaded (?:image|photo) for (?:pin creation|creating (?:a )?pin)|[为為](?:创建|建立|創建)\s*pin\s*[图圖]?(?:而)?(?:上传|上傳)的(?:图片|圖片|图像|圖像))$/iu
  const creationImage = (el: HTMLElement) =>
    creationImageLabel.test(el.getAttribute('alt')?.trim() ?? '') ||
    creationImageLabel.test(el.getAttribute('aria-label')?.trim() ?? '') ||
    (el.hasAttribute('aria-labelledby') && creationImageLabel.test(controlLabel(el)))
  function pinRegions(readMedia = false) {
    const dialogs = find(document.body, dialogSelector).filter(shown)
    const edits = dialogs.filter(
      (dlg) =>
        dlg.querySelector(editMarker) ||
        (editPinLabel.test(controlLabel(dlg)) && !!dlg.querySelector(textControl)),
    )
    if (!edits.length && dialogs.length === 1) {
      const dialog = dialogs[0]!
      const read = pinInputs(dialog)
      const available = (key: PinInput) => read(key).status !== 'unavailable'
      if (
        available('title') &&
        available('description') &&
        (available('destination') || available('altText'))
      )
        edits.push(dialog)
    }
    // The design overlay can contain only the image and layer controls.
    // This exception is for a read-only preview. It cannot bind a selection
    // or borrow fields, upload notices or a draft ID from the form behind it.
    let design = false
    if (readMedia && creating && !edits.length && dialogs.length === 1) {
      const dialog = dialogs[0]!
      if (
        inPinEditor(dialog, document.body, false) &&
        findControls(dialog, 'img[alt],[aria-label],[aria-labelledby]').some(
          (el) => creationImage(el) && inPinEditor(el, dialog, false) && displayedImage(el),
        )
      ) {
        edits.push(dialog)
        design = true
      }
    }
    const view = creating ? 'create' : edits.length ? 'edit' : 'detail'
    const liveDraft = (el: HTMLElement) => shown(el) && inPinEditor(el, document.body, false)
    const roots = creating
      ? find(edits[0] ?? document.body, draftForm)
          .filter(liveDraft)
          .filter((draft) => !find(draft, draftForm).some(liveDraft))
      : edits.length
        ? edits
        : find(document.body, '[data-test-id="closeup-lego-container"]').filter(shown)
    if (creating && !roots.length && edits.length) roots.push(...edits)
    if (!roots.length && !edits.length && !dialogs.length) {
      if (creating) roots.push(document.body)
      else roots.push(...find(document.body, '[data-test-id="closeup-body"]').filter(shown))
    }
    return { dialogs, edits, view, roots, design } as const
  }
  const pinQuery = (key: string) =>
    /^(?:sent|sender|utm_(?:source|medium|campaign|content|term))$/.test(key)
  // Pinterest overlays a transparent checkbox on its visible switch.
  // This exception is limited to an actual checkbox and its own label
  // inside a single Pin editor. No hidden element can act as a proxy.
  function pinLabel(el: HTMLElement, root: HTMLElement) {
    if (
      !(el instanceof HTMLInputElement) ||
      el.type !== 'checkbox' ||
      el.closest(omit) ||
      !el.getClientRects().length ||
      !el.checkVisibility?.({ checkVisibilityCSS: true }) ||
      getComputedStyle(el).opacity !== '0'
    )
      return
    const labels = Array.from(el.labels ?? []).filter(
      (label) => root.contains(label) && label.control === el && visible(label),
    )
    if (labels.length === 1) return labels[0]
    return labels.find((label) => label.contains(el))
  }
  function pinControl(el: HTMLElement) {
    if (!pinterest || !el.matches(switches)) return
    const pinField = el.matches(pinSwitches.syntheticPerformer)
      ? ('syntheticPerformer' as const)
      : el.matches(pinSwitches.aiDisclosure)
        ? ('aiDisclosure' as const)
        : undefined
    if (!pinField) return
    if (
      !creating &&
      (!pinPath.test(location.pathname) ||
        location.hash ||
        ![...new URLSearchParams(location.search).keys()].every(pinQuery))
    )
      return
    const { dialogs, edits, view, roots } = pinRegions()
    const root = roots[0]
    if (
      view === 'detail' ||
      !root ||
      roots.length !== 1 ||
      dialogs.length > 1 ||
      (dialogs.length && !edits.length) ||
      !root.contains(el)
    )
      return
    return { pinField, root }
  }
  function disabledSwitch(el: HTMLElement, proxy?: HTMLLabelElement) {
    return (
      el.matches(':disabled,[aria-readonly="true"]') ||
      !!el.closest('[aria-disabled="true"]') ||
      !!proxy?.closest('[aria-disabled="true"]')
    )
  }
  // X may give the entire switcher one button role and delegate clicks to
  // non-tabbable cells. Never turn arbitrary mentions in the feed into actions.
  const xActive = '[data-testid="SideNav_AccountSwitcher_Button"]'
  const xList = '[data-testid="AccountSwitcher_AccountList"],[data-testid="AccountSwitcher"]'
  const xSwitch = '[data-testid="AccountSwitcher_SwitchToAccountButton"]'
  const xMenu = xList + ',' + xSwitch + ',[data-testid="Dropdown"],[role="menu"]'
  const xRow = xSwitch + ',[data-testid="UserCell"],[data-account]'
  const xCandidates =
    xSwitch + ',:is(' + xMenu + ') :is(' + xRow + '),:is(' + xList + ') > :is(div,li,button)'
  const controlTarget = (x ? actionTarget + ',' + xCandidates : actionTarget) + ',.xterm,' + codeWidgets
  function xHandle(el: HTMLElement, background = false) {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    const handles = new Set<string>()
    const active = el.matches(xActive)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const parent = n.parentElement
      if (
        !parent ||
        (background
          ? !visible(parent, excludeLabel.replace(hiddenAria, ':not(*)'))
          : !shown(parent) || !!parent.closest(excludeLabel))
      )
        continue
      if (active && parent.closest(xMenu)) continue
      for (const match of (n.nodeValue ?? '').matchAll(/(?:^|\s)(@\w{1,15})(?=\s|$)/g))
        handles.add(match[1]!)
    }
    // A visually single handle can be split into separate inline nodes
    // (e.g. the presentation prefix and identifier). Resolve only an
    // exclusive, rendered inline group containing the whole literal; do not
    // concatenate arbitrary across-row text or use mentions elsewhere.
    for (const part of el.querySelectorAll<HTMLElement>('span,bdi')) {
      if (
        !(background ? visible(part, excludeLabel.replace(hiddenAria, ':not(*)')) : shown(part)) ||
        (active && part.closest(xMenu)) ||
        part.querySelector('button,a[href],input,[role="button"],[role="menu"]')
      )
        continue
      const value = part.textContent.trim()
      if (
        /^@\w{1,15}$/.test(value) &&
        [...part.children].every(
          (child) =>
            child instanceof HTMLElement &&
            (background ? visible(child, excludeLabel.replace(hiddenAria, ':not(*)')) : shown(child)),
        )
      )
        handles.add(value)
    }
    if (handles.size === 1) return handles.values().next().value
    return
  }
  function xChoice(el: HTMLElement) {
    if (!el.closest(xMenu)) return
    // A button may itself contain several account rows. Only offer the
    // innermost row so delegated clicks reach the account that was named.
    if (el.matches(xList) || el.querySelector(xRow)) return false
    const row = el.closest(xRow)
    if (row && el !== row) return false
    if (!row && !el.matches(xCandidates)) return
    // Keep other menu commands (including "Log out @name") under their
    // original labels. A bare delegated row must have a separate handle.
    if (
      el.closest('[data-testid*="logout" i]') ||
      /^(?:log\s*out|sign\s*out|退出登录|登出|登出帳號)\s*@/iu.test(el.textContent.trim())
    )
      return
    if (
      !row &&
      ![el, ...el.querySelectorAll('span,bdi')].some((part) =>
        /^@\w{1,15}$/.test(part.textContent.trim()),
      )
    )
      return
    if (el.closest('form,a[href],:disabled,[aria-busy="true"]')) return false
    return xHandle(el) || false
  }
  // The complete, case-sensitive name is required. Only the visible handle
  // may add a single presentation prefix to a bare identifier.
  function sameAccountLabel(declared: string, label: string) {
    return declared === label || (/^[\p{L}\p{N}._-]+$/u.test(declared) && label === '@' + declared)
  }
  // Only consume the identity of an existing, explicitly marked menu
  // action. A mention, logout link or form button never gains a new ref.
  function accountChoice(el: HTMLElement) {
    const row = x ? xChoice(el) : undefined
    if (row !== undefined) return row
    if (
      !el.matches(
        'button[data-account],[role="menuitem"][data-account],[role="button"][data-account]',
      ) ||
      !closest(el, '[role="menu"],[role="listbox"]') ||
      closest(el, 'a[href],form,[role="form"],[data-draft-id],[aria-busy="true"],[data-action]') ||
      (el instanceof HTMLButtonElement && el.form) ||
      el.querySelector('button,[role="button"],a[href],[data-account]')
    )
      return
    const account = el.getAttribute('data-account')?.trim()
    const label = controlLabel(el)
    if (
      account &&
      /^[\p{L}\p{N}@._+-]{1,96}$/u.test(label) &&
      sameAccountLabel(account, label) &&
      label === lineText(el.textContent)
    )
      return label
    return
  }
  // These editors keep the actual document in a model. A tiny, often
  // transparent textarea only routes keyboard input to that model.
  function codeEditor(root: HTMLElement) {
    const kind = root.matches('.CodeMirror')
      ? 'codemirror'
      : root.matches('.monaco-editor')
        ? 'monaco'
        : 'ace'
    const [inputSelector, layerSelector, line] =
      kind === 'codemirror'
        ? ['textarea', '.CodeMirror-code', '.CodeMirror-line']
        : kind === 'monaco'
          ? ['textarea.inputarea', '.view-lines', '.view-line']
          : ['textarea.ace_text-input', '.ace_text-layer', '.ace_line']
    const inputs = root.querySelectorAll<HTMLTextAreaElement>(inputSelector)
    const layers = root.querySelectorAll<HTMLElement>(layerSelector)
    const sink = inputs[0],
      layer = layers[0]
    if (
      !sink ||
      !layer ||
      inputs.length !== 1 ||
      layers.length !== 1 ||
      sink.closest(codeWidgets) !== root ||
      layer.closest(codeWidgets) !== root ||
      sink.matches(':disabled,[hidden],[readonly],[aria-readonly=true]') ||
      sink.closest('[inert],[aria-disabled=true]') ||
      root.matches('.readonly,.ace_read-only,[aria-readonly=true]') ||
      !visible(root) ||
      !visible(layer, '[hidden],[inert],script,style,template')
    )
      return
    const prev = root.previousElementSibling
    const source =
      kind === 'codemirror' && isNode(prev, HTMLTextAreaElement) && !visible(prev) ? prev : undefined
    const parent = root.parentElement
    const adjacent =
      prev?.matches('label,legend') && visible(prev as HTMLElement) ? labelText(prev) : undefined
    const label =
      root.getAttribute('aria-label') ||
      (root.hasAttribute('aria-labelledby') && controlLabel(root, 'textbox', 'Code editor')) ||
      (source && controlLabel(source, '', '')) ||
      (parent?.querySelectorAll(codeWidgets).length === 1 && parent.getAttribute('aria-label')) ||
      adjacent ||
      (kind !== 'ace' && controlLabel(sink)) ||
      'Code editor'
    return { root, layer, sink, line, kind, label, source }
  }
  type CodeEditor = NonNullable<ReturnType<typeof codeEditor>>
  // Keep whitespace that innerText drops in terminal cells and highlighted
  // syntax. Never read nested controls, concealed text or injected markup.
  function readableLine(row: HTMLElement) {
    if (
      row.querySelector(
        'input,select,textarea,button,[contenteditable],[hidden],[inert],script,style,template,[aria-hidden="true"]',
      )
    )
      return false
    for (const part of row.querySelectorAll('*')) {
      if (
        part.childNodes.length &&
        part.checkVisibility &&
        !part.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
      )
        return false
    }
    return true
  }
  function modelText(model: CodeEditor) {
    // Compare the rendered lines, never the helper's current selection.
    const rows = model.layer.querySelectorAll<HTMLElement>(model.line)
    if (
      !rows.length ||
      model.root.querySelector('.CodeMirror-foldmarker,.ace_fold,.view-overlays .folded')
    )
      return
    // A virtualized viewport can contain the exact requested prefix.
    // The backing scroller or spacer still represents the whole document.
    const first = rows[0]!,
      last = rows[rows.length - 1]!
    if (model.kind === 'codemirror') {
      const size = model.layer.closest<HTMLElement>('.CodeMirror-sizer')
      const lines = model.layer.closest<HTMLElement>('.CodeMirror-lines')
      if (size && lines && size.offsetHeight > lines.offsetHeight + 1) return
    } else if (model.kind === 'monaco') {
      const viewport = model.layer.closest<HTMLElement>('.monaco-scrollable-element')
      const end = last.offsetTop + last.offsetHeight
      // Default Monaco adds one viewport minus a line to the document.
      if (
        first.offsetTop > 0 ||
        (viewport &&
          model.layer.offsetHeight > end + 1 &&
          (end >= viewport.clientHeight ||
            model.layer.offsetHeight > end + viewport.clientHeight - first.offsetHeight + 1))
      )
        return
    } else {
      const spacer = model.root.querySelector<HTMLElement>('.ace_scrollbar-v > :first-child')
      if (
        first.offsetTop > 0 ||
        (spacer && parseFloat(spacer.style.height) > last.offsetTop + last.offsetHeight + 1)
      )
        return
    }
    const result: string[] = []
    for (const row of rows) {
      if (!visible(row, '[hidden],[inert],script,style,template') || !readableLine(row)) return
      result.push(row.textContent.replaceAll('\u00a0', ' ').replace(/^\u200b$/u, ''))
    }
    return result.join('\n')
  }
  function sameModel(entry: Entry) {
    components.clear()
    const old = entry.model,
      live = description(entry.element)
    return (
      !!old &&
      entry.account !== null &&
      entry.account === activeOwner() &&
      live?.signature === entry.signature &&
      live.model?.sink === old.sink &&
      live.model.layer === old.layer &&
      live.model.source === old.source &&
      sameDialog(entry)
    )
  }
  async function fillModel(entry: Entry, href: string): Promise<PageOutput> {
    const model = entry.model,
      value = input.value?.replace(/\r\n?/g, '\n')
    if (
      !model ||
      input.mode !== 'fill' ||
      input.commit ||
      input.expected ||
      value === undefined ||
      typeof ClipboardEvent !== 'function' ||
      typeof DataTransfer !== 'function'
    )
      return { ok: false, code: 'blocked' }
    const { root, sink, layer } = model
    const current = () => {
      if (
        href !== location.href ||
        !sameModel(entry) ||
        root.closest('[aria-busy=true]') ||
        (input.deadline !== undefined && Date.now() >= input.deadline)
      )
        return
      const b = box(root)
      return b && editableHit(root, b) ? b : undefined
    }
    const focused = () => (sink.getRootNode() as Document | ShadowRoot).activeElement === sink
    const allowed = async () => !recheckOwnership || (await checkAccess()) === true
    if (!current()) root.scrollIntoView?.({ block: 'center', inline: 'nearest', behavior: 'instant' })
    const target = current()
    if (!target) return { ok: false, code: 'blocked' }
    const before = modelText(model)
    HTMLElement.prototype.focus.call(sink, { preventScroll: true })
    // The task shield releases a focused iframe at the next microtask.
    // Keep its focus, selection and paste in this one ownership-checked turn.
    const inFrame = root.ownerDocument !== document
    if (recheckOwnership && !inFrame) await new Promise<void>((resolve) => setTimeout(resolve, 0))
    if (!inFrame && !(await allowed())) return { ok: false, code: 'scope' }
    if (!focused() || !current() || before !== modelText(model)) return { ok: false, code: 'stale' }
    // A synthetic shortcut has no browser default. Only proceed when the
    // editor consumed Select All. Never overwrite its DOM or its input sink.
    const key = {
      key: 'a',
      code: 'KeyA',
      metaKey: true,
      keyCode: 65,
      which: 65,
      bubbles: true,
      cancelable: true,
      composed: true,
    }
    const handled = !sink.dispatchEvent(new KeyboardEvent('keydown', key))
    if (!focused() || !current()) return { ok: false, code: 'stale' }
    sink.dispatchEvent(new KeyboardEvent('keyup', key))
    if (!handled) return { ok: false, code: 'blocked' }
    if (!inFrame && !(await allowed())) return { ok: false, code: 'scope' }
    if (!focused() || !current() || before !== modelText(model)) return { ok: false, code: 'stale' }
    if (value) {
      const data = new DataTransfer()
      data.setData('text/plain', value)
      sink.dispatchEvent(
        new ClipboardEvent('paste', {
          clipboardData: data,
          bubbles: true,
          cancelable: true,
          composed: true,
        }),
      )
    } else {
      // Pasting an empty string is a no-op in many code editors.
      const del = {
        key: 'Backspace',
        code: 'Backspace',
        keyCode: 8,
        which: 8,
        bubbles: true,
        cancelable: true,
        composed: true,
      }
      sink.dispatchEvent(new KeyboardEvent('keydown', del))
      if (focused() && current()) sink.dispatchEvent(new KeyboardEvent('keyup', del))
    }
    // Monaco queues its paint. Wait solely for a model update or the
    // injection deadline. Never replay a paste that the app may have handled.
    if (recheckOwnership && input.deadline && current() && modelText(model) !== value) {
      const left = input.deadline - Date.now()
      if (left > 0)
        await new Promise<void>((resolve) => {
          const done = () => {
            observer.disconnect()
            clearTimeout(timer)
            resolve()
          }
          const observer = new MutationObserver(() => {
            if (!current() || modelText(model) === value) done()
          })
          const timer = setTimeout(done, left)
          observer.observe(layer, { childList: true, subtree: true, characterData: true })
        })
    }
    if (!(await allowed())) return { ok: false, code: 'scope' }
    if (focused() && current()) HTMLElement.prototype.blur.call(sink)
    if (recheckOwnership) await new Promise<void>((resolve) => setTimeout(resolve, 0))
    if (!(await allowed())) return { ok: false, code: 'scope' }
    return current() &&
      modelText(model) === value &&
      !root.matches('[aria-invalid=true]') &&
      !sink.matches('[aria-invalid=true]')
      ? { ok: true, target }
      : { ok: false, code: 'unconfirmed' }
  }

  // xterm's textarea is a transient keyboard sink. It is never the transcript,
  // an ordinary text field, or a target for a click selected from the page.
  function terminalFor(root: HTMLElement) {
    if (
      !root.matches('.xterm') ||
      !visible(root) ||
      root.querySelector('.xterm') ||
      root.closest('a[href],button,form,[contenteditable="true"]') ||
      !root.querySelector(':scope > .xterm-viewport')
    )
      return
    const screens = root.querySelectorAll<HTMLElement>(
      ':scope > .xterm-screen,:scope > .xterm-scrollable-element > .xterm-screen',
    )
    const screen = screens[0]
    const inputs = root.querySelectorAll<HTMLTextAreaElement>('textarea.xterm-helper-textarea')
    const sink = inputs[0]
    if (
      screens.length !== 1 ||
      !screen ||
      !visible(screen) ||
      inputs.length !== 1 ||
      !sink ||
      !screen.querySelector(':scope > .xterm-helpers > textarea.xterm-helper-textarea') ||
      sink.form ||
      sink.matches('[hidden],:disabled') ||
      sink.closest('[inert]')
    )
      return
    const render = screen.querySelectorAll<HTMLElement>(
      ':scope > .xterm-rows,:scope > canvas.xterm-text-layer,:scope > canvas:not([class]),:scope > canvas[class=""]',
    )
    const layer = render[0]
    if (
      render.length !== 1 ||
      !layer ||
      (layer instanceof HTMLCanvasElement &&
        !layer.matches('.xterm-text-layer') &&
        !screen.querySelector(':scope > canvas.xterm-link-layer'))
    )
      return
    const trees = root.querySelectorAll<HTMLElement>(
      ':scope > .xterm-accessibility > .xterm-accessibility-tree[role="list"]',
    )
    if (trees.length > 1) return
    const tree = trees[0]
    const panel = root.closest('[data-session-id],[data-terminal-id],[role="tabpanel"]')
    const session = [
      panel?.id,
      panel?.getAttribute('data-session-id'),
      panel?.getAttribute('data-terminal-id'),
      root.getAttribute('data-session-id'),
      root.getAttribute('data-terminal-id'),
    ]
    return { root, screen, sink, layer, tree, panel, session }
  }
  type Terminal = NonNullable<ReturnType<typeof terminalFor>>
  function terminalBounds(entry: Entry) {
    const old = entry.terminal
    if (
      !old ||
      !sameDialog(entry) ||
      old.root.ownerDocument !== document ||
      old.root.closest('[aria-busy="true"],[aria-disabled="true"]') ||
      entry.account === null ||
      entry.account !== activeOwner()
    )
      return
    const term = terminalFor(entry.element)
    if (
      !term ||
      term.sink !== old.sink ||
      term.screen !== old.screen ||
      term.layer !== old.layer ||
      term.panel !== old.panel ||
      term.tree !== old.tree ||
      description(entry.element)?.signature !== entry.signature
    )
      return
    const bounds = box(term.screen)
    return bounds && hitTest(term.root, bounds) ? bounds : undefined
  }
  function terminalCanvas(canvas: HTMLCanvasElement, frame?: ImageBitmap): TerminalFrame | undefined {
    // One bit per pixel fits in the authenticated 256 KiB native frame.
    // No tab or screen capture, page-world script, external URL or disk.
    const r = canvas.getBoundingClientRect()
    const w = canvas.width,
      h = canvas.height
    if (
      !w ||
      !h ||
      !visible(canvas, hidden) ||
      !r.width ||
      !r.height ||
      (frame && (frame.width !== w || frame.height !== h))
    )
      return
    const sx = Math.max(0, Math.ceil((-r.left * w) / r.width))
    const sy = Math.max(0, Math.ceil((-r.top * h) / r.height))
    const sw = Math.min(w, Math.floor(((innerWidth - r.left) * w) / r.width)) - sx
    const sh = Math.min(h, Math.floor(((innerHeight - r.top) * h) / r.height)) - sy
    if (sw < 1 || sh < 1) return
    const scale = Math.min(1, 2048 / sw, 2048 / sh, Math.sqrt(1310720 / (sw * sh)))
    const columns = Math.floor(sw * scale),
      rows = Math.floor(sh * scale)
    if (!columns || !rows) return
    try {
      const ctx = new OffscreenCanvas(columns, rows).getContext('2d', { willReadFrequently: true })
      if (!ctx) return
      ctx.drawImage(frame ?? canvas, sx, sy, sw, sh, 0, 0, columns, rows)
      const rgba = ctx.getImageData(0, 0, columns, rows).data
      // Estimate a background per scanline from a small color histogram.
      // This works for both dark and light themes, including colored prompts.
      const packed = new Uint8Array(Math.ceil((rows * columns) / 8))
      const frequency = new Uint16Array(4096)
      let ink = 0
      for (let y = 0; y < rows; y++) {
        if (input.deadline !== undefined && Date.now() >= input.deadline) return
        let mode = 0,
          bg = 4 * y * columns
        frequency.fill(0)
        for (let x = 0; x < columns; x++) {
          const p = (y * columns + x) * 4
          const bucket = ((rgba[p]! >> 4) << 8) | ((rgba[p + 1]! >> 4) << 4) | (rgba[p + 2]! >> 4)
          const n = frequency[bucket]! + 1
          frequency[bucket] = n
          if (n > mode) {
            mode = n
            bg = p
          }
        }
        for (let x = 0; x < columns; x++) {
          const idx = y * columns + x,
            p = idx * 4
          const distance = Math.max(
            Math.abs(rgba[p]! - rgba[bg]!),
            Math.abs(rgba[p + 1]! - rgba[bg + 1]!),
            Math.abs(rgba[p + 2]! - rgba[bg + 2]!),
            Math.abs(rgba[p + 3]! - rgba[bg + 3]!),
          )
          if (distance < 60 || !rgba[p + 3]) continue
          ink++
          packed[idx >> 3] = packed[idx >> 3]! | (1 << (idx & 7))
        }
      }
      if (!ink) return
      let raw = ''
      for (let i = 0; i < packed.length; i += 8192)
        raw += String.fromCharCode(...packed.subarray(i, i + 8192))
      return {
        source: 'canvas',
        width: columns,
        height: rows,
        bits: btoa(raw),
        truncated: sw !== w || sh !== h,
      }
    } catch {
      return
    }
  }
  // A non-preserved WebGL buffer is normally blank after compositing. On
  // explicit request only, take one natural repaint of the same canvas.
  // No page input, redraw, tab capture, recorder or continuous frame rate.
  async function terminalRepaint(entry: Entry, cache: Cache): Promise<PageOutput> {
    const canvas = entry.terminal?.layer
    const unavailable: PageOutput = { ok: false, code: 'terminal_unavailable' }
    if (
      !(canvas instanceof HTMLCanvasElement) ||
      canvas.className ||
      typeof ImageCapture !== 'function' ||
      !visible(canvas, hidden) ||
      !box(canvas) ||
      !input.deadline ||
      !recheckOwnership
    )
      return unavailable
    // Keep half the injection budget for ownership checks and pixel packing.
    const remaining = Math.floor((input.deadline - Date.now()) / 2)
    if (remaining <= 0) return unavailable
    let stream: MediaStream | undefined, timer: ReturnType<typeof setTimeout> | undefined
    let bitmap: ImageBitmap | undefined,
      closed = false
    try {
      stream = canvas.captureStream(0)
      const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack | undefined
      if (!track) return unavailable
      const capture = new ImageCapture(track) as ImageCapture & {
        grabFrame?: () => Promise<ImageBitmap>
      }
      if (typeof capture.grabFrame !== 'function') return unavailable
      const waiting = capture.grabFrame().then((image) => {
        if (!closed) return image
        image.close()
        return undefined
      })
      track.requestFrame()
      bitmap = await Promise.race([
        waiting,
        new Promise<undefined>((resolve) => {
          timer = setTimeout(resolve, remaining)
        }),
      ])
      if (!bitmap || Date.now() >= input.deadline) return unavailable
      track.stop()
      if ((await checkAccess()) !== true) return { ok: false, code: 'scope' }
      components.clear()
      if (cache !== isolated.__tabnipView || location.href !== cache.href || !terminalBounds(entry))
        return { ok: false, code: 'stale' }
      const terminalFrame = terminalCanvas(canvas, bitmap)
      return terminalFrame ? { ok: true, terminalFrame } : unavailable
    } catch {
      return unavailable
    } finally {
      closed = true
      clearTimeout(timer)
      bitmap?.close()
      stream?.getTracks().forEach((track) => track.stop())
    }
  }
  function terminalOutput(term: Terminal): TerminalFrame | undefined {
    const { layer, tree, screen } = term
    if (
      !(layer instanceof HTMLCanvasElement) &&
      !visible(layer, '[hidden],[inert],script,style,template')
    )
      return
    const rows = layer instanceof HTMLCanvasElement ? tree : layer
    if (rows && !rows.closest('[hidden],[inert]')) {
      const lines: string[] = []
      const area = screen.getBoundingClientRect()
      let truncated = false,
        total = 0
      for (const row of rows.children) {
        if (
          !(row instanceof HTMLElement) ||
          row.hidden ||
          row.matches('[aria-hidden="true"]') ||
          (rows === tree && !row.matches('[role="listitem"]')) ||
          row.querySelector('input,select,textarea,script,style,[contenteditable]')
        )
          continue
        if (rows !== tree) {
          const rect = row.getBoundingClientRect()
          if (rect.bottom <= Math.max(0, area.top) || rect.top >= Math.min(innerHeight, area.bottom)) {
            truncated = true
            continue
          }
          if (!visible(row, '[hidden],[inert],script,style,template')) continue
        }
        // xterm 4 renders a space as an individual, empty-looking span.
        // innerText drops these and can change the meaning of a command.
        if (!readableLine(row)) {
          truncated = true
          continue
        }
        const line = row.textContent.replaceAll('\u00a0', ' ').trimEnd()
        total += line.length + 1
        if (total > 12000) {
          truncated = true
          break
        }
        lines.push(line)
      }
      const text = lines.join('\n').trimEnd()
      if (text.trim()) return { source: rows === tree ? 'accessibility' : 'rows', text, truncated }
    }
    return
  }
  // xterm schedules its accessibility tree separately. In a background
  // tab even a painted canvas may still have empty list items. Give that
  // same tree one chance to paint before transcribing the pixels.
  async function terminalPending(entry: Entry, cache: Cache): Promise<PageOutput> {
    const term = entry.terminal!
    const { layer, tree } = term
    const rows = layer instanceof HTMLCanvasElement ? tree : layer
    if (recheckOwnership && rows && input.deadline) {
      const remaining = Math.floor((input.deadline - Date.now()) / 2)
      if (remaining > 0)
        await new Promise<void>((resolve) => {
          const done = () => {
            observer.disconnect()
            clearTimeout(timer)
            resolve()
          }
          const observer = new MutationObserver(done)
          const timer = setTimeout(done, remaining)
          observer.observe(rows, { subtree: true, characterData: true, childList: true })
        })
      if ((await checkAccess()) !== true) return { ok: false, code: 'scope' }
      components.clear()
      if (
        cache !== isolated.__tabnipView ||
        location.href !== cache.href ||
        Date.now() >= input.deadline ||
        !terminalBounds(entry)
      )
        return { ok: false, code: 'stale' }
      const terminalFrame = terminalOutput(term)
      if (terminalFrame) return { ok: true, terminalFrame }
    }
    const frame = layer instanceof HTMLCanvasElement ? terminalCanvas(layer) : undefined
    return frame ? { ok: true, terminalFrame: frame } : terminalRepaint(entry, cache)
  }
  function terminalInput(entry: Entry, href: string): PageOutput | Promise<PageOutput> {
    const term = entry.terminal
    const enter = input.mode === 'enter'
    const value = input.value
    if (
      !term ||
      input.expected ||
      input.commit ||
      input.submission ||
      (enter
        ? value !== undefined
        : input.mode !== 'fill' || !value || /[\x00-\x1f\x7f-\x9f\u2028\u2029]/u.test(value))
    )
      return { ok: false, code: 'blocked' }
    const { sink, screen } = term
    const valid = () => {
      components.clear()
      if (
        href !== location.href ||
        sink.readOnly ||
        sink.closest('[aria-readonly="true"]') ||
        screen.querySelector('.composition-view.active') ||
        (input.deadline !== undefined && Date.now() >= input.deadline)
      )
        return
      return terminalBounds(entry)
    }
    if (!box(screen))
      screen.scrollIntoView?.({ block: 'center', inline: 'nearest', behavior: 'instant' })
    if (!valid()) return { ok: false, code: 'stale' }
    HTMLElement.prototype.focus.call(sink, { preventScroll: true })
    const dispatch = (): PageOutput => {
      const target = valid()
      const focused = () => (sink.getRootNode() as ShadowRoot | Document).activeElement === sink
      if (!target || !focused()) return { ok: false, code: 'stale' }
      if (enter) {
        const key = {
          key: 'Enter',
          code: 'Enter',
          keyCode: 13,
          which: 13,
          bubbles: true,
          composed: true,
          cancelable: true,
        }
        sink.dispatchEvent(new KeyboardEvent('keydown', key))
        if (valid() && focused()) sink.dispatchEvent(new KeyboardEvent('keyup', key))
      } else {
        if (typeof ClipboardEvent !== 'function' || typeof DataTransfer !== 'function')
          return { ok: false, code: 'blocked' }
        const clipboardData = new DataTransfer()
        clipboardData.setData('text/plain', value!)
        sink.dispatchEvent(
          new ClipboardEvent('paste', {
            clipboardData,
            bubbles: true,
            cancelable: true,
            composed: true,
          }),
        )
      }
      return { ok: true, target }
    }
    return recheckOwnership
      ? checkAccess().then((ok): PageOutput => (ok === true ? dispatch() : { ok: false, code: 'scope' }))
      : dispatch()
  }
  function description(el: HTMLElement) {
    // Uploads and terminals have separate top-level delivery/receipt paths.
    if ((el.ownerDocument !== document || exposedOverlay) && el.matches('input[type=file],.xterm'))
      return
    const model = el.matches(codeWidgets) ? codeEditor(el) : undefined
    if (!model && el.closest(codeWidgets)) return
    const terminal = el.matches('.xterm') ? terminalFor(el) : undefined
    if (!terminal && el.closest('.xterm,.xterm-helper-textarea')) return
    const file = isNode(el, HTMLInputElement) && el.type === 'file'
    const account = accountChoice(el)
    if (account === false) return
    // A styled label can itself advertise a button role. Only the actual
    // disclosure control may issue a ref, even when its label has tabindex.
    if (pinterest) {
      const owner = el.closest('label')?.control
      if (
        owner &&
        owner !== el &&
        (owner.matches(pinSwitches.aiDisclosure) || owner.matches(pinSwitches.syntheticPerformer))
      )
        return
    }
    const pin = pinControl(el)
    const direct = file || visible(el)
    const proxy = !direct && pin ? pinLabel(el, pin.root) : undefined
    if (
      !el.isConnected ||
      (!direct && !proxy) ||
      (pin &&
        (pin.root.contains(el.closest('[aria-busy="true"]')) ||
          disabledSwitch(el, proxy) ||
          toggleState(el) === undefined ||
          el.querySelector(switches) ||
          (isNode(el, HTMLButtonElement) && el.form && el.type !== 'button') ||
          proxy?.closest('a[href],button') ||
          find(pin.root, pinSwitches[pin.pinField]).filter(
            (node) => shown(node) || pinLabel(node, pin.root),
          ).length !== 1)) ||
      el.matches(':disabled,[aria-readonly="true"]') ||
      (el.closest('a[href]') && !isNode(el, HTMLAnchorElement)) ||
      el.closest('[inert],[aria-disabled="true"]')
    )
      return
    let role: string
    let checked: boolean | undefined
    let caption: string | undefined
    let route: string | undefined
    let method: string | undefined
    if (model) role = 'textbox'
    else if (terminal) role = 'terminal'
    else if (isNode(el, HTMLInputElement)) {
      if (el.type === 'hidden' || el.type === 'password') return
      if (file) role = 'file'
      else if (['submit', 'image', 'reset', 'button'].includes(el.type)) {
        role = 'button'
        caption = el.type === 'image' ? el.alt : el.value
      } else if (el.type === 'checkbox' || el.type === 'radio') {
        if (el.indeterminate) return
        role = el.type
        checked = el.checked
      } else {
        if (el.readOnly) return
        role = el.type === 'search' ? 'searchbox' : 'textbox'
      }
    } else if (isNode(el, HTMLTextAreaElement)) {
      if (el.readOnly) return
      role = 'textbox'
    } else if (isNode(el, HTMLSelectElement)) role = 'select'
    else if (el.matches(editor) || designBody(el)) role = 'textbox'
    else if (isNode(el, HTMLAnchorElement) && el.hasAttribute('href')) {
      route = destination(el.ownerDocument, el.href, el.getAttribute('target'))
      if (!route) return
      role = 'link'
    } else {
      checked = toggleState(el)
      const switchRole = el.matches('[role="switch"],[role="checkbox"]')
      if (switchRole && checked === undefined) return
      role = pin || switchRole ? 'checkbox' : 'button'
    }

    if (
      (isNode(el, HTMLButtonElement) || isNode(el, HTMLInputElement)) &&
      (el.type === 'submit' || el.type === 'image') &&
      el.form
    ) {
      const form = el.form
      // An input named getAttribute may shadow the form method.
      const attr = (name: string) => Element.prototype.getAttribute.call(form, name)
      method = el.getAttribute('formmethod') ?? attr('method') ?? 'get'
      if (method.toLowerCase() !== 'dialog') {
        const action = el.getAttribute('formaction') ?? attr('action')
        const target = el.getAttribute('formtarget') ?? attr('target')
        route = destination(el.ownerDocument, action || el.ownerDocument.URL, target)
        if (!route) return
      }
    }
    const label = model
      ? model.label
      : terminal
        ? el.getAttribute('aria-label') || terminal.sink.getAttribute('aria-label') || 'Terminal'
        : (account ?? controlLabel(el, role, caption, pin?.pinField))
    // Only the label is sent to the client. Bind a choice to its original
    // identity so that a replacement with the same text cannot inherit a ref.
    const choices = isNode(el, HTMLSelectElement)
      ? Array.from(el.options).filter(allowedOption)
      : undefined
    return {
      role,
      label: clip(lineText(label) || pin?.pinField || role, 96),
      terminal,
      model,
      accountSwitch: !!account,
      submitter: /^(?:submit|publish|post|send)$/iu.test(el.getAttribute('data-action') ?? '')
        ? (true as const)
        : method?.toLowerCase() === 'post'
          ? ('post-form' as const)
          : undefined,
      pinField: pin?.pinField,
      proxy,
      checked,
      options:
        checked === undefined || role === 'button'
          ? choices?.map(optionLabel)
          : role === 'checkbox'
            ? ['checked', 'unchecked']
            : ['checked'],
      signature: JSON.stringify([
        role,
        el.id,
        terminal?.session,
        model?.kind,
        account,
        pin?.pinField,
        el.getAttribute('name'),
        el.getAttribute('role'),
        label,
        route,
        method,
        checked,
        checked !== undefined && isNode(el, HTMLInputElement) ? el.value : null,
        choices?.map((o) => [o.index, o.label, o.value]),
        el.getAttribute('type'),
        el.getAttribute('form'),
        file && [el.accept, el.multiple, el.webkitdirectory],
        el.getAttribute('download'),
        el.getAttribute('aria-pressed'),
        el.getAttribute('aria-checked'),
        el.getAttribute('aria-expanded'),
        el.getAttribute('data-id'),
        el.getAttribute('data-action'),
        closest(el, '[data-draft-id]')?.getAttribute('data-draft-id'),
      ]),
    }
  }

  const unavailable = (reason: Extract<PinField, { status: 'unavailable' }>['reason']): PinField => ({
    status: 'unavailable',
    reason,
  })
  const missing = unavailable('not_exposed')
  const fieldText = (value: string, detail = false): PinField => {
    if (value.length > 4096 || /[\ud800-\udfff]/u.test(value)) return unavailable('unsupported')
    if (!value || (detail && !value.trim())) return detail ? missing : { status: 'empty' }
    return { status: 'value', value }
  }
  const readText = (el: HTMLElement, detail = false): PinField => {
    if (isNode(el, HTMLInputElement) || isNode(el, HTMLTextAreaElement)) {
      if (
        isNode(el, HTMLInputElement) &&
        !['text', 'search', 'url', 'email', 'tel', 'number'].includes(el.type)
      )
        return unavailable('unsupported')
      return fieldText(el.value, detail)
    }
    // innerText alone can include transparent descendants. Do not read
    // nested fields, hidden instructions, placeholders or mixed widgets.
    if (el.querySelector('input,textarea,select,' + editor)) return unavailable('unsupported')
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (input.deadline !== undefined && Date.now() > input.deadline) return unavailable('loading')
      if (n.nodeValue?.trim() && (!isNode(n.parentElement, HTMLElement) || !visible(n.parentElement)))
        return unavailable('not_visible')
    }
    return fieldText(
      el.matches(editor) || designBody(el) ? editorText(el) : (el.innerText ?? el.textContent ?? ''),
      detail,
    )
  }

  // The list and counter are resolved identically for an edit and a
  // subsequent independent receipt. Never treat suggestions as chips.
  function tagEditor(el: HTMLElement, label: string, parts?: string[]) {
    const widget =
      'ytcp-free-text-chip-bar,ytcp-tag-input,[data-tag-input],[data-chip-input],.tag-input,.tags-input,.chip-input'
    const root = el.getRootNode()
    const bar =
      el.parentElement?.closest(widget) ??
      (isNode(root, ShadowRoot) && root.host.matches(widget) ? root : null)
    const tags =
      bar ||
      el.matches(widget) ||
      /^(?:(?:add |video )?tags?|(?:添加|新增|视频|影片)?(?:标签|標籤))$/iu.test(label)
    if (!tags) return
    const group = '.chip-editor,.tag-editor,[data-chip-editor],[data-tag-editor]'
    const scope = bar ?? el.closest(group) ?? el.parentElement
    if (!scope) return
    // A label often wraps just the field. Only follow a dedicated chip list
    // beside that wrapper, or a list explicitly owned by this editor.
    const lists =
      '.chips,.tags,.chip-list,.tag-list,#chips,#tags,#chip-list,#tag-list,[data-chips],[data-tags],[data-chip-list],[data-tag-list]'
    const suggestions =
      '[role="listbox"],[role="option"],[role="menu"],datalist,.suggestions,[data-suggestions]'
    const chipSelector = 'ytcp-chip,mat-chip,md-input-chip,.chip,.tag-chip,[data-chip],[data-tag]'
    const localList = (node: Element | null): node is HTMLElement => {
      if (
        !isNode(node, HTMLElement) ||
        node.matches('input,textarea,' + editor) ||
        node.closest(suggestions + ',' + hidden) ||
        node.querySelector('input,textarea,' + editor)
      )
        return false
      const owner = node.closest(widget + ',' + group + ',form')
      return !owner || owner.contains(el)
    }
    const findLists = () => {
      const ids = [el.getAttribute('aria-controls'), el.getAttribute('aria-owns')].join(' ').trim()
      if (ids) {
        const linked = [...new Set(ids.split(/\s+/))]
          .map((id) => (root as Document | ShadowRoot).getElementById(id))
          .filter(
            (node): node is HTMLElement =>
              localList(node) && node.matches(lists + ',[role="list"],ul,ol'),
          )
        if (linked.length) return linked
      }
      const inside = Array.from(scope.querySelectorAll(lists)).filter(localList)
      if (
        inside.length ||
        !isNode(scope, Element) ||
        scope.matches(group + ',form') ||
        scope.querySelector(chipSelector)
      )
        return inside
      return [scope.previousElementSibling, scope.nextElementSibling].filter(
        (node): node is HTMLElement =>
          localList(node) &&
          (node.matches(lists) ||
            (scope.matches('label,' + widget) &&
              Array.from(node.children).some((c) => c.matches(chipSelector)))),
      )
    }
    const candidates = findLists()
    const list = candidates[0]
    const wrapper = isNode(scope, Element) && scope.matches('label,' + widget)
    const container =
      el.closest('ytcp-form-input-container') ??
      (scope.parentElement && (list?.parentElement === scope.parentElement || (wrapper && !list && !bar))
        ? scope.parentElement
        : scope)
    const zeroCount = () =>
      Array.from(
        container.querySelectorAll<HTMLElement>(
          '[data-tag-count],[data-counter],.counter,[id="counter"],[id="character-counter"]',
        ),
      ).some((node) => visible(node) && /^0\s*\/\s*\d+$/u.test(node.innerText.trim()))
    const requested = parts && new Set(parts)
    // Read complete chips, excluding their remove controls. Ignore free
    // text, autocomplete options and the value of the input itself.
    const chipText = (chip: HTMLElement) => {
      const label =
        (chip.shadowRoot ?? chip).querySelector<HTMLElement>(
          '[id="chip-text"],.chip-text,.chip-label,[data-chip-label]',
        ) ?? chip
      if (!visible(label)) return ''
      const remove = 'button,[role="button"],.remove,[data-remove]'
      if (!label.querySelector(remove)) return label.innerText.trim().replace(/\s*[×✕]$/u, '')
      const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT)
      let text = ''
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement
        if (parent && visible(parent) && !parent.closest(remove)) text += node.nodeValue
      }
      return text.trim()
    }
    const observe = (): { committed: string[]; uncertain: string[]; ambiguous?: boolean } => {
      // Some editors mount or replace the list in the keydown handler.
      const current = findLists()
      if (current.length > 1 || (list && !current.length))
        return { committed: [], uncertain: parts ?? [], ambiguous: true }
      const region = current[0] ?? scope
      const selector =
        current.length || (isNode(scope, Element) && scope.matches(lists))
          ? chipSelector + ',.tag,:scope > :is(span,li,div,[role="listitem"])'
          : chipSelector + ',:scope > .tag'
      const counts = new Map<string, number>()
      let counted: HTMLElement | undefined
      for (const chip of region.querySelectorAll<HTMLElement>(selector)) {
        // A chip and a nested label can both match. Count only one.
        if (
          counted?.contains(chip) ||
          chip.contains(el) ||
          el.contains(chip) ||
          chip.closest(suggestions) ||
          !visible(chip)
        )
          continue
        const owner = chip.closest(widget + ',' + group + ',form')
        if (owner && !owner.contains(el)) continue
        const text = chipText(chip)
        if (!text || (requested && !requested.has(text))) continue
        counted = chip
        counts.set(text, (counts.get(text) ?? 0) + 1)
      }
      const zero = counts.size > 0 && zeroCount()
      const names = parts ?? Array.from(counts.keys())
      const committed = names.filter((s) => !zero && counts.get(s) === 1)
      const uncertain = names.filter((s) => counts.has(s) && (zero || counts.get(s) !== 1))
      return { committed, uncertain }
    }

    const concealed =
      !parts &&
      !candidates.length &&
      Array.from(scope.querySelectorAll<HTMLElement>(lists + ',' + chipSelector)).some(
        (node) => !node.closest(suggestions) && !visible(node),
      )
    return { scope, list, container, observe, concealed, ambiguous: candidates.length > 1 }
  }

  // Receipts read live properties, never defaultValue or a placeholder.
  // Normal snapshots remain value-free.
  // A field can be replaced while a card preview is being drawn. Only
  // re-resolve a uniquely labelled text control in its original live draft.
  // This token is deliberately separate from the entry used for all writes.
  type ReadBinding = {
    id: string
    label: HTMLElement
    owner: HTMLElement
    draft: HTMLElement
    kind: string
  }
  function fieldBinding(entry: Entry, node: HTMLElement): ReadBinding | undefined {
    const owner = isolated.__tabnipOwner
    const root = entry.anchor.draft
    if (
      !entry.account ||
      !owner ||
      !('node' in owner) ||
      !entry.anchor.draftId ||
      entry.model ||
      entry.terminal ||
      entry.proxy ||
      entry.scope?.frame ||
      node.getRootNode() !== document ||
      !(root instanceof HTMLElement) ||
      !root.contains(node) ||
      !node.matches('textarea,input[type=text],' + editor) ||
      !node.id ||
      node.matches(':disabled,[readonly],[aria-readonly=true],[aria-disabled=true]') ||
      closest(node, '[inert],[aria-busy=true],.xterm,' + codeWidgets) ||
      !shown(node)
    )
      return
    const member = owner.node.deref()
    if (!member || !shown(member) || oneIdentifier(document, node.id) !== node) return
    const fields = findControls(root, 'textarea,input[type=text],[role=textbox],' + editor).filter(shown)
    if (fields.length !== 1 || fields[0] !== node) return
    const native = node instanceof HTMLTextAreaElement || node instanceof HTMLInputElement
    const name = node.getAttribute('aria-labelledby')
    const label = native
      ? node.labels?.length === 1
        ? node.labels[0]
        : undefined
      : oneIdentifier(document, name ?? '')
    if (
      !(label instanceof HTMLElement) ||
      !shown(label) ||
      !root.contains(label) ||
      label.contains(node) ||
      !label.textContent.trim() ||
      label.childElementCount ||
      (name !== null && (name !== label.id || oneIdentifier(document, name) !== label)) ||
      (native && label.getAttribute('for') !== node.id)
    )
      return
    return { id: node.id, label, owner: member, draft: root, kind: node.localName }
  }
  function holdReadBindings(cache: Cache) {
    if (typeof MutationObserver === 'undefined') return
    let observer: MutationObserver | undefined
    for (const entry of cache.entries.values()) {
      const binding = fieldBinding(entry, entry.element)
      if (!binding) continue
      entry.readBinding = binding
      observer ??= new MutationObserver((_changes, watch) => {
        watch.disconnect()
        cache.readObserver = undefined
      })
      observer.observe(binding.owner, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: [
          'data-current-account',
          'data-active-account',
          'data-account',
          'aria-label',
          'href',
        ],
      })
      observer.observe(binding.draft, { attributes: true, attributeFilter: bindingAttributes })
      observer.observe(binding.label, {
        attributes: true,
        characterData: true,
        childList: true,
        subtree: true,
      })
    }
    cache.readObserver = observer
  }
  function refreshedField(cache: Cache, entry: Entry) {
    const b = entry.readBinding
    const watch = cache.readObserver
    if (
      !b ||
      !watch ||
      isolated.__tabnipView !== cache ||
      cache.href !== location.href ||
      (input.deadline !== undefined && Date.now() >= input.deadline) ||
      !sameAccount(entry)
    )
      return
    if (watch.takeRecords().length) {
      watch.disconnect()
      cache.readObserver = undefined
      return
    }
    const node = document.getElementById(b.id)
    if (!node || (entry.element !== node && entry.element.isConnected)) return
    const now = fieldBinding(entry, node)
    if (
      !now ||
      now.owner !== b.owner ||
      now.label !== b.label ||
      now.kind !== b.kind ||
      now.draft !== b.draft ||
      description(node)?.signature !== entry.signature
    )
      return
    // A new active modal is a new task surface. A passive wrapper can be
    // ignored only when everything outside it still has the original anchor.
    const dialog = dialogOf(node)
    let anchor = entry.anchor
    if (dialog !== anchor.dialog) {
      if (
        !dialog?.matches('[role=dialog][aria-modal=false]') ||
        !dialog.parentElement ||
        !b.draft.contains(dialog) ||
        dialogOf(dialog.parentElement) !== anchor.dialog ||
        dialog.querySelector('form,[role=form],[data-draft-id],button,[role=button],input[type=file]')
      )
        return
      anchor = { ...anchor, dialog }
    }
    if (!sameDialog({ ...entry, element: node, anchor })) return
    const field = readField(node)
    if (field.status !== 'empty' && !(field.status === 'value' && typeof field.value === 'string'))
      return
    return { node, field }
  }
  async function readReplacement(cache: Cache, entry: Entry): Promise<PageOutput> {
    const stale = { ok: false, code: 'stale' } as const
    const first = refreshedField(cache, entry)
    if (!first) return stale
    if (recheckOwnership && (await checkAccess()) !== true) return { ok: false, code: 'scope' }
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    components.clear()
    const second = refreshedField(cache, entry)
    if (
      !second ||
      first.node !== second.node ||
      JSON.stringify(first.field) !== JSON.stringify(second.field)
    )
      return stale
    // Consume the stale reference. Even reinserting the old node must not restore a write target.
    cache.entries.delete(input.ref!)
    return { ok: true, field: second.field }
  }

  function readField(el: HTMLElement): FieldReceipt {
    if (!el.isConnected) return unavailable('not_exposed')
    if (closest(el, '[aria-busy="true"]')) return unavailable('loading')
    if (isNode(el, HTMLInputElement) && el.type === 'file') {
      const count = el.files?.length
      return count === undefined
        ? unavailable('unsupported')
        : count
          ? { status: 'present', count }
          : { status: 'empty' }
    }
    const pin = pinControl(el)
    if (!shown(el) && !(pin && pinLabel(el, pin.root))) return unavailable('not_visible')
    if (el.matches(switches) || el.matches('input[type="radio"]')) {
      const value = isNode(el, HTMLInputElement) && el.type === 'radio' ? el.checked : toggleState(el)
      return value === undefined
        ? unavailable('unsupported')
        : { status: 'value', value, disabled: disabledSwitch(el) }
    }
    if (isNode(el, HTMLSelectElement)) {
      const selected = Array.from(el.selectedOptions)
      if (!selected.length) return { status: 'empty' }
      if (selected.length !== 1 || !allowedOption(selected[0]!)) return unavailable('unsupported')
      return fieldText(selected[0]!.label)
    }
    if (!el.matches(textControl) && !designBody(el)) return unavailable('unsupported')
    const tags = tagEditor(el, controlLabel(el))
    if (tags) {
      if (tags.concealed) return unavailable('not_visible')
      const pending = readText(el)
      if (pending.status !== 'empty')
        return pending.status === 'unavailable' ? pending : unavailable('unsupported')
      const { committed, uncertain, ambiguous } = tags.observe()
      if (tags.ambiguous || ambiguous || uncertain.length) return unavailable('ambiguous')
      if (!committed.length) return { status: 'empty' }
      if (
        committed.join(',').length > 4096 ||
        committed.some((value) => fieldText(value).status !== 'value')
      )
        return unavailable('unsupported')
      return { status: 'value', value: committed }
    }
    return readText(el)
  }

  type PinInput = 'title' | 'description' | 'altText' | 'destination'
  // Site adapters provide names and identifiers. Create and edit use the
  // same controls as refs, including labelled and rich-text inputs.
  const pinNames: Record<PinInput, RegExp> = {
    title:
      /^(?:(?:(?:add|write|enter|create)(?: a| your)? )?(?:pin )?title|(?:请|請)?(?:(?:为你的|為你的)\s*pin\s*[图圖])?(?:添加|新增|输入|輸入|撰写|撰寫)?(?:pin\s*[图圖]?)?[标標][题題])$/iu,
    description:
      /^(?:(?:(?:add|write|enter)(?: a| your)? )?(?:detailed |pin )?description(?: for your pin)?|tell everyone what your pin is about|(?:(?:为你的|為你的)\s*pin\s*[图圖])?(?:添加|新增|输入|輸入|编写|撰写|撰寫)?(?:详细|詳細)?(?:描述|说明|說明)|(?:向大家介绍|描述)你的\s*pin\s*[图圖]|describe your pin)$/iu,
    altText:
      /^(?:(?:(?:add|write|enter) )?(?:alt(?:ernative)? ?text)(?: for your pin)?|(?:(?:为你的|為你的)\s*pin\s*[图圖])?(?:添加|新增|输入|輸入|编写|撰写|撰寫)?(?:替代文本|替代文字|替换文本|替換文字)|(?:描述|说明)(?:你的)?(?:图片|图像)(?:中的内容|内容))$/iu,
    destination:
      /^(?:(?:add (?:a |your )?)?(?:destination |website )?(?:link|url)|website|(?:添加|新增|输入|輸入)?(?:目标|目標)?(?:链接|連結|网址|網址))$/iu,
  }
  const pinMarkers: Record<PinInput, string> = {
    title:
      '#TitleField,[id^="pin-draft-title-"],[data-test-id="pin-title-input"],[data-test-id="pin-draft-title"],[data-test-id="story-pin-title"]',
    description:
      '#DescriptionField,[id^="pin-draft-description-"],[data-test-id="story-pin-description"],[data-test-id="pin-draft-description"],[data-test-id="pin-description-input"]',
    altText:
      '#AltTextField,[id^="pin-draft-alt-text-"],[data-test-id="pin-alt-text-input"],[data-test-id="story-pin-alt-text"],[data-test-id="pin-draft-alt-text"]',
    destination:
      '#WebsiteField,[id^="pin-draft-link-"],[data-test-id="storyboard-selector-link"],[data-test-id="pin-link-input"]',
  }
  // A shared rich-text component can carry a "comment" test ID even
  // when its actual textbox is the Pin description. Classify the control
  // by its own name or field marker, then check only its editor subtree.
  // A separate discussion, recommendation or search region never qualifies.
  // A side panel is independent only when it owns another editor. Never
  // drop a status merely because the current attachment uses a landmark.
  function separateDraftPanel(el: HTMLElement, root: HTMLElement) {
    const pane = closest(el, '[role="complementary"],[role="navigation"]')
    if (
      !pane ||
      inside(pane, root) ||
      closest(pane, 'figure,[data-asset-id],[data-file-id],[data-file-name]')
    )
      return false
    const owner = closest(el, '[data-draft-id],form,[role="form"]')
    return !!owner && inside(pane, owner)
  }
  function inPinEditor(el: HTMLElement, root: HTMLElement, specific: boolean) {
    if (separateDraftPanel(el, root)) return false
    let node: Element | null = el
    while (node && node !== root) {
      if (
        node.matches(
          'aside,nav,footer,[role="search"],[data-test-id*="recommend"],[data-test-id="pinrep"]',
        )
      )
        return false
      const id = node.getAttribute('data-test-id') ?? ''
      if (
        /comment/i.test(id) &&
        (!specific ||
          /(?:^|[-_])comments?(?:$|[-_]?(?:list|thread|section|composer|feed|item|replies))/i.test(id))
      )
        return false
      if (node !== el && node.matches(editor) && !specific) return false
      const tree: Node = node.getRootNode()
      node = node.parentElement ?? (tree instanceof ShadowRoot ? tree.host : null)
    }
    return node === root
  }
  function pinInputs(root: HTMLElement) {
    const candidates: Record<PinInput, HTMLElement[]> = {
      title: [],
      description: [],
      altText: [],
      destination: [],
    }
    const conflicts = new Set<HTMLElement>()
    for (const el of findControls(root, textControl)) {
      if (dialogOf(el) !== dialogOf(root)) continue
      const label = controlLabel(el)
        .replace(/\s+/gu, ' ')
        .replace(/\s*(?:(?:\(|（)(?:optional|可选|選填)(?:\)|）)|[：:*])$/iu, '')
        .trim()
      const name = (el.getAttribute('name') ?? '').replace(/[-_]/g, ' ')
      let specific = false
      const possible = (Object.keys(candidates) as PinInput[]).filter((key) => {
        const marker = el.closest(pinMarkers[key])
        const marked = !!marker && root.contains(marker)
        const named = pinNames[key].test(label)
        if (marked || (named && /pin/iu.test(label))) specific = true
        return marked || named || pinNames[key].test(name)
      })
      if (!possible.length || !inPinEditor(el, root, specific)) continue
      if (possible.length > 1) conflicts.add(el)
      for (const key of possible) candidates[key].push(el)
    }
    // Never assemble a single receipt out of unrelated forms on the same page.
    const forms = new Set(Object.values(candidates).flat().filter(shown).map(formOf).filter(Boolean))
    const more = findControls(
      root,
      'button,[role="button"],summary,[data-test-id="story-pin-show-more-options-dropdown"]',
    ).filter(
      (el) =>
        shown(el) &&
        (el.matches('[data-test-id="story-pin-show-more-options-dropdown"]') ||
          /^(?:more options|show more options|更多选项|更多選項|显示更多选项|顯示更多選項)$/iu.test(
            controlLabel(el),
          )),
    )
    const collapsed = more.some(
      (el) =>
        el.getAttribute('aria-expanded') === 'false' ||
        (el.tagName === 'SUMMARY' && !el.closest('details[open]')) ||
        (el.matches('[data-test-id="story-pin-show-more-options-dropdown"]') &&
          el.getAttribute('aria-expanded') !== 'true' &&
          !el.querySelector('[aria-expanded="true"]')),
    )
    const busy =
      !!root.closest('[aria-busy="true"]') && (root.matches('[aria-busy="true"]') || !dialogOf(root))
    return (key: PinInput): PinField => {
      const list = candidates[key],
        visible = list.filter(shown)
      if (forms.size > 1 || visible.length > 1) return unavailable('ambiguous')
      const el = visible[0]
      if (
        busy ||
        (el &&
          closest(el, '[aria-busy="true"]') &&
          (!dialogOf(root) || root.contains(closest(el, '[aria-busy="true"]')))) ||
        (!el &&
          find(root, pinMarkers[key]).some(
            (node) =>
              node.matches('[aria-busy="true"]') ||
              node.querySelector('[aria-busy="true"],[role="progressbar"]'),
          ))
      )
        return unavailable('loading')
      if (key === 'altText' && collapsed && !el) return unavailable('collapsed')
      if (!el) return list.length ? unavailable('not_visible') : missing
      if (conflicts.has(el)) return unavailable('ambiguous')
      if (el.closest('details:not([open])')) return unavailable('collapsed')
      if (key === 'destination' && !(isNode(el, HTMLInputElement) && ['text', 'url'].includes(el.type)))
        return unavailable('unsupported')
      return readText(el)
    }
  }

  // Explicit Pin receipts only. Do not expose field values through ordinary
  // reads, mix editor and detail evidence, or inspect recommendation cards.
  let draftLayer: PreviewLayer | undefined
  function readPin(currentUrl?: string, parsing = false): PageOutput {
    draftLayer = undefined
    if (!pinterest || (!currentUrl && !creating)) return { ok: false, code: 'not_pin' }
    const { dialogs, edits, view, roots, design } = pinRegions(true)
    // Do not read an editor or choose between still-mounting regions early.
    if (parsing && (dialogs.length || view !== 'detail' || roots.length !== 1))
      return { ok: false, code: 'pin_unavailable', currentUrl }
    if (roots.length > 1 || dialogs.length > 1) return { ok: false, code: 'pin_ambiguous' }
    const root = roots[0]
    if (!root || (dialogs.length && !edits.length))
      return { ok: false, code: 'pin_unavailable', currentUrl }
    const text = (el: HTMLElement) => readText(el, view === 'detail')
    const observe = (
      selector: string,
      extract: (el: HTMLElement) => PinField,
      absent: PinField = missing,
      isVisible = shown,
    ): PinField => {
      const candidates =
        view === 'detail'
          ? find(root, selector)
          : findControls(root, selector).filter(
              (el) => dialogOf(el) === dialogOf(root) && inPinEditor(el, root, false),
            )
      const matches = candidates.filter(isVisible)
      if (matches.length > 1) return unavailable('ambiguous')
      const el = matches[0]
      if (!el) return candidates.length ? unavailable('not_visible') : absent
      // Pinterest can keep the surrounding recommendations feed busy
      // after the Pin itself is ready. Respect the field's own loader.
      const busy = el.closest('[aria-busy="true"]')
      if (busy && (busy === el || (root.contains(busy) && view !== 'detail')))
        return unavailable('loading')
      const field = extract(el)
      if (
        busy &&
        root.contains(busy) &&
        field.status === 'unavailable' &&
        field.reason === 'not_exposed'
      )
        return unavailable('loading')
      return field
    }
    if (view === 'detail') {
      // Stay inside the primary Pin. Related cards and a comment editor
      // may expose the very same labels or data attributes as the detail.
      const unrelated =
        'aside,nav,footer,[role="dialog"],[data-test-id*="recommend"],[data-test-id*="comment"],[data-test-id="pinrep"]'
      const area =
        root.closest<HTMLElement>('[data-test-id="closeup-body"],[data-test-id="pin-closeup"]') ?? root
      // The open Pin can itself live in a grid. Reject a different card
      // inside the closeup, not the grid item that owns the closeup.
      const grid = area.closest('[data-grid-item]')
      const otherCard = (el: HTMLElement) =>
        el.closest('[data-grid-item]') !== grid || !!el.closest(unrelated)
      const primary = (el: HTMLElement) =>
        !otherCard(el) && !el.closest('input,textarea,select,' + editor) && shown(el)
      const summary = '[data-test-id="truncated-description"],[aria-expanded="false"]'
      const moreButton = (el: HTMLElement) =>
        el.matches('button,[role="button"]') &&
        primary(el) &&
        /^(?:查看更多|显示更多|顯示更多|更多|see more|show more|more)$/iu.test(labelText(el).trim())
      const descriptionText = (el: HTMLElement): PinField => {
        if (el.closest(summary)) return unavailable('collapsed')
        if (el.querySelector(unrelated + ',[data-grid-item]')) return missing
        if (
          el.matches('input,textarea,select,' + editor) ||
          el.querySelector('input,textarea,select,' + editor)
        )
          return unavailable('unsupported')
        if (el.matches('[aria-busy="true"]') || el.querySelector('[aria-busy="true"]'))
          return unavailable('loading')
        const buttons = find(el, 'button,[role="button"]')
        const more = buttons[0]
        // aria-expanded on a trailing "More" button describes the layout.
        // A collapsed paragraph or an explicit truncation marker is different.
        if (
          find(el, summary).some(
            (node) => node !== more || node.matches('[data-test-id="truncated-description"]'),
          )
        )
          return unavailable('collapsed')
        let field: PinField
        if (more) {
          // Read the same rendered paragraph as read. Do not append UI
          // text or treat an arbitrary interactive section as a description.
          if (buttons.length !== 1 || !moreButton(more)) return unavailable('collapsed')
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
          let raw = ''
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            if (input.deadline !== undefined && Date.now() > input.deadline)
              return unavailable('loading')
            if (more.contains(n) || !n.textContent?.trim()) continue
            if (!n.parentElement || !shown(n.parentElement)) return unavailable('not_visible')
            if (more.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING)
              return unavailable('ambiguous')
            raw += n.textContent
          }
          field = fieldText(raw.trim())
        } else field = text(el)
        if (field.status !== 'value') return field
        if (/(?:…|\.{3})\s*$/.test(String(field.value))) return unavailable('collapsed')
        // CSS can clamp the layout even though the page exposes the
        // complete text node to read. Report this distinction explicitly.
        const sibling = el.nextElementSibling
        if (
          more ||
          el.scrollHeight > el.clientHeight + 1 ||
          (sibling instanceof HTMLElement && moreButton(sibling))
        )
          return { ...field, source: 'page_text' }
        return field
      }
      // Some layouts render a localized heading followed by a plain
      // paragraph, with a separate "see more" button. Never include the
      // button, a following widget or a second section in the value.
      const labelledDescription = (): PinField => {
        const walker = document.createTreeWalker(area, NodeFilter.SHOW_TEXT)
        let label: Node | undefined
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          if (input.deadline !== undefined && Date.now() > input.deadline) return unavailable('loading')
          const el = n.parentElement
          if (!el || !/^(?:描述|說明|说明|description)[:：]?$/iu.test(n.nodeValue?.trim() ?? ''))
            continue
          if (!primary(el) || el.closest('button,a,input,textarea,select,[role="button"],' + editor))
            continue
          if (label) return unavailable('ambiguous')
          label = n
        }
        if (!label) return missing
        // Search siblings within this one section, allowing a wrapped
        // heading. Do not scan the rest of the document for arbitrary text.
        for (let node: Node | null = label; node && node !== area; node = node.parentElement) {
          if (node instanceof Element && node.matches('section,article,main,[role="region"]')) break
          let next = node.nextSibling
          while (next && next.nodeType !== Node.ELEMENT_NODE && !next.textContent?.trim())
            next = next.nextSibling
          if (!next) continue
          if (next.nodeType === Node.TEXT_NODE) {
            const line = next.textContent?.trim() ?? ''
            return /(?:…|\.{3})$/.test(line) ? unavailable('collapsed') : fieldText(line)
          }
          if (!(next instanceof HTMLElement) || otherCard(next)) return missing
          if (next.matches('h1,h2,h3,h4,h5,h6,button,a,form,[role="button"],[role="heading"]'))
            return missing
          if (!shown(next)) return unavailable('not_visible')
          if (next.querySelector('h1,h2,h3,form,[role="heading"]')) return missing
          return descriptionText(next)
        }
        return missing
      }
      const detailDescription = (): PinField => {
        for (const selector of [
          '[data-test-id="pin-description"]',
          '[data-test-id="closeup-description"]',
          '[data-test-id="pinDescription"],[data-test-id="pin-description-text"]',
        ]) {
          if (find(root, selector).some(primary))
            return observe(selector, descriptionText, missing, primary)
        }
        const labelled = labelledDescription()
        if (labelled.status !== 'unavailable' || labelled.reason !== 'not_exposed') return labelled
        if (find(root, '[data-test-id="truncated-description"]').some(primary))
          return unavailable('collapsed')
        if (
          find(root, '[data-test-id="pin-description"],[data-test-id="closeup-description"]').some(
            (el) => !otherCard(el),
          )
        )
          return unavailable('not_visible')
        return missing
      }
      const detailBoard = (): PinField => {
        const selector = '[data-test-id="pin-board-name"],[data-test-id="closeup-board-name"]'
        if (find(root, selector).some(primary)) return observe(selector, text, missing, primary)
        // A save picker identifies the displayed selection, which may
        // differ from the author's saved board. Require both its accessible
        // label and the visible name, and mark this source in the receipt.
        const names: PinField[] = []
        for (const el of find(area, 'button,[role="button"],[role="combobox"],[tabindex][aria-label]')) {
          if (!primary(el)) continue
          const name = (el.getAttribute('aria-label') || description(el)?.label)
            ?.match(
              /^(?:选择收藏位置|選擇儲存位置|選擇收藏位置|choose (?:a )?board|select (?:a )?board|choose where to save|select (?:a )?save location)\s*[:：]\s*(.+)$/iu,
            )?.[1]
            ?.trim()
          if (!name) continue
          if (el.matches('[aria-busy="true"]')) {
            names.push(unavailable('loading'))
            continue
          }
          const field = text(el)
          const container =
            el.closest<HTMLElement>('[data-test-id="board-dropdown-select-button"]') ?? el
          const matches = field.status === 'value' && String(field.value).trim() === name
          if (
            matches ||
            (field.status === 'unavailable' &&
              field.reason === 'not_exposed' &&
              find(container, 'span,div').some(
                (node) =>
                  primary(node) && node.childElementCount === 0 && node.textContent?.trim() === name,
              ))
          ) {
            const safe = fieldText(name)
            names.push(safe.status === 'value' ? { ...safe, source: 'save_picker' } : safe)
          } else if (field.status === 'unavailable') names.push(field)
        }
        return names.length > 1 ? unavailable('ambiguous') : (names[0] ?? missing)
      }
      const pin: PinReceipt = {
        view,
        title: observe(
          '[data-test-id="pinTitle"] h1,[data-test-id="closeup-title"] h1',
          text,
          missing,
          primary,
        ),
        description: detailDescription(),
        board: detailBoard(),
        altText: missing,
        destination: missing,
        aiDisclosure: missing,
        syntheticPerformer: missing,
      }
      return { ok: true, currentUrl, pin }
    }

    const switchVisible = (el: HTMLElement) => shown(el) || !!pinLabel(el, root)
    const toggle = (el: HTMLElement): PinField => {
      const value = toggleState(el)
      return value === undefined
        ? unavailable('unsupported')
        : {
            status: 'value',
            value,
            disabled: disabledSwitch(el, shown(el) ? undefined : pinLabel(el, root)),
          }
    }
    const readInput = pinInputs(root)
    const media = creating ? pinAsset(root, design) : undefined
    draftLayer = media?.layer
    if (media && input.inspect && input.view) {
      const draft = media.draftKey
      const prior = isolated.__tabnipDraft
      const account = activeOwner()
      if (
        prior?.probe === input.view &&
        (prior.href !== location.href ||
          (prior.draft && prior.draft !== draft) ||
          (prior.root && prior.root.deref() !== media.root) ||
          account !== prior.account)
      )
        return { ok: false, code: 'pin_changed' }
      isolated.__tabnipDraft = {
        probe: input.view,
        href: location.href,
        draft,
        account,
        ...(!draft && media.root !== document.body ? { root: new WeakRef(media.root) } : {}),
      }
    }
    const boardPicker = ':is([data-test-id="edit-board"],[data-test-id="board-dropdown-select-button"])'
    const pin: PinReceipt = {
      view,
      title: readInput('title'),
      description: readInput('description'),
      altText: readInput('altText'),
      board: observe(boardPicker, (el) => {
        if (find(el, '[aria-busy="true"],[role="progressbar"]').some(shown))
          return unavailable('loading')
        const buttons = find(el, 'button,[role="button"]').filter(shown)
        if (buttons.length > 1) return unavailable('ambiguous')
        const field = text(buttons[0] ?? el)
        if (
          field.status === 'empty' ||
          (field.status === 'value' &&
            /^(?:(?:图板|圖板|board)\s*)?(?:select (?:a )?board|choose (?:a )?board|选择(?:一块)?图板|選擇(?:一個)?圖板)$/i.test(
              String(field.value).trim(),
            ))
        )
          return missing
        return field
      }),
      destination: readInput('destination'),
      ...(media ? { asset: media.asset } : {}),
      aiDisclosure: observe(pinSwitches.aiDisclosure, toggle, missing, switchVisible),
      syntheticPerformer: observe(pinSwitches.syntheticPerformer, toggle, missing, switchVisible),
    }
    const expanded = find(root, '[aria-expanded="true"]').some(
      (el) =>
        shown(el) &&
        (el.matches('[data-test-id="story-pin-show-more-options-dropdown"]') ||
          /^(?:more options|show more options|更多选项|更多選項)$/iu.test(controlLabel(el))),
    )
    return {
      ok: true,
      ...(currentUrl ? { currentUrl } : {}),
      pin,
      ...(media?.pinObject ? { pinObject: media.pinObject } : {}),
      ...(input.timing && media?.issue
        ? {
            issues: media.issue === 'upload_busy' && media.busy ? busyIssues(media.busy) : [media.issue],
          }
        : {}),
      ...(expanded ? { expanded } : {}),
      ...(media?.loading ? { assetLoading: true } : {}),
      ...(media?.settling ? { assetSettling: true } : {}),
    }
  }

  const urls = new Set<string>()
  const media: MediaInfo[] = []
  let sawPlayer = false
  const youtube = /^https:\/\/(?:(?:www\.|m\.|studio\.)?youtube\.com|youtu\.be)$/.test(input.origin)
  const local = /^(?:localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)

  // Only known permalink shapes. Never transform an editor/preview path
  // into a public link. Discard share parameters, reject other query keys.
  function collect(raw: string, output = urls) {
    if (raw.length > 512 || /[\s\\%@#\p{Cc}\p{Cf}]/u.test(raw)) return
    let url: URL
    try {
      url = new URL(raw)
    } catch {
      return
    }
    const { origin, pathname, searchParams } = url
    if (!raw.startsWith(origin + '/') || url.href !== raw) return
    const keys = [...searchParams.keys()]
    if (origin === input.origin && local && !url.search && /^\/posts\/[1-9]\d{0,19}$/.test(pathname))
      output.add(origin + pathname)
    if (origin === input.origin && pinterest && pinPath.test(pathname) && keys.every(pinQuery))
      output.add(origin + pathname.replace(/\/?$/, '/'))
    if (
      origin === input.origin &&
      x &&
      /^\/(?:[a-zA-Z0-9_]{1,15}|i\/web)\/status\/[1-9]\d{0,19}$/.test(pathname) &&
      keys.every((k) => k === 's' || k === 't')
    )
      output.add(origin + pathname)
    if (!youtube || !/^https:\/\/(?:(?:www\.|m\.)?youtube\.com|youtu\.be)$/.test(origin)) return
    // A bare YouTube permalink redirects to www. Canonicalize only
    // after validating the source, destination, public shape and ID.
    const canonical = origin === 'https://youtube.com' ? 'https://www.youtube.com' : origin
    const short = origin === 'https://youtu.be'
    const watch = !short && pathname === '/watch'
    if (!keys.every((k) => (watch && k === 'v') || k === 'si' || k === 't' || k === 'feature')) return
    if (watch) {
      const ids = searchParams.getAll('v')
      if (ids.length === 1 && /^[\w-]{11}$/.test(ids[0]!)) output.add(canonical + '/watch?v=' + ids[0])
    } else if (short ? /^\/[\w-]{11}$/.test(pathname) : /^\/(?:shorts|live)\/[\w-]{11}$/.test(pathname))
      output.add(canonical + pathname)
  }

  // Structured expectations use the same evidence probe both before and
  // after dispatch. A pre-existing signal cannot confirm a later operation.
  const draftOf = (el: HTMLElement) => closest(el, '[data-draft-id]')
  const notices = '[role="status"],[role="alert"],[aria-live="polite"],[aria-live="assertive"],output'
  const omitEvidence =
    '[role="menu"],[role="listbox"],[role="option"],[role="menuitem"],[role="menuitemradio"],nav,aside,input,textarea,select,' +
    editor
  function noticeText(el: HTMLElement) {
    return readNotice(el, shown)
  }
  function readNotice(el: HTMLElement, present: (el: HTMLElement) => boolean) {
    // An adjacent link is independent of the message. Ignore hidden text,
    // user input and suggestions when checking an exact notice.
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    let text = ''
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const parent = n.parentElement
      if (
        !parent ||
        parent.closest('a[href],' + omitEvidence) ||
        separateDraftPanel(parent, el) ||
        !present(parent)
      )
        continue
      text += n.nodeValue
    }
    return lineText(text)
  }
  function contextOf(target: HTMLElement): Proof {
    const draft = draftOf(target)
    const composer = target.matches('input[type="file"]') ? uploadRegion(target) : undefined
    return {
      view: input.view,
      href: location.href,
      form: formOf(target),
      dialog: dialogOf(target),
      draft,
      draftId: draft?.getAttribute('data-draft-id') ?? null,
      composer,
    }
  }
  const sameEditor = (el: HTMLElement, proof: Proof) =>
    formOf(el) === proof.form &&
    dialogOf(el) === proof.dialog &&
    draftOf(el) === proof.draft &&
    (!proof.composer || proof.composer.contains(el))

  // An inline composer can have neither a native form nor a dialog. Bind
  // its nearest private editing region, never the whole timeline.
  function uploadRegion(picker: HTMLElement) {
    if (draftOf(picker) || formOf(picker) || dialogOf(picker)) return
    const marker = 'textarea,[role="textbox"],[contenteditable="true"]'
    for (let node = picker.parentElement; node && node !== document.body; node = node.parentElement) {
      if (node.matches('article,aside,nav') || node.querySelector('article')) return
      if (
        node.matches('[data-testid="tweetComposer"],fieldset,[role="group"],[role="region"]') ||
        find(node, marker).filter(shown).length === 1
      )
        return find(node, 'input[type="file"]').length === 1 ? node : undefined
    }
    return
  }

  function decodedImage(el?: HTMLElement): el is HTMLImageElement {
    return el instanceof HTMLImageElement && el.complete && el.naturalWidth > 0 && el.naturalHeight > 0
  }

  type EditorQuery = (selector: string) => HTMLElement[]
  // Attachment discovery excludes editable content. Text quota checks need
  // the field itself, so use the original editor boundary on both paths.
  function uploadQuery(proof: Proof): EditorQuery {
    const pane = proof.composer ?? proof.draft ?? proof.dialog ?? proof.form
    const root = pane instanceof HTMLElement ? pane : document.body
    return (selector) => {
      const found = findControls(root, selector)
      if (root.matches(selector)) found.unshift(root)
      return found.filter((el) => sameEditor(el, proof))
    }
  }
  // Keep existing markup hints as fallbacks. An inner file row takes
  // precedence over a shared toolbar wrapping several attachments.
  const mediaRegions =
    '[data-testid="attachments"],[data-testid="mediaPreview"],[data-testid="tweetPhoto"]'
  const attachmentGroups = 'figure,[data-asset-id],[data-file-name],' + mediaRegions
  function attachmentGroup(el: HTMLElement) {
    return (
      closest(
        el,
        'figure,[data-asset-id],[data-file-name],[data-testid="attachments"],[role="group"]',
      ) ?? closest(el, mediaRegions)
    )
  }
  function ownsCompletion(node: HTMLElement, alerts: HTMLElement[]) {
    return alerts.every((el) => {
      if (!uploadComplete.test(noticeText(el))) return true
      const owner = attachmentGroup(el)
      return !owner || inside(owner, node)
    })
  }
  const mediaMeters = 'progress,[role="progressbar"],[aria-busy="true"]'
  const transferWords = /upload|process|transfer|上传|上傳|处理|處理/iu
  const processingComplete =
    /^(?:processing (?:complete|finished)|processed|处理完成|處理完成|处理完毕|處理完畢)[.!。！]?$/iu
  // A search or a selector can update independently of a file in the
  // same editor. Only discard its own meter when the control, its linked
  // results and any reverse references are all disjoint from media.
  function independentMeter(el: HTMLElement) {
    const widget = closest(el, 'search,[role="search"],[role="combobox"]')
    if (!(widget instanceof HTMLElement) || el.matches('progress') || closest(el, attachmentGroups))
      return false
    const tree = widget.getRootNode() as Document | ShadowRoot
    const hasMedia =
      'input[type="file"],img,canvas,video,audio,[role="img"],[data-file-id],' + attachmentGroups
    const separate = (node: HTMLElement) =>
      !closest(node, hasMedia) &&
      !node.querySelector(hasMedia) &&
      !transferWords.test(
        [controlLabel(node), node.textContent, node.getAttribute('aria-valuetext'), node.title].join(
          ' ',
        ),
      )
    if (!separate(widget) || !separate(el)) return false
    const regions = [widget]
    if (widget.matches('[role="combobox"]')) {
      const id = widget.getAttribute('aria-controls')
      const list = id && tree.getElementById(id)
      if (
        !(list instanceof HTMLElement) ||
        !list.matches('[role="listbox"]') ||
        !separate(list) ||
        list.getRootNode() !== tree ||
        widget.hasAttribute('aria-owns') ||
        !sameEditor(list, contextOf(widget))
      )
        return false
      regions.push(list)
    } else if (
      !widget.querySelector('input[type="search"],[role="searchbox"]') ||
      widget.matches('[aria-controls],[aria-owns]')
    )
      return false
    // A child input or the controlled list can be the actual link to the
    // upload. Ambiguous IDs and references crossing either way veto the
    // exemption, even when the meter itself has no accessibility attributes.
    const belongs = (node: Element) => regions.some((root) => inside(root, node))
    const targets = new Set<string>()
    for (const region of regions) {
      if (region.id) targets.add(region.id)
      for (const node of region.querySelectorAll('[id]')) if (node.id) targets.add(node.id)
    }
    if (targets.size) {
      const unique = new Set<string>()
      for (const node of tree.querySelectorAll('[id]')) {
        if (!targets.has(node.id)) continue
        if (unique.has(node.id)) return false
        unique.add(node.id)
      }
    }
    const relations = ['aria-controls', 'aria-owns', 'aria-describedby', 'aria-details']
    for (const owner of tree.querySelectorAll(relations.map((attr) => '[' + attr + ']').join(','))) {
      const local = belongs(owner)
      for (const attr of relations) {
        const ids = owner.getAttribute(attr)?.trim()
        if (ids && ids.split(/\s+/).some((id) => targets.has(id) !== local)) return false
      }
    }
    return true
  }
  const textMeter =
    /^(?:(?:character|word)s? (?:count|remaining|limit)|remaining (?:characters|words)|(?:剩余|剩餘)?(?:字符|字元|字|单词|單詞)(?:数|數|上限))$/iu
  // A named text quota outside the attachment is not a transfer. Never
  // dismiss a native progress element, an unknown meter, a busy owner or
  // a control explicitly bound to something else in the editor.
  function transferMeter(el: HTMLElement) {
    if (!shown(el) || closest(el, 'article,' + omitEvidence)) return false
    if (independentMeter(el)) return false
    if (
      el.matches('progress,[aria-busy="true"],[aria-controls],[aria-owns]') ||
      closest(el, attachmentGroups)
    )
      return true
    const group = closest(el, '[role="group"]')
    if (
      group?.querySelector('img,video,audio,canvas,[role="img"],[data-asset-id]') ||
      transferWords.test(
        [el.textContent, el.getAttribute('aria-valuetext'), el.getAttribute('title')].join(' '),
      )
    )
      return true
    const label = controlLabel(el)
    if (textMeter.test(label)) return false
    // An unnamed quota must be referenced by an actual text input and
    // report both its configured length limit and current character count.
    if (label || !el.id || !el.hasAttribute('aria-valuenow')) return true
    const tree = el.getRootNode() as Document | ShadowRoot
    const bindings = Array.from(tree.querySelectorAll<HTMLElement>('[aria-describedby]')).filter(
      (field) => field.getAttribute('aria-describedby')?.split(/\s+/).includes(el.id),
    )
    const field = bindings[0]
    if (
      tree.getElementById(el.id) !== el ||
      bindings.length !== 1 ||
      !(
        field instanceof HTMLTextAreaElement ||
        (field instanceof HTMLInputElement && field.type === 'text')
      ) ||
      !shown(field) ||
      !sameEditor(el, contextOf(field))
    )
      return true
    return (
      field.maxLength <= 0 ||
      String(field.maxLength) !== el.getAttribute('aria-valuemax') ||
      String(field.value.length) !== el.getAttribute('aria-valuenow')
    )
  }

  // Some composers expose their text budget as an unnamed progressbar.
  // Only identify it before selection, with the exact same field, DOM
  // placement, range and count on subsequent reads. A percentage alone
  // cannot identify a quota. It must also agree with a declared text limit
  // and an independent remaining-character counter in the same toolbar.
  type Quota = {
    field: HTMLElement
    parent: Element | null
    count: number
    limit: number
    remaining?: HTMLElement
    length: number
  }
  function textQuota(el: HTMLElement, scoped: EditorQuery): Quota | undefined {
    const label = controlLabel(el)
    const named = textMeter.test(label)
    const bar = closest(el, '[role="toolbar"]')
    const dedicatedToolbar =
      bar instanceof HTMLElement &&
      !bar.querySelector(
        'video,audio,canvas,[data-asset-id],[data-file-id],[aria-busy="true"],' + mediaRegions,
      ) &&
      bar.querySelectorAll(mediaMeters).length === 1
    // Some composers wrap the text counter and media preview in a common
    // container. Only a positively named text budget in a separate toolbar
    // may escape that broad wrapper, never a generic or native meter.
    const sharedMedia = closest(el, attachmentGroups + ',[data-file-id]')
    if (
      !el.matches('[role="progressbar"][aria-valuenow][aria-valuemax]') ||
      el.matches(
        'progress,[aria-valuetext],[aria-labelledby],[aria-describedby],[aria-details],[aria-owns],[aria-controls]',
      ) ||
      (label && !named) ||
      (el.textContent.trim() && !textMeter.test(el.textContent.trim())) ||
      (el.title && !textMeter.test(el.title)) ||
      (el.hasAttribute('aria-label') && !named) ||
      (sharedMedia && (!named || !dedicatedToolbar || bar === sharedMedia)) ||
      closest(el, '[aria-busy="true"]') ||
      el.querySelector('video,audio,img,canvas,input,[aria-busy="true"]') ||
      !/^(?:0|[1-9]\d*)$/.test(el.getAttribute('aria-valuenow')!) ||
      !/^[1-9]\d*$/.test(el.getAttribute('aria-valuemax')!) ||
      (el.hasAttribute('aria-valuemin') && el.getAttribute('aria-valuemin') !== '0')
    )
      return
    const count = Number(el.getAttribute('aria-valuenow'))
    const limit = Number(el.getAttribute('aria-valuemax'))
    if (!Number.isSafeInteger(limit) || limit < 100 || count > limit) return
    const texts = scoped('textarea,input[type="text"],[role="textbox"],' + editor).filter(
      (node) => shown(node) && !closest(node, 'article,aside,nav,[role="search"],[aria-busy="true"]'),
    )
    const fields = texts.filter((node) => !texts.some((other) => other !== node && inside(node, other)))
    const field = fields[0]
    if (!field || fields.length !== 1 || !sameEditor(el, contextOf(field))) return
    const native = field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement
    if (!native && !field.matches(editor)) return
    // The shared wrapper exception requires the text field and this
    // toolbar to be in the same editor, not inside a media object or a
    // competing field. A named quota without a verifiable count is unknown.
    if (sharedMedia && (!dedicatedToolbar || bar?.contains(field) || !sharedMedia.contains(field)))
      return
    const value = native ? field.value : (field.innerText ?? field.textContent)
    let remaining: HTMLElement | undefined
    if (limit === 100) {
      const bar = closest(el, '[role="toolbar"]')
      if (
        !native ||
        field.maxLength <= 0 ||
        !(bar instanceof HTMLElement) ||
        bar.querySelector('video,audio,canvas,[data-asset-id],[data-file-id],[aria-busy="true"]') ||
        bar.querySelectorAll(mediaMeters).length !== 1 ||
        Math.round((value.length * 100) / field.maxLength) !== count
      )
        return
      const counters = findControls(bar, 'output,[role="status"]').filter(shown)
      remaining = counters[0]
      if (
        counters.length !== 1 ||
        !remaining ||
        remaining.contains(el) ||
        remaining.textContent.trim() !== String(field.maxLength - value.length) ||
        transferWords.test(controlLabel(remaining))
      )
        return
    } else if (
      (native && field.maxLength > 0 && field.maxLength !== limit) ||
      (value.length !== count && Array.from(value).length !== count)
    )
      return
    if (linkedMeter(el, el.getRootNode() as Document | ShadowRoot)) return
    return {
      field,
      parent: el.parentElement,
      count,
      limit: remaining && native ? field.maxLength : limit,
      remaining,
      length: value.length,
    }
  }
  function linkedMeter(el: HTMLElement, tree: Document | ShadowRoot) {
    if (!el.id) return false
    const relations = [
      'aria-controls',
      'aria-owns',
      'aria-describedby',
      'aria-details',
      'aria-labelledby',
    ]
    return (
      Array.from(tree.querySelectorAll('[id]')).some((node) => node !== el && node.id === el.id) ||
      Array.from(tree.querySelectorAll(relations.map((a) => '[' + a + ']').join(','))).some((owner) =>
        relations.some((a) => owner.getAttribute(a)?.split(/\s+/).includes(el.id)),
      )
    )
  }
  function selectionQuota(el: HTMLElement, proof: UploadProof | undefined): boolean {
    const prior = proof?.before.quotas?.get(el)
    if (
      !proof ||
      !prior ||
      proof.href !== location.href ||
      !sameEditor(el, proof) ||
      proof.draftId !== (proof.draft?.getAttribute('data-draft-id') ?? null) ||
      proof.before.account !== activeOwner()
    )
      return false
    const now = textQuota(el, uploadQuery(proof))
    return (
      !!now &&
      prior.field === now.field &&
      prior.parent === now.parent &&
      prior.remaining === now.remaining &&
      prior.length === now.length &&
      prior.limit === now.limit &&
      prior.count === now.count
    )
  }

  // aria-controls alone can point at the upload itself. Require a unique,
  // visible target and an independently checkable unit and range. Never
  // infer a playback position from a percentage or a pre-existing bar.
  function meterTarget(meter: HTMLElement) {
    if (
      !meter.matches('[role="progressbar"][aria-controls][aria-valuenow][aria-valuemax]') ||
      meter.matches('progress,[aria-owns],[aria-describedby],[aria-details],[aria-labelledby]') ||
      closest(meter, '[aria-busy="true"]') ||
      (meter.hasAttribute('aria-valuemin') && meter.getAttribute('aria-valuemin') !== '0') ||
      transferWords.test(
        [controlLabel(meter), meter.textContent, meter.title, meter.getAttribute('aria-valuetext')].join(
          ' ',
        ),
      )
    )
      return
    const tree = meter.getRootNode() as Document | ShadowRoot
    const id = meter.getAttribute('aria-controls')
    if (!id || /\s/u.test(id) || linkedMeter(meter, tree)) return
    const target = tree.getElementById(id)
    if (
      !(target instanceof HTMLElement) ||
      !visible(target, hidden) ||
      !sameEditor(meter, contextOf(target)) ||
      Array.from(tree.querySelectorAll('[id]')).filter((node) => node.id === id).length !== 1 ||
      closest(target, '[aria-busy="true"],[inert],article,aside,nav') ||
      meter.contains(target) ||
      target.contains(meter)
    )
      return
    const value = meter.getAttribute('aria-valuenow')!
    const max = meter.getAttribute('aria-valuemax')!
    if (
      !/^\d+(?:\.\d+)?$/.test(value) ||
      !/^\d+(?:\.\d+)?$/.test(max) ||
      !Number.isFinite(+max) ||
      +max <= 0 ||
      +value > +max
    )
      return
    if (
      (target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLInputElement && target.type === 'text')) &&
      !closest(meter, attachmentGroups + ', [data-file-id]') &&
      !closest(target, attachmentGroups) &&
      target.maxLength > 0 &&
      target.maxLength === +max &&
      target.value.length === +value &&
      !meter.hasAttribute('aria-valuetext') &&
      (!controlLabel(meter) || textMeter.test(controlLabel(meter)))
    )
      return { kind: 'text' as const, target, value, max, parent: meter.parentElement }
    if (
      !(target instanceof HTMLMediaElement) ||
      target.error ||
      !Number.isFinite(target.duration) ||
      target.duration <= 0 ||
      target.readyState < HTMLMediaElement.HAVE_METADATA ||
      !attachmentGroup(target) ||
      attachmentGroup(target) !== attachmentGroup(meter)
    )
      return
    // A clock readout plus matching native seconds is positive evidence of
    // playback. Reject a ratio, a stale association or another media group.
    const clock = /^(\d+):([0-5]\d)\s*\/\s*(\d+):([0-5]\d)$/.exec(
      meter.getAttribute('aria-valuetext') ?? '',
    )
    if (
      !clock ||
      +clock[1]! * 60 + +clock[2]! !== Math.floor(target.currentTime) ||
      +clock[3]! * 60 + +clock[4]! !== Math.floor(target.duration) ||
      Math.abs(+value - target.currentTime) > 0.1 ||
      Math.abs(+max - target.duration) > 0.1
    )
      return
    return { kind: 'playback' as const, target, value, max, parent: meter.parentElement }
  }

  // A native player may expose its exact clock without an aria-controls
  // relationship. A uniquely occupied playback group, an independently
  // readable native clock and a semantic play/pause control establish the
  // meter's owner. A percent or a generic progress bar never suffices.
  function structuralPlayback(meter: HTMLElement) {
    if (
      !meter.matches('[role="progressbar"][aria-valuenow][aria-valuemax][aria-valuetext]') ||
      meter.matches(
        'progress,[aria-controls],[aria-owns],[aria-describedby],[aria-details],[aria-labelledby],[aria-busy="true"]',
      ) ||
      linkedMeter(meter, meter.getRootNode() as Document | ShadowRoot) ||
      closest(meter, '[aria-busy="true"]') ||
      transferWords.test([controlLabel(meter), meter.title, meter.textContent].join(' '))
    )
      return
    const group = attachmentGroup(meter)
    if (!(group instanceof HTMLElement)) return
    const players = findControls(group, 'video,audio').filter((node) => visible(node, hidden))
    const target = players[0]
    if (
      players.length !== 1 ||
      !(target instanceof HTMLMediaElement) ||
      attachmentGroup(target) !== group ||
      !sameEditor(meter, contextOf(target)) ||
      target.error ||
      target.readyState < HTMLMediaElement.HAVE_METADATA ||
      !Number.isFinite(target.duration) ||
      target.duration <= 0
    )
      return
    const toolbar = closest(meter, '[role="toolbar"]')
    if (
      !(toolbar instanceof HTMLElement) ||
      !inside(group, toolbar) ||
      toolbar.querySelector(
        'input[type=file],[data-file-id],[data-asset-id],[aria-busy="true"],textarea,[role="textbox"]',
      ) ||
      !findControls(toolbar, 'button,[role="button"]').some(
        (node) => shown(node) && /^(?:play|pause|播放|暂停|暫停)$/iu.test(controlLabel(node)),
      )
    )
      return
    const clock = /^(\d+):([0-5]\d)\s*\/\s*(\d+):([0-5]\d)$/.exec(
      meter.getAttribute('aria-valuetext') ?? '',
    )
    const value = meter.getAttribute('aria-valuenow')!
    const max = meter.getAttribute('aria-valuemax')!
    if (
      !clock ||
      !/^\d+(?:\.\d+)?$/.test(value) ||
      !/^\d+(?:\.\d+)?$/.test(max) ||
      +clock[1]! * 60 + +clock[2]! !== Math.floor(target.currentTime) ||
      +clock[3]! * 60 + +clock[4]! !== Math.floor(target.duration) ||
      Math.abs(+value - target.currentTime) > 0.1 ||
      Math.abs(+max - target.duration) > 0.1
    )
      return
    return { kind: 'playback' as const, target, value, max, parent: meter.parentElement }
  }

  function linkedIndicator(el: HTMLElement, proof?: UploadProof) {
    if (
      !proof ||
      proof.href !== location.href ||
      !sameEditor(el, proof) ||
      proof.draftId !== (proof.draft?.getAttribute('data-draft-id') ?? null) ||
      proof.before.account !== activeOwner() ||
      !selectedFiles(proof)
    )
      return
    const now = meterTarget(el) ?? structuralPlayback(el)
    if (!now) return
    if (now.kind === 'text') {
      const prior = proof.before.targets?.get(el)
      if (
        prior?.kind === 'text' &&
        prior.target === now.target &&
        prior.value === now.value &&
        prior.max === now.max &&
        prior.parent === now.parent
      )
        return now.kind
    } else if (proof.videoName && !proof.before.videos) {
      const clip = mediaSignals(proof, proof.videoName, false)
      if (
        clip?.fileLabel &&
        clip.files === 1 &&
        clip.ready === 1 &&
        !clip.failed &&
        !clip.processing &&
        !clip.mismatch &&
        attachmentGroup(clip.fileLabel) === attachmentGroup(now.target) &&
        uploadQuery(proof)('video,audio').filter((node) => visible(node, hidden)).length === 1
      )
        return now.kind
    }
    return
  }

  // Remember an anonymous file meter only while this exact file is
  // processing. A subsequent value of 100 on a different bar, player or
  // attachment (or without a named terminal state) proves nothing.
  function followMeter(proof: UploadProof, now: ReturnType<typeof uploadSignals>) {
    const { clip, preview } = now
    if (
      !preview ||
      !clip?.fileLabel ||
      !clip.namedProcessing ||
      clip.files !== 1 ||
      clip.failed ||
      clip.mismatch ||
      clip.ready ||
      now.failed ||
      now.conflict ||
      now.remove !== 1 ||
      now.videos !== 1 ||
      proof.before.remove ||
      proof.meter ||
      proof.mediaNode?.deref() !== preview
    )
      return
    const group = attachmentGroup(preview)
    if (
      !(group instanceof HTMLElement) ||
      group !== attachmentGroup(clip.fileLabel) ||
      group.querySelector('textarea,input[type="file"],[role="textbox"],' + editor)
    )
      return
    const bars = findControls(group, mediaMeters).filter(shown)
    const bar = bars[0]
    if (
      bars.length !== 1 ||
      !bar ||
      proof.before.meters?.has(bar) ||
      attachmentGroup(bar) !== group ||
      !plainMeter(bar) ||
      linkedMeter(bar, bar.getRootNode() as Document | ShadowRoot) ||
      bar.hasAttribute('aria-labelledby') ||
      bar.hasAttribute('aria-valuetext')
    )
      return
    const max = bar.getAttribute('aria-valuemax')
    const value = bar.getAttribute('aria-valuenow')
    if (
      !max ||
      !value ||
      !/^[1-9]\d*$/.test(max) ||
      !Number.isSafeInteger(Number(max)) ||
      !/^(?:0|[1-9]\d*)$/.test(value) ||
      Number(value) >= Number(max)
    )
      return
    proof.meter = {
      node: new WeakRef(bar),
      group: new WeakRef(group),
      player: new WeakRef(preview),
      max,
    }
  }

  function plainMeter(el: HTMLElement) {
    return (
      el.matches('[role="progressbar"]') &&
      !el.matches(
        'progress,[aria-controls],[aria-owns],[aria-describedby],[aria-details],[aria-label]',
      ) &&
      !closest(el, '[aria-busy="true"]') &&
      !el.textContent.trim() &&
      !el.title &&
      (!el.hasAttribute('aria-valuemin') || el.getAttribute('aria-valuemin') === '0')
    )
  }

  function terminalMeter(el: HTMLElement, proof?: UploadProof): boolean {
    if (
      !proof?.videoName ||
      proof.imageName ||
      proof.before.videos ||
      proof.before.clip?.files ||
      proof.before.clip?.mismatch ||
      proof.before.account !== activeOwner() ||
      proof.href !== location.href ||
      !sameEditor(el, proof) ||
      !selectedFiles(proof) ||
      !plainMeter(el) ||
      !/^(?:100%)?$/u.test(el.getAttribute('aria-valuetext') ?? '')
    )
      return false
    const max = el.getAttribute('aria-valuemax')
    const group = attachmentGroup(el)
    if (
      !group ||
      !max ||
      !/^[1-9]\d*$/.test(max) ||
      !Number.isSafeInteger(Number(max)) ||
      max !== el.getAttribute('aria-valuenow')
    )
      return false
    const clip = mediaSignals(proof, proof.videoName, false)
    if (
      !clip?.fileLabel ||
      clip.ready !== 1 ||
      clip.files !== 1 ||
      clip.failed ||
      clip.processing ||
      clip.mismatch ||
      attachmentGroup(clip.fileLabel) !== group
    )
      return false
    const players = uploadQuery(proof)('video,audio').filter((node) => visible(node, hidden))
    const player = players[0]
    if (
      players.length !== 1 ||
      !(player instanceof HTMLMediaElement) ||
      player.error ||
      player.readyState < HTMLMediaElement.HAVE_METADATA ||
      attachmentGroup(player) !== group
    )
      return false
    const label = el.getAttribute('aria-labelledby')
    const tree = el.getRootNode() as Document | ShadowRoot
    if (label === null) {
      const prior = proof.meter
      return (
        !!prior &&
        prior.node.deref() === el &&
        prior.group.deref() === group &&
        prior.player.deref() === player &&
        prior.max === max &&
        !linkedMeter(el, tree)
      )
    }
    if (!label || /\s/u.test(label)) return false
    const nodes = Array.from(tree.querySelectorAll('[id]')).filter((node) => node.id === label)
    return nodes.length === 1 && nodes[0] === clip.fileLabel
  }

  // A status line can outlive its progress bar. Unrelated names and
  // contradictory signals cannot be positive evidence for this selection.
  type Blocker = 'attachment_busy' | 'editor_busy' | 'transfer_active' | 'progress_unbound'
  const busyIssues = (reason: Blocker): PageIssue[] => ['upload_busy', reason]
  // A workspace heading may use the same verb as a transfer status.
  // Treat only an explicitly named non-file context in a structurally
  // separate heading/label as such. A genuine live status, attachment
  // row, aria-busy component, unknown subject or conflict is never exempt.
  function workspaceContext(el: HTMLElement, text: string) {
    const match =
      /^(?:working on|processing|editing|正在处理|正在處理|正在编辑|正在編輯)\s*[:：]\s*(.+)$/iu.exec(
        text,
      )
    if (
      !match ||
      !/^(?:(?:your|my)\s+)?(?:profile|account|workspace|project|team)$|^(?:你(?:的)?|您(?:的)?|我的)?(?:个人资料|個人資料|个人档案|個人檔案|账户|帳戶|账号|帳號|工作区|工作區|项目|專案|团队|團隊)$/iu.test(
        match[1]!,
      )
    )
      return false
    return !(
      closest(
        el,
        attachmentGroups + ',' + fileRow + ',' + notices + ',[aria-busy="true"],[role="progressbar"]',
      ) ||
      el.matches('[aria-controls],[aria-owns],[aria-labelledby],[aria-describedby]') ||
      el.querySelector(
        'input[type=file],video,audio,canvas,[data-file-id],[data-asset-id],[aria-busy="true"],' +
          mediaMeters,
      )
    )
  }
  // Observations live beside the existing verification inputs, never inside
  // them. A counter can explain a blocker without declaring it safe to ignore.
  type Indicator = NonNullable<AttachmentCheck['indicators']>[number]
  type TextSample = {
    field: HTMLElement
    value: string
    parent: Element | null
    label?: Element
    remaining?: Element
    count: number
    limit: number
    basis: Indicator['basis']
  }

  function oneIdentifier(tree: Document | ShadowRoot, id: string) {
    if (!id || /\s/u.test(id)) return
    const el = tree.getElementById(id)
    if (el && !Array.from(tree.querySelectorAll('[id]')).some((n) => n !== el && n.id === id)) return el
    return
  }

  function counterContext(scope: EditorQuery) {
    const names = 'textarea,input[type="text"],[role="textbox"],' + editor
    const fields = scope(names).filter(
      (node) => shown(node) && !closest(node, '[inert],article,nav,aside,[role="search"]'),
    )
    const field = fields[0]
    if (
      !field ||
      fields.length !== 1 ||
      !field.matches(textControl) ||
      field.matches(':disabled,[readonly],[aria-readonly=true]') ||
      closest(field, attachmentGroups + ',[aria-busy=true],[aria-disabled=true]')
    )
      return
    const read = readText(field)
    if (read.status !== 'value' && read.status !== 'empty') return
    const value = read.status === 'value' ? read.value : ''
    if (typeof value !== 'string') return
    const tree = field.getRootNode() as Document | ShadowRoot
    const outputs = field.id
      ? scope('output[for]').filter(
          (o) => shown(o) && o.getAttribute('for')?.split(/\s+/u).includes(field.id),
        )
      : []
    return { field, tree, value, outputs }
  }

  const characterCount = /^(?:已用\s*)?(\d+)\s*(?:\/|of)\s*(\d+)\s*(?:characters?|个?字符|個?字元)$/iu
  function textSample(
    meter: HTMLElement,
    ctx: ReturnType<typeof counterContext>,
  ): TextSample | 'conflict' | undefined {
    if (
      !ctx ||
      !meter.matches('[role=progressbar][aria-valuenow][aria-valuemax]') ||
      meter.matches('progress')
    )
      return
    const { field, tree, value, outputs } = ctx
    if (
      !sameEditor(meter, contextOf(field)) ||
      meter.getRootNode() !== tree ||
      inside(field, meter) ||
      inside(meter, field)
    )
      return
    if (
      meter.matches('[aria-details],[aria-owns]') ||
      closest(meter, attachmentGroups + ',[data-file-id],[aria-busy=true]') ||
      linkedMeter(meter, tree) ||
      meter.querySelector('img,video,audio,canvas,input,[aria-busy=true]')
    )
      return
    const raw = meter.getAttribute('aria-valuenow')!
    const end = meter.getAttribute('aria-valuemax')!
    const count = Number(raw),
      limit = Number(end)
    if (
      (meter.getAttribute('aria-valuemin') ?? '0') !== '0' ||
      !/^(?:0|[1-9]\d*)$/u.test(raw) ||
      !/^[1-9]\d*$/u.test(end) ||
      !Number.isSafeInteger(limit) ||
      count > limit
    )
      return 'conflict'
    const native = field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement
    if (native && field.maxLength >= 0 && field.maxLength !== limit) return 'conflict'
    const direct = meter.hasAttribute('aria-controls')
    if (
      direct &&
      (meter.getAttribute('aria-controls') !== field.id || oneIdentifier(tree, field.id) !== field)
    )
      return 'conflict'
    const claims = [
      meter.getAttribute('aria-label'),
      meter.getAttribute('aria-description'),
      meter.getAttribute('aria-valuetext'),
      meter.title,
    ]
    if (!meter.childElementCount) claims.push(meter.textContent)
    let label: HTMLElement | undefined
    for (const attr of ['aria-labelledby', 'aria-describedby']) {
      const id = meter.getAttribute(attr)
      if (id === null) continue
      const node = oneIdentifier(tree, id)
      if (
        label ||
        !(node instanceof HTMLElement) ||
        !shown(node) ||
        !sameEditor(node, contextOf(field)) ||
        !node.matches('span,output,p,small,div,label') ||
        node.childElementCount ||
        inside(field, node) ||
        inside(meter, node) ||
        node.matches(
          '[for],[form],[title],[aria-label],[aria-labelledby],[aria-describedby],[aria-description],[aria-controls],[aria-owns]',
        ) ||
        closest(
          node,
          attachmentGroups + ',[aria-live],[aria-busy=true],[role="alert"],a,button,[contenteditable]',
        )
      )
        return 'conflict'
      claims.push(node.textContent)
      label = node
    }
    let unit = false
    for (const claim of claims) {
      const s = claim?.trim().replace(/\s+/gu, ' ')
      if (!s) continue
      if (textMeter.test(s)) {
        if (/word|单词|單詞/iu.test(s)) return 'conflict'
        continue
      }
      const m = characterCount.exec(s)
      if (!m || m[1] !== raw || m[2] !== end) return 'conflict'
      unit = true
    }
    const remaining = outputs[0]
    if (remaining) {
      if (
        outputs.length !== 1 ||
        remaining === label ||
        remaining.getRootNode() !== tree ||
        oneIdentifier(tree, field.id) !== field ||
        remaining.getAttribute('for') !== field.id ||
        remaining.childElementCount ||
        inside(field, remaining) ||
        inside(meter, remaining) ||
        closest(
          remaining,
          attachmentGroups + ',[aria-busy=true],[role="alert"],a,button,[contenteditable]',
        )
      )
        return 'conflict'
      const number =
        /^(?:(\d+)\s+characters?\s+remaining|(?:剩余|剩餘)\s*(\d+)\s*(?:个?字符|個?字元))$/iu.exec(
          remaining.textContent.trim(),
        )
      if (!number || String(limit - count) !== (number[1] ?? number[2])) return 'conflict'
    }
    if ((count === 0) !== (value.length === 0)) return 'conflict'
    if (!remaining && value.length !== count && Array.from(value).length !== count) return
    if (!remaining && !count && !(native && field.maxLength === limit)) return
    const basis = remaining
      ? 'remaining'
      : unit
        ? 'unit'
        : direct && native && field.maxLength === limit
          ? 'field'
          : undefined
    if (!basis) return
    return { field, value, parent: meter.parentElement, label, remaining, count, limit, basis }
  }

  function indicatorBaseline(scope: EditorQuery) {
    const meters = scope(mediaMeters).filter(shown).slice(0, 8)
    if (!meters.length) return
    const ctx = counterContext(scope)
    const before = new WeakMap<HTMLElement, TextSample>()
    for (const meter of meters) {
      const sample = textSample(meter, ctx)
      if (sample && sample !== 'conflict') before.set(meter, sample)
    }
    return before
  }

  function describeIndicators(proof: UploadProof, check: AttachmentCheck) {
    if (
      check.conflict ||
      check.owner !== 'same' ||
      check.selection === 'changed' ||
      check.draft === 'changed' ||
      location.href !== proof.href ||
      proof.draftId !== (proof.draft?.getAttribute('data-draft-id') ?? null) ||
      !(proof.draft || proof.dialog || proof.composer || proof.form)
    )
      return
    const scope = uploadQuery(proof)
    const meters = scope(mediaMeters).filter(shown).slice(0, 8)
    if (!meters.length) return
    const ctx = counterContext(scope)
    check.indicators = meters.map((meter): Indicator => {
      const history = proof.before.meters?.has(meter) ? 'prior' : 'new'
      const area: Indicator['scope'] = closest(meter, attachmentGroups)
        ? 'attachment'
        : closest(meter, '[role=toolbar]')
          ? 'toolbar'
          : closest(meter, '[role=group]')
            ? 'group'
            : 'editor'
      const report = (
        owner: Indicator['owner'],
        basis: Indicator['basis'],
        confidence: Indicator['confidence'],
      ): Indicator => ({ owner, basis, confidence, scope: area, history })
      const labels = ['aria-label', 'aria-valuetext', 'aria-description', 'title'].map(
        (key) => meter.getAttribute(key)?.trim() ?? '',
      )
      if (labels.some((s) => transferWords.test(s)))
        return report(
          'transfer',
          'transfer',
          labels.some((s) => textMeter.test(s) || characterCount.test(s)) ? 'conflict' : 'hint',
        )
      if (linkedIndicator(meter, proof) === 'playback') return report('playback', 'clock', 'supported')
      const sample = textSample(meter, ctx)
      if (sample === 'conflict') return report('unknown', 'none', 'conflict')
      if (!sample)
        return report('unknown', meter.hasAttribute('aria-valuenow') ? 'range' : 'none', 'unknown')
      const old = proof.before.indicators?.get(meter)
      if (!old) return report('text', sample.basis, 'hint')
      const same =
        old.field === sample.field &&
        old.parent === sample.parent &&
        old.label === sample.label &&
        old.remaining === sample.remaining &&
        old.value === sample.value &&
        old.count === sample.count &&
        old.limit === sample.limit &&
        old.basis === sample.basis
      return report('text', sample.basis, same ? 'supported' : 'conflict')
    })
  }

  // This is a UI handle, not an asset key. Keep the full opaque ID in
  // the originating document only. A checked box by itself proves nothing.
  function draftHandle(proof: Proof) {
    const pane = proof.draft ?? proof.form ?? proof.composer ?? proof.dialog
    if (!(pane instanceof HTMLElement) || !pane.id || !pane.isConnected || !shown(pane)) return
    const tree = pane.getRootNode() as Document | ShadowRoot
    if (oneIdentifier(tree, pane.id) !== pane) return null
    const links = Array.from(
      tree.querySelectorAll<HTMLElement>(
        'button[aria-controls],[role=button][aria-controls],[role=tab][aria-controls]',
      ),
    ).filter(
      (el) =>
        visible(el) &&
        !inside(pane, el) &&
        dialogOf(el) === proof.dialog &&
        el.getAttribute('aria-controls')?.split(/\s+/u).includes(pane.id) &&
        el.matches('[aria-current=true],[aria-selected=true]'),
    )
    const opener = links[0]
    if (!opener) return
    if (
      links.length !== 1 ||
      opener.getAttribute('aria-controls') !== pane.id ||
      !opener.id ||
      oneIdentifier(tree, opener.id) !== opener ||
      pane.getAttribute('aria-labelledby') !== opener.id ||
      closest(opener, '[aria-busy=true],[aria-disabled=true],:disabled,[inert]')
    )
      return null
    const row = closest(opener, 'li,[role=listitem],[role=row],tr')
    if (
      !(row instanceof HTMLElement) ||
      row.contains(pane) ||
      row.querySelector(
        'li,[role=listitem],[role=row],tr,textarea,input:not([type=checkbox]),[role=textbox],' + editor,
      )
    )
      return null
    const selectors = row.querySelectorAll<HTMLElement>('input[type=checkbox],[role=checkbox]')
    const box = selectors[0]
    if (
      !box ||
      selectors.length !== 1 ||
      !shown(box) ||
      oneIdentifier(tree, box.id) !== box ||
      closest(box, '[inert],[aria-disabled=true],:disabled,[aria-busy=true]')
    )
      return null
    const label =
      box instanceof HTMLInputElement
        ? box.labels?.length === 1
          ? box.labels[0]
          : undefined
        : oneIdentifier(tree, box.getAttribute('aria-labelledby') ?? '')
    if (
      !(label instanceof HTMLElement) ||
      !inside(row, label) ||
      !shown(label) ||
      !label.textContent.trim()
    )
      return null
    return { pane, control: box.id }
  }
  function describeDraft(proof: UploadProof, check: AttachmentCheck) {
    const current = draftHandle(proof)
    const initial = proof.before.handle
    if (current === null || initial === null) check.draftControl = 'ambiguous'
    else if (
      initial &&
      (!current || initial.control !== current.control || initial.pane !== current.pane)
    )
      check.draftControl = 'changed'
    else if (current) check.draftControl = initial ? 'continuous' : 'candidate'
  }

  // These closed categories describe only the currently visible meter.
  // They do not prove whether it is a transfer, quota or playback clock.
  // A broad role=group may contain an entire composer, so distinguish it
  // from a declared attachment boundary without exposing DOM attributes.
  type MeterNeighbors = { text: HTMLElement[]; media: HTMLElement[] }
  function meterDiagnostics(meter: HTMLElement, neighbors: MeterNeighbors) {
    const native = meter.matches('progress')
    const min = native ? '0' : (meter.getAttribute('aria-valuemin') ?? '0')
    const max = meter.getAttribute(native ? 'max' : 'aria-valuemax') ?? (native ? '1' : null)
    const now = meter.getAttribute(native ? 'value' : 'aria-valuenow')
    const decimal = (v: string | null): v is string =>
      v !== null && /^-?\d+(?:\.\d+)?$/u.test(v) && Number.isFinite(Number(v))
    const valid = decimal(min) && decimal(max) && Number(max) > Number(min)
    const position =
      !valid || !decimal(now) || Number(now) < Number(min) || Number(now) > Number(max)
        ? 'unspecified'
        : Number(now) === Number(min)
          ? 'minimum'
          : Number(now) === Number(max)
            ? 'maximum'
            : 'partial'
    const range =
      max === null
        ? 'absent'
        : !valid
          ? 'invalid'
          : Number(min) === 0 && Number(max) === 100
            ? 'percent'
            : 'numeric'
    const declared = closest(meter, attachmentGroups)
    const bar = closest(meter, '[role="toolbar"]')
    const group = closest(meter, '[role="group"]')
    const boundary = declared ? 'declared_attachment' : group ? 'group' : bar ? 'toolbar' : 'editor'
    const region = declared ?? group ?? bar
    const nearbyControls = (nodes: HTMLElement[]) =>
      nodes.some((node) => !region || inside(region, node))
    const text = nearbyControls(neighbors.text)
    const media = nearbyControls(neighbors.media)
    return {
      range,
      position,
      boundary,
      nearby: text ? (media ? 'mixed' : 'text') : media ? 'media' : 'none',
    } as Pick<NonNullable<AttachmentCheck['meter']>, 'range' | 'position' | 'boundary' | 'nearby'>
  }
  function transferState(
    scoped: EditorQuery,
    messages: string[],
    name?: string,
    proof?: UploadProof,
    baseline?: WeakMap<HTMLElement, Quota>,
    check?: AttachmentCheck,
  ): { busy?: Blocker; failed: boolean; conflict: boolean; independent: number } {
    // Keep the reason separate from the veto. An unidentified progress bar
    // blocks completion but cannot establish that the file is transferring.
    let busy: Blocker | undefined
    let independent = 0
    let neighbors: MeterNeighbors | undefined
    for (const meter of scoped(mediaMeters)) {
      if (check && shown(meter)) check.meters = (check.meters ?? 0) + 1
      if (baseline?.has(meter) || !transferMeter(meter)) continue
      const indicator = linkedIndicator(meter, proof)
      if (indicator || selectionQuota(meter, proof)) {
        independent++
        if (check) {
          check.independent = independent
          if (indicator === 'playback') check.playback = (check.playback ?? 0) + 1
          else check.quotas = (check.quotas ?? 0) + 1
        }
        continue
      }
      if (terminalMeter(meter, proof)) {
        if (check) check.terminal = (check.terminal ?? 0) + 1
        continue
      }
      if (check) {
        check.blocked = (check.blocked ?? 0) + 1
        const name = [controlLabel(meter), meter.title, meter.getAttribute('aria-valuetext')]
          .join(' ')
          .trim()
        const native = meter.matches('progress')
        const current = meter.getAttribute(native ? 'value' : 'aria-valuenow')
        const end = meter.getAttribute(native ? 'max' : 'aria-valuemax') ?? (native ? '1' : null)
        if (
          meter.hasAttribute('aria-controls') ||
          meter.hasAttribute('aria-labelledby') ||
          closest(meter, attachmentGroups)
        )
          check.related = (check.related ?? 0) + 1
        else check.unbound = (check.unbound ?? 0) + 1
        const detail: NonNullable<AttachmentCheck['meter']> = {
          type: meter.matches('[aria-busy="true"]')
            ? 'busy'
            : meter.matches('progress')
              ? 'native'
              : current !== null
                ? 'value'
                : 'spinner',
          location: attachmentGroup(meter)
            ? 'attachment'
            : closest(meter, '[role="toolbar"]')
              ? 'toolbar'
              : 'editor',
          history: !proof ? 'untracked' : proof.before.meters?.has(meter) ? 'prior' : 'new',
          label: transferWords.test(name) ? 'transfer' : name ? 'other' : 'none',
          value: current && end ? (current === end ? 'complete' : 'incomplete') : 'unspecified',
          // A maximum of eight details will be reported; avoid extra
          // scoped DOM work for the remaining blocked meters.
          ...(!check.meter || (check.otherMeters?.length ?? 0) < 7
            ? meterDiagnostics(
                meter,
                (neighbors ??= {
                  text: scoped('textarea,input[type="text"],[role="textbox"],' + editor).filter(shown),
                  media: scoped('video,audio,canvas,img,[data-asset-id],[data-file-id]').filter(shown),
                }),
              )
            : {}),
        }
        // Keep the first blocker for existing readers. Bound the extra
        // detail even if a page has many recycled or nested progress bars.
        if (!check.meter) check.meter = detail
        else if ((check.otherMeters?.length ?? 0) < 7) (check.otherMeters ??= []).push(detail)
      }
      if (closest(meter, attachmentGroups)) busy = 'attachment_busy'
      else busy ??= 'progress_unbound'
    }
    let failed = false,
      conflict = false
    const examine = (message: string, notice: boolean, label = false) => {
      const named = /^(.+\.[^\s:：]+)\s*[:：]\s*(.+)$/u.exec(message)
      const state = named?.[2]?.trim() ?? message
      const moving =
        /^(?:(?:(?:image|photo|media|file|video|audio) )?(?:uploading|processing|transferring)\b|(?:文件|檔案|图片|圖片|媒体|媒體|视频|影片)?(?:正在(?:上传|上傳|处理|處理)|(?:上传|上傳|处理|處理)中))/iu.test(
          state,
        )
      const error =
        /^(?:(?:(?:image|photo|media|file|video|audio) )?(?:upload|processing) failed|(?:文件|檔案|图片|圖片|媒体|媒體|视频|影片)?(?:上传|上傳|处理|處理)(?:失败|失敗))[.!。！]?$/iu.test(
          state,
        )
      if (named && name && named[1] !== name && (moving || error || uploadComplete.test(state)))
        conflict = true
      if (moving && !processingComplete.test(state)) {
        busy = 'transfer_active'
        if (check) check.activity ??= named ? 'file' : notice ? 'notice' : label ? 'label' : 'text'
      }
      if (notice && !named) failed ||= error
      else conflict ||= error
    }
    for (const message of messages) examine(message, true)
    // A plain file row may still show an in-progress percentage while
    // another part of the editor reports success. It may veto a receipt,
    // but only a dedicated notice can establish completion or rejection.
    for (const el of scoped('span,div,p,li,small,[aria-label]')) {
      const text = el.childElementCount
        ? Array.from(el.childNodes, (n) => (n.nodeType === Node.TEXT_NODE ? n.nodeValue : '')).join(' ')
        : el.textContent
      const label = el.getAttribute('aria-label') ?? ''
      if (
        !/upload|processing|transferring|上传|上傳|处理|處理/iu.test(text + ' ' + label) ||
        !shown(el) ||
        closest(el, notices + ',button,[role="button"],a,article,[role="textbox"],' + omitEvidence)
      )
        continue
      if (!workspaceContext(el, text.trim())) examine(text.trim(), false)
      if (label && !workspaceContext(el, label.trim())) examine(label.trim(), false, true)
    }
    return { busy, failed, conflict, independent }
  }

  function paintsImage(layer: HTMLElement, img: HTMLImageElement, style: string) {
    return (
      style === 'url("' + (img.currentSrc || img.src) + '")' &&
      sameEditor(img, contextOf(layer)) &&
      attachmentGroup(img) === attachmentGroup(layer) &&
      mediaIdentity(img) === mediaIdentity(layer)
    )
  }

  // Some editors paint the image as a background and keep a transparent
  // <img> as the decoder. Count it only if a visible layer of the same
  // preview actually paints that exact resource.
  function displayedImage(el: HTMLElement) {
    if (shown(el) || renderedPreview(el)) return true
    if (!(el instanceof HTMLImageElement) || closest(el, '[hidden],[inert]')) return false
    const parent = el.parentElement
    const src = el.currentSrc || el.src
    if (!parent || !src || !shown(parent)) return false
    return [parent, ...parent.children].some(
      (layer) =>
        layer !== el &&
        layer instanceof HTMLElement &&
        shown(layer) &&
        paintsImage(layer, el, getComputedStyle(layer).backgroundImage),
    )
  }

  type PreviewLayer = {
    node: HTMLElement
    frame: HTMLElement
    decoder?: HTMLImageElement
  }
  type Photo = { node: HTMLElement; group?: Element | null; layer?: PreviewLayer }
  const previewMarker =
    '[role="img"],[data-asset-id],[data-file-name],figure,button,[role="button"],[aria-label],[aria-labelledby]'
  const previewName =
    /(?:\b(?:preview|attachment|uploaded (?:image|photo|file)|(?:image|photo) uploaded|media preview)\b|预览|預覽|附件|(?:上传|上傳)的(?:图|圖|文件|檔案))/iu

  // ARIA can suppress a decorative raster while its enclosing labelled
  // control exposes the same visible preview. This is not permission to
  // inspect a genuinely hidden image or an unrelated avatar/thumbnail.
  function renderedPreview(el: HTMLElement) {
    if (!closest(el, hiddenAria) || !visible(el, hidden.replace(hiddenAria, ':not(*)'))) return false
    const frame =
      el.parentElement &&
      closest(
        el.parentElement,
        'button[aria-label],[role="button"][aria-label],[role="img"][aria-label]',
      )
    return !!(
      frame instanceof HTMLElement &&
      shown(frame) &&
      previewName.test(controlLabel(frame)) &&
      sameEditor(el, contextOf(frame)) &&
      (el instanceof HTMLImageElement || getComputedStyle(el).backgroundImage.includes('url(')) &&
      !closest(el, '[class~="avatar"],[class~="logo"],[data-thumbnail="true"],[aria-busy="true"]')
    )
  }
  function secondaryMedia(el: HTMLElement) {
    if (
      closest(el, '[class~="avatar"],[class~="logo"],[data-thumbnail="true"]') ||
      (closest(el, hiddenAria) && !renderedPreview(el))
    )
      return true
    // A named preview can own one rendered image whose child semantics
    // were moved to the accessible button. Keep hidden/thumbnail nodes
    // excluded. Detection supplies a candidate only, never a pixel match.
    const presentation = closest(el, '[role="presentation"]')
    if (presentation) {
      const frame =
        el.parentElement &&
        closest(
          el.parentElement,
          'button[aria-label],[role="button"][aria-label],[role="img"][aria-label]',
        )
      if (
        !(frame instanceof HTMLElement) ||
        !inside(frame, presentation) ||
        !shown(frame) ||
        (!shown(el) && !renderedPreview(el)) ||
        !previewName.test(controlLabel(frame)) ||
        !sameEditor(el, contextOf(frame)) ||
        !(el instanceof HTMLImageElement || getComputedStyle(el).backgroundImage.includes('url('))
      )
        return true
    }
    // Only ignore an actual numbered layer control, never another full
    // preview with the same pixels, filename or accessible description.
    const control = closest(el, 'button,[role="button"],[role="option"]')
    return (
      control instanceof HTMLElement &&
      /^(?:layer\s*\d+|[图圖][层層]\s*\d+|第\s*\d+\s*[层層])$/iu.test(controlLabel(control))
    )
  }

  function previewFrames(scoped: EditorQuery) {
    return scoped(previewMarker).filter(
      (el) =>
        shown(el) &&
        !secondaryMedia(el) &&
        (el.matches('figure,[data-asset-id],[data-file-name]') || previewName.test(controlLabel(el))),
    )
  }

  // Search only inside identified previews. Prefer the nearest labelled
  // container and count a layer once even when its wrappers are nested.
  // Reuse only a decoder for this exact painted resource in the same frame.
  function backgroundLayers(
    frames: HTMLElement[],
    images: HTMLElement[],
    allowed: (el: HTMLElement) => boolean,
  ) {
    const layers = new Map<HTMLElement, PreviewLayer>()
    for (const frame of frames) {
      const elements = [frame, ...findControls(frame, '*')]
      const decoders = elements.filter(
        (el): el is HTMLImageElement =>
          decodedImage(el) && allowed(el) && !secondaryMedia(el) && !closest(el, '[inert],[hidden]'),
      )
      const owner = contextOf(frame)
      for (const node of elements) {
        if (
          !(node instanceof HTMLElement) ||
          !allowed(node) ||
          (!shown(node) && !renderedPreview(node)) ||
          !sameEditor(node, owner)
        )
          continue
        const style = getComputedStyle(node).backgroundImage
        if (!style.includes('url(') || secondaryMedia(node)) continue
        const mirrors = decoders.filter((img) => paintsImage(node, img, style))
        // A decoded image already counted as the displayed layer cannot
        // also be counted as a second, independent CSS attachment.
        if (
          mirrors.some(
            (img) =>
              images.includes(img) &&
              (img === node ||
                (!shown(img) &&
                  (img.parentElement === node || img.parentElement === node.parentElement))),
          )
        )
          continue
        const old = layers.get(node)
        if (old && inside(frame, old.frame)) continue
        const decoder = mirrors.length === 1 && !shown(mirrors[0]!) ? mirrors[0] : undefined
        layers.set(node, { node, frame, decoder })
      }
    }
    return [...layers.values()]
  }

  function pictureSource(node: HTMLElement) {
    if (node instanceof HTMLImageElement) return node.currentSrc || node.src
    return node instanceof HTMLCanvasElement ? '' : getComputedStyle(node).backgroundImage
  }

  // Use the actual resource selected by <picture>/srcset. Only Pinterest's
  // canonical, sharded object name can be returned, never a URL or filename.
  function pinImageId(img: HTMLImageElement) {
    const match =
      /^https:\/\/i\.pinimg\.com\/(?:originals|\d+x(?:\d+)?)\/([a-f0-9]{2})\/([a-f0-9]{2})\/([a-f0-9]{2})\/([a-f0-9]{32})\.(?:jpe?g|png|webp|gif|avif)(?:[?#]|$)/.exec(
        img.currentSrc || img.src,
      )
    return match?.[4]?.startsWith(match.slice(1, 4).join('')) ? match[4] : undefined
  }

  function singleImagePicker(picker: HTMLInputElement) {
    return (
      !picker.multiple &&
      picker.accept
        .split(',')
        .every((type) =>
          /^(?:image\/\*|(?:image\/|\.)(?:jpe?g|png|webp|gif|avif|heic))$/i.test(type.trim()),
        )
    )
  }

  // An image picker, alt text or an "Uploaded image" button alone is not
  // proof of an upload. Inspect only the draft's own decoded preview.
  function pinAsset(
    root: HTMLElement,
    design = false,
  ): {
    root: HTMLElement
    draftKey: string
    asset: NonNullable<PinReceipt['asset']>
    pinObject?: PageOutput['pinObject']
    failedId?: string
    picker?: HTMLElement
    photo?: Photo
    layer?: PreviewLayer
    issue?: PageIssue
    busy?: Blocker
    loading: boolean
    settling: boolean
    singleImage: boolean
    images: number
    completed: number
    occupied: boolean
  } {
    let multipleEditors = false
    let siblingPreview = false
    // Older restored drafts omit the draft wrapper. Only narrow the media
    // search when one editor owns both named fields, never the whole feed.
    if (root === document.body) {
      const regions = findControls(root, 'main,[role="main"],form,[role="form"]')
        .filter((el) => shown(el) && inPinEditor(el, root, false))
        .filter((el) => {
          const field = pinInputs(el)
          return field('title').status !== 'unavailable' && field('description').status !== 'unavailable'
        })
      const editors = regions.filter(
        (el) => !regions.some((other) => el !== other && el.contains(other)),
      )
      multipleEditors = editors.length > 1
      if (editors.length === 1) {
        root = editors[0]!
        // The image column can be a sibling of the form that owns both
        // text fields. Only read a labelled preview from their unique main
        // region. Never borrow a picker, receipt or completion across forms.
        const main = regions.filter((el) => el.matches('main,[role="main"]') && el.contains(root))
        if (
          root.matches('form,[role="form"]') &&
          main.length === 1 &&
          main[0] !== root &&
          !findControls(root, 'input[type="file"],img,canvas').length &&
          main[0]!.querySelectorAll('form,[role="form"]').length === 1 &&
          findControls(main[0]!, 'button,[role="button"],img[alt],[role="img"]').some(
            (el) => !formOf(el) && creationImage(el) && shown(el) && inPinEditor(el, main[0]!, false),
          )
        ) {
          root = main[0]!
          siblingPreview = true
          design = true
        }
      }
    }
    const localMedia = (el: HTMLElement) =>
      dialogOf(el) === dialogOf(root) &&
      (!siblingPreview || (!formOf(el) && !draftOf(el))) &&
      inPinEditor(el, root, false) &&
      !closest(
        el,
        'article,[role="menu"],[role="listbox"],[data-grid-item],[data-test-id*="related" i],[data-test-id*="recommend" i],' +
          editor,
      )
    const here: EditorQuery = (selector) => findControls(root, selector).filter(localMedia)
    const pickers = siblingPreview ? [] : here('input[type="file"]')
    const picker = pickers.length === 1 ? pickers[0] : undefined
    const imageLabel =
      /^(?:(?:uploaded|edit) (?:image|photo)|(?:pin |image )?preview|pin image|已上传的?图片|已上傳的?圖片|编辑图片|編輯圖片|图片预览|圖片預覽|预览|預覽)$/iu
    const previewRegion =
      '[data-test-id="pin-draft-image"],[data-test-id="media-preview"],[data-test-id="uploaded-image"],[data-test-id="pin-image-preview"],[data-test-id="pin-draft-media"],[data-test-id="story-pin-media"],[data-test-id="story-pin-image"],[data-test-id="pin-builder-image"]'
    const uploadLabel = /^(?:upload (?:an? )?(?:image|photo)|上传(?:图片|照片)|上傳(?:圖片|相片))$/iu
    const buttons = here('button,[role="button"]')
      .filter(shown)
      .map((el) => ({ el, label: controlLabel(el) }))
    const edits = buttons.filter(({ label }) => editPinLabel.test(label))
    const uploads = buttons.filter(({ label }) => uploadLabel.test(label))
    const pair =
      root !== document.body && edits.length === 1 && uploads.length === 1
        ? [edits[0]!.el, uploads[0]!.el]
        : []
    const owned = new Set<HTMLElement>()
    const images = here('img').filter((el) => {
      if (
        !(el instanceof HTMLImageElement) ||
        closest(
          el,
          'a[href],header,[role="navigation"],[data-test-id*="avatar" i],[data-test-id*="profile" i],[data-test-id*="board" i],[data-test-id*="thumbnail" i],[data-test-id*="logo" i],[data-test-id*="suggest" i],[data-test-id*="carousel" i]',
        )
      )
        return false
      const button = closest(el, 'button,[role="button"]')
      const label = button instanceof HTMLElement ? controlLabel(button) : ''
      if (secondaryMedia(el)) return false
      const frame =
        el.parentElement && closest(el.parentElement, '[role="img"],[aria-label],[aria-labelledby]')
      const forPin =
        creationImage(el) ||
        creationImageLabel.test(label) ||
        (frame instanceof HTMLElement && frame !== root && creationImage(frame))
      // Either half of the upload/edit pair can contain the image. An
      // empty action next to an unrelated picture is never sufficient.
      const inPicker =
        pair.some((action) => action === button) && pair.every((action) => formOf(action) === formOf(el))
      if (
        forPin ||
        inPicker ||
        closest(el, previewRegion) ||
        imageLabel.test(el.alt) ||
        imageLabel.test(el.getAttribute('aria-label') ?? '') ||
        imageLabel.test(label)
      ) {
        if (!design || forPin) owned.add(el)
        return true
      }
      // A restored draft may render a plain CDN picture next to the editor
      // and omit the picker and its upload button entirely.
      return !button && !!pinImageId(el) && root !== document.body
    })
    const alerts = here(notices).filter(
      (el) => shown(el) && !closest(el, '[aria-busy="true"],' + omitEvidence),
    )
    const messages = alerts.map(noticeText)
    const completed = messages.filter((s) =>
      /^(?:(?:image )?upload (?:complete|finished)|(?:图片|圖片)?(?:上传完成|上傳完成|上传成功|上傳成功))[.!。！]?$/iu.test(
        s,
      ),
    ).length
    const failed =
      !!picker?.matches('[aria-invalid="true"]') ||
      messages.some((s) =>
        /^(?:(?:image )?upload failed|(?:图片|圖片)?(?:上传失败|上傳失敗))[.!。！]?$/iu.test(s),
      )
    const visible = images.filter(displayedImage)
    const img = visible.length === 1 ? visible[0] : undefined
    const frames = previewFrames(here).filter(
      (el) =>
        creationImage(el) ||
        (!design && (imageLabel.test(controlLabel(el)) || !!closest(el, previewRegion))),
    )
    const layers = backgroundLayers(frames, visible, localMedia)
    const count = images.length + layers.length
    const busy = closest(root, '[aria-busy="true"]')
      ? 'editor_busy'
      : (img && closest(img, '[aria-busy="true"]')) || (picker && closest(picker, '[aria-busy="true"]'))
        ? 'attachment_busy'
        : transferState(here, messages).busy
    const mixedForms =
      new Set([...pickers, ...visible, ...layers.map((layer) => layer.node), ...alerts].map(formOf))
        .size > 1
    const ambiguous =
      multipleEditors ||
      mixedForms ||
      pickers.length > 1 ||
      visible.length + layers.length > 1 ||
      (!!img && !ownsCompletion(img, alerts)) ||
      (!!layers[0] && !ownsCompletion(layers[0].node, alerts)) ||
      (failed && !!completed)
    let asset: NonNullable<PinReceipt['asset']> = { status: 'unknown' }
    let pinObject: PageOutput['pinObject']
    if (!busy && !ambiguous) {
      if (failed) asset = { status: 'failed' }
      else if (decodedImage(img) && (!design || owned.has(img))) {
        const id = pinImageId(img)
        let bound = !!id && owned.has(img) && !design && root !== document.body
        // A fresh ID can arrive before the confirmation. Keep the first
        // object with its selection, even when the site later reuses the
        // same <img> and switches to a different canonical resource.
        const proof = isolated.__tabnipUpload
        const prior = proof?.before.pin
        if (
          proof?.imageName &&
          prior &&
          (!proof.recovered || proof.view === (input.pinView ?? input.view)) &&
          !proof.rejected
        ) {
          if (bound && id) pinObject = selectedPinObject(proof, root, img, picker, id)
          bound = !!pinObject && (!prior.completed || !!proof.previousCompletionGone)
        }
        asset = {
          status: bound && completed === 1 ? 'uploaded' : 'preview',
          width: img.naturalWidth,
          height: img.naturalHeight,
          ...(id ? { id } : {}),
        }
      }
    }
    const saved =
      !!root.getAttribute('data-draft-id') ||
      messages.some((s) =>
        /^(?:draft saved|changes saved|草稿已保存|已保存草稿|草稿已儲存|更改已保存|變更已儲存)[.!。！]?$/iu.test(
          s,
        ),
      )
    const mounting =
      !visible.length &&
      here(previewRegion).some((el) => shown(el) && (closest(el, '[aria-busy="true"]') || saved))
    const unique = !ambiguous && !busy && !failed && count === 1 && root !== document.body
    const layer = unique ? layers[0] : undefined
    const node = layer?.node ?? (decodedImage(img) && owned.has(img) ? img : undefined)
    return {
      root,
      draftKey: draftKeyOf(root),
      asset,
      pinObject,
      failedId: failed && decodedImage(img) ? pinImageId(img) : undefined,
      layer,
      photo: !design && unique && node ? { node, layer, group: root } : undefined,
      busy,
      issue:
        asset.status !== 'unknown'
          ? undefined
          : ambiguous
            ? 'pin_media_ambiguous'
            : busy
              ? 'upload_busy'
              : count || frames.length || buttons.some(({ label }) => creationImageLabel.test(label))
                ? 'pin_preview_unreadable'
                : 'pin_preview_missing',
      picker,
      // readyState describes the document, not a lazily restored preview.
      loading:
        asset.status === 'unknown' &&
        !ambiguous &&
        (mounting ||
          !!busy ||
          (img instanceof HTMLImageElement && (!img.complete || (!img.currentSrc && !img.src)))),
      settling:
        asset.status === 'unknown' && !ambiguous && !decodedImage(img) && (saved || !!pair.length),
      singleImage: picker instanceof HTMLInputElement && singleImagePicker(picker),
      images: count,
      completed,
      occupied: !!(count || failed || completed || busy || mounting || ambiguous),
    }
  }

  function selectedFiles(proof: UploadProof) {
    const live = proof.picker.files
    if (
      !live ||
      (live.length &&
        (live.length !== proof.files.length || proof.files.some((file, i) => file.deref() !== live[i])))
    )
      return undefined
    return live
  }

  function selectedPinObject(
    proof: UploadProof,
    root: HTMLElement,
    img: HTMLImageElement,
    picker: HTMLElement | undefined,
    id: string,
  ): PageOutput['pinObject'] {
    const prior = proof.before.pin
    const owner = activeOwner()
    if (
      !prior ||
      prior.root !== root ||
      prior.draftKey !== draftKeyOf(root) ||
      proof.href !== location.href ||
      owner === null ||
      proof.before.account !== owner ||
      !selectedFiles(proof) ||
      proof.picker.ownerDocument !== document ||
      proof.picker.type !== 'file' ||
      !sameEditor(img, proof) ||
      prior.picker !== proof.picker ||
      (picker !== proof.picker && (picker || proof.picker.isConnected || proof.draft !== root))
    )
      return
    const previous = prior.asset
    if (
      prior.images &&
      (prior.images !== 1 || !('id' in previous) || !previous.id || previous.id === id)
    )
      return
    proof.pinObject ??= id
    return proof.pinObject === id ? { view: proof.view, id } : undefined
  }

  function draftAsset() {
    if (!pinterest || !creating) return
    const { roots, dialogs, edits } = pinRegions()
    if (roots.length !== 1 || dialogs.length > 1 || (dialogs.length && !edits.length)) return
    return pinAsset(roots[0]!)
  }

  // After a reload File and Element identities are gone. Only a single
  // previously empty, explicitly identified draft can be bound across it.
  async function pinSelection(view: string, picker?: HTMLInputElement): Promise<PageOutput> {
    const pending = { ok: true }
    const draft = draftAsset()
    if (!draft || !view || input.uploadCount !== 1) return pending
    const { root, asset } = draft
    const id = root.getAttribute('data-draft-id')
    if (picker) {
      if (draft.picker !== picker || !draft.singleImage) return pending
      if (asset.status === 'unknown' && draft.occupied) return { ok: false, code: 'stale' }
      if (
        (asset.status === 'uploaded' || asset.status === 'preview') &&
        !/(?:replace|change image|替换|替換|更换|更換)/iu.test(controlLabel(picker))
      )
        return { ok: false, code: 'duplicate_file' }
      if (draft.occupied || picker.files?.length) return pending
    } else if (
      !input.pinDraft ||
      isolated.__tabnipPinSelection?.view === view ||
      (asset.status !== 'uploaded' && asset.status !== 'failed') ||
      (draft.picker instanceof HTMLInputElement && draft.picker.files?.length)
    )
      return pending
    const account = activeOwner()
    if (account === null) return picker ? { ok: false, code: 'stale' } : pending
    // Keep the empty-picker guard even if this draft cannot survive a reload.
    if (picker) isolated.__tabnipPinSelection = { view, account }
    // A draft ID alone cannot bind an upload across signed-in accounts.
    if (!id || !/^[\w-]{1,128}$/.test(id) || !crypto.subtle || !account?.trim()) return pending
    const href = location.href
    const binding = new TextEncoder().encode(JSON.stringify([view, href, id, account]))
    const digest = await crypto.subtle.digest('SHA-256', binding)
    components.clear()
    const current = draftAsset()
    if (
      href !== location.href ||
      account !== activeOwner() ||
      current?.root !== root ||
      current.draftKey !== id ||
      current.picker !== draft.picker ||
      current.occupied !== draft.occupied ||
      current.failedId !== draft.failedId ||
      JSON.stringify(current.asset) !== JSON.stringify(asset)
    )
      return picker ? { ok: false, code: 'stale' } : pending
    const pinDraft = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('')
    if (picker) return { ok: true, pinDraft }
    if (pinDraft !== input.pinDraft) return pending
    if (asset.status === 'failed')
      return {
        ok: false,
        code: 'upload_failed',
        pinDraft,
        ...(draft.failedId ? { pinObject: { view, id: draft.failedId } } : {}),
      }
    if (asset.status !== 'uploaded' || !asset.id) return pending
    return { ok: true, verified: 'uploaded', pinDraft, pinObject: { view, id: asset.id } }
  }

  // Upload proof is checked in the isolated document. An explicit read-only
  // comparison returns only a temporary sample to the extension worker.
  // Never request an image URL, capture the screen or return pixels to the CLI.
  async function imageIdentity(source: Blob | HTMLImageElement | HTMLCanvasElement) {
    let bitmap: ImageBitmap | undefined
    try {
      if (source instanceof Blob && source.type === 'image/svg+xml') return
      const picture = source instanceof Blob ? (bitmap = await createImageBitmap(source)) : source
      const w = 'naturalWidth' in picture ? picture.naturalWidth : picture.width
      const h = 'naturalHeight' in picture ? picture.naturalHeight : picture.height
      if (!w || !h) return
      // Read all pixels at native size, with at most 4 MiB per RGBA tile.
      // A downscaled thumbnail could hide differences between two images.
      const tile = 1024
      const ctx = new OffscreenCanvas(Math.min(w, tile), Math.min(h, tile)).getContext('2d', {
        willReadFrequently: true,
      })
      if (!ctx) return
      ctx.globalCompositeOperation = 'copy'
      const hashes: string[] = []
      for (let y = 0; y < h; y += tile) {
        for (let x = 0; x < w; x += tile) {
          if (input.mode !== 'read' && input.deadline !== undefined && Date.now() >= input.deadline)
            return
          const width = Math.min(tile, w - x)
          const height = Math.min(tile, h - y)
          ctx.drawImage(picture, x, y, width, height, 0, 0, width, height)
          const { data } = ctx.getImageData(0, 0, width, height)
          const digest = await crypto.subtle.digest('SHA-256', data)
          hashes.push(String.fromCharCode(...new Uint8Array(digest)))
        }
      }
      return { w, h, digest: hashes.join('') }
    } catch {
      return
    } finally {
      bitmap?.close()
    }
  }

  function imageSignals(scoped: EditorQuery, before: boolean, name: string, alerts: HTMLElement[]) {
    const allowed = (el: HTMLElement) =>
      !closest(el, 'article,[data-testid="UserCell"],[data-testid*="avatar" i],' + omitEvidence) &&
      !secondaryMedia(el)
    const active = (el: HTMLElement) =>
      allowed(el) && (before || (displayedImage(el) && !closest(el, '[aria-busy="true"]')))
    // Parse the whole accessible label. A filename is a literal, case-sensitive
    // suffix, never a regex, a clipped ref label, or a substitute for pixel proof.
    const edit = /^(?:edit(?: image| photo| media)?|编辑(?:图片|照片|媒体)?|編輯(?:圖片|相片|媒體)?)$/iu
    const remove =
      /^(?:remove(?: image| photo| media)?|(?:移除|删除|刪除)(?:图片|圖片|照片|相片|媒体|媒體)?)$/iu
    const preview =
      /^(?:preview|(?:image|media|photo) preview|预览|預覽|图片预览|圖片預覽|预览图片|預覽圖片)$/iu
    const matches = (label: string, action: RegExp) => {
      if (action.test(label)) return true
      if (!name || !label.endsWith(name)) return false
      const prefix = label.slice(0, -name.length)
      if (!/[\s:：\p{Script=Han}]$/u.test(prefix)) return false
      const verb = prefix
        .trimEnd()
        .replace(/[:：]$/u, '')
        .trimEnd()
      return action.test(verb) || (action === preview && /^preview of$/iu.test(verb))
    }
    const previewLabel = (label: string) =>
      matches(label, preview) ||
      (label.startsWith(name) && /^\s*的?\s*(?:预览|預覽)$/u.test(label.slice(name.length)))
    const controls = scoped('button,[role="button"]')
      .filter((el) => active(el) && (before || !disabledSwitch(el)))
      .map((el) => ({ el, label: controlLabel(el) }))
    const edits = controls.filter(({ label }) => matches(label, edit))
    const removals = controls.filter(({ label }) => matches(label, remove))
    let conflict = false
    const labelled = (el: HTMLElement) => {
      const labels = [
        el.getAttribute('alt'),
        el.hasAttribute('aria-labelledby') ? controlLabel(el) : el.getAttribute('aria-label'),
        el.parentElement && closest(el.parentElement, '[aria-label]')?.getAttribute('aria-label'),
      ].map((label) => label?.trim() ?? '')
      // A contradictory filename vetoes a generic wrapper such as "Preview".
      if (
        labels.some(
          (s) =>
            s !== name &&
            !previewLabel(s) &&
            (imageFileLabel.test(s) ||
              /^(?:(?:(?:image|media|photo) )?preview(?:\s|[:：])|预览|預覽)|的(?:预览|預覽)$/iu.test(
                s,
              )),
        )
      )
        conflict = true
      return !!closest(el, mediaRegions) || labels.some(previewLabel)
    }
    const images = scoped('img').filter(active)
    const frames = previewFrames(scoped).filter(active)
    const layers = backgroundLayers(frames, images, allowed)
    const layer = layers[0]
    const img = layer?.node ?? images[0]
    const valid = !!img && (labelled(img) || (!!layer && labelled(layer.frame)))
    const group = img && attachmentGroup(img)
    const actions = [...edits, ...removals]
    // Some editors expose only accessible names in a plain wrapper.
    // Require both literal filename actions and one exclusive local parent.
    let wrapper: Element | undefined
    if (
      img &&
      !group &&
      valid &&
      actions.length === 2 &&
      actions.every(({ el, label }) => !attachmentGroup(el) && label.endsWith(name))
    ) {
      for (
        let parent = img.parentElement;
        parent && parent !== document.body;
        parent = parent.parentElement
      ) {
        if (
          parent.matches('form,[role="form"],[role="dialog"],dialog,[data-draft-id]') ||
          parent.querySelector('input[type="file"],textarea,[role="textbox"],' + editor)
        )
          break
        if (actions.every(({ el }) => inside(parent!, el))) {
          wrapper = parent
          break
        }
      }
    }
    const canvases = scoped('canvas').filter((el) => allowed(el) && (before || visible(el, hidden)))
    if (
      images.length + layers.length > 1 ||
      canvases.length ||
      (img && (!valid || !ownsCompletion(img, alerts))) ||
      scoped('[data-file-name]').some(
        (el) =>
          allowed(el) &&
          (before || shown(el)) &&
          (el.getAttribute('data-file-name') !== name || !img || !inside(el, img)),
      )
    )
      conflict = true
    const owner = group ?? wrapper
    if (
      owner &&
      controls.some(
        (c) =>
          inside(owner, c.el) &&
          !actions.includes(c) &&
          /^(?:(?:edit|remove)(?:\s|:)|编辑|編輯|移除|删除|刪除)/iu.test(c.label),
      )
    )
      conflict = true
    const unique =
      !conflict &&
      edits.length === 1 &&
      removals.length === 1 &&
      !!owner &&
      actions.every(({ el }) => attachmentGroup(el) === group && inside(owner, el))
    return {
      existing: !!(
        conflict ||
        images.length ||
        layers.length ||
        actions.length ||
        controls.some(({ label }) => previewLabel(label))
      ),
      namedControls: name
        ? controls.filter(
            ({ label }) =>
              label.endsWith(name) &&
              (matches(label, edit) || matches(label, remove) || previewLabel(label)),
          ).length
        : 0,
      named:
        unique &&
        !!name &&
        actions.every(({ label }) => label.endsWith(name)) &&
        [img, layer?.frame, img?.parentElement].some((node) =>
          [node?.getAttribute('alt'), node?.getAttribute('aria-label')].some(
            (label) => !!label && label.includes(name) && previewLabel(label),
          ),
        ),
      photo:
        unique && img && (decodedImage(img) || layer) ? { node: img, layer, group: owner } : undefined,
    }
  }

  // A non-modal dialog can lose focus when it consumes its picker.
  // The original selection is stronger than an unrelated background
  // composer, but never overrides a different visible editing dialog.
  function selectedDialog(el: HTMLElement, proof?: UploadProof) {
    if (
      !proof ||
      !proof.file ||
      proof.rejected ||
      proof.before.pickers !== 1 ||
      proof.dialog !== el ||
      proof.href !== location.href ||
      !el.isConnected ||
      !shown(el) ||
      proof.before.account === null ||
      proof.before.account !== activeOwner() ||
      (proof.scope && proof.scope !== publicationScope()) ||
      !selectedFiles(proof) ||
      (proof.picker.isConnected && !sameEditor(proof.picker, proof)) ||
      (proof.form && !proof.form.isConnected) ||
      (proof.draft &&
        (!proof.draft.isConnected || proof.draftId !== proof.draft.getAttribute('data-draft-id')))
    )
      return false
    const bounds = box(el)
    return !!bounds && editableHit(el, bounds)
  }
  // A modal can be a structural wrapper around the actual dialog. Only
  // narrow it along the original, empty chain. Sibling editors, text,
  // progress or receipts must never be hidden by that choice.
  function wrapsDialog(modal: HTMLElement, dialog: HTMLElement) {
    for (let node = dialog; node !== modal;) {
      const parent = node.parentElement
      if (
        !parent ||
        parent.shadowRoot ||
        parent.matches(
          mediaMeters + ',' + notices + ',' + fileRow + ',[data-draft-id],form,[role="form"]',
        ) ||
        [...parent.childNodes].some(
          (child) =>
            child !== node &&
            (child.nodeType === Node.ELEMENT_NODE ||
              (child.nodeType === Node.TEXT_NODE && child.textContent?.trim())),
        )
      )
        return false
      node = parent
    }
    return true
  }

  function attachmentRoot(check?: AttachmentCheck) {
    const proof = isolated.__tabnipUpload
    const modal = activeModal(document)
    if (proof?.shell) {
      const selected = proof.dialog
      if (
        modal !== proof.shell ||
        !(selected instanceof HTMLElement) ||
        !wrapsDialog(modal, selected) ||
        !selectedDialog(selected, proof)
      )
        return
      if (check) check.scope = 'selection'
      return selected
    }
    if (modal) {
      if (check) check.scope = 'dialog'
      return modal
    }
    const dialogs = findControls(document.body, dialogSelector).filter(
      (el) =>
        shown(el) &&
        (el === proof?.dialog ||
          findControls(el, 'input[type="file"]').length ||
          previewFrames((selector) => findControls(el, selector)).length),
    )
    if (!dialogs.length) return document.body
    if (check) check.scope = 'dialog'
    let focus = document.activeElement
    while (focus?.shadowRoot?.activeElement) focus = focus.shadowRoot.activeElement
    const focused = focus && closest(focus, dialogSelector)
    if (focused instanceof HTMLElement && dialogs.includes(focused)) {
      const bounds = box(focused)
      if (bounds && editableHit(focused, bounds)) return focused
    }
    if (dialogs.length > 1) return
    const only = dialogs[0]!
    const outside = findControls(document.body, 'input[type=file],[data-draft-id]').some(
      (el) =>
        !inside(only, el) &&
        !inside(el, only) &&
        !closest(el, '[inert],[hidden]:not(input)') &&
        (el.matches('input[type=file]') || shown(el)),
    )
    if (!outside) return only
    if (selectedDialog(only, proof)) {
      if (check) check.scope = 'selection'
      return only
    }
    return
  }

  // Inspect rendered attachment surfaces without following a URL or looking
  // behind the active dialog. This path cannot release an operation reservation.
  function attachmentSurface(check?: AttachmentCheck): {
    receipt: AttachmentReceipt
    busy?: Blocker
    node?: HTMLImageElement | HTMLCanvasElement
    layer?: PreviewLayer
  } {
    const root = attachmentRoot(check)
    const ambiguous = (reason: AttachmentCheck['conflict']) => {
      if (check) {
        check.scope = 'ambiguous'
        check.conflict = reason
      }
      return { receipt: { status: 'ambiguous' } } as const
    }
    if (!root) return ambiguous('dialog')
    const relevant = (node: HTMLElement) =>
      !separateDraftPanel(node, root) &&
      !closest(
        node,
        'header,aside,nav,article,footer,a[href],[role="navigation"],[role="listbox"],[role="menu"],[role="option"],.xterm,' +
          editor,
      )
    const pickers = findControls(root, 'input[type=file]').filter(
      (el) => relevant(el) && !closest(el, '[inert],[hidden]:not(input)'),
    )
    const regions = findControls(
      root,
      '[data-draft-id],form,[role="form"],fieldset,[role="dialog"],dialog[open]',
    ).filter(
      (el) =>
        shown(el) &&
        relevant(el) &&
        (findControls(el, 'input[type=file]').length ||
          findControls(el, 'textarea,[role="textbox"],[contenteditable="true"]').some(shown)),
    )
    const editors = regions.filter((el) => !regions.some((other) => other !== el && inside(el, other)))
    const area = editors[0] ?? root
    const proof = isolated.__tabnipUpload
    if (check) {
      check.pickers = pickers.length
      check.editors = editors.length
      if (proof && !proof.picker.isConnected && pickers.length) check.selection = 'replaced'
      if (proof) {
        const draft = draftOf(area)?.getAttribute('data-draft-id') ?? null
        check.draft =
          proof.draftId === draft
            ? draft
              ? 'same'
              : 'anonymous'
            : !proof.draftId && draft && proof.priorDrafts && !proof.priorDrafts.has(draft)
              ? 'new'
              : 'changed'
      }
    }
    if (editors.length > 1) return ambiguous('editor')
    if (pickers.length > 1 || (pickers.length === 1 && !inside(area, pickers[0]!)))
      return ambiguous('picker')
    const owner = pickers[0] && contextOf(pickers[0])
    const allowed = (el: HTMLElement) => relevant(el) && (!owner || sameEditor(el, owner))
    const query: EditorQuery = (selector) => findControls(area, selector).filter(allowed)
    const frames = previewFrames(query)
    const scoped = area !== document.body || !!pickers.length
    const candidates = query('img,canvas,video,audio').filter(
      (el) =>
        (el instanceof HTMLImageElement
          ? displayedImage(el)
          : visible(el, hidden + ',iframe,object,embed')) &&
        (scoped || frames.some((frame) => inside(frame, el))) &&
        !secondaryMedia(el),
    )
    const layers = backgroundLayers(frames, candidates, allowed)
    if (check) {
      check.previews = candidates.length + layers.length
      // An editor can expose controls before a decodable image. This is
      // diagnostic only, and cannot make up for a missing preview.
      if (
        proof?.imageName &&
        !check.previews &&
        !proof.before.picture?.existing &&
        check.owner !== 'changed' &&
        check.draft !== 'changed' &&
        check.selection !== 'changed' &&
        (area === proof.dialog || area === proof.form || area === proof.draft || area === proof.composer)
      ) {
        const named = imageSignals(query, false, proof.imageName, []).namedControls
        if (named) check.namedControls = named
      }
    }
    if (candidates.length + layers.length > 1) return ambiguous('preview')
    const media = candidates[0]
    const messages = query(notices).filter(shown).map(noticeText)
    if (check) check.receipts = messages.filter((s) => uploadComplete.test(s)).length
    const busy = closest(area, '[aria-busy="true"]')
      ? 'editor_busy'
      : transferState(query, messages, proof?.file?.name, proof, undefined, check).busy
    if (busy) {
      // A separate transfer indicator may remain visible while a preview is
      // already decodable. Compare that preview without treating it as idle.
      // Never sample through a busy container, or as part of a Pin check.
      const layer = layers[0]
      const node = layer?.node ?? media
      if (
        input.sample &&
        node &&
        (busy === 'transfer_active' || busy === 'progress_unbound') &&
        !closest(node, '[aria-busy="true"]') &&
        (layer || decodedImage(node))
      ) {
        return {
          receipt: { status: 'busy', kind: layer ? 'background' : 'image' },
          busy,
          ...(layer ? { layer } : decodedImage(node) ? { node } : {}),
        }
      }
      return { receipt: { status: 'busy' }, busy }
    }
    if (layers.length)
      return { receipt: { status: 'unavailable', kind: 'background' }, layer: layers[0] }
    if (media instanceof HTMLImageElement)
      return media.complete && media.naturalWidth > 0 && media.naturalHeight > 0
        ? {
            node: media,
            receipt: {
              status: 'preview',
              kind: 'image',
              width: media.naturalWidth,
              height: media.naturalHeight,
            },
          }
        : { receipt: { status: media.complete ? 'unavailable' : 'busy', kind: 'image' } }
    if (media instanceof HTMLCanvasElement)
      return media.width && media.height
        ? {
            node: media,
            receipt: { status: 'preview', kind: 'canvas', width: media.width, height: media.height },
          }
        : { receipt: { status: 'unavailable', kind: 'canvas' } }
    if (media instanceof HTMLMediaElement) {
      const video = media instanceof HTMLVideoElement
      const kind = video ? 'video' : 'audio'
      if (
        media.error ||
        media.readyState < HTMLMediaElement.HAVE_METADATA ||
        !Number.isFinite(media.duration) ||
        media.duration <= 0 ||
        (video && (!media.videoWidth || !media.videoHeight))
      )
        return { receipt: { status: media.error ? 'unavailable' : 'busy', kind } }
      return {
        receipt: {
          status: 'preview',
          kind,
          duration: media.duration,
          ...(video ? { width: media.videoWidth, height: media.videoHeight } : {}),
        },
      }
    }
    const outer = frames.filter((el) => !frames.some((other) => other !== el && inside(other, el)))
    if (outer.length > 1) return ambiguous('preview')
    if (outer.length) return { receipt: { status: 'unavailable', kind: 'control' } }
    if (pickers.some((el) => el instanceof HTMLInputElement && el.files?.length))
      return { receipt: { status: 'unavailable', kind: 'file' } }
    return { receipt: { status: 'empty' } }
  }

  // A single inline raster has already arrived with the page. Decode just
  // its bytes. Never resolve an external CSS link to obtain a copy.
  function inlineRaster(style: string) {
    const match = /^url\("data:(image\/(?:png|jpeg|webp|avif));base64,([a-z0-9+/]+=*)"\)$/i.exec(style)
    if (!match) return
    try {
      const bytes = Uint8Array.from(atob(match[2]!), (c) => c.charCodeAt(0))
      return new Blob([bytes], { type: match[1] })
    } catch {
      return
    }
  }

  async function paintedRaster(layer: PreviewLayer, style: string) {
    if (layer.decoder && style === 'url("' + pictureSource(layer.decoder) + '")') return layer.decoder
    const inline = inlineRaster(style)
    if (inline) return inline
    // A page-owned object URL already names bytes in this browser. Accept
    // only a canonical same-origin object, never an HTTP(S) URL or a list.
    const object = /^url\("(blob:https?:\/\/[^"/]+\/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})"\)$/i.exec(
      style,
    )?.[1]
    if (!object || !object.startsWith('blob:' + location.origin + '/') || input.deadline === undefined)
      return
    const remaining = input.deadline - Date.now()
    if (remaining <= 0) return
    const img = new Image()
    const timer = setTimeout(() => img.removeAttribute('src'), remaining)
    try {
      img.src = object
      await img.decode()
      if (decodedImage(img) && img.currentSrc === object) return img
    } catch {
      // Revoked, blocked and undecodable objects are not evidence.
    } finally {
      clearTimeout(timer)
    }
    return
  }

  function sameLayer(a?: PreviewLayer, b?: PreviewLayer) {
    return a?.node === b?.node && a?.frame === b?.frame && a?.decoder === b?.decoder
  }

  const objectKeys = '[data-asset-id],[data-file-id]'
  function uniqueObject(key: Element) {
    const value = key.getAttribute('data-asset-id') ?? key.getAttribute('data-file-id')
    return (
      !!value &&
      validItem(value) &&
      !(key.hasAttribute('data-asset-id') && key.hasAttribute('data-file-id')) &&
      !(key.parentElement && closest(key.parentElement, objectKeys)) &&
      !findControls(document.body, objectKeys).some(
        (other) =>
          other !== key &&
          (other.getAttribute('data-asset-id') === value ||
            other.getAttribute('data-file-id') === value),
      )
    )
  }

  // A rendered derivative may no longer share the original pixels. Bind
  // only an explicit object in a uniquely identified draft and account.
  // Never use the image URL, filename or a page-provided "match" flag.
  function assetScope(node: HTMLElement, account?: string) {
    const draft = draftOf(node)
    const id = draft?.getAttribute('data-draft-id')
    if (
      !account?.trim() ||
      !(draft instanceof HTMLElement) ||
      !id ||
      !/^[\w-]{1,128}$/u.test(id) ||
      findControls(document.body, '[data-draft-id]').filter(
        (el) => el.getAttribute('data-draft-id') === id && shown(el),
      ).length !== 1
    )
      return
    const key = closest(node, objectKeys)
    let asset: string | undefined
    if (key) {
      if (key === draft || !inside(draft, key) || !uniqueObject(key)) return
      const type = key.hasAttribute('data-asset-id') ? 'data-asset-id' : 'data-file-id'
      asset = type + '=' + key.getAttribute(type)
    } else if (pinterest && decodedImage(node)) {
      // Reuse the existing canonical object parser, never infer IDs by
      // comparing arbitrary URL basenames across sites.
      asset = pinImageId(node)
    }
    if (asset) return JSON.stringify([location.href, account, id, asset])
    return
  }

  async function readAttachment(expected?: PreviewLayer): Promise<PageOutput> {
    const check: AttachmentCheck = { scope: 'document' }
    const proof = isolated.__tabnipUpload
    if (proof && !expected) {
      const live = selectedFiles(proof)
      const owner = activeOwner()
      check.selection = !live
        ? 'changed'
        : !proof.picker.isConnected
          ? 'removed'
          : live.length
            ? 'retained'
            : 'cleared'
      check.owner =
        owner === null || proof.before.account !== owner ? 'changed' : owner ? 'same' : 'unavailable'
      if (proof.videoName) {
        const clip = mediaSignals(proof, proof.videoName, false)
        check.video = !clip
          ? 'unconfirmed'
          : clip.mismatch || clip.files > 1
            ? 'conflict'
            : clip.failed
              ? 'failed'
              : clip.processing
                ? 'processing'
                : clip.ready === 1 && clip.files === 1
                  ? 'ready'
                  : 'unconfirmed'
      }
      if (proof.photoDraft?.conflict) check.resource = 'conflict'
      else if (proof.identifiedImage || proof.photoDraft?.stable) check.resource = 'matched'
      else if (proof.photoDraft?.resource || proof.mediaNode) check.resource = 'observed'
    }
    const result = await observeAttachment(check, expected)
    if (
      !expected &&
      result.ok &&
      (proof || result.attachment?.status === 'busy' || result.attachment?.status === 'ambiguous')
    ) {
      if (
        proof &&
        proof === isolated.__tabnipUpload &&
        !check.conflict &&
        proof.href === location.href &&
        check.owner === 'same' &&
        check.selection !== 'changed' &&
        activeOwner() === proof.before.account
      ) {
        describeIndicators(proof, check)
        if (check.draft === 'changed') check.draftControl = 'changed'
        else describeDraft(proof, check)
      }
      result.attachmentCheck = check
    }
    return result
  }

  async function observeAttachment(
    check: AttachmentCheck,
    expected?: PreviewLayer,
  ): Promise<PageOutput> {
    const surface = attachmentSurface(check)
    const { receipt, layer } = surface
    if (expected && !sameLayer(expected, layer)) return { ok: false, code: 'pin_changed' }
    if (receipt.status === 'busy' && !surface.node && !layer)
      return {
        ok: true,
        attachment: receipt,
        issues: surface.busy ? busyIssues(surface.busy) : ['preview_loading'],
      }
    const node = surface.node ?? layer?.node
    if (!node || (!input.sample && !layer)) return { ok: true, attachment: receipt }
    const photo = { node, group: attachmentGroup(node), layer }
    const binding = imageBinding(photo)
    const href = location.href,
      account = activeOwner()
    const prior = isolated.__tabnipAttachment
    const stale = { ok: false, code: 'stale' } as const
    if (
      account === null ||
      (prior?.view === input.view &&
        (prior.href !== href || prior.account !== account || !samePhoto(photo, prior)))
    )
      return stale
    isolated.__tabnipAttachment = { ...binding, view: input.view, href, account }
    const picture = layer ? await paintedRaster(layer, binding.src) : surface.node
    const scope = input.sample && assetScope(node, account)
    const sample = picture && (await imageIdentity(picture))
    const key =
      scope && sample && crypto.subtle
        ? await crypto.subtle.digest('SHA-256', new TextEncoder().encode(scope))
        : undefined
    if (recheckOwnership && (await checkAccess()) !== true) return { ok: false, code: 'scope' }
    components.clear()
    const after = attachmentSurface()
    if (
      !node.isConnected ||
      activeOwner() !== account ||
      href !== location.href ||
      (input.sample && scope !== assetScope(node, account)) ||
      !samePhoto({ node, group: attachmentGroup(node), layer: after.layer }, binding) ||
      after.node !== surface.node ||
      after.busy !== surface.busy ||
      (input.deadline !== undefined && Date.now() > input.deadline)
    )
      return stale
    const attachment: AttachmentReceipt =
      surface.busy && sample
        ? { ...receipt, width: sample.w, height: sample.h }
        : layer && sample
          ? { status: 'preview', kind: 'background', width: sample.w, height: sample.h }
          : receipt
    return {
      ok: true,
      attachment,
      ...(surface.busy ? { issues: busyIssues(surface.busy) } : {}),
      ...(input.sample ? { sample } : {}),
      ...(key
        ? { assetKey: Array.from(new Uint8Array(key), (n) => n.toString(16).padStart(2, '0')).join('') }
        : {}),
    }
  }

  // Inspect only the selected upload editor. Ignore captions and editable
  // text, menus, unrelated cards and hidden status labels. A processing
  // message with a "Done" button is not a completion receipt.
  function mediaSignals(proof: Proof, name: string, studio: boolean) {
    const root = proof.composer ?? proof.dialog ?? proof.draft ?? proof.form
    if (!(root instanceof HTMLElement)) return
    let files = 0,
      ready = 0,
      privateSave = 0,
      checked = 0
    let mismatch = false,
      processing = false,
      namedProcessing = false,
      failed = false
    let fileLabel: HTMLElement | undefined
    const composed = new Set<HTMLElement>()
    const mediaLine = /^(.+\.(?:mp4|mov|webm|m4v|avi|mkv|mpe?g|mp3|m4a|wav|ogg))\s*[:：]\s*(.+)$/iu
    const labels = findControls(
      root,
      'span,div,p,li,small,output,yt-formatted-string,ytcp-video-upload-progress,[role="status"],[role="alert"],[aria-live],[aria-label]',
    )
    for (const el of labels) {
      // A progress line may contain a nested percentage or a Done button.
      // Inspect its own text without joining unrelated status fields.
      if (composed.has(el)) continue
      let line = el.childElementCount
        ? Array.from(el.childNodes, (n) => (n.nodeType === Node.TEXT_NODE ? n.nodeValue : ''))
            .join(' ')
            .trim()
        : el.textContent.trim()
      // A single status can split the name and the terminal state across
      // inline elements. Never join separate rows or editable content.
      let combined = false
      if (el.matches(notices + ',span,p,li,small,[role="progressbar"]')) {
        if (!el.childElementCount && !line) line = el.getAttribute('aria-label')?.trim() ?? ''
        if (
          el.childElementCount &&
          !el.querySelector(
            'a,button,input,textarea,select,div,p,li,figure,[role="button"],' + notices + ',' + editor,
          )
        ) {
          const text = noticeText(el)
          if (mediaLine.test(text)) {
            line = text
            combined = true
            for (const child of find(el, '*')) composed.add(child)
          }
        }
      }
      if (
        !line ||
        !sameEditor(el, proof) ||
        !shown(el) ||
        closest(el, 'button,[role="button"],a,article,[role="textbox"],' + omitEvidence)
      )
        continue
      const named = mediaLine.exec(line)
      const state = named?.[2]?.trim() ?? line
      if (named && named[1] !== name) mismatch = true
      if (line === name || named?.[1] === name) {
        files++
        fileLabel = el
      } else if (/\.(?:mp4|mov|webm|m4v|avi|mkv|mpe?g|mp3|m4a|wav|ogg)$/iu.test(line)) mismatch = true
      if (
        !processingComplete.test(state) &&
        /^(?:(?:正在)?(?:检查|檢查|处理|處理|上传|上傳)中|正在(?:检查|檢查|处理|處理|上传|上傳)|(?:uploading|processing|checking)\b)/iu.test(
          state,
        )
      ) {
        processing = true
        if (named?.[1] === name) namedProcessing = true
      }
      if (
        /^(?:(?:视频|影片)?(?:上传|上傳|处理|處理|检查|檢查)(?:失败|失敗|出错|出錯)|(?:video )?(?:upload|processing|checks?) failed)/iu.test(
          state,
        )
      )
        failed = true
      if (el.childElementCount && !combined) continue
      if (!studio && named && /^(?:ready|已备妥|已備妥|已就绪|已就緒)[.!。！]?$/iu.test(state)) ready++
      if (studio && !named) {
        if (/^(?:已保存为私享视频|已儲存為私人影片|saved as private(?: video)?)[.!。！]?$/iu.test(line))
          privateSave++
        if (
          /^(?:(?:初步)?检查完毕[。！,，]?\s*未发现(?:任何)?问题|(?:初步)?檢查完畢[。！,，]?\s*未發現(?:任何)?問題|checks complete[.,]\s*no issues found)[.!。！]?$/iu.test(
            line,
          )
        )
          checked++
      }
    }
    return {
      files,
      fileLabel,
      ready,
      privateSave,
      checked,
      mismatch,
      processing,
      namedProcessing,
      failed,
    }
  }

  // A detached picker may be replaced by a structured file row. Retain the
  // object identity locally and only accept a new, unambiguous row in this
  // editor with the selected name, byte count and its own completion notice.
  const fileRow = '[data-file-name],[data-asset-id],[data-file-id]'
  const uploadComplete =
    /^(?:(?:(?:file|image|photo|media|video|audio) )?upload (?:complete|finished)|(?:文件|檔案|图片|圖片|媒体|媒體|视频|影片|音频|音訊)?(?:上传完毕|上傳完畢|上传完成|上傳完成|上传成功|上傳成功))[.!。！]?$/iu
  function fileRows(scoped: EditorQuery, before: boolean) {
    const rows = scoped(fileRow).filter(
      (row) => !closest(row, 'article,' + omitEvidence) && (before || shown(row)),
    )
    const row = rows[0]
    if (before || rows.length !== 1 || !row) return { count: rows.length }
    if (row.hasAttribute('data-asset-id') && row.hasAttribute('data-file-id')) return { count: 1 }
    const object = row.getAttribute('data-asset-id') ?? row.getAttribute('data-file-id')
    const messages = scoped(notices)
      .filter((el) => inside(row, el) && shown(el) && !closest(el, 'article,' + omitEvidence))
      .map(noticeText)
    return {
      count: 1,
      object,
      element: row,
      name: row.getAttribute('data-file-name'),
      size: row.getAttribute('data-file-size'),
      confirmed: messages.length === 1 && uploadComplete.test(messages[0]!),
    }
  }

  // Only the original document compares file objects and editor identities.
  // Neither file metadata nor private draft URLs travel back to the worker.
  function uploadSignals(
    proof: Proof,
    notice?: string,
    before = false,
    imageName?: string,
    videoName?: string,
  ) {
    const scoped = uploadQuery(proof)
    const visibleHere = (el: HTMLElement) => shown(el) && !closest(el, '[aria-busy="true"]')
    const studio = input.origin === 'https://studio.youtube.com'
    const clip = videoName ? mediaSignals(proof, videoName, studio) : undefined
    // A tall video can push its controls below the viewport. Inspect only
    // rendered evidence for the selected file, without scrolling or clicking.
    const mediaBox = (el: HTMLElement) => {
      if (box(el)) return true
      if (!clip || clip.files !== 1 || clip.mismatch || !(studio || clip.ready === 1)) return false
      const r = el.getBoundingClientRect()
      return r.right - r.left >= 1 && r.bottom - r.top >= 1 && r.right > 0 && r.left < width
    }
    const alerts = scoped(studio ? notices + ',ytcp-video-upload-progress' : notices).filter(
      (el) => visibleHere(el) && !closest(el, 'article,' + omitEvidence),
    )
    const messages = alerts.map(noticeText)
    const meters = before ? new WeakSet(scoped(mediaMeters)) : undefined
    const targets = before
      ? new WeakMap<HTMLElement, NonNullable<ReturnType<typeof meterTarget>>>()
      : undefined
    const quotas = before ? new WeakMap<HTMLElement, Quota>() : undefined
    if (quotas) {
      for (const meter of scoped(mediaMeters).filter(transferMeter)) {
        const relation = meterTarget(meter)
        if (relation?.kind === 'text') targets?.set(meter, relation)
        const quota = textQuota(meter, scoped)
        if (quota) quotas.set(meter, quota)
      }
    }
    const activity = transferState(
      scoped,
      messages,
      imageName ?? videoName,
      before ? undefined : isolated.__tabnipUpload,
      quotas,
    )
    const links = new Set<string>()
    if (studio) {
      // An existing recommendation moved into the dialog is still old.
      for (const el of findControls(document.body, 'a[href],input[readonly],#video-url')) {
        if (
          !before &&
          (!sameEditor(el, proof) ||
            !visibleHere(el) ||
            !mediaBox(el) ||
            closest(el, 'nav,aside,article,[role="listbox"],[role="menu"],' + editor))
        )
          continue
        if (el instanceof HTMLAnchorElement) collect(el.href, links)
        else if (el instanceof HTMLInputElement) {
          if (
            el.readOnly &&
            el.matches('#share-url,#video-url,[aria-label="Video link" i],[aria-label="视频链接"]')
          )
            collect(el.value, links)
        } else if (!el.childElementCount) collect(el.textContent.trim(), links)
      }
    }
    const ids = new Set([...links].map((link) => link.slice(-11)))
    if (studio && videoName) {
      // A previously listed object cannot be a fresh upload. In the active
      // editor, a declared ID can veto a link but cannot stand in for one.
      const keys = '[video-id],[data-video-id]'
      const markers = before ? findControls(document.body, keys) : scoped(keys).filter(shown)
      for (const marker of markers)
        for (const id of studioIds(marker)) {
          if (before) ids.add(id)
          else if (!ids.has(id)) activity.conflict = true
        }
    }
    const videos =
      videoName || x || imageName
        ? scoped('video,audio').filter(
            (el) =>
              before ||
              (visible(
                el,
                hidden + ',iframe,object,embed,article,aside,nav,[aria-busy="true"],' + editor,
              ) &&
                mediaBox(el)),
          )
        : []
    const video = videos[0]
    const removals =
      videoName || x
        ? scoped('button,[role="button"]').filter(
            (el) =>
              /^(?:remove (?:media|video|audio|attachment)|移除(?:媒体|媒體|视频|影片|音频|音訊|附件))$/iu.test(
                controlLabel(el),
              ) &&
              (before ||
                (visibleHere(el) &&
                  mediaBox(el) &&
                  !disabledSwitch(el) &&
                  !closest(el, 'article,' + omitEvidence))),
          )
        : []
    if (video && clip) {
      for (const node of [
        clip.fileLabel,
        ...removals,
        ...alerts.filter((el) => uploadComplete.test(noticeText(el))),
      ]) {
        const owner = node && attachmentGroup(node)
        if (owner && !inside(owner, video)) clip.mismatch = true
      }
      const object = closest(video, objectKeys)
      if (object && !uniqueObject(object)) clip.mismatch = true
      const named = closest(video, '[data-file-name]')
      if (named && named.getAttribute('data-file-name') !== videoName) clip.mismatch = true
      const size = closest(video, '[data-file-size]')?.getAttribute('data-file-size')
      if (!before && size != null && String(isolated.__tabnipUpload?.file?.size) !== size)
        clip.mismatch = true
    }
    const result = {
      clip,
      meters,
      // Weak, document-local comparison data. Never consumed by upload verification.
      indicators: before ? indicatorBaseline(scoped) : undefined,
      handle: before ? draftHandle(proof) : undefined,
      targets,
      independent: activity.independent,
      quotas,
      row: fileRows(scoped, before),
      pickers: scoped('input[type="file"]').length,
      pin: draftAsset(),
      picture:
        imageName && !(pinterest && creating)
          ? imageSignals(scoped, before, imageName, alerts)
          : undefined,
      account: activeOwner(),
      busy: activity.busy,
      conflict: activity.conflict,
      notice: messages.filter((s) => s === notice).length,
      failed: activity.failed,
      complete: messages.filter((s) => uploadComplete.test(s)).length,
      ids,
      remove: removals.length,
      videos: videos.length,
      preview:
        video instanceof HTMLMediaElement &&
        !video.error &&
        video.readyState >= HTMLMediaElement.HAVE_METADATA &&
        [
          video.duration,
          ...(video instanceof HTMLVideoElement ? [video.videoWidth, video.videoHeight] : []),
        ].every((n) => Number.isFinite(n) && n > 0)
          ? video
          : undefined,
    }
    if (!before && input.observeUpload) observation = { context: proof, signals: result }
    return result
  }

  // The same binding protects a local comparison and an in-flight upload.
  // Editors sometimes reuse a DOM node while switching attachment records.
  function mediaIdentity(node: HTMLElement) {
    return JSON.stringify(
      ['data-asset-id', 'data-file-id', 'data-file-name'].map((key) =>
        closest(node, '[' + key + ']')?.getAttribute(key),
      ),
    )
  }
  function imageBinding({ node, group, layer }: Photo) {
    return {
      node: new WeakRef(node),
      group: group ? new WeakRef(group) : undefined,
      frame: layer && new WeakRef(layer.frame),
      decoder: layer?.decoder && new WeakRef(layer.decoder),
      anchor: controlAnchor(node),
      identity: mediaIdentity(node),
      src: pictureSource(node),
    }
  }
  type ImageBinding = ReturnType<typeof imageBinding>
  function samePhoto({ node, group, layer }: Photo, prior: ImageBinding) {
    return (
      node === prior.node.deref() &&
      pictureSource(node) === prior.src &&
      mediaIdentity(node) === prior.identity &&
      (prior.group ? prior.group.deref() === group : !group) &&
      (prior.frame ? prior.frame.deref() === layer?.frame : !layer) &&
      (prior.decoder ? prior.decoder.deref() === layer?.decoder : !layer?.decoder) &&
      anchored(node, prior.anchor)
    )
  }

  // Only a single chain of visible editor wrappers can transfer an upload.
  // Keep the pre-selection identity in this isolated document. An editor, a
  // local filename or a new URL on its own never identifies a server object.
  function uploadEditor() {
    const dialogs = findControls(document.body, dialogSelector).filter(shown)
    const editors = dialogs.length
      ? dialogs
      : findControls(document.body, 'form,[role="form"],[data-draft-id]').filter(
          (el) => shown(el) && !separateDraftPanel(el, document.body),
        )
    const leaves = editors.filter(
      (node) => !editors.some((other) => node !== other && inside(node, other)),
    )
    return leaves.length > 1 ? null : leaves[0]
  }

  function checkedMedia(
    before: ReturnType<typeof uploadSignals>,
    now: ReturnType<typeof uploadSignals>,
  ) {
    const { clip } = now
    return !!(
      clip &&
      before.clip &&
      !before.clip.privateSave &&
      !before.clip.checked &&
      !before.clip.failed &&
      !before.clip.processing &&
      !before.failed &&
      !before.busy &&
      clip.files === 1 &&
      clip.privateSave === 1 &&
      clip.checked === 1 &&
      !clip.failed
    )
  }

  function sameFileRow(proof: UploadProof, row: ReturnType<typeof fileRows>) {
    return (
      !proof.before.row.count &&
      !!row.object &&
      validItem(row.object) &&
      !proof.priorObjects?.has(row.object) &&
      row.name === proof.file?.name &&
      row.size === String(proof.file?.size) &&
      (!proof.fileObject || proof.fileObject === row.object)
    )
  }

  function replacementReceipt(proof: UploadProof, root?: HTMLElement | null): PageOutput {
    const changed: PageOutput = { ok: true, issues: ['upload_context_changed'] }
    const mismatch: PageOutput = { ok: true, issues: ['attachment_mismatch'] }
    const pending: PageOutput = { ok: true, issues: ['upload_unconfirmed'] }
    const before = proof.before
    if (
      !input.resumeUpload ||
      !root ||
      !proof.file ||
      proof.imageName ||
      proof.rejected ||
      !proof.scope ||
      proof.scope !== publicationScope() ||
      before.account !== activeOwner() ||
      before.pickers !== 1 ||
      before.complete ||
      before.failed ||
      before.notice ||
      before.clip?.files ||
      before.clip?.mismatch ||
      before.videos ||
      closest(root, '[aria-busy="true"],article,aside,nav') ||
      proof.picker.matches('[aria-invalid="true"]')
    )
      return changed
    // Nested forms are common in modal upload flows. Only follow one
    // unambiguous line of editor boundaries with consistent draft IDs.
    const regions = findControls(root, 'form,[role="form"],[data-draft-id]').filter(shown)
    const leaf = regions.find((el) => regions.every((other) => inside(other, el)))
    if (regions.length && !leaf) return changed
    const context = contextOf(leaf ?? root)
    const drafts = new Set(
      [root, ...regions].flatMap((node) =>
        node.hasAttribute('data-draft-id') ? [node.getAttribute('data-draft-id')] : [],
      ),
    )
    if (drafts.size > 1) return changed
    if (
      proof.draftId
        ? context.draftId !== proof.draftId
        : root !== proof.opened?.deref() && root !== proof.dialog && root !== proof.form
    )
      return changed
    const pickers = findControls(root, 'input[type="file"]')
    if (
      pickers.length > 1 ||
      pickers.some(
        (el) =>
          el !== proof.picker &&
          (!(el instanceof HTMLInputElement) || el.files?.length || el.matches('[aria-invalid="true"]')),
      )
    )
      return changed
    const now = uploadSignals(context, proof.notice, false, undefined, proof.videoName)
    if (
      now.pickers !== pickers.length ||
      now.account !== before.account ||
      now.conflict ||
      now.failed ||
      now.clip?.mismatch ||
      now.clip?.failed ||
      now.videos > 1 ||
      now.remove > 1 ||
      now.ids.size > 1 ||
      now.row.count > 1 ||
      now.complete > 1
    )
      return mismatch
    // Require one typed, previously absent resource. Pin its identifier even
    // during processing, so a later completion cannot migrate to another file.
    let object: string
    let complete = false
    if (now.ids.size === 1 && proof.video) {
      const id = now.ids.values().next().value!
      if (
        before.ids.has(id) ||
        now.row.count ||
        now.clip?.files !== 1 ||
        (proof.studioObject && proof.studioObject !== id)
      )
        return mismatch
      proof.studioObject ??= id
      object = 'video:' + id
      complete = checkedMedia(before, now) || (now.complete === 1 && (!proof.notice || now.notice === 1))
    } else if (now.row.count === 1 && !now.ids.size) {
      const row = now.row
      if (!sameFileRow(proof, row) || !row.object) return mismatch
      proof.fileObject ??= row.object
      object = 'file:' + row.object
      complete = !!row.confirmed && now.complete === 1 && (!proof.notice || now.notice === 1)
    } else return pending
    const key = JSON.stringify([object, location.href, context.draftId])
    if (proof.replacement && proof.replacement.key !== key) return mismatch
    proof.replacement ??= { key, context }
    if (now.clip?.processing) return { ok: true, issues: ['video_processing'] }
    if (now.busy) return { ok: true, issues: busyIssues(now.busy) }
    return complete ? { ok: true, verified: 'uploaded', rebound: true } : pending
  }

  // Record the first draft created by the selection, not a draft already
  // in the gallery. A replacement root must have opened synchronously with
  // the selection. Later ID assignment requires the same live editor.
  function trackPhotoDraft(proof: UploadProof) {
    if (
      proof.photoDraft ||
      !proof.imageName ||
      !proof.priorDrafts ||
      proof.draftId ||
      !proof.initialRoot ||
      !proof.scope ||
      !proof.before.account ||
      !proof.originalImage
    )
      return
    const holder = proof.initialRoot.isConnected ? proof.initialRoot : proof.opened?.deref()
    if (!holder?.isConnected) return
    const roots = [holder, ...findControls(holder, '[data-draft-id]')].filter(
      (node) =>
        node.hasAttribute('data-draft-id') &&
        shown(node) &&
        !separateDraftPanel(node, document.body) &&
        !closest(node, 'article,' + omitEvidence),
    )
    const root = roots[0]
    const id = root?.getAttribute('data-draft-id')
    if (!root || roots.length !== 1 || !id || !validItem(id) || proof.priorDrafts.has(id)) return
    proof.photoDraft = { root, id, href: location.href }
  }

  // An editor that acquires a draft ID may consume its file input. Keep
  // selection, preview identity and server completion separate. This path
  // never follows a navigation to another document or chooses a new file.
  async function photoDraftReceipt(
    proof: UploadProof,
    draft: NonNullable<UploadProof['photoDraft']>,
  ): Promise<PageOutput> {
    const { root, id, href } = draft
    const { before, picker, imageName } = proof
    const unresolved = (...issues: PageIssue[]): PageOutput => ({ ok: true, issues })
    const changed = unresolved('upload_context_changed')
    const pending = unresolved('upload_unconfirmed')
    const mismatch = () => {
      draft.conflict = true
      return unresolved('attachment_mismatch')
    }
    const account = before.account
    if (
      !input.resumeUpload ||
      !imageName ||
      !proof.file ||
      !proof.originalImage ||
      !proof.scope ||
      !account ||
      proof.rejected ||
      proof.wasInvalid ||
      before.pickers !== 1 ||
      before.videos ||
      before.failed ||
      before.notice ||
      before.complete ||
      before.busy ||
      before.conflict ||
      before.picture?.existing ||
      (before.pin &&
        ((!before.pin.singleImage && !proof.mixedPicker) ||
          before.pin.occupied ||
          before.pin.picker !== picker))
    )
      return changed
    if (draft.conflict) return mismatch()
    function current() {
      if (
        isolated.__tabnipUpload !== proof ||
        !root.isConnected ||
        !shown(root) ||
        href !== location.href ||
        proof.scope !== publicationScope() ||
        !before.account ||
        before.account !== activeOwner() ||
        root.getAttribute('data-draft-id') !== id ||
        !selectedFiles(proof) ||
        picker.matches('[aria-invalid="true"]') ||
        findControls(document.body, '[data-draft-id]').filter(
          (el) => el.getAttribute('data-draft-id') === id,
        ).length !== 1 ||
        closest(root, '[aria-busy="true"],article,' + omitEvidence)
      )
        return
      const surface = attachmentRoot()
      if (!surface || (surface !== document.body && !inside(surface, root))) return
      const forms = findControls(root, 'form,[role="form"]').filter(
        (el) => shown(el) && !separateDraftPanel(el, root) && !closest(el, omitEvidence),
      )
      if (forms.length > 1) return
      const context = contextOf(forms[0] ?? root)
      if (
        context.draft !== root ||
        context.dialog !== dialogOf(root) ||
        (picker.isConnected && !sameEditor(picker, context))
      )
        return
      const now = uploadSignals(context, proof.notice, false, imageName)
      const photo = now.pin?.photo ?? now.picture?.photo
      if (
        now.pickers !== Number(picker.isConnected) ||
        now.account !== before.account ||
        (photo && !sameEditor(photo.node, context))
      )
        return
      return { now, photo, context }
    }
    const first = current()
    if (!first) return changed
    const { now, photo } = first
    if (
      now.failed ||
      now.conflict ||
      now.videos ||
      now.row.count > 1 ||
      now.complete > 1 ||
      now.pin?.asset.status === 'failed' ||
      (now.pin?.images && now.pin.images > 1)
    )
      return mismatch()
    if (now.busy) return unresolved(...busyIssues(now.busy))
    if (!photo) return pending
    const { node, layer } = photo
    const resource = assetScope(node, account)
    const key = closest(node, objectKeys)
    const object = key?.getAttribute('data-file-id') ?? key?.getAttribute('data-asset-id')
    if (
      (key && (!resource || !object || proof.priorObjects?.has(object))) ||
      (draft.resource && draft.resource !== resource) ||
      ((proof.initialRoot !== root || proof.mixedPicker) && !resource) ||
      (now.row.name != null && now.row.name !== imageName) ||
      (now.row.size != null && now.row.size !== String(proof.file.size))
    )
      return mismatch()
    draft.resource ??= resource
    const binding = imageBinding(photo)
    if (!binding.src) return pending
    const original = await proof.originalImage
    const picture = layer
      ? await paintedRaster(layer, binding.src)
      : decodedImage(node)
        ? node
        : undefined
    const preview = picture && (await imageIdentity(picture))
    if (
      (recheckOwnership && (await checkAccess()) !== true) ||
      (input.deadline !== undefined && Date.now() > input.deadline)
    )
      return pending
    components.clear()
    const next = current()
    if (
      !next?.photo ||
      !samePhoto(next.photo, binding) ||
      resource !== assetScope(node, account) ||
      next.now.complete !== now.complete ||
      next.now.notice !== now.notice ||
      next.now.busy ||
      next.now.failed ||
      next.now.conflict ||
      next.now.videos ||
      next.now.row.count !== now.row.count
    )
      return changed
    if (!original || !preview) return pending
    const exact =
      original.w === preview.w && original.h === preview.h && original.digest === preview.digest
    if (exact) {
      if (resource && draft.exact && samePhoto(photo, draft.exact)) draft.stable = true
      draft.exact = binding
    } else if (!resource || !draft.stable) return mismatch()
    if (observation) observation.compared = exact ? 'exact_pixels' : 'derived'
    // A derivative needs two earlier exact observations plus the same
    // independent object ID. A generic saved-draft message never qualifies.
    if (!now.complete || (proof.notice && now.notice !== 1)) return pending
    const receipts = uploadQuery(next.context)(notices).filter(
      (el) =>
        shown(el) &&
        !closest(el, '[aria-busy="true"],article,' + omitEvidence) &&
        uploadComplete.test(noticeText(el)),
    )
    if (
      receipts.length !== 1 ||
      !ownsCompletion(node, receipts) ||
      ((!exact || proof.mixedPicker) && (!key || !inside(key, receipts[0]!)))
    )
      return pending
    if (proof.identifiedImage && !samePhoto(photo, proof.identifiedImage)) return mismatch()
    proof.identifiedImage ??= binding
    return { ok: true, verified: 'uploaded', rebound: true }
  }

  // An identity is a typed object inside this account/workspace and, when
  // present, a particular draft. Never treat URLs, names or row order as IDs.
  function resourceFor(node: HTMLElement, scope: string): Resource | undefined {
    const keys = ['data-asset-id', 'data-file-id', 'data-video-id', 'video-id']
    const declared = keys.filter((key) => node.hasAttribute(key))
    if (declared.length !== 1) return
    const key = declared[0]!
    const id = node.getAttribute(key)!
    const draft = draftOf(node)?.getAttribute('data-draft-id')
    if (!validItem(id) || (draft != null && !validItem(draft))) return
    return {
      id,
      scope,
      kind: key.replace(/^data-/, '').replace(/-id$/, ''),
      ...(draft ? { draft } : {}),
    }
  }
  const resourceSelector = objectKeys + ',[data-video-id],[video-id]'
  const resourceNotices = notices + ',[data-field="processing"],[data-field="status"]'
  const resourceRecord = 'tr,[role="row"],li,[role="listitem"],article,figure'
  const processingFailed =
    /^(?:(?:processing|upload) failed|(?:处理|處理|上传|上傳)(?:失败|失敗))[.!。！]?$/iu
  const processingPending = /^(?:processing|uploading|处理中|處理中|上传中|上傳中)(?:\s.*|[.…。]*)$/iu
  // The text is meaningful only in a uniquely identified, visible record.
  // A success toast, enabled button, draft save or filename is not a record.
  function processingState(root: HTMLElement, proof?: UploadProof): ResourceRow['state'] {
    if (
      closest(root, '[aria-busy="true"]') ||
      findControls(root, mediaMeters).some((m) => shown(m) && !linkedIndicator(m, proof))
    )
      return 'pending'
    const statuses = findControls(root, resourceNotices).filter(
      (el) => shown(el) && !closest(el, omitEvidence + ',button,[role="button"],a[href]'),
    )
    if (statuses.length > 1) return 'conflict'
    const status = statuses[0]
    if (!status) return 'unknown'
    // A list item can contain a different record, form or draft even when
    // that child has no usable ID. Its status cannot belong to this item.
    if (
      closest(status, resourceRecord) !== closest(root, resourceRecord) ||
      formOf(status) !== formOf(root) ||
      draftOf(status) !== draftOf(root) ||
      dialogOf(status) !== dialogOf(root) ||
      status.matches('[for],[form],[aria-owns],[aria-controls],[aria-labelledby]') ||
      findControls(
        status,
        resourceRecord + ',form,[role="form"],[data-draft-id],button,[role="button"]',
      ).some(shown)
    )
      return 'conflict'
    const value = noticeText(status)
    const label = status.getAttribute('aria-label')?.trim()
    if (label && label !== value && !(processingComplete.test(value) && processingComplete.test(label)))
      return 'conflict'
    if (status.matches('[role="alert"]') || processingFailed.test(value)) return 'rejected'
    if (!processingComplete.test(value)) return processingPending.test(value) ? 'pending' : 'unknown'
    // Only structured statuses grant success. Other visible status text
    // can veto it, including a later failure outside the live region.
    const siblings = [root, ...findControls(root, 'p,span,small,div,td,[aria-label],[data-error]')]
    for (const el of siblings) {
      if (inside(status, el) || !shown(el) || closest(el, omitEvidence)) continue
      const own = Array.from(el.childNodes, (node) =>
        node.nodeType === Node.TEXT_NODE ? node.nodeValue : '',
      )
        .join(' ')
        .trim()
      const signals = [own, el.getAttribute('aria-label')?.trim() ?? '']
      if (!inside(el, status) && el.childElementCount) signals.push(noticeText(el))
      if (el.hasAttribute('data-error')) return 'conflict'
      for (const text of signals) {
        const state = text.replace(/^.+\.[^\s:：]+\s*[:：]\s*/u, '')
        if (processingFailed.test(state)) return 'conflict'
        if (!processingComplete.test(state) && processingPending.test(state)) return 'pending'
      }
    }
    return 'confirmed'
  }
  function readResourceRows(): PageOutput {
    const scope = publicationScope()
    if (!scope || activeModal(document)) return { ok: true, resourceRows: [] }
    const rows: ResourceRow[] = []
    for (const el of findControls(document.body, resourceSelector)) {
      if (input.deadline !== undefined && Date.now() >= input.deadline)
        return { ok: false, code: 'stale' }
      if (
        !shown(el) ||
        closest(el, omitEvidence + ',form,[role="form"],' + dialogSelector + ',' + notices)
      )
        continue
      const item = resourceFor(el, scope)
      const container = closest(el, resourceRecord)
      // A duplicate or an ambiguous declaration may negate an otherwise
      // positive row. Do not filter these out as if they were absent.
      if (!item) return { ok: true, resourceRows: [] }
      const unique =
        container instanceof HTMLElement &&
        !closest(container, '[aria-busy="true"]') &&
        !findControls(container, 'input,select,textarea,' + editor + ',[role="textbox"]').some(shown) &&
        findControls(container, resourceSelector).filter(shown).length === Number(container !== el) &&
        !(container !== el && container.matches(resourceSelector)) &&
        draftOf(el) === draftOf(container)
      const state = unique ? processingState(container) : 'conflict'
      rows.push({ ...item, state })
    }
    if (input.deadline !== undefined && Date.now() >= input.deadline) return { ok: false, code: 'stale' }
    return { ok: true, resourceRows: rows, resultScope: scope }
  }

  // One pass over the actual observation used by inspectUpload. The caller
  // cannot nominate a different editor, identity or notice to clear a lock.
  function observeSelection(proof: UploadProof, result: PageOutput): UploadFacts {
    const active = activeOwner()
    const sameSelection =
      proof.view === input.view &&
      proof.files.length === input.uploadCount &&
      proof.picker.ownerDocument === document &&
      !!selectedFiles(proof)
    const ownerChanged =
      active === null ||
      proof.before.account !== active ||
      (!!proof.scope && publicationScope() !== proof.scope)
    const now = observation?.signals
    const clip = now?.clip
    const accepted = result.verified === 'uploaded' || result.verified === 'attached'
    const changed =
      !sameSelection ||
      ownerChanged ||
      proof.resourceConflict ||
      proof.photoDraft?.conflict ||
      now?.conflict ||
      clip?.mismatch ||
      (clip && clip.files > 1)
    const namedReady = clip && clip.files === 1 && clip.ready === 1
    const processed = clip && now && checkedMedia(proof.before, now)
    const current = now?.picture?.photo ?? now?.pin?.photo
    const exact = current && observation?.compared === 'exact_pixels'
    const derived = current && observation?.compared === 'derived'
    const facts: UploadFacts = {
      localSource: sameSelection ? 'confirmed' : 'conflict',
      owner: ownerChanged ? 'changed' : active ? 'same' : proof.scope ? 'workspace' : 'anonymous',
      attachment: changed ? 'conflict' : accepted ? 'confirmed' : 'unknown',
      representation: derived
        ? 'derived'
        : exact
          ? 'exact_pixels'
          : observation?.compared === 'different' || result.issues?.includes('pin_pixels_differ')
            ? 'different'
            : now?.preview || now?.picture?.existing || now?.pin?.photo
              ? 'candidate'
              : 'unknown',
      reportedReady:
        clip?.failed || now?.failed || proof.rejected
          ? namedReady || now?.complete
            ? 'conflict'
            : 'rejected'
          : clip?.processing
            ? 'pending'
            : namedReady || processed
              ? 'confirmed'
              : 'unknown',
      progress:
        clip?.processing || now?.busy === 'transfer_active'
          ? 'active'
          : now?.busy
            ? 'unbound'
            : now?.independent
              ? 'independent'
              : now
                ? 'clear'
                : 'unknown',
    }
    if (
      !sameSelection ||
      ownerChanged ||
      changed ||
      !proof.scope ||
      !proof.file ||
      !now ||
      !observation ||
      proof.before.pickers !== 1 ||
      proof.before.failed ||
      proof.before.conflict ||
      proof.before.complete ||
      proof.before.notice ||
      proof.before.videos ||
      proof.before.clip?.files ||
      proof.before.row.count ||
      proof.wasInvalid ||
      proof.rejected ||
      proof.picker.matches('[aria-invalid="true"]') ||
      now.row.count > 1 ||
      now.pickers > 1 ||
      now.complete > 1 ||
      now.ids.size > 1 ||
      result.issues?.some(
        (issue) =>
          ![
            'upload_unconfirmed',
            'upload_busy',
            'progress_unbound',
            'attachment_busy',
            'transfer_active',
            'video_processing',
          ].includes(issue),
      )
    )
      return facts
    const { context } = observation
    let resource: Resource | undefined
    const el = now.row.element
    if (el && uniqueObject(el) && !closest(el, '[aria-busy="true"]')) {
      const item = resourceFor(el, proof.scope)
      const ownedPhoto =
        current &&
        inside(el, current.node) &&
        (exact || derived) &&
        ((proof.identifiedImage && samePhoto(current, proof.identifiedImage)) ||
          proof.photoDraft?.stable)
      const namedMedia =
        namedReady &&
        now.preview &&
        inside(el, now.preview) &&
        now.videos === 1 &&
        clip.fileLabel &&
        inside(el, clip.fileLabel) &&
        !clip.failed &&
        !clip.processing &&
        accepted
      const assigned =
        proof.assigned &&
        item &&
        sameItem(proof.assigned, item) &&
        proof.assigned.draft === item.draft &&
        sameFileRow(proof, now.row)
      const binary = !proof.video && !proof.audio && !proof.imageName && !now.videos
      if (
        item &&
        !proof.priorObjects?.has(item.id) &&
        (ownedPhoto || (assigned && (binary || namedMedia))) &&
        (!now.row.name || now.row.name === proof.file.name) &&
        (now.row.size == null || now.row.size === String(proof.file.size))
      ) {
        resource = item
        facts.binding = ownedPhoto
          ? derived
            ? 'derived'
            : 'exact_pixels'
          : namedMedia
            ? 'named_media'
            : 'assigned'
        const stage = processingState(el, proof)
        if (stage !== 'unknown') {
          if (
            stage === 'confirmed' &&
            (facts.reportedReady === 'rejected' ||
              facts.reportedReady === 'conflict' ||
              facts.reportedReady === 'pending')
          )
            facts.reportedReady = 'conflict'
          else if (facts.reportedReady !== 'conflict' && facts.reportedReady !== 'rejected')
            facts.reportedReady = stage
        }
        if (stage === 'confirmed' && binary) facts.attachment = 'confirmed'
        if (
          stage === 'confirmed' &&
          proof.notice &&
          now.notice === 1 &&
          findControls(el, notices).filter((n) => shown(n) && noticeText(n) === proof.notice).length ===
            1
        )
          facts.requestedReceipt = true
      }
    } else if (
      proof.studioObject &&
      now.ids.size === 1 &&
      now.ids.has(proof.studioObject) &&
      !proof.before.ids.has(proof.studioObject) &&
      clip?.files === 1 &&
      processed &&
      accepted
    ) {
      resource = { kind: 'video', scope: proof.scope, id: proof.studioObject }
      facts.binding = 'editor_video'
    }
    if (!resource) return facts
    if (
      proof.resource &&
      (!sameItem(proof.resource, resource) || proof.resource.draft !== resource.draft)
    ) {
      proof.resourceConflict = true
      facts.attachment = 'conflict'
      return facts
    }
    proof.resource ??= resource
    facts.resource = resource
    if (resource.draft && !proof.draftId && proof.photoDraft?.id === resource.draft)
      facts.persisted = true
    const actions = uploadQuery(context)(
      'button[type="submit"],input[type="submit"],[data-action="publish"],[data-action="post"]',
    ).filter(
      (node) => shown(node) && !disabledSwitch(node) && !closest(node, '[aria-busy="true"],[inert]'),
    )
    if (
      actions.length === 1 &&
      !uploadQuery(context)('[aria-invalid="true"],input:invalid,textarea:invalid,select:invalid').some(
        shown,
      ) &&
      !actions[0]?.matches(':disabled,[aria-disabled="true"]')
    )
      facts.submitEnabled = true
    return facts
  }

  let observation:
    | {
        context: Proof
        signals: ReturnType<typeof uploadSignals>
        compared?: 'exact_pixels' | 'derived' | 'different'
      }
    | undefined

  function inspectUpload(matched?: ImageBinding): PageOutput | Promise<PageOutput> {
    const proof = isolated.__tabnipUpload
    const unresolved = (...issues: PageIssue[]): PageOutput => ({ ok: true, issues })
    const pending = input.resumeUpload ? unresolved('upload_unconfirmed') : { ok: true }
    if (!proof) return unresolved('upload_record_missing')
    const previousStudio = proof.studioConfirmed
    delete proof.studioConfirmed
    if (
      proof.view !== (input.pinView ?? input.view) ||
      proof.files.length !== input.uploadCount ||
      proof.picker.ownerDocument !== document ||
      proof.picker.type !== 'file'
    )
      return unresolved('upload_context_changed')
    const { picker, before } = proof
    const live = selectedFiles(proof)
    if (!live) return unresolved('upload_file_changed')
    trackPhotoDraft(proof)
    if (proof.photoDraft) return photoDraftReceipt(proof, proof.photoDraft)
    if (proof.draft && proof.draft.getAttribute('data-draft-id') !== proof.draftId)
      return unresolved('upload_context_changed')
    const parent = proof.dialog ?? proof.form ?? proof.draft ?? proof.composer
    const root = proof.file && !proof.imageName ? uploadEditor() : undefined
    if (
      proof.replacement ||
      proof.href !== location.href ||
      (parent && !parent.isConnected) ||
      (picker.isConnected && !sameEditor(picker, proof)) ||
      (root && root.matches(dialogSelector) && root !== proof.dialog)
    )
      return replacementReceipt(proof, root)
    if (proof.videoName && root === null && proof.dialog) return unresolved('upload_context_changed')
    if (proof.imageName) {
      const root = attachmentRoot()
      if (!root || (root !== document.body && root !== proof.dialog))
        return unresolved('upload_context_changed')
    }
    // A consumed input isn't a receipt. A new, empty picker can coexist with
    // the original proof only inside the continuously selected dialog.
    const consumed = !picker.isConnected
    const pinImage = proof.imageName && pinterest && creating
    if (
      consumed
        ? !input.resumeUpload ||
          !proof.file ||
          (pinImage &&
            (proof.draftId
              ? proof.draft !== before.pin?.root
              : !proof.scope ||
                !proof.initialRoot?.isConnected ||
                proof.initialRoot !== before.pin?.root))
        : !sameEditor(picker, proof)
    )
      return unresolved('upload_context_changed')
    const invalid =
      !consumed &&
      (picker.matches('[aria-invalid="true"]') || (live.length && picker.matches(':invalid')))
    const now = uploadSignals(proof, proof.notice, false, proof.imageName, proof.videoName)
    if (now.pickers !== (consumed ? 0 : 1)) {
      const fresh = proof.renewed?.deref()
      if (
        !consumed ||
        !fresh ||
        !fresh.isConnected ||
        !sameEditor(fresh, proof) ||
        now.pickers !== 1 ||
        fresh.type !== 'file' ||
        fresh.files?.length ||
        fresh.matches('[aria-invalid="true"]') ||
        !now.picture?.named ||
        !(proof.dialog instanceof HTMLElement) ||
        !selectedDialog(proof.dialog, proof)
      )
        return replacementReceipt(proof, root)
    }
    if (
      before.pickers !== 1 ||
      now.account === null ||
      now.account !== before.account ||
      (proof.scope && proof.scope !== publicationScope()) ||
      (invalid && proof.wasInvalid) ||
      closest(picker, '[aria-busy="true"]')
    )
      return unresolved('upload_context_changed')
    const pin = now.pin
    const scoped =
      proof.dialog || proof.draft || proof.form || proof.composer || (pin && pin.root !== document.body)
    if ((!live.length || consumed) && !scoped) return pending
    const identified = matched ?? proof.identifiedImage
    const currentPhoto = pinImage ? pin?.photo : now.picture?.photo
    const object = currentPhoto && closest(currentPhoto.node, objectKeys)
    if (object && !uniqueObject(object)) return unresolved('attachment_mismatch')
    if (identified && (!currentPhoto || !samePhoto(currentPhoto, identified)))
      return now.busy ? unresolved(...busyIssues(now.busy)) : unresolved('attachment_mismatch')
    if (now.conflict || (now.picture?.existing && (now.failed || invalid)))
      return unresolved('attachment_mismatch')
    if (invalid && !pinImage) return { ok: false, code: 'upload_failed' }
    const clip = now.clip
    const studio = input.origin === 'https://studio.youtube.com'
    const currentId = studio && now.ids.size === 1 ? [...now.ids][0] : undefined
    if (clip && before.clip) {
      if (
        clip.mismatch ||
        clip.files > 1 ||
        before.clip.files ||
        before.clip.mismatch ||
        (currentId && proof.studioObject && currentId !== proof.studioObject)
      )
        return unresolved('video_mismatch')
      if (currentId && !before.ids.has(currentId)) proof.studioObject ??= currentId
      if (clip.files) proof.sawVideoName = true
      // A visible player may be recycled for another file while processing.
      // Bind metadata as soon as it is readable, not just on the final frame.
      const media = now.preview
      if (!studio && media && !before.videos && now.videos === 1) {
        const key = JSON.stringify([
          media.currentSrc || media.src,
          media.duration,
          media instanceof HTMLVideoElement && [media.videoWidth, media.videoHeight],
          mediaIdentity(media),
        ])
        if (proof.mediaNode && (proof.mediaNode.deref() !== media || proof.mediaKey !== key))
          return unresolved('video_mismatch')
        proof.mediaNode ??= new WeakRef(media)
        proof.mediaKey ??= key
        followMeter(proof, now)
      }
      if (clip.processing) return unresolved('video_processing')
      if (proof.sawVideoName && !clip.files) return unresolved('video_mismatch')
      if (clip.failed && (!now.failed || clip.ready || clip.privateSave || clip.checked))
        return unresolved('upload_unconfirmed')
    }
    if (now.busy) return unresolved(...busyIssues(now.busy))
    if (now.failed && (now.complete || now.notice)) return pending
    // A second sample has to describe the same editor, group, image and
    // resource as the first, even if a replacement has identical pixels.
    const compare = (photo: Photo, pinPhoto = false) => {
      const { node, layer } = photo
      const binding = imageBinding(photo)
      const { src } = binding
      if (!src || !proof.originalImage) return pinPhoto ? unresolved('pin_pixels_unavailable') : pending
      return proof.originalImage.then(async (original) => {
        const picture = layer ? await paintedRaster(layer, src) : decodedImage(node) ? node : undefined
        const sameSize =
          original &&
          picture &&
          (picture instanceof Blob ||
            (original.w === picture.naturalWidth && original.h === picture.naturalHeight))
        const preview = picture && sameSize ? await imageIdentity(picture) : undefined
        if (
          (recheckOwnership && (await checkAccess()) !== true) ||
          isolated.__tabnipUpload !== proof ||
          (input.deadline !== undefined && Date.now() > input.deadline)
        )
          return pending
        if (
          !original ||
          !preview ||
          original.w !== preview.w ||
          original.h !== preview.h ||
          original.digest !== preview.digest
        ) {
          if (observation && original && picture && (!sameSize || preview))
            observation.compared = 'different'
          if (now.complete) proof.mismatchedCompletion = true
          if (!pinPhoto) return pending
          return unresolved(
            !original || !picture || (sameSize && !preview)
              ? 'pin_pixels_unavailable'
              : 'pin_pixels_differ',
          )
        }
        components.clear()
        return inspectUpload(binding)
      })
    }
    const bindPhoto = (photo: Photo) => {
      if (
        !matched ||
        !samePhoto(photo, matched) ||
        (proof.identifiedImage && !samePhoto(photo, proof.identifiedImage))
      )
        return false
      proof.identifiedImage ??= matched
      if (observation) observation.compared = 'exact_pixels'
      return true
    }
    // A live attachment and a completed transfer are distinct outcomes.
    if (proof.imageName && !pinImage && (x || now.picture?.existing || before.picture?.existing)) {
      const picture = now.picture
      const prior = before.picture
      if (!scoped || !picture || !prior || prior.existing || before.videos || now.videos) return pending
      if (!now.complete) delete proof.mismatchedCompletion
      if (now.failed) {
        if (before.failed) return pending
        if (!picture.existing) return { ok: false, code: 'upload_failed' }
      }
      const img = picture.photo
      if (!img || !proof.originalImage) return pending
      if (!matched) return compare(img)
      if (!bindPhoto(img)) return unresolved('attachment_mismatch')
      if (
        !before.complete &&
        !proof.mismatchedCompletion &&
        now.complete === 1 &&
        (proof.notice ? !before.notice && now.notice === 1 : input.resumeUpload)
      )
        return { ok: true, verified: 'uploaded' }
      return input.resumeUpload ? { ok: true, verified: 'attached' } : pending
    }
    if (pinImage) {
      if (
        !pin ||
        pin.picker !== (consumed ? undefined : picker) ||
        pin.root !== before.pin?.root ||
        pin.draftKey !== before.pin.draftKey ||
        before.pin.picker !== picker
      )
        return pending
      if (invalid || pin.asset.status === 'failed') {
        if (
          before.pin.asset.status === 'failed' ||
          (pin.failedId && proof.pinObject && pin.failedId !== proof.pinObject)
        )
          return pending
        return {
          ok: false,
          code: 'upload_failed',
          ...(pin.failedId ? { pinObject: { view: proof.view, id: pin.failedId } } : {}),
        }
      }
      const img = pin.photo
      // A blob or data preview has no stable Pinterest object ID. Only an
      // initially empty picker, exact full-size pixels and a fresh status in
      // this editor can bind it. A known object cannot switch to this path.
      if (matched && (!img || !bindPhoto(img))) return pending
      if (
        input.resumeUpload &&
        img &&
        ((pin.asset.status === 'preview' && !pin.asset.id) ||
          (pin.asset.status === 'unknown' && !!img.layer)) &&
        !proof.pinObject &&
        before.pin.singleImage &&
        !before.pin.occupied &&
        !before.videos &&
        !now.videos &&
        !proof.rejected &&
        sameEditor(img.node, proof) &&
        !now.failed
      ) {
        if (!pin.completed) delete proof.mismatchedCompletion
        if (!matched) return compare(img, true)
        if (!before.complete && !proof.mismatchedCompletion && pin.completed === 1 && now.complete === 1)
          return { ok: true, verified: 'uploaded' }
        return unresolved('pin_pixels_match', 'upload_unconfirmed')
      }
      if (pin.issue && input.resumeUpload) return unresolved(pin.issue)
      if (input.resumeUpload || before.pin.singleImage) {
        // Require both signals even on the initial --expect. An explicit
        // replacement must produce a different image, and cannot reuse a
        // completion left over from the previous one.
        if (!pin.completed) proof.previousCompletionGone = true
        if (
          pin.asset.status !== 'uploaded' ||
          (before.pin.completed && !proof.previousCompletionGone) ||
          (!input.resumeUpload && (!proof.notice || before.notice || now.notice !== 1))
        )
          return pin.pinObject ? { ok: true, pinObject: pin.pinObject } : pending
        return { ok: true, verified: 'uploaded', pinObject: pin.pinObject }
      }
    }
    if (now.failed) return before.failed ? pending : { ok: false, code: 'upload_failed' }
    if (input.resumeUpload && (proof.video || proof.audio)) {
      // Even a requested notice cannot identify the current video by itself.
      if (!scoped) return pending
      if (!studio) {
        if (clip?.files && (clip.ready !== 1 || clip.failed)) return pending
        const media = now.preview
        const named = clip?.files === 1 && clip.ready === 1 && !clip.failed
        if (
          !before.remove &&
          !before.videos &&
          now.remove === 1 &&
          now.videos === 1 &&
          media &&
          proof.video === media instanceof HTMLVideoElement &&
          (named || (x && proof.video && live.length && !consumed))
        ) {
          if (
            named &&
            !before.complete &&
            now.complete === 1 &&
            (!proof.notice || (!before.notice && now.notice === 1))
          )
            return { ok: true, verified: 'uploaded' }
          return { ok: true, verified: 'attached' }
        }
        if (
          !x &&
          live.length &&
          !consumed &&
          (proof.notice ? !before.notice && now.notice === 1 : !before.complete && now.complete === 1)
        )
          return { ok: true, verified: 'uploaded' }
      } else if (currentId && !before.ids.has(currentId) && !before.complete) {
        if (now.complete === 1) return { ok: true, verified: 'uploaded' }
        // A transient upload toast may already be gone. Accept the final
        // private-save and checks result only twice in the same live editor,
        // with the original filename and a unique, newly observed video.
        if (!now.complete && checkedMedia(before, now)) {
          proof.studioConfirmed = currentId
          if (previousStudio === currentId) return { ok: true, verified: 'uploaded' }
        }
      }
      return pending
    }
    if (
      input.resumeUpload &&
      scoped &&
      proof.file &&
      !proof.video &&
      !proof.audio &&
      !proof.imageName &&
      !live.length &&
      now.row.count
    ) {
      const row = now.row
      if (!row.object || !sameFileRow(proof, row)) return unresolved('attachment_mismatch')
      proof.fileObject ??= row.object
      if (
        row.confirmed &&
        !before.complete &&
        !before.failed &&
        now.complete === 1 &&
        (!proof.notice || (!before.notice && now.notice === 1))
      )
        return { ok: true, verified: 'uploaded' }
      return pending
    }
    // After consumption a generic notice alone cannot identify the file.
    // A retained FileList must still consist of the original File objects.
    if (
      live.length &&
      !consumed &&
      (proof.notice
        ? !before.notice && now.notice === 1
        : input.resumeUpload && scoped && !before.complete && now.complete === 1)
    )
      return { ok: true, verified: 'uploaded' }
    return pending
  }

  // Bound page responses for the native messaging frame.
  const pageSize = 40
  const studioSubmission =
    input.origin === 'https://studio.youtube.com' &&
    (input.submission || (typeof input.expected === 'object' && 'submitted' in input.expected))
  const studioEditId = (path: string) => /^\/video\/([\w-]{11})\/edit\/?$/.exec(path)?.[1]
  function studioIds(el: Element) {
    const ids = new Set<string>()
    for (const key of ['data-video-id', 'video-id']) {
      const id = el.getAttribute(key)
      if (id !== null) ids.add(id)
    }
    return ids
  }

  // A restored draft already has a watch link. Bind to the active editor,
  // never the linked/related video or a title in the background list.
  function studioDraft(target: HTMLElement) {
    const owner = closest(target, '[data-video-id],[video-id]')
    const ids = studioIds(owner ?? target)
    const path = studioEditId(location.pathname)
    if (path) ids.add(path)
    const root =
      closest(target, dialogSelector + ',ytcp-uploads-dialog,ytcp-video-upload-dialog') ??
      owner ??
      draftOf(target) ??
      formOf(target)
    const links = new Set<string>()
    if (root instanceof HTMLElement) {
      for (const id of studioIds(root)) ids.add(id)
      const selector =
        '#video-url,#share-url,[aria-label="Video link" i],[aria-label="视频链接"],a[href]'
      for (const el of findControls(root, selector)) {
        if (
          !shown(el) ||
          dialogOf(el) !== dialogOf(target) ||
          closest(el, editor + ',nav,aside,[role="listbox"],[role="menu"],[aria-busy="true"]')
        )
          continue
        if (el instanceof HTMLAnchorElement) {
          if (
            closest(el, '#video-url,#share-url,ytcp-video-info') ||
            /^(?:video link|视频链接|影片連結)$/iu.test(controlLabel(el))
          )
            collect(el.href, links)
        } else if (el instanceof HTMLInputElement && el.readOnly) collect(el.value, links)
        else if (!el.childElementCount) collect(el.textContent.trim(), links)
      }
    }
    for (const url of links) ids.add(url.slice(-11))
    const id = ids.values().next().value
    return ids.size === 1 && id && /^[\w-]{11}$/.test(id) ? id : undefined
  }

  // A date in the post-publish dialog can explain a stale or inert list.
  // It is never a visibility receipt and no dialog button is activated.
  const confirmationDialogs =
    dialogSelector +
    (input.origin === 'https://studio.youtube.com'
      ? ',ytcp-video-share-dialog,ytcp-video-published-dialog,tp-yt-paper-dialog'
      : '')
  type StudioState = 'draft' | 'covered' | 'unknown' | 'public' | 'failed'
  const publishFailure = /^(?:publish failed|publishing failed|发布失败|發布失敗|發佈失敗)$/iu
  const publishNotice =
    /^(?:(?:已)?(?:发布于|發佈於|發布於)\s*\d{4}年\s*\d{1,2}月\s*\d{1,2}日|published (?:on )?[a-z]+ \d{1,2}, \d{4}|video published|视频已发布|影片已發佈|影片已發布)$/iu
  function conflictsWith(
    modal: NonNullable<ReturnType<typeof publicationOverlay>>,
    kind: string,
    id: string,
  ) {
    return (
      modal.blocked ||
      (modal.declared.size > 0 && (modal.declared.size !== 1 || !modal.declared.has(kind + ':' + id))) ||
      (modal.ids.size > 0 && (kind !== 'video' || modal.ids.size !== 1 || !modal.ids.has(id)))
    )
  }
  function studioListRefresh(
    state: StudioState | undefined,
    modal: ReturnType<typeof publicationOverlay>,
  ) {
    const proof = isolated.__tabnipStudio
    if (
      !proof ||
      proof.view !== input.view ||
      proof.href !== location.href ||
      proof.scope !== publicationScope() ||
      (state && state !== 'draft' && state !== 'covered') ||
      location.origin !== 'https://studio.youtube.com' ||
      !/^\/channel\/[\w-]+\/videos(?:\/(?:upload|shorts?|live))?\/?$/.test(location.pathname) ||
      location.hash ||
      [...new URLSearchParams(location.search).keys()].some((key) => key !== 'filter' && key !== 'sort')
    )
      return
    if (modal && (!modal.published || modal.failed || conflictsWith(modal, 'video', proof.id))) return
    if (state !== 'draft' && !(modal && (state === 'covered' || modal.ids.has(proof.id)))) return
    const editors = findControls(
      document.body,
      'textarea,[role="textbox"],input,select,[role="progressbar"],[aria-busy="true"],' + editor,
    )
    if (
      editors.some((el) => {
        if (el instanceof HTMLInputElement && el.type === 'file' && el.files?.length) return true
        if (el.matches('input[type="hidden"],input[readonly],textarea[readonly]')) return false
        if (
          el instanceof HTMLInputElement &&
          !el.value &&
          (el.type === 'search' || (el.type === 'text' && closest(el, '[role="search"],ytcp-header')))
        )
          return false
        // Studio also has list selection checkboxes, unrelated to draft edits.
        if (el.matches('input[type="checkbox"]') && closest(el, 'ytcp-video-row')) return false
        return visible(el, '[hidden]')
      })
    )
      return
    return proof.id
  }

  // A confirmation may split its stable ID, heading and share control
  // between nested wrappers. Inspect the entire chain, never sibling dialogs.
  function publicationOverlay() {
    const dialogs = findControls(document.body, confirmationDialogs).filter(shown)
    const dialog = dialogs.find((el) => !dialogs.some((other) => other !== el && inside(other, el)))
    if (!dialog) return
    const ids = new Set<string>()
    const declared = new Map<string, string>()
    let blocked =
      dialogs.filter((el) => !dialogs.some((other) => other !== el && inside(el, other))).length !== 1 ||
      !!closest(dialog, 'form,[role="form"],[aria-busy="true"]')
    let published = false
    let failed = false
    const inspectLink = (raw: string) => {
      if (
        !/^https?:\/\/(?:youtu\.be\/|(?:(?:www|m)\.)?youtube\.com\/(?:watch|shorts|live)\b)/iu.test(raw)
      )
        return
      const links = new Set<string>()
      collect(raw, links)
      // A malformed or ambiguous watch link cannot be treated as an absent one.
      if (!links.size) blocked = true
      for (const link of links) ids.add(link.slice(-11))
    }
    const items = findControls(dialog, '*')
    for (const el of [dialog, ...items]) {
      if (input.deadline !== undefined && Date.now() > input.deadline)
        return { dialog, declared, ids, published, failed, blocked: true }
      if (!shown(el) || closest(el, 'aside,nav,article,[role="menu"],[role="listbox"]')) continue
      if (
        el.matches(
          mediaMeters +
            ',input:not([readonly]):not([type="hidden"]),textarea:not([readonly]),select,[role="textbox"]:not([aria-readonly="true"]),' +
            editor,
        )
      )
        blocked = true
      if (closest(el, editor)) continue
      itemIds(el, declared)
      for (const id of studioIds(el)) ids.add(id)
      if (el instanceof HTMLAnchorElement) {
        inspectLink(el.href)
        const id = el.origin === input.origin && studioEditId(el.pathname)
        if (id) ids.add(id)
      }
      if ((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && el.readOnly)
        inspectLink(el.value.trim())
      else if (
        !el.childElementCount &&
        el.matches('[role="link"],[role="textbox"][aria-readonly="true"],output,#video-url,#share-url')
      )
        inspectLink(el.textContent.trim())
      if (
        el.matches('button,[role="button"],[role="alert"]') &&
        /^(?:publish|save|submit|discard|发布|發布|發佈|保存|提交|放弃|放棄)$/iu.test(controlLabel(el))
      )
        blocked = true
      if (closest(el, 'button,a,input,textarea,[role="button"],#video-title')) continue
      // The date can be a direct text node next to Close or a share link.
      const text = [...el.childNodes]
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.nodeValue)
        .join('')
        .trim()
        .replace(/\s+/gu, ' ')
      const combined =
        el.children.length && el.matches('h1,h2,h3,h4,span,p,[role="heading"],' + notices)
          ? noticeText(el)
          : ''
      if (
        rejectedPost.test(text) ||
        publishFailure.test(text) ||
        rejectedPost.test(combined) ||
        publishFailure.test(combined)
      )
        failed = true
      if (publishNotice.test(text) || publishNotice.test(combined)) published = true
    }
    return { dialog, declared, ids, published, failed, blocked }
  }

  // Only the persisted visibility column in the content list is evidence.
  // A radio button, a toast or even a watch URL can exist while still a draft.
  const listingRows = 'ytcp-video-row,[role="row"],tr'
  const visibilityCell = '.tablecell-visibility,#visibility,#visibility-text,[data-video-visibility]'
  function studioStatus(target?: HTMLElement): PageOutput {
    const rows = listingRows
    const visibility = visibilityCell
    const choices =
      'label,input,select,option,button,[role="radio"],[role="radiogroup"],[role="listbox"]'
    const states = new Map<string, StudioState>()
    const proof = isolated.__tabnipStudio
    const active = target && studioDraft(target)
    if (target && (!active || closest(target, '[aria-busy="true"]'))) return { ok: false, code: 'stale' }
    for (const row of findControls(document.body, rows)) {
      if (input.deadline !== undefined && Date.now() > input.deadline)
        return { ok: false, code: 'stale' }
      // An inert row can veto a redundant click or qualify a refresh.
      // It cannot provide a success or failure receipt.
      const covered = !!(target || proof) && !!closest(row, '[inert],[aria-hidden="true"]')
      const present = (el: HTMLElement) =>
        covered ? visible(el, omitEvidence + ',[hidden]') : shown(el)
      if (
        !present(row) ||
        dialogOf(row) ||
        formOf(row) ||
        closest(row, omitEvidence + ',' + notices + ',[aria-busy="true"]')
      )
        continue
      const ids = studioIds(row)
      const here = (el: HTMLElement) => present(el) && closest(el, rows) === row
      for (const link of findControls(row, 'a[href]').filter(here)) {
        if (!(link instanceof HTMLAnchorElement) || link.origin !== input.origin) continue
        const id = studioEditId(link.pathname)
        if (id) ids.add(id)
      }
      if (!ids.size || (active && !ids.has(active))) continue
      if (active && (ids.size !== 1 || states.has(active))) return { ok: false, code: 'stale' }
      if (covered && !target && proof) {
        if (ids.has(proof.id))
          states.set(
            proof.id,
            ids.size === 1 &&
              !states.has(proof.id) &&
              !findControls(row, '[role="alert"],[data-publish-error]').some(here)
              ? 'covered'
              : 'unknown',
          )
        continue
      }
      const cells = findControls(row, visibility).filter(here)
      const values = cells.map((el) => {
        if (closest(el, choices + ',' + omitEvidence + ',' + notices + ',[aria-busy="true"]')) return ''
        const value = readNotice(el, present)
        if (!el.querySelector(choices)) return value
        // A status label can share a cell with an icon-only menu button.
        // Keep both readings only if all text belongs to the status itself.
        const status = cells.filter(
          (child) =>
            child !== el &&
            el.contains(child) &&
            child.matches('#visibility-text,[data-video-visibility]'),
        )
        if (
          status.length !== 1 ||
          readNotice(status[0]!, present) !== value ||
          [...el.querySelectorAll(choices)].some(
            (control) =>
              !control.matches('button') || control.contains(status[0]!) || control.textContent.trim(),
          )
        )
          return ''
        return value
      })
      const published = (s: string) => /^(?:public|公开|公開)$/iu.test(s)
      const failed = findControls(row, '[role="alert"],[data-publish-error]').some(
        (el) =>
          here(el) &&
          !closest(el, omitEvidence + ',[aria-busy="true"]') &&
          publishFailure.test(readNotice(el, present)),
      )
      if (active && (values.some(published) || failed)) return { ok: false, code: 'stale' }
      for (const id of ids) {
        if (!/^[\w-]{11}$/.test(id)) continue
        if (ids.size !== 1 || states.has(id) || !values.length) states.set(id, 'unknown')
        else if (!failed && values.every(published)) states.set(id, 'public')
        else if (values.every((s) => /^(?:draft|草稿)$/iu.test(s)))
          states.set(id, failed ? 'failed' : 'draft')
        else states.set(id, 'unknown')
      }
    }
    if (input.deadline !== undefined && Date.now() > input.deadline) return { ok: false, code: 'stale' }
    if (active) return { ok: true, studioVideoId: active }
    const modal = publicationOverlay()
    // A conflicting post-publish message must not authorize either a new
    // publish attempt or a close, even when its underlying list is visible.
    if (modal) {
      for (const [id, state] of states) {
        if (
          (state === 'public' && modal.failed) ||
          (state === 'failed' && modal.published) ||
          (proof?.id === id && conflictsWith(modal, 'video', id))
        )
          states.set(id, 'unknown')
      }
    }
    // Internal IDs are checked against the task digest and never forwarded
    // as a snapshot. The target can be beyond the first page of controls.
    const candidates = (state: 'public' | 'failed') =>
      [...states].filter(([, s]) => s === state).map(([id]) => id)
    const studioPublic = candidates('public')
    const studioFailed = candidates('failed')
    const studioRefresh = proof && studioListRefresh(states.get(proof.id), modal)
    // The last row, dialog or editor scan can use up the remaining budget.
    // Never export a partial result, even to a caller that checks time too.
    if (input.deadline !== undefined && Date.now() > input.deadline) return { ok: false, code: 'stale' }
    return {
      ok: true,
      studioPublic,
      ...(input.publication === 'bound' ? { rowScope: publicationScope() } : {}),
      ...(studioFailed.length ? { studioFailed } : {}),
      ...(studioRefresh ? { studioRefresh } : {}),
    }
  }

  // One marker may carry several declarations while the page is being
  // updated. A contradiction must not depend on attribute order.
  function declaredAccount(el: HTMLElement) {
    const declared = new Set<string>()
    for (const field of ['data-current-account', 'data-active-account', 'data-account']) {
      if (field === 'data-account' && el.getAttribute('aria-current') !== 'true') continue
      const value = el.getAttribute(field)?.trim()
      if (value) declared.add(value)
    }
    return declared.size > 1 ? null : declared.values().next().value
  }

  // Treat a switch of account just like a switch of draft. Keep handles in
  // the isolated document, never in the task or a verification reply.
  function activeOwner() {
    const candidates = findControls(
      document.body,
      (x ? xActive + ',' : '') + '[data-active-account],[data-current-account]',
    ).filter((el) => !closest(el, xMenu + ',article,aside [role="option"],' + editor))
    const accounts = candidates.filter(shown)
    const identity = (el: HTMLElement, background = false) => {
      const declared = declaredAccount(el)
      if (declared === null) return null
      const label = x ? xHandle(el, background) : el.textContent.trim()
      if (x && !label) return null
      if (declared && label && /^@[\p{L}\p{N}._-]+$/u.test(label) && !sameAccountLabel(declared, label))
        return null
      return (x ? label : declared || label) || null
    }
    if (accounts.length === 1) {
      const el = accounts[0]!
      const value = identity(el)
      if (value) isolated.__tabnipOwner = { node: new WeakRef(el), identity: value }
      else isolated.__tabnipOwner = { invalid: true }
      return value
    }
    if (accounts.length > 1) {
      isolated.__tabnipOwner = { invalid: true }
      return null
    }
    // Opening a modal can hide the *same* account marker from AX without
    // changing the visual background. Preserve a previously observed
    // identity only while the original marker remains rendered, unique,
    // and unchanged in this document. Never recognize a hidden account for
    // the first time or carry it across a replacement/document.
    const prior = isolated.__tabnipOwner
    if (!prior) return
    if ('invalid' in prior) return null
    const el = prior.node.deref()
    const modal = activeModal(document)
    if (
      el &&
      (!modal || !inside(modal, el)) &&
      el.closest(hiddenAria) &&
      visible(el, omit.replace(hiddenAria, ':not(*)')) &&
      candidates.length === 1 &&
      candidates[0] === el &&
      identity(el, true) === prior.identity
    ) {
      // During an SPA portal transition the account can become AX-hidden
      // before the real modal has mounted or reached its hit-testable state.
      // Keep only the earlier observation for a bounded hydration window;
      // do not grant an identity or write while the scope is unresolved.
      // A changed/replaced/missing/actually hidden marker still invalidates.
      const now = Date.now()
      if (!modal) prior.pendingSince ??= now
      if (prior.pendingSince === undefined || now - prior.pendingSince <= 15_000) {
        if (!modal) return null
        delete prior.pendingSince
        return prior.identity
      }
    }
    isolated.__tabnipOwner = { invalid: true }
    return null
  }

  // Another tab can change the active account without changing this
  // document, route or control. Never let an action follow that switch.
  function sameAccount(entry: Entry) {
    return entry.account !== null && entry.account === activeOwner()
  }

  // The identity comes from the bound editor, never from an expected
  // success string, arbitrary request parameter or a separate listing.
  const bindingAttributes = [
    'data-item-id',
    'data-object-id',
    'data-content-id',
    'data-draft-id',
    'data-video-id',
    'video-id',
  ]
  const identifying = bindingAttributes.map((key) => '[' + key + ']').join(',')
  // Some editors reuse the same input or button node when switching
  // records. Node identity and a label alone cannot bind a later action.
  const identityOf = (el: Element) =>
    JSON.stringify(bindingAttributes.map((key) => el.getAttribute(key)))
  function controlAnchor(node: HTMLElement) {
    const holder = closest(node, identifying),
      draft = draftOf(node)
    return {
      form: formOf(node),
      dialog: dialogOf(node),
      holder,
      identity: holder && identityOf(holder),
      draft,
      draftId: draft?.getAttribute('data-draft-id'),
    }
  }
  function anchored(node: HTMLElement, before: ReturnType<typeof controlAnchor>) {
    const now = controlAnchor(node)
    return (
      now.form === before.form &&
      now.dialog === before.dialog &&
      now.holder === before.holder &&
      now.identity === before.identity &&
      now.draft === before.draft &&
      now.draftId === before.draftId
    )
  }
  const validItem = (value: string) => /^[A-Za-z0-9_-]{1,128}$/.test(value)
  function publicationScope() {
    const owner = activeOwner()
    if (owner === null) return
    const spaces = findControls(document.body, '[data-workspace-id]').filter(shown)
    const workspaces = new Set(spaces.map((node) => node.getAttribute('data-workspace-id')))
    if (workspaces.size > 1) return
    const space = spaces[0]?.getAttribute('data-workspace-id')
    // Without an exposed account, require the identical named workspace
    // in the URL or markup. An origin or a display title alone is too weak.
    const route =
      /^\/(?:workspaces?|orgs?|organizations?|channels?|teams?|accounts?|projects?|tenants?)\/[\w-]{3,128}(?=\/|$)/u.exec(
        location.pathname,
      )
    if (!owner && !space && !route) return
    return JSON.stringify([owner, space, route?.[0]])
  }
  function itemIds(el: HTMLElement, ids: Map<string, string>) {
    for (const key of bindingAttributes) {
      const value = el.getAttribute(key)
      if (value !== null) ids.set(key.replace(/^data-/, '').replace(/-id$/, '') + ':' + value, value)
    }
  }
  function itemFor(entry: Entry, knownId?: string): PublicationItem | undefined {
    const scope = publicationScope()
    if (!scope) return
    if (knownId && validItem(knownId)) return { id: knownId, kind: 'video', scope }
    const holder = closest(entry.element, identifying)
    const ids = new Map<string, string>()
    if (holder instanceof HTMLElement) itemIds(holder, ids)
    if (ids.size !== 1) return
    const [key, id] = ids.entries().next().value!
    return validItem(id) ? { id, kind: key.split(':')[0]!, scope } : undefined
  }
  const sameItem = (a: PublicationItem, b: PublicationItem) =>
    a.id === b.id && a.kind === b.kind && a.scope === b.scope
  const posted =
    /^(?:(?:article |post |video |item )?published(?: successfully)?|发布成功|已发布|發佈成功|發布成功|已發佈|已發布)[.!。！]?$/iu
  const rejectedPost =
    /^(?:publish(?:ing)? failed|submission failed|failed to (?:publish|submit)|发布失败|提交失败|發布失敗|發佈失敗|提交失敗)[.!。！]?$/iu
  // Support the standard headers / aria-labelledby relationship in a
  // result table or grid, without guessing a column from its index.
  function visibilityFields(row: HTMLElement, here: (el: HTMLElement) => boolean) {
    const marker =
      visibilityCell + ',[data-visibility],[data-publication-status],[data-field="visibility"]'
    const gridSelector = 'table,[role="table"],[role="grid"],[role="treegrid"]'
    const grid = closest(row, gridSelector)
    return findControls(
      row,
      marker + ',td[headers],[role="cell"][aria-labelledby],[role="gridcell"][aria-labelledby]',
    ).filter((cell) => {
      if (!here(cell)) return false
      if (cell.matches(marker)) return true
      if (!grid) return false
      const id = cell.getAttribute('headers') ?? cell.getAttribute('aria-labelledby')
      if (!id || /\s/u.test(id)) return false
      const tree = cell.getRootNode() as Document | ShadowRoot
      const header = tree.getElementById(id)
      return (
        header instanceof HTMLElement &&
        header.matches('th,[role="columnheader"]') &&
        shown(header) &&
        closest(header, gridSelector) === grid &&
        !inside(row, header) &&
        Array.from(tree.querySelectorAll('[id]')).filter((node) => node.id === id).length === 1 &&
        /^(?:visibility|audience|可见性|可見性|公开范围|公開範圍)$/iu.test(noticeText(header))
      )
    })
  }
  function listingEvidence(observations?: ResourceRow[]): PublicationItem[] {
    if (activeModal(document)) return []
    const scope = publicationScope()
    if (!scope) return []
    const rows = listingRows + ',[role="listitem"]'
    const states = new Map<string, PublicationItem | null>()
    for (const row of findControls(document.body, rows)) {
      if (input.deadline !== undefined && Date.now() >= input.deadline) return []
      if (!shown(row) || closest(row, 'form,[role="form"],' + omitEvidence + ',' + notices)) continue
      const ids = new Map<string, string>()
      itemIds(row, ids)
      const here = (el: HTMLElement) => shown(el) && closest(el, rows) === row
      for (const child of findControls(row, identifying + ',a[href]').filter(here)) {
        itemIds(child, ids)
        if (child instanceof HTMLAnchorElement && child.origin === input.origin) {
          const match = /^\/([\w-]+)\/([\w-]{1,128})\/edit\/?$/.exec(child.pathname)
          if (match) ids.set(match[1] + ':' + match[2], match[2]!)
        }
      }
      if (!ids.size) continue
      const cells = visibilityFields(row, here)
      const moving = !!closest(row, '[aria-busy="true"]') || findControls(row, mediaMeters).some(here)
      const denied = findControls(row, '[role="alert"],[data-publish-error]').some(here)
      const values = cells.map((el) => {
        if (
          closest(el, omitEvidence + ',' + notices + ',button,[role="button"]') ||
          findControls(el, 'input,select,[role="option"],[role="menuitem"],[role="radio"]').some(shown)
        )
          return ''
        const value = noticeText(el)
        const label = el.getAttribute('aria-label')?.trim()
        // A chooser or contradictory accessible value is not the actual
        // saved audience. Do not use the text of a menu as a result cell.
        if (
          findControls(el, 'button,[role="button"]').some(
            (btn) => shown(btn) && (btn.textContent.trim() || btn.querySelector('input,select')),
          )
        )
          return ''
        const publicValue = /^(?:public|公开|公開)$/iu
        const declarations = [
          el.getAttribute('data-visibility'),
          el.getAttribute('data-publication-status'),
        ]
        if (declarations.some((state) => state?.trim() && !publicValue.test(state.trim()))) return ''
        if (
          value &&
          label &&
          !publicValue.test(label) &&
          !/^(?:visibility|audience|可见性|可見性|公开范围|公開範圍)$/iu.test(label)
        )
          return ''
        return value || label || ''
      })
      const positive =
        values.length > 0 && values.every((value) => /^(?:public|公开|公開)$/iu.test(value))
      const state: ResourceRow['state'] =
        ids.size !== 1
          ? 'conflict'
          : denied
            ? 'rejected'
            : moving
              ? 'pending'
              : positive
                ? 'confirmed'
                : cells.length
                  ? 'conflict'
                  : 'unknown'
      for (const [key, id] of ids) {
        const item = { id, kind: key.split(':')[0]!, scope }
        if (validItem(id)) observations?.push({ ...item, state })
        states.set(key, state === 'confirmed' && !states.has(key) && validItem(id) ? item : null)
      }
    }
    return [...states.values()].filter((v): v is PublicationItem => v !== null)
  }
  function receiptFor(item: PublicationItem, notice?: string) {
    if (publicationScope() !== item.scope) return false
    const dialog = activeModal(document)
    const signals = findControls(document.body, notices).filter(
      (el) => shown(el) && !closest(el, omitEvidence + ',article'),
    )
    if (signals.some((el) => rejectedPost.test(noticeText(el)) || closest(el, '[aria-busy="true"]')))
      return false
    const hints = (text: string) =>
      notice ? text === notice : posted.test(text) || publishNotice.test(text)
    const modal = publicationOverlay()
    if (modal && (modal.failed || conflictsWith(modal, item.kind, item.id))) return false
    if (
      !notice &&
      item.kind === 'video' &&
      modal?.published &&
      modal.ids.size === 1 &&
      modal.ids.has(item.id)
    )
      return true
    const matching = signals.filter((el) => (!dialog || inside(dialog, el)) && hints(noticeText(el)))
    if (matching.length !== 1) return false
    const target = matching[0]!
    const ids = new Map<string, string>()
    if (modal) {
      if (!inside(modal.dialog, target)) return false
      for (const wrapper of [modal.dialog, ...findControls(modal.dialog, confirmationDialogs)])
        if (inside(wrapper, target)) itemIds(wrapper, ids)
    }
    itemIds(target, ids)
    for (const child of findControls(target, identifying).filter(shown)) itemIds(child, ids)
    return ids.size === 1 && ids.has(item.kind + ':' + item.id)
  }
  function bindItem(entry: Entry, preflight: PageOutput) {
    if (!preflight.ok) return preflight
    const item = itemFor(entry, preflight.studioVideoId)
    if (!item) return preflight
    // A positive pre-existing receipt blocks the write. Dropping just the
    // binding would also skip the task's duplicate check for this object.
    if (receiptFor(item) || listingEvidence().some((el) => sameItem(item, el)))
      return { ok: false, code: 'duplicate' } as const
    entry.publication = item
    return { ...preflight, binding: item }
  }
  function publicationProof() {
    const prior = isolated.__tabnipPublication
    if (!prior || prior.view !== input.view || !receiptFor(prior.item, prior.notice)) return
    return prior.item
  }

  // Pin a UI change to the exact initiating control. Unrelated DOM mutations,
  // focus, a changed title, or arbitrary new text are never success signals.
  const stateKey = (node: HTMLElement) =>
    JSON.stringify([
      node.id,
      node.localName,
      node.getAttribute('role'),
      node.getAttribute('name'),
      node.getAttribute('data-id'),
      node.getAttribute('aria-controls'),
      node.getAttribute('popovertarget'),
      node.getAttribute('type'),
    ])
  function relatedPanel(node: HTMLElement, id: string) {
    if (!id || /\s/u.test(id)) return
    const root = node.getRootNode() as Document | ShadowRoot
    const links =
      typeof CSS !== 'undefined' && CSS.escape
        ? root.querySelectorAll('#' + CSS.escape(id))
        : [...root.querySelectorAll('[id]')].filter((el) => el.id === id)
    if (links.length > 1) return
    const panel = links[0]
    return !!panel && isNode(panel, HTMLElement) && shown(panel)
  }
  function watchControl(node: HTMLElement): EffectWatch | undefined {
    if (!input.watch || input.submission || input.expected || node.ownerDocument !== document) return
    if (
      input.mode === 'click' &&
      isNode(node, HTMLAnchorElement) &&
      !node.download &&
      !node.hasAttribute('download') &&
      node.href &&
      node.href !== location.href &&
      destination(node.ownerDocument, node.href, node.getAttribute('target'))
    )
      return { destination: node.href }
    const attr = (['aria-expanded', 'aria-pressed', 'aria-selected'] as const).find((key) =>
      /^(true|false)$/.test(node.getAttribute(key) ?? ''),
    )
    const controls =
      node.getAttribute('aria-controls') ?? node.getAttribute('popovertarget') ?? undefined
    const parent = node.parentElement
    const details =
      node.localName === 'summary' &&
      parent instanceof HTMLDetailsElement &&
      parent.querySelector(':scope > summary') === node
        ? parent
        : undefined
    if (!attr && !controls && !details) return
    const prior = details ? details.open : attr && node.getAttribute(attr) === 'true'
    if (details && attr && (attr !== 'aria-expanded' || node.getAttribute(attr) !== String(prior)))
      return
    const display = controls ? relatedPanel(node, controls) : undefined
    if (controls && (display === undefined || (attr === 'aria-expanded' && display !== prior))) return
    const account = activeOwner()
    if (account === null) return
    isolated.__tabnipEffect = {
      view: input.view,
      href: location.href,
      target: new WeakRef(node),
      anchor: controlAnchor(node),
      details: details && new WeakRef(details),
      key: stateKey(node),
      account,
      attr,
      prior,
      controls,
      shown: display,
    }
    return { control: true }
  }
  function observedEffect(watch: EffectWatch): UIEffect | undefined {
    if ('destination' in watch)
      return location.href === watch.destination && document.readyState !== 'loading'
        ? 'navigated'
        : undefined
    const previous = isolated.__tabnipEffect
    const node = previous?.target.deref()
    if (
      !previous ||
      !node ||
      !node.isConnected ||
      node.ownerDocument !== document ||
      previous.view !== input.view ||
      previous.href !== location.href ||
      previous.key !== stateKey(node) ||
      previous.account !== activeOwner() ||
      !anchored(node, previous.anchor) ||
      closest(node, '[aria-busy="true"],[aria-invalid="true"]') ||
      !shown(node)
    )
      return
    const { attr, prior, controls, details } = previous
    const display = controls ? relatedPanel(node, controls) : undefined
    if (controls && (display === undefined || display === previous.shown)) return
    if (details) {
      const parent = details.deref()
      if (
        !parent ||
        node.parentElement !== parent ||
        parent.open === prior ||
        parent.querySelector(':scope > summary') !== node ||
        (controls && display !== parent.open) ||
        (attr && node.getAttribute(attr) !== String(parent.open))
      )
        return
      return parent.open ? 'expanded' : 'collapsed'
    }
    if (!attr) return display ? 'panel_shown' : 'panel_hidden'
    if (node.getAttribute(attr) !== String(!prior)) return
    if (attr === 'aria-selected') return prior ? undefined : 'tab_selected'
    if (attr === 'aria-pressed') return prior ? 'released' : 'pressed'
    if (controls && display !== !prior) return
    return prior ? 'collapsed' : 'expanded'
  }

  // On an unfamiliar host a new URL is not evidence by itself. An editor
  // for /…/<id>/edit can point to its exact object. Its private path never
  // leaves the document. The CLI receives no assertion about public access.
  function draftPath(proof: Proof) {
    if (x || pinterest || youtube || !(proof.draft || proof.form || proof.dialog)) return
    const url = new URL(proof.href)
    const match =
      /^(\/(?:[\w-]+\/)+([1-9]\d{0,19}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}))\/edit\/?$/i.exec(
        url.pathname,
      )
    if (!match || url.search || url.hash || (proof.draftId && proof.draftId !== match[2])) return
    return match[1]
  }

  function alreadySubmitted(el: HTMLElement, signature: string) {
    const prior = isolated.__tabnipSubmitted?.get(formOf(el) ?? dialogOf(el) ?? el)
    return prior?.href === location.href && prior.signature === signature
  }

  async function reserveDraft(entry: Entry, scope: string): Promise<PageOutput> {
    const el = entry.element
    const proof = contextOf(el)
    const owner = activeOwner()
    if (owner === null || owner !== entry.account || description(el)?.signature !== entry.signature)
      return { ok: false, code: 'stale' }
    if (alreadySubmitted(el, entry.signature)) return { ok: false, code: 'duplicate' }
    // Recheck on the original element after focus. Page code can recycle
    // a submit button synchronously without changing its label or role.
    entry.isCurrent = () => {
      components.clear()
      return (
        sameEditor(el, proof) &&
        proof.href === location.href &&
        (!proof.draft || proof.draft.getAttribute('data-draft-id') === proof.draftId) &&
        owner === activeOwner()
      )
    }
    const path = draftPath(proof)
    // A draft ID can prevent replay on other editors too. It cannot grant
    // the bookmark-based success check without the original stable edit path.
    const result: PageOutput = { ok: true, ...(path ? { editorPath: true } : {}) }
    const id = proof.draftId
    const key = path || (id && /^[\w-]{1,128}$/.test(id) ? ['draft', id] : undefined)
    if (!key || !crypto.subtle) return result
    const encoded = new TextEncoder().encode(JSON.stringify([scope, input.origin, key]))
    const hash = await crypto.subtle.digest('SHA-256', encoded)
    return {
      ...result,
      draftDigest: Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join(''),
    }
  }

  function inspectSubmission(
    before: boolean,
    target?: HTMLElement,
    requested?: string,
  ): PageOutput | undefined {
    const pending = { ok: true }
    const proof = isolated.__tabnipSubmission
    const owner = activeOwner()
    const needle = before ? requested : proof?.notice
    const signals = findControls(document.body, notices)
      .filter(
        (el) =>
          shown(el) &&
          !closest(el, 'article,' + omitEvidence) &&
          (before || !closest(el, '[aria-busy="true"]')),
      )
      .map((el) => ({ el, text: noticeText(el) }))
    const success =
      /^(?:(?:post |article |pin |video )?(?:published|submitted)(?: successfully)?|your post was sent|发布成功|提交成功|已发布|已提交|發佈成功|發布成功|已發佈|已發布)[.!。！]?$/iu
    const failure =
      /^(?:publish(?:ing)? failed|submission failed|failed to (?:publish|submit)|发布失败|提交失败|發布失敗|發佈失敗|提交失敗)[.!。！]?$/iu
    const confirmed = signals.filter(({ text }) => (needle ? text === needle : success.test(text)))
    const failed = signals.filter(({ text }) => failure.test(text))
    if (before) {
      if (
        target &&
        proof?.confirmed &&
        proof.href === location.href &&
        proof.draftId === (draftOf(target)?.getAttribute('data-draft-id') ?? null) &&
        (proof.draftId || draftPath(proof)) &&
        sameEditor(target, proof)
      )
        return { ok: false, code: 'duplicate' }
      if (needle && confirmed.length) return { ok: false, code: 'stale' }
      if (!target) return
      const context = contextOf(target)
      const path = draftPath(context)
      let anonymous: SubmissionProof['anonymous']
      if (!path && !context.draftId) {
        const signature = description(target)?.signature
        if (!signature) return { ok: false, code: 'stale' }
        anonymous = { control: new WeakRef(context.form ?? context.dialog ?? target), signature }
      }
      collect(location.href)
      for (const link of findControls(document.body, 'a[href]')) {
        if (input.deadline !== undefined && Date.now() > input.deadline)
          return { ok: false, code: 'stale' }
        if (!(link instanceof HTMLAnchorElement)) continue
        collect(link.href)
        if (path && link.origin === input.origin && link.pathname.replace(/\/$/, '') === path)
          urls.add(path)
      }
      isolated.__tabnipSubmission = {
        ...context,
        anonymous,
        notice: needle,
        priorLinks: urls,
        account: owner,
        hadSuccess: !!confirmed.length,
        hadFailure: !!failed.length,
      }
      return
    }
    if (
      !proof ||
      proof.view !== input.view ||
      owner === null ||
      proof.account !== owner ||
      (proof.draft && proof.draft.getAttribute('data-draft-id') !== proof.draftId) ||
      (requested && requested !== proof.notice)
    )
      return pending
    if (failed.length) {
      if (
        !proof.hadFailure &&
        failed.length === 1 &&
        !confirmed.length &&
        !signals.some(({ text }) => success.test(text)) &&
        proof.href === location.href &&
        (proof.draft || proof.form || proof.dialog) &&
        sameEditor(failed[0]!.el, proof)
      ) {
        delete proof.confirmed
        return { ok: false, code: 'submission_failed' }
      }
      return pending
    }
    if (confirmed.length !== 1 || proof.hadSuccess) return pending
    // A toast can outlive a dialog, but cannot belong to another editor.
    const only = confirmed[0]!.el
    if (
      (formOf(only) && formOf(only) !== proof.form) ||
      (dialogOf(only) && dialogOf(only) !== proof.dialog) ||
      (draftOf(only) && draftOf(only) !== proof.draft)
    )
      return pending
    const links = findControls(only, 'a[href]').filter(shown)
    const link = links[0]
    if (
      links.length !== 1 ||
      !(link instanceof HTMLAnchorElement) ||
      link.origin !== input.origin ||
      closest(link, 'article,[aria-busy="true"],' + omitEvidence)
    )
      return pending
    const raw = link.getAttribute('href')
    if (!raw || (raw !== link.href && input.origin + raw !== link.href)) return pending
    if (proof.href !== location.href && location.href !== link.href) return pending
    const path = draftPath(proof)
    if (
      path &&
      sameEditor(only, proof) &&
      !proof.priorLinks.has(path) &&
      (link.href === input.origin + path || link.href === input.origin + path + '/') &&
      link.relList.contains('bookmark')
    ) {
      proof.confirmed = true
      return { ok: true, verified: 'submitted', sameDraft: true }
    }
    if (youtube) return pending
    collect(link.href)
    const url = urls.values().next().value
    if (urls.size !== 1 || !url || proof.priorLinks.has(url)) return pending
    if (x) {
      const statusId = url.slice(url.lastIndexOf('/'))
      if ([...proof.priorLinks].some((old) => old.endsWith(statusId))) return pending
      if (
        owner &&
        !link.pathname.startsWith('/i/web/') &&
        link.pathname.split('/')[1]?.toLowerCase() !== owner.slice(1).toLowerCase()
      )
        return pending
    }
    proof.confirmed = true
    // Anonymous composers may keep the original, enabled submitter even
    // after clearing the form. Retain only a weak document-local binding.
    const control = proof.anonymous?.control.deref()
    if (control && proof.anonymous) {
      isolated.__tabnipSubmitted ??= new WeakMap()
      isolated.__tabnipSubmitted.set(control, { href: proof.href, signature: proof.anonymous.signature })
    }
    return { ok: true, verified: 'submitted', urls: [url] }
  }

  function inspectEvidence(before: boolean, target?: HTMLElement): PageOutput | undefined {
    if (studioSubmission) return before ? undefined : studioStatus()
    const condition = input.expected
    if (typeof condition === 'object' && 'submitted' in condition)
      return inspectSubmission(before, target, condition.submitted)
    if (input.submission) return inspectSubmission(before, target)
    if (!condition || typeof condition !== 'object' || 'control' in condition) return
    const active = 'account' in condition
    const needle = active
      ? condition.account
      : 'saved' in condition
        ? condition.saved
        : condition.uploaded
    const selector = active
      ? '[data-active-account],[data-current-account],[data-account][aria-current="true"]' +
        (x ? ',' + xActive : '')
      : notices
    const markers = findControls(document.body, selector).filter((el) => {
      if (!shown(el) || (active && dialogOf(el))) return false
      if (active && x) {
        if (closest(el, xMenu + ',[data-testid="UserCell"],[role="listbox"]')) return false
        // This specific signed-in marker lives inside the sidebar navigation.
        if (el.matches(xActive)) return !closest(el, editor)
      }
      return !closest(el, omitEvidence)
    })
    const exact = (el: HTMLElement) => {
      if (el.closest('[aria-busy="true"]') && !before) return false
      if (active && x && el.matches(xActive)) return xHandle(el) === needle
      if (active) return lineText(el.innerText ?? el.textContent ?? '') === needle
      return noticeText(el) === needle
    }
    const matches = markers.filter(exact)
    if (before) {
      if (matches.length) return { ok: false, code: 'stale' }
      if (!target) return
      if (active) {
        const choice = accountChoice(target)
        if (choice && choice !== needle) return { ok: false, code: 'stale' }
      }
      // Capture only the identity of the editing context, after focus and
      // before the first event. This record stays in the isolated document.
      if (
        'saved' in condition &&
        (input.mode === 'fill' || input.mode === 'select') &&
        !condition.fields.some((f) => f.control === controlLabel(target))
      )
        return { ok: false, code: 'stale' }
      if ('uploaded' in condition)
        return target instanceof HTMLInputElement && target.type === 'file'
          ? { ok: true }
          : { ok: false, code: 'stale' }
      isolated.__tabnipProof = contextOf(target)
      return
    }
    const pending = { ok: true }
    const proof = isolated.__tabnipProof
    if (!active) {
      if (!proof || proof.view !== input.view) return pending
      if ('saved' in condition) {
        if (
          proof.href !== location.href ||
          (proof.form && !proof.form.isConnected) ||
          (proof.dialog && !proof.dialog.isConnected) ||
          (proof.draft &&
            (!proof.draft.isConnected || proof.draft.getAttribute('data-draft-id') !== proof.draftId))
        )
          return pending
      }
    }
    if (active) {
      if (
        proof?.view === input.view &&
        ((proof.form && !proof.form.isConnected) ||
          (proof.draft &&
            (!proof.draft.isConnected || proof.draft.getAttribute('data-draft-id') !== proof.draftId)))
      )
        return { ok: true, issues: ['identity_scope_changed'] }
      if (markers.length > 1) return { ok: true, issues: ['identity_conflict'] }
      const marker = markers[0]
      if (!marker || closest(marker, '[aria-busy="true"]') || !lineText(marker.textContent))
        return { ok: true, issues: ['identity_loading'] }
      const declared = declaredAccount(marker)
      if (
        declared === null ||
        (declared && sameAccountLabel(declared, needle) !== (matches.length === 1))
      )
        return { ok: true, issues: ['identity_conflict'] }
      if (matches.length !== 1) return { ok: true, issues: ['identity_mismatch'] }
      return { ok: true, verified: 'account' }
    }
    const only = matches[0]
    if (!only || matches.length !== 1) return pending
    if (!proof) return pending
    if (
      ('saved' in condition || 'uploaded' in condition) &&
      (dialogOf(only) !== proof.dialog ||
        (formOf(only) && formOf(only) !== proof.form) ||
        (draftOf(only) && draftOf(only) !== proof.draft))
    )
      return pending
    if ('saved' in condition) {
      for (const requested of condition.fields) {
        const controls = findControls(document.body, textControl + ',select,' + switches).filter(
          (el) =>
            shown(el) &&
            dialogOf(el) === proof.dialog &&
            formOf(el) === proof.form &&
            draftOf(el) === proof.draft &&
            !closest(el, 'aside,nav,[role="listbox"]') &&
            controlLabel(el) === requested.control,
        )
        const one = controls[0]
        if (!one || controls.length !== 1 || one.matches(':invalid,[aria-invalid="true"]'))
          return pending
        const actual = readField(one)
        if (
          actual.status === 'empty'
            ? requested.value !== ''
            : actual.status !== 'value' || actual.value !== requested.value
        )
          return pending
      }
      return { ok: true, verified: 'saved' }
    }
    return pending
  }

  if (input.mode === 'refreshStudio') {
    if (
      !recheckOwnership ||
      !input.refreshId ||
      !input.studioVideoId ||
      studioStatus().studioRefresh !== input.studioVideoId ||
      input.deadline === undefined ||
      Date.now() >= input.deadline
    )
      return { ok: false, code: 'stale' }
    // Request the same, allowlisted list with GET. reload() could replay a
    // POST. A click, a form submission or a destination from the site is unsafe.
    delete isolated.__tabnipStudio
    isolated.__tabnipView?.readObserver?.disconnect()
    delete isolated.__tabnipView
    location.replace(location.href)
    return { ok: true }
  }

  if (input.mode === 'check' && input.checkEffect) {
    const effect = observedEffect(input.checkEffect)
    return effect ? { ok: true, effect } : { ok: true }
  }
  if (input.mode === 'check' && input.resourceRows) return readResourceRows()
  if (input.mode === 'check' && input.publication === 'rows') {
    const publicationRows: ResourceRow[] = []
    const publicRows = listingEvidence(publicationRows)
    if (input.deadline !== undefined && Date.now() >= input.deadline) return { ok: false, code: 'stale' }
    return { ok: true, publicRows, publicationRows, resultScope: publicationScope() }
  }
  if (input.mode === 'check' && input.submission && !input.inspect) {
    const acknowledgement = publicationProof()
    if (input.publication === 'receipt') return { ok: true, acknowledgement }
    if (acknowledgement) {
      const publicRows = listingEvidence()
      if (publicRows.some((item) => sameItem(acknowledgement, item)))
        return { ok: true, acknowledgement, publicRows }
      // A confirmation without a public row stays pending. Preserve the
      // guarded list refresh for an eligible stale list in this same tab.
      if (input.publication === 'bound') {
        if (studioSubmission) {
          const status = studioStatus()
          if (status.studioRefresh) return { ...status, issues: ['public_row_missing'] }
          if (!status.ok || status.studioPublic?.includes(acknowledgement.id)) return status
        }
        return { ok: true, acknowledgement, publicRows: [] }
      }
    }
  }
  if (input.mode === 'read' || input.mode === 'check') {
    if (input.mode === 'check' && input.uploadCount !== undefined && !input.inspect) {
      if (input.pinDraft && !isolated.__tabnipUpload && input.resumeUpload)
        return pinSelection(input.view)
      const proof = isolated.__tabnipUpload
      const finish = (result: PageOutput) => {
        if (proof && isolated.__tabnipUpload === proof) {
          if (input.observeUpload) result.uploadFacts = observeSelection(proof, result)
          if (result.code === 'upload_failed') proof.rejected = true
          else if (result.verified) proof.recovered = true
        }
        return result
      }
      const result = inspectUpload()
      return result instanceof Promise ? result.then(finish) : finish(result)
    }
    const preflight = input.mode === 'check' && input.inspect && input.ref
    if (preflight) {
      const cache = isolated.__tabnipView
      const entry = cache?.entries.get(preflight)
      if (
        !cache ||
        cache.view !== input.view ||
        cache.href !== location.href ||
        !entry ||
        !sameDialog(entry) ||
        !sameAccount(entry)
      )
        return { ok: false, code: 'stale' }
      if (studioSubmission) {
        const status = studioStatus(entry.element)
        if (
          entry.account === null ||
          entry.account !== activeOwner() ||
          !entry.studioVideoId ||
          status.studioVideoId !== entry.studioVideoId
        )
          return { ok: false, code: 'stale' }
        return bindItem(entry, status)
      }
      if (input.submission && input.draftScope)
        return reserveDraft(entry, input.draftScope).then((result) => bindItem(entry, result))
      const result = inspectEvidence(true, entry.element) ?? { ok: true }
      if (result.ok && pinterest && creating && input.uploadCount !== undefined) {
        if (!(entry.element instanceof HTMLInputElement) || !entry.isCurrent?.())
          return { ok: false, code: 'stale' }
        return pinSelection(input.view, entry.element)
      }
      return result
    }
    const proof = inspectEvidence(input.mode === 'read')
    if (proof) return proof
  }

  // A receipt is an explicit, read-only observation. Do not change the view
  // cache, follow links, inspect the clipboard or return a media source URL.
  if (input.mode === 'receipt') {
    if (input.detail === 'attachments') return readAttachment()
    if (input.detail === 'field' || input.detail === 'terminal') {
      const cache = isolated.__tabnipView
      const entry = cache?.entries.get(input.ref ?? '')
      if (
        !cache ||
        cache.view !== input.view ||
        cache.href !== location.href ||
        !entry ||
        !sameAccount(entry)
      )
        return { ok: false, code: 'stale' }
      if (!entry.element.isConnected || !sameDialog(entry)) {
        if (input.detail === 'field' && entry.readBinding) return readReplacement(cache, entry)
        return { ok: false, code: 'stale' }
      }
      const el = entry.element
      if (!el.isConnected) return { ok: false, code: 'stale' }
      if (input.detail === 'terminal') {
        if (!entry.terminal || !terminalBounds(entry)) return { ok: false, code: 'stale' }
        const terminalFrame = terminalOutput(entry.terminal)
        return terminalFrame ? { ok: true, terminalFrame } : terminalPending(entry, cache)
      }
      if (entry.terminal) return { ok: false, code: 'blocked' }
      if (entry.model) {
        if (closest(el, '[aria-busy=true]')) return { ok: true, field: unavailable('loading') }
        if (!sameModel(entry)) return { ok: false, code: 'stale' }
        const text = modelText(entry.model)
        const field = text === undefined ? unavailable('unsupported') : fieldText(text)
        return { ok: true, field }
      }
      const field = readField(el)
      if (field.status !== 'unavailable' && description(el)?.signature !== entry.signature)
        return { ok: false, code: 'stale' }
      return { ok: true, field }
    }
    if (input.detail !== 'links' && input.detail !== 'media' && input.detail !== 'pin')
      return { ok: false, code: 'scope' }
    const links = input.detail === 'links'
    let currentUrl: string | undefined
    if (input.detail === 'pin') {
      if (pinterest) collect(location.href)
      currentUrl = urls.values().next().value
      const parsing = recheckOwnership && document.readyState === 'loading'
      if (parsing && !currentUrl) return { ok: false, code: 'loading' }
      let result = readPin(currentUrl, parsing)
      if (parsing) {
        const pin = result.pin
        // A partial tree must not turn into a missing/blank field. Require
        // one complete, visible detail in this exact document and URL.
        if (!pin || [pin.title, pin.description, pin.board].some((f) => f.status !== 'value'))
          result = { ok: false, code: 'pin_unavailable', currentUrl, parsing: true }
        else result.parsing = true
      }
      if (input.timing && (currentUrl || (creating && pinterest))) {
        const nav = performance.getEntriesByType?.('navigation')[0] as
          PerformanceNavigationTiming | undefined
        const paint = performance.getEntriesByName?.('first-contentful-paint', 'paint')[0]
        const navigation: PinNavigation = {
          state: document.readyState,
          observedMs: Math.round(performance.now()),
        }
        for (const [name, ms] of [
          ['responseStartMs', nav?.responseStart],
          ['responseEndMs', nav?.responseEnd],
          ['interactiveMs', nav?.domInteractive],
          ['contentLoadedMs', nav?.domContentLoadedEventEnd],
          ['loadMs', nav?.loadEventEnd],
          ['firstContentfulPaintMs', paint?.startTime],
        ] as const)
          if (ms && ms > 0 && Number.isFinite(ms)) navigation[name] = Math.round(ms)
        result.navigation = navigation
      }
      // A read can describe the visible preview, but it must use the same
      // evidence as resume to attribute success or failure to a selection.
      // Do not run the verifier's finish callback or release its reservation.
      const checked = (result: PageOutput) => {
        const status = result.pin?.asset?.status
        if (
          input.pinView &&
          (status === 'uploaded' || status === 'failed' || (status === 'preview' && input.timing))
        ) {
          const check = isolated.__tabnipUpload
            ? isolated.__tabnipUpload.imageName
              ? inspectUpload()
              : { ok: true }
            : pinSelection(input.pinView)
          return Promise.resolve(check).then((pinCheck) => ({
            ...result,
            pinCheck,
            ...(input.timing && pinCheck.issues?.length ? { issues: pinCheck.issues } : {}),
          }))
        }
        return result
      }
      // The structured draft reader shares the attachment inspector. It
      // may report dimensions, never fabricate an asset ID or completion.
      const layer = draftLayer
      if (layer && result.pin?.asset?.status === 'unknown') {
        return readAttachment(layer).then((read) => {
          if (!read.ok) return read
          const item = read.attachment
          if (item?.status !== 'preview' || !item.width || !item.height) return result
          const fresh = readPin(currentUrl)
          if (!fresh.pin || !sameLayer(layer, draftLayer))
            return { ok: false, code: 'pin_changed' } as const
          fresh.pin.asset = { status: 'preview', width: item.width, height: item.height }
          delete fresh.issues
          delete fresh.assetLoading
          delete fresh.assetSettling
          if (result.navigation) fresh.navigation = result.navigation
          return checked(fresh)
        })
      }
      return checked(result)
    }
    if (links) {
      if (!x && !youtube && !pinterest && !local) return { ok: false, code: 'no_public_link' }
      collect(location.href)
      currentUrl = urls.values().next().value
    }
    const walk = (root: Node) =>
      document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | (links ? NodeFilter.SHOW_TEXT : 0), {
        acceptNode(node) {
          return node instanceof Element && node.matches('.xterm,' + codeWidgets + ',' + editor)
            ? NodeFilter.FILTER_REJECT
            : NodeFilter.FILTER_ACCEPT
        },
      })
    const trees = [walk(document.body)]
    while (trees.length && urls.size < pageSize && media.length < pageSize) {
      if (input.deadline !== undefined && Date.now() > input.deadline)
        return { ok: false, code: 'stale' }
      const node = trees[trees.length - 1]!.nextNode()
      if (!node) {
        trees.pop()
        continue
      }
      if (node instanceof HTMLElement && node.shadowRoot && visible(node) && !node.closest(editor))
        trees.push(walk(node.shadowRoot))
      if (!links) {
        if (
          !(node instanceof HTMLMediaElement) ||
          !visible(node, hidden + ',iframe,object,embed') ||
          !box(node)
        )
          continue
        sawPlayer = true
        const { currentTime, duration, paused, ended } = node
        if (
          node.error ||
          node.readyState < HTMLMediaElement.HAVE_METADATA ||
          !Number.isFinite(currentTime) ||
          currentTime < 0 ||
          !Number.isFinite(duration) ||
          duration <= 0
        )
          continue
        const state = { currentTime, duration, paused, ended }
        if (node instanceof HTMLVideoElement) {
          const { videoWidth: width, videoHeight: height } = node
          if (width > 0 && height > 0) media.push({ kind: 'video', ...state, width, height })
        } else media.push({ kind: 'audio', ...state })
        continue
      }
      if (node instanceof HTMLAnchorElement && node.hasAttribute('href')) {
        const raw = node.getAttribute('href')
        if (
          raw &&
          (raw === node.href || input.origin + raw === node.href) &&
          visible(node) &&
          box(node) &&
          !node.closest(editor)
        )
          collect(node.href)
      } else if (
        node instanceof HTMLInputElement &&
        node.readOnly &&
        (node.type === 'text' || node.type === 'url') &&
        (node.id === 'share-url' ||
          /^(?:share link|video link|分享链接|视频链接|分享連結|影片連結)$/i.test(
            node.getAttribute('aria-label') ?? '',
          )) &&
        visible(node) &&
        box(node) &&
        !node.closest(editor)
      ) {
        collect(node.value)
      } else if (node.nodeType === Node.TEXT_NODE) {
        const text = node.nodeValue?.trim()
        const parent = node.parentElement
        if (
          text?.startsWith('http') &&
          parent instanceof HTMLElement &&
          !parent.closest('a,input,textarea,select,' + editor) &&
          visible(parent) &&
          box(parent)
        )
          collect(text)
      }
    }
    if (links)
      return urls.size
        ? { ok: true, urls: [...urls], ...(currentUrl ? { currentUrl } : {}) }
        : { ok: false, code: 'no_public_link' }
    return media.length
      ? { ok: true, media }
      : { ok: false, code: sawPlayer ? 'media_unavailable' : 'no_media' }
  }

  if (input.mode === 'read' || input.mode === 'check') {
    const checking = input.mode === 'check'
    const expectedText = typeof input.expected === 'string' ? input.expected : undefined
    const expectedControl =
      typeof input.expected === 'object' && 'control' in input.expected ? input.expected : undefined
    // Match visible content before pagination and output clipping.
    // An action always uses its own exact label, never a search substring.
    const filter = checking || input.forAction ? undefined : input.filter?.toLowerCase()
    const textLimit = input.textLimit ?? 8000
    // Preserve the original case and identifiers when choosing an excerpt.
    function excerpt(text: string) {
      if (!filter) return text
      const folded = text.toLowerCase()
      let hit = folded.indexOf(filter)
      if (hit < 0) return ''
      if (text.length <= 256) return text
      if (folded.length !== text.length) {
        // Some capitals expand in lowercase. Map the hit back to the
        // original string so the excerpt still contains the actual word.
        let pos = 0,
          base = 0
        for (const ch of text) {
          pos += ch.toLowerCase().length
          if (pos > hit) break
          base += ch.length
        }
        hit = base
      }
      const start = Math.max(0, hit - 80)
      const end = Math.min(text.length, hit + filter.length + 80)
      return (
        (start ? '…' : '') + clip(text.slice(start, end), end - start) + (end < text.length ? '…' : '')
      )
    }
    let observed = false
    let useful = false
    let restricted = false
    let hasModal = false
    let hiddenControls = false
    let incompleteText = false
    let outsideViewport = false
    const controls: Control[] = []
    const entries = new Map<string, Entry>()
    let account: { value: string | null | undefined } | undefined
    const links: Record<string, string> = {}
    const chunks: string[] = []
    const lines: Box[] = []
    const offset = input.offset ?? 0
    // Leave room for the text and refs in a 256 KiB native message. Keep
    // the full identity locally, even when a long dropdown needs clipping.
    let optionBytes = 128 * 1024
    const encoder = new TextEncoder()
    let length = 0,
      index = 0,
      incompleteControls = false,
      next: number | undefined,
      truncated = false
    // Skip hidden subtrees. A fixed node count can miss the first usable
    // control on a large dashboard even when the page is already interactive.
    const skipped = new Set(omittedTags.split(','))
    skipped.delete('iframe')
    // All documents share the same budget and pagination. Include
    // an editable body itself (TreeWalker starts after its root).
    const trees: { scope: ReadScope; walker: TreeWalker; first?: HTMLElement }[] = []
    const pushTree = (scope: ReadScope, root: HTMLElement | ShadowRoot) => {
      const walker = scope.doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          if (node.parentElement?.matches('.xterm,textarea,' + codeWidgets + ',' + editor))
            return NodeFilter.FILTER_REJECT
          if (isNode(node, Element)) {
            if (skipped.has(node.localName)) return NodeFilter.FILTER_REJECT
            if (node.hasAttributes() && node.matches(hidden) && !node.matches('input[type=file]')) {
              if (
                !useful &&
                node.matches('[aria-hidden="true"]') &&
                node.querySelector('iframe,textarea,[role="dialog"],' + editor)
              )
                hiddenControls = true
              // Upload pickers are frequently nested in a hidden container.
              return node.querySelector('input[type=file]')
                ? NodeFilter.FILTER_SKIP
                : NodeFilter.FILTER_REJECT
            }
          }
          return NodeFilter.FILTER_ACCEPT
        },
      })
      const first =
        isNode(root, HTMLElement) && (root.matches(editor) || designBody(root)) ? root : undefined
      trees.push({ scope, walker, first })
    }
    const pushDocument = (doc: Document, frame?: HTMLIFrameElement, parent?: ReadScope) => {
      const modal = activeModal(doc)
      if (modal) hasModal = true
      pushTree({ doc, href: doc.URL, modal, frame, parent }, modal ?? doc.body)
    }
    pushDocument(document)
    while (trees.length) {
      const tree = trees[trees.length - 1]!
      const node = tree.first ?? tree.walker.nextNode()
      if (tree.first) trees.pop()
      if (!node) {
        trees.pop()
        continue
      }
      if (input.deadline !== undefined && Date.now() > input.deadline) {
        incompleteControls = true
        truncated = true
        break
      }
      if (isNode(node, HTMLIFrameElement)) {
        if (
          !visible(node, hidden) ||
          !node.clientWidth ||
          !node.clientHeight ||
          (input.viewport && !box(node)) ||
          !frameExposed(node)
        )
          continue
        const child = childDocument(node)
        if (child) pushDocument(child, node, tree.scope)
        else restricted = true
        continue
      }
      if (
        isNode(node, HTMLElement) &&
        node.shadowRoot &&
        !designBody(node) &&
        !node.matches('.xterm,' + codeWidgets + ',' + editor) &&
        !node.closest(hidden)
      )
        pushTree(tree.scope, node.shadowRoot)
      const image = isNode(node, HTMLImageElement) && node.alt && !node.matches(actionTarget)
      if (node.nodeType === Node.TEXT_NODE || image) {
        // The pre-action lookup must check the same text as later probes,
        // including nodes beyond the ordinary snapshot's character limit.
        if ((checking && expectedControl) || (length >= textLimit && !expectedText)) continue
        const parent = image ? node : node.parentElement
        if (!isNode(parent, HTMLElement)) continue
        const sample =
          input.mode === 'read' &&
          lines.length < 16 &&
          node === parent.firstChild &&
          parent.matches('h1,h2,h3,p,li,td,th')
        if (input.controlsOnly && !sample && useful) continue
        const value = image ? node.alt : (node.nodeValue ?? '')
        // Match the entire node before clipping the excerpt.
        const text = value.trim()
        if (!text) continue
        const candidate = expectedText && (checking || length >= textLimit) ? lineText(text) : undefined
        if (candidate !== undefined && !candidate.includes(expectedText!)) continue
        const visibleBox = input.viewport ? box(parent) : undefined
        if (input.viewport && !visibleBox && (!checking || candidate === undefined)) continue
        if (!visible(parent) || parent.closest('input,textarea,select,option,' + editor)) continue
        useful = true
        if (input.controlsOnly) observed = true
        else {
          const readable = candidate ?? lineText(text)
          if (input.viewport && !visibleBox) {
            // Only the driver can tell if a different document committed.
            // Never include offscreen content in a viewport snapshot.
            outsideViewport = true
            continue
          }
          if (!checking && expectedText && readable.includes(expectedText))
            return { ok: false, code: 'stale' }
          if (!readable) continue
          observed = true
          if (checking && expectedText) {
            // This evidence is internal. Returning just the match also works
            // when it occurs beyond the ordinary per-node or total text cap.
            chunks.push(expectedText)
            break
          }
          const snippet = excerpt(readable)
          if (snippet) {
            const clean = clip(snippet, Math.min(1024, textLimit - length))
            if (clean.length < snippet.length || snippet !== readable) {
              incompleteText = true
              truncated = true
            }
            if (clean) {
              chunks.push(clean)
              length += clean.length + 1
            }
          }
        }
        // Only geometry is needed for preview, even when no text was requested.
        if (sample && !parent.closest('button,a,[role="button"]')) {
          const block = visibleBox ?? box(parent)
          if (block) {
            lines.push({
              ...block,
              w: block.w * (parent.matches('h1,h2,h3') ? 0.45 : 0.67),
              h: Math.min(0.032, block.h),
            })
          }
        }
        continue
      }
      if (
        (checking && !expectedControl) ||
        (input.textOnly && useful) ||
        !isNode(node, HTMLElement) ||
        (!node.matches(controlTarget) && !designBody(node))
      )
        continue
      let bounds = box(node)
      if (
        input.viewport &&
        !bounds &&
        !(
          isNode(node, HTMLInputElement) &&
          (node.type === 'file' || (pinterest && node.type === 'checkbox'))
        )
      )
        continue
      const info = description(node)
      if (!info) continue
      if (info.proxy) bounds = box(info.proxy)
      if (input.viewport && !bounds && info.role !== 'file') continue
      observed = true
      if (info.role !== 'file' && !(info.role === 'button' && info.label === 'button')) useful = true
      if (
        input.textOnly ||
        (filter &&
          !info.label.toLowerCase().includes(filter) &&
          !(input.refs && (info.role === filter || info.pinField?.toLowerCase() === filter)))
      )
        continue
      if (index++ < offset) continue
      // Probe before filtering to the click label or paginating the read.
      // Uploads can use a hidden file input, but it cannot prove readiness.
      if (expectedControl) {
        if (!bounds || (info.role === 'file' && !visible(node))) continue
        const matches =
          info.label === expectedControl.control &&
          (!expectedControl.role || info.role === expectedControl.role)
        if (matches && !checking) return { ok: false, code: 'stale' }
        if (checking && (!matches || !hitTest(node, bounds, info.proxy))) continue
      }
      if (input.matchLabel !== undefined && info.label !== input.matchLabel) continue
      if (controls.length >= pageSize) {
        next = offset + pageSize
        continue
      }
      const ref = input.view + '-' + index
      if (isNode(node, HTMLAnchorElement) && info.role === 'link') links[ref] = node.href
      if (checking) {
        // The worker validates link destinations and uniqueness. No live
        // references, option lists or checked states are needed by a probe.
        controls.push({ ref, role: info.role, label: info.label })
        continue
      }
      const { signature } = info
      const entry: Entry = {
        element: node,
        anchor: controlAnchor(node),
        initialBounds: bounds,
        scope: tree.scope,
        signature,
        terminal: info.terminal,
        model: info.model,
        proxy: info.proxy,
      }
      if (!input.inspect) {
        account ??= { value: activeOwner() }
        entry.account = account.value
      }
      if (
        input.origin === 'https://studio.youtube.com' &&
        (info.role === 'button' || info.role === 'link')
      )
        entry.studioVideoId = studioDraft(node)
      if (info.role === 'file' && isNode(node, HTMLInputElement)) {
        const context = contextOf(node)
        const draft = pinterest && creating ? closest(node, draftForm) : null
        const draftKey = draft && draftKeyOf(draft)
        entry.isCurrent = (checkAccount = true) => {
          if (checkAccount) {
            components.clear()
            if (entry.account === null || entry.account !== activeOwner()) return false
          }
          return (
            sameDialog(entry) &&
            sameEditor(node, context) &&
            (!context.draft || context.draft.getAttribute('data-draft-id') === context.draftId) &&
            (!draft || (closest(node, draftForm) === draft && draftKeyOf(draft) === draftKey)) &&
            description(node)?.signature === signature
          )
        }
        entry.prepareUpload = (files, notice) => {
          // A new action ID must not select the recovered file again. These
          // comparison keys live only in this document, never in task storage.
          const keys = new Set(
            files.map((file) => JSON.stringify([file.name, file.size, file.lastModified])),
          )
          const prior = isolated.__tabnipUpload
          components.clear()
          const imageName =
            files.length === 1 && files[0]!.type.startsWith('image/') && files[0]!.size > 0
              ? files[0]!.name
              : undefined
          const video = files.length === 1 && files[0]!.type.startsWith('video/') && files[0]!.size > 0
          const audio = files.length === 1 && files[0]!.type.startsWith('audio/') && files[0]!.size > 0
          const videoName = video || audio ? files[0]!.name : undefined
          const before = uploadSignals(context, notice, true, imageName, videoName)
          const scope = files.length === 1 && files[0]!.size > 0 ? publicationScope() : undefined
          const startRoot = scope && !context.draftId ? uploadEditor() : undefined
          const holder =
            context.draft ?? context.form ?? context.dialog ?? context.composer ?? before.pin?.root
          const initialRoot =
            imageName && !node.files?.length && holder instanceof HTMLElement && holder !== document.body
              ? holder
              : undefined
          const priorDrafts =
            scope && imageName && !context.draftId
              ? new Set(
                  findControls(document.body, '[data-draft-id]').map((el) =>
                    el.getAttribute('data-draft-id')!,
                  ),
                )
              : undefined
          const priorObjects = scope
            ? new Set(
                findControls(document.body, resourceSelector).flatMap((el) =>
                  [
                    el.getAttribute('data-file-id'),
                    el.getAttribute('data-asset-id'),
                    el.getAttribute('data-video-id'),
                    el.getAttribute('video-id'),
                  ].filter((id): id is string => !!id),
                ),
              )
            : undefined
          if (
            prior?.recovered &&
            prior.scope === scope &&
            !prior.rejected &&
            ((prior.replacement &&
              prior.replacement.context.draftId === context.draftId &&
              prior.replacement.context.href === context.href) ||
              (prior.photoDraft &&
                prior.photoDraft.id === context.draftId &&
                prior.photoDraft.href === context.href)) &&
            [...keys].some((key) => prior.keys.has(key))
          )
            return 'duplicate'
          if (before.pin?.singleImage && before.pin.occupied && before.pin.asset.status === 'unknown')
            return
          // Clearing files asynchronously does not undo the selection.
          // Scope this guard to the original draft, including anonymous
          // editors whose DOM nodes are recycled for another draft.
          const protectedSelection =
            pinterest && creating && prior?.imageName
              ? before.pin &&
                prior.before.pin &&
                before.pin.root === prior.before.pin.root &&
                before.pin.draftKey === prior.before.pin.draftKey &&
                prior.href === location.href &&
                (prior.recovered ||
                  (!node.matches('[aria-invalid="true"]') && before.pin.asset.status !== 'failed'))
              : prior?.href === location.href &&
                (prior.recovered || prior.imageName || (prior.picker === node && !!node.files?.length))
          if (
            prior &&
            protectedSelection &&
            !prior.rejected &&
            sameEditor(node, prior) &&
            prior.draftId === context.draftId &&
            [...keys].some((key) => prior.keys.has(key))
          )
            return 'duplicate'
          if (before.notice) return
          // A draft may finish restoring between preflight and file dispatch.
          if (
            input.view === isolated.__tabnipPinSelection?.view &&
            (before.account !== isolated.__tabnipPinSelection.account ||
              before.pin?.picker !== node ||
              before.pin.occupied ||
              node.files?.length ||
              files.length !== 1 ||
              !files[0]!.type.startsWith('image/') ||
              !files[0]!.size)
          )
            return
          const comparePin =
            imageName &&
            before.pin?.singleImage &&
            before.pin.picker === node &&
            !before.pin.occupied &&
            !node.files?.length
          // A single-slot mixed picker can prove an actual image selection
          // only in this document, on a newly assigned draft and with a
          // dedicated asset receipt. Never mint a reload key for it.
          const mixedPicker =
            initialRoot &&
            priorDrafts &&
            !node.multiple &&
            !singleImagePicker(node) &&
            node.accept
              .toLowerCase()
              .split(',')
              .some((type) => {
                const accept = type.trim()
                return (
                  accept === 'image/*' ||
                  accept === files[0]!.type ||
                  (accept.startsWith('.') && files[0]!.name.toLowerCase().endsWith(accept))
                )
              })
          const modal = entry.scope?.modal
          const proof: UploadProof = {
            ...context,
            shell:
              modal &&
              context.dialog instanceof HTMLElement &&
              context.dialog !== modal &&
              wrapsDialog(modal, context.dialog)
                ? modal
                : undefined,
            scope,
            priorObjects,
            mixedPicker: mixedPicker ? true : undefined,
            initialRoot,
            priorDrafts,
            picker: node,
            files: files.map((file) => new WeakRef(file)),
            keys,
            video,
            audio,
            file:
              files.length === 1 && files[0]!.size > 0
                ? { name: files[0]!.name, size: files[0]!.size }
                : undefined,
            videoName,
            imageName,
            wasInvalid: node.matches('[aria-invalid="true"]') || node.validity.customError,
            notice,
            before,
          }
          return () => {
            prior?.events?.abort()
            isolated.__tabnipUpload = proof
            if (scope && !context.draftId) {
              const opened = uploadEditor()
              if (opened && opened !== startRoot) proof.opened = new WeakRef(opened)
            }
            // Record a typed, scoped object created during the selection events,
            // before the page or a later poll can introduce a different asset.
            if (
              scope &&
              proof.file &&
              !before.row.count &&
              !before.busy &&
              !before.failed &&
              !before.conflict
            ) {
              const row = fileRows(uploadQuery(proof), false)
              if (row.element && sameFileRow(proof, row))
                proof.assigned = resourceFor(row.element, scope)
            }
            if (before.picture || comparePin || mixedPicker)
              proof.originalImage = imageIdentity(files[0]!)
            trackPhotoDraft(proof)
            if (imageName && !node.isConnected && context.dialog instanceof HTMLElement) {
              const inputs = findControls(context.dialog, 'input[type="file"]')
              const fresh = inputs[0]
              if (
                inputs.length === 1 &&
                fresh instanceof HTMLInputElement &&
                !fresh.files?.length &&
                fresh.accept === node.accept &&
                fresh.multiple === node.multiple &&
                sameEditor(fresh, context)
              )
                proof.renewed = new WeakRef(fresh)
            }
            // A later choice (including a manual one during a handoff)
            // invalidates the association even if the site clears it again.
            const events = (proof.events = new AbortController())
            const invalidate = (event: Event) => {
              const input = event.composedPath()[0]
              if (input !== node && (!(input instanceof HTMLInputElement) || input.type !== 'file'))
                return
              events.abort()
              if (isolated.__tabnipUpload === proof) delete isolated.__tabnipUpload
            }
            for (const type of ['input', 'change']) {
              node.addEventListener(type, invalidate, { signal: events.signal })
              if (scope || imageName)
                document.addEventListener(type, invalidate, { capture: true, signal: events.signal })
            }
            return () => {
              if (proof.wasInvalid) return false
              proof.rejected = true
              return true
            }
          }
        }
      }
      entries.set(ref, entry)
      if (info.role === 'select' && input.refs) info.options = undefined
      if (info.role === 'select' && info.options) {
        const n = info.options.findIndex((label) => {
          const bytes = encoder.encode(JSON.stringify(label)).length + 1
          if (bytes > optionBytes) return true
          optionBytes -= bytes
          return false
        })
        if (n !== -1) {
          truncated = true
          info.options.length = n
        }
      }
      // Keep the link's destination checks even when an app uses an anchor
      // as a button or supplies only a placeholder destination.
      const actionLink =
        info.role === 'link' &&
        (node.matches('[role~="button" i]') || /^\s*#?\s*$/.test(node.getAttribute('href') ?? ''))
      controls.push({
        ref,
        role: info.role,
        label: info.label,
        checked: info.checked,
        ...(info.submitter
          ? { submitter: info.submitter }
          : actionLink
            ? { submitter: 'check-label' as const }
            : {}),
        ...(info.pinField ? { pinField: info.pinField } : {}),
        ...(info.accountSwitch ? { accountSwitch: true as const } : {}),
        ...(input.refs && entry.anchor.dialog ? { inDialog: true as const } : {}),
        options: info.options,
        box: bounds,
      })
    }
    // A missing batch label is allowed to appear later, but not in a
    // different dialog, account or draft in this same SPA document.
    if (
      input.forAction &&
      input.lookup &&
      input.matchLabel &&
      (!controls.length || isolated.__tabnipLookup?.key === input.lookup)
    ) {
      const prior = isolated.__tabnipLookup
      const owner = activeOwner(),
        modal = activeModal(document)
      const drafts = JSON.stringify(
        [modal ?? document.body, ...findControls(modal ?? document.body, identifying)]
          .filter((el) => el.matches(identifying))
          .filter(shown)
          .map(identityOf),
      )
      if (
        owner === null ||
        (prior?.key === input.lookup &&
          (prior.href !== location.href ||
            prior.modal !== modal ||
            prior.account !== owner ||
            prior.drafts !== drafts))
      )
        return { ok: false, code: 'stale' }
      if (controls.length) delete isolated.__tabnipLookup
      else
        isolated.__tabnipLookup = {
          key: input.lookup,
          href: location.href,
          account: owner,
          modal,
          drafts,
        }
    }
    if (input.mode === 'read' && !input.inspect) {
      delete isolated.__tabnipPointer
      isolated.__tabnipView?.readObserver?.disconnect()
      isolated.__tabnipView = { view: input.view, href: location.href, entries }
      holdReadBindings(isolated.__tabnipView)
    }
    let unreadable: PageOutput['unreadable']
    if (
      !checking &&
      !useful &&
      !offset &&
      !truncated &&
      !(input.refs && filter === 'file' && controls.some((c) => c.role === 'file'))
    ) {
      if (restricted) unreadable = 'restricted_frame'
      else if (hasModal) unreadable = 'unreadable_dialog'
      else if (hiddenControls) unreadable = 'hidden_content'
    }
    return {
      ok: true,
      ...(unreadable ? { unreadable, issues: visibilityIssues() } : {}),
      ...(input.forAction &&
      input.matchLabel &&
      !controls.length &&
      !next &&
      !incompleteControls &&
      (observed || length)
        ? { lookupPending: true as const }
        : {}),
      ...(outsideViewport ? { outsideViewport } : {}),
      ...(input.mode === 'read' &&
      (incompleteText || length >= textLimit || incompleteControls || input.controlsOnly || filter)
        ? { incompleteText: true }
        : {}),
      ...(observed && !length && !index && !input.forAction ? { filteredOut: true } : {}),
      ...(input.mode === 'read' &&
      !observed &&
      (!input.controlsOnly || input.refs || !!filter || input.forAction === false || input.inspect)
        ? { visibility: document.visibilityState }
        : {}),
      links,
      lines,
      page: {
        view: input.view,
        text: chunks.join('\n'),
        controls,
        incompleteControls: incompleteControls || undefined,
        next,
        truncated: truncated || length >= textLimit || !!next,
        aspect: width / Math.max(height, 1),
      },
    }
  }

  const pending = input.pointerPhase ? isolated.__tabnipPointer : undefined
  if (
    input.pointerPhase &&
    (!pending ||
      pending.phase !== input.pointerPhase ||
      pending.ref !== input.ref ||
      pending.mode !== input.mode)
  )
    return { ok: false, code: 'stale' }
  const cache = pending?.cache ?? isolated.__tabnipView
  if (
    !cache ||
    cache.view !== input.view ||
    cache.href !== location.href ||
    !(cache.entries instanceof Map)
  ) {
    return { ok: false, code: 'stale' }
  }
  // Read the same node through transient occlusion or motion. Once a
  // binding exists, a similar replacement is never an acceptable target.
  // Only Chrome's permission-checked path can wait. No event has run yet.
  const settling = input.settle
  const settleUntil = Math.min(input.deadline ?? Infinity, Date.now() + (settling?.budget ?? 0))
  const nextRender = (frame: boolean) =>
    new Promise<void>((resolve) => {
      let id: number | undefined
      const timer = setTimeout(
        () => {
          if (id !== undefined) cancelAnimationFrame(id)
          resolve()
        },
        Math.max(0, Math.min(settleUntil - Date.now(), settling?.interval ?? 0)),
      )
      if (frame && !document.hidden && typeof requestAnimationFrame === 'function')
        id = requestAnimationFrame(() => {
          clearTimeout(timer)
          resolve()
        })
    })
  if (recheckOwnership && settling && !input.positioned && !pending && input.ref) {
    const bound = cache.entries.get(input.ref)
    if (!bound || !sameDialog(bound) || !sameAccount(bound)) return { ok: false, code: 'stale' }
    const element = bound.element,
      anchor = bound.proxy ?? element
    const obstacle = (previous?: Box): PageIssue | undefined => {
      if (element.matches(':disabled') || closest(element, '[aria-busy="true"],[aria-disabled="true"]'))
        return 'target_busy'
      const rect = box(anchor)
      if (!rect) return
      if (
        previous &&
        (previous.x !== rect.x ||
          previous.y !== rect.y ||
          previous.w !== rect.w ||
          previous.h !== rect.h)
      )
        return 'target_moving'
      if (input.mode === 'fill') return editableHit(element, rect) ? undefined : 'covered'
      if (hitTest(element, rect, bound.proxy)) return
      // A badge can obscure only the center. The pointer path will still
      // revalidate the exact alternate point at every phase of the gesture.
      if ((input.mode === 'click' || input.mode === 'hover') && pointerPoint(element, rect)) return
      return 'covered'
    }
    const issue = !bound.terminal && !bound.model && obstacle(bound.initialBounds)
    if (issue) {
      const waitForTarget = async (problem: PageIssue): Promise<PageOutput> => {
        while (Date.now() < settleUntil) {
          const previous = box(anchor)
          await nextRender(true)
          if ((await checkAccess()) !== true) return { ok: false, code: 'scope' }
          components.clear()
          if (
            isolated.__tabnipView !== cache ||
            cache.href !== location.href ||
            !sameDialog(bound) ||
            !sameAccount(bound)
          )
            return { ok: false, code: 'stale' }
          const obstacleNow = obstacle(previous)
          if (!obstacleNow)
            return execute(
              {
                ...input,
                positioned: true,
                settle: { ...settling, budget: Math.max(0, settleUntil - Date.now()) },
              },
              true,
            )
          problem = obstacleNow
          if (problem !== 'target_busy' && description(element)?.signature !== bound.signature)
            return { ok: false, code: 'stale' }
        }
        return { ok: false, code: 'blocked', issues: [problem] }
      }
      return waitForTarget(issue)
    }
  }
  // Invalidate before any event can run. A page re-render cannot redirect an old ref.
  isolated.__tabnipView?.readObserver?.disconnect()
  delete isolated.__tabnipView
  delete isolated.__tabnipPointer
  const lastClick = isolated.__tabnipDomClick
  delete isolated.__tabnipDomClick
  if (input.mode === 'open') return { ok: true }
  if (input.mode === 'scroll') {
    // Probe the visible reading area without enumerating the whole page.
    const candidates = new Map<Element, number>()
    const inspected = new Map<Element, boolean>()
    let inaccessible = false
    function pane(doc: Document, x: number, y: number, depth: number): Element | undefined {
      const win = doc.defaultView
      if (!win) return
      const hit = doc === document ? pageHit(x, y) : doc.elementFromPoint(x, y)
      if (hit?.localName === 'iframe') {
        const frame = hit as HTMLIFrameElement
        const child = frame.contentDocument
        if (
          depth < 2 &&
          child &&
          !frame.closest(hidden) &&
          !frame.hasAttribute('sandbox') &&
          frame.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
          child.location.origin === input.origin &&
          /^https?:$/.test(child.location.protocol) &&
          child.defaultView &&
          frame.clientWidth &&
          frame.clientHeight
        ) {
          const r = frame.getBoundingClientRect()
          if (r.width && r.height) {
            const nested = pane(
              child,
              ((x - r.left) * frame.offsetWidth) / r.width - frame.clientLeft,
              ((y - r.top) * frame.offsetHeight) / r.height - frame.clientTop,
              depth + 1,
            )
            if (nested) return nested
          }
        } else inaccessible = true
      }
      const root = doc.scrollingElement || doc.documentElement
      // Bound layout reads even on a deeply nested page. A small editor,
      // side rail or floating control is not the main scroll surface.
      let node: Element | null = hit
      for (let i = 0; node && node !== root && i < 32; i++, node = node.parentElement) {
        let usable = inspected.get(node)
        if (usable === undefined) {
          usable =
            node.clientHeight > 0 &&
            node.scrollHeight > node.clientHeight &&
            node.clientWidth >= win.innerWidth / 3 &&
            node.clientHeight >= win.innerHeight / 3 &&
            !node.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"])') &&
            /^(auto|scroll|overlay)$/.test(win.getComputedStyle(node).overflowY) &&
            visible(node as HTMLElement)
          inspected.set(node, usable)
        }
        if (usable) return node
      }
      if (
        root.scrollHeight > root.clientHeight &&
        root.clientHeight > 0 &&
        !/^(hidden|clip)$/.test(win.getComputedStyle(root).overflowY)
      )
        return root
      return undefined
    }
    for (const [fx, fy] of [
      [0.5, 0.5],
      [0.38, 0.65],
      [0.72, 0.4],
    ] as const) {
      const area = pane(document, width * fx, height * fy, 0)
      if (area) candidates.set(area, (candidates.get(area) ?? 0) + 1)
    }
    const areas = [...candidates].sort((a, b) => b[1] - a[1])
    const first = areas[0]
    if (!first) return { ok: true, scroll: inaccessible ? 'unavailable' : 'none' }
    if (areas[1]?.[1] === first[1]) return { ok: true, scroll: 'ambiguous' }
    const el = first[0]
    const down = input.direction === 'down'
    const start = el.scrollTop
    if (down ? start + el.clientHeight >= el.scrollHeight - 0.5 : start <= 0)
      return { ok: true, scroll: down ? 'bottom' : 'top' }
    if (input.deadline !== undefined && Date.now() > input.deadline) return { ok: false, code: 'stale' }
    el.scrollBy({
      top: (down ? 1 : -1) * Math.max(1, Math.floor(el.clientHeight * 0.8)),
      behavior: 'instant',
    })
    if (el.scrollTop === start) return { ok: true, scroll: 'unavailable' }
    return {
      ok: true,
      scroll:
        el.ownerDocument !== document ? 'frame' : el === document.scrollingElement ? 'page' : 'region',
    }
  }
  const found = cache.entries.get(input.ref ?? '')
  if (!found || !sameDialog(found) || !sameAccount(found)) return { ok: false, code: 'stale' }
  const el = found.element
  const embedded = el.ownerDocument !== document
  if (
    embedded &&
    (input.submission ||
      input.forcePointer ||
      input.mode === 'hover' ||
      (typeof input.expected === 'object' && !('control' in input.expected)))
  )
    return { ok: false, code: 'blocked' }
  const current = description(el)
  if (!current || current.signature !== found.signature || current.proxy !== found.proxy)
    return { ok: false, code: 'stale' }
  if (current.role === 'terminal') return terminalInput(found, cache.href)
  if (current.model) return fillModel(found, cache.href)
  if (current.role === 'file') return { ok: false, code: 'blocked' }
  if (input.mode === 'click' && alreadySubmitted(el, current.signature))
    return { ok: false, code: 'duplicate' }
  let target: Box | undefined
  let editIssue: PageIssue | undefined
  function blockedEdit(issue: PageIssue) {
    editIssue = issue
    return 'blocked' as const
  }
  // Both focus (including the previous field's blur) and beforeinput can run
  // application code synchronously. Never reuse geometry across those events.
  const validate = (afterFocus: boolean): 'stale' | 'blocked' | undefined => {
    const live = description(el)
    if (
      cache.href !== location.href ||
      live?.signature !== found.signature ||
      live.proxy !== found.proxy ||
      !sameDialog(found) ||
      !sameAccount(found) ||
      (input.deadline !== undefined && Date.now() > input.deadline)
    )
      return 'stale'
    // A custom role may be clickable without taking focus. For a focusable
    // control, honor a form that has moved focus elsewhere, including in a shadow tree.
    if (
      afterFocus &&
      (el.tabIndex >= 0 || el.hasAttribute('tabindex') || el.matches(editor)) &&
      (el.getRootNode() as Document | ShadowRoot).activeElement !== el
    )
      return blockedEdit('focus_moved')
    target = box(found.proxy ?? el)
    if (!target || !(input.mode === 'fill' ? editableHit(el, target) : hitTest(el, target, found.proxy)))
      return blockedEdit(target ? 'covered' : 'offscreen')
    return
  }
  let startedFocus = false
  const focus = () => {
    const anchor = found.proxy ?? el
    const bounds = box(anchor)
    // A scrollable edit dialog may clip a control that is still inside
    // the browser viewport. Reposition only that target, then verify the
    // real hit and the original binding again before sending any event.
    if (
      !bounds ||
      (input.mode === 'fill' && !editableHit(el, bounds)) ||
      (pinterest && anchor.closest('[role="dialog"],dialog') && !hitTest(el, bounds, found.proxy))
    )
      anchor.scrollIntoView?.({ block: 'center', inline: 'nearest', behavior: 'instant' })
    const problem = validate(false)
    if (problem) return problem
    startedFocus = true
    HTMLElement.prototype.focus.call(el, { preventScroll: true })
    const issue = validate(true)
    if (issue) return issue
    if (input.submission && !studioSubmission && !found.isCurrent?.()) return 'stale' as const
    if (
      studioSubmission &&
      (!input.studioVideoId ||
        found.account === null ||
        found.account !== activeOwner() ||
        found.studioVideoId !== input.studioVideoId ||
        studioStatus(el).studioVideoId !== input.studioVideoId)
    )
      return 'stale' as const
    if (input.expected || input.submission) {
      const problem = inspectEvidence(true, el)
      if (problem) return problem.code === 'duplicate' ? ('duplicate' as const) : ('stale' as const)
      if (input.deadline !== undefined && Date.now() > input.deadline) return 'stale' as const
    }
    return
  }
  if ((input.mode === 'hover' || input.mode === 'click') && ['button', 'link'].includes(current.role)) {
    const ordinary =
      input.mode === 'click' &&
      !input.submission &&
      !current.submitter &&
      !input.expected &&
      !(
        (isNode(el, HTMLButtonElement) || isNode(el, HTMLInputElement)) &&
        el.form &&
        (el.type === 'submit' || el.type === 'image')
      )
    if (input.forcePointer && !ordinary) return { ok: false, code: 'blocked' }
    if (
      input.forcePointer &&
      current.accountSwitch &&
      (!found.account || found.account === current.label || formOf(el) || draftOf(el))
    )
      return { ok: false, code: 'stale' }
    // A sidebar label wrapped in a span next to an icon is still one
    // control. Keep pointer input for submenus and delegated child actions.
    const menuRow = el.matches('[role="menuitem"]') && el.childElementCount > 0
    const simpleMenuRow = () =>
      el.matches('[role="menuitem"]') &&
      !el.matches('[aria-expanded],[aria-haspopup]:not([aria-haspopup="false"])') &&
      !el.querySelector(actionTarget + ',a,[onmousedown],[onpointerdown]') &&
      !el.querySelector(':not(span,i,b,strong,em,small,img,svg,svg *)') &&
      Boolean(labelText(el).trim())
    // A single, named button may have just an icon or open a menu. Chrome
    // can activate it through the DOM even when a different tab is selected.
    // Delegated sub-actions and pointer-only triggers still need a real hit.
    const namedButton = () =>
      el.matches('button,[role="button"]') &&
      !el.matches('[role="treeitem"],[role="menuitem"],[onmousedown],[onpointerdown]') &&
      !el.querySelector(actionTarget + ',a,[onmousedown],[onpointerdown]') &&
      Boolean((el.getAttribute('aria-label') || labelText(el)).trim()) &&
      !el.querySelector(':not(span,div,i,b,strong,em,small,img,svg,svg *)')
    const complex =
      current.role === 'button' &&
      !namedButton() &&
      (el.matches('[role="treeitem"],[aria-haspopup="menu"],[aria-haspopup="true"]') ||
        (menuRow && !simpleMenuRow()) ||
        (el.matches('button,[role="button"]') && el.querySelector('svg') && !labelText(el).trim()))
    const namedTrigger = ordinary && namedButton()
    let fallback = Boolean(
      ordinary &&
      !input.forcePointer &&
      input.retryView &&
      lastClick &&
      lastClick.view === input.retryView &&
      lastClick.href === cache.href &&
      lastClick.element.deref() === el &&
      lastClick.signature === found.signature &&
      (lastClick.dialog ? lastClick.dialog.deref() === found.anchor.dialog : !found.anchor.dialog),
    )
    if (
      !pending &&
      input.mode === 'click' &&
      !input.forcePointer &&
      !fallback &&
      !(ordinary && complex && !embedded)
    ) {
      const problem = focus()
      if (!problem) {
        // Focus handlers can replace the label with a same-named action.
        if (ordinary && menuRow && !simpleMenuRow()) return { ok: false, code: 'stale' }
        if (namedTrigger && !namedButton()) return { ok: false, code: 'stale' }
        if (ordinary)
          isolated.__tabnipDomClick = {
            view: input.view,
            href: cache.href,
            element: new WeakRef(el),
            signature: found.signature,
            ...(found.anchor.dialog ? { dialog: new WeakRef(found.anchor.dialog) } : {}),
          }
        if (input.submission) {
          delete isolated.__tabnipPublication
          if (found.publication) {
            const item = itemFor(found, input.studioVideoId)
            if (!item || !sameItem(item, found.publication)) return { ok: false, code: 'stale' }
            const notice =
              typeof input.expected === 'object' && 'submitted' in input.expected
                ? input.expected.submitted
                : undefined
            if (receiptFor(item, notice) || listingEvidence().some((row) => sameItem(item, row)))
              return { ok: false, code: 'stale' }
            isolated.__tabnipPublication = { view: input.view, item, notice }
          }
        }
        if (studioSubmission && input.studioVideoId)
          isolated.__tabnipStudio = {
            view: input.view,
            href: location.href,
            id: input.studioVideoId,
            scope: publicationScope(),
          }
        const effectWatch = watchControl(el)
        const localIdentity =
          typeof input.expected === 'object' &&
          'account' in input.expected &&
          !!(formOf(el) || draftOf(el))
        el.click()
        return {
          ok: true,
          target,
          inputMode: 'dom',
          ...(effectWatch ? { effectWatch } : {}),
          ...(localIdentity ? { localIdentity: true as const } : {}),
        }
      }
      // Once focus can have run page code, do not second-guess its decision.
      if (embedded || !ordinary || startedFocus || problem !== 'blocked')
        return { ok: false, code: problem, inputMode: 'dom' }
      fallback = true
    }
    if (embedded) return { ok: false, code: 'blocked' }
    if (pending && input.mode === 'click' && !ordinary) return { ok: false, code: 'stale' }
    // Real tree items may delegate only to a child with no href. Hit the
    // named leaf, never an expand arrow or a different child in its subtree.
    let anchor = el
    if (el.matches('[role="treeitem"],[role="menuitem"]')) {
      const leaf = el.querySelector('a:not([href])')
      if (
        isNode(leaf, HTMLElement) &&
        leaf.closest('[role="treeitem"],[role="menuitem"]') === el &&
        lineText(labelText(leaf)) === current.label
      )
        anchor = leaf
    }
    if (pending && pending.anchor !== anchor) return { ok: false, code: 'stale' }
    if (!pending && !box(anchor))
      anchor.scrollIntoView?.({ block: 'center', inline: 'nearest', behavior: 'instant' })
    const bounds = box(anchor)
    if (
      description(el)?.signature !== found.signature ||
      !sameDialog(found) ||
      cache.href !== location.href
    )
      return { ok: false, code: 'stale' }
    const point = bounds && visible(anchor) ? pointerPoint(anchor, bounds) : undefined
    if (!bounds || !point || (window.visualViewport && window.visualViewport.scale !== 1))
      return { ok: false, code: 'blocked', inputMode: fallback ? 'dom' : 'cdp' }
    const shield = inputShield()
    if (
      pending &&
      input.pointerPhase &&
      shield &&
      !shield.permit(anchor, point.x, point.y, input.pointerPhase, input.deadline ?? 0)
    )
      return { ok: false, code: 'blocked', inputMode: 'cdp' }
    // The debugger warning can resize the viewport. Re-measure after
    // attachment and again before pressing and releasing the button.
    const phase = !pending
      ? 'move'
      : input.mode === 'hover' || pending.phase === 'release'
        ? undefined
        : pending.phase === 'move'
          ? 'press'
          : 'release'
    if (phase)
      isolated.__tabnipPointer = {
        cache: pending ? cache : { ...cache, entries: new Map([[input.ref!, found]]) },
        anchor,
        phase,
        mode: input.mode,
        ref: input.ref!,
      }
    const effectWatch = !pending ? watchControl(el) : undefined
    return pending
      ? { ok: true, target: bounds, point, ...(shield ? { guarded: true as const } : {}) }
      : {
          ok: true,
          pointer: true,
          ...(effectWatch ? { effectWatch } : {}),
          ...(fallback ? { fallback: true } : {}),
        }
  }
  // Observe only. A controlled field can revert on blur, report busy,
  // and then settle. Never dispatch another input/change while checking.
  const settleEdit = (verify: () => PageOutput): PageOutput | Promise<PageOutput> => {
    if (!recheckOwnership) return verify()
    const observe = async (): Promise<PageOutput> => {
      let matched = false
      const unresolved: PageOutput = { ok: false, code: 'unconfirmed', issues: ['value_unstable'] }
      do {
        await nextRender(false)
        if ((await checkAccess()) !== true) return { ok: false, code: 'scope' }
        components.clear()
        if (
          !el.isConnected ||
          cache.href !== location.href ||
          !sameDialog(found) ||
          !sameAccount(found) ||
          el.matches('[aria-invalid="true"]') ||
          (input.deadline !== undefined && Date.now() > input.deadline)
        )
          return unresolved
        const result = closest(el, '[aria-busy="true"]') ? unresolved : verify()
        if (!settling || (result.ok && matched)) return result
        matched = result.ok
      } while (Date.now() < settleUntil)
      return unresolved
    }
    return observe()
  }
  const confirmChoice = (matches: () => boolean): PageOutput | Promise<PageOutput> => {
    const verify = (): PageOutput =>
      cache.href === location.href &&
      sameDialog(found) &&
      el.isConnected &&
      !el.matches('[aria-invalid="true"]') &&
      !el.closest('[aria-busy="true"]') &&
      description(el)?.label === current.label &&
      matches()
        ? { ok: true, target }
        : { ok: false, code: 'unknown' }
    return settleEdit(verify)
  }
  const value = input.value ?? ''
  if (input.mode === 'fill' && (current.role === 'textbox' || current.role === 'searchbox')) {
    // A delimiter in an ordinary title, post or search field is plain text.
    // Only a tag editor may receive commit keys. Never submit its form.
    const parts = [
      ...new Set(
        value
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    ]
    const tags = tagEditor(el, current.label, parts)
    if (input.commit !== undefined && (!tags || !['enter', 'comma'].includes(input.commit)))
      return { ok: false, code: 'blocked' }
    const field = isNode(el, HTMLInputElement) || isNode(el, HTMLTextAreaElement)
    const tooLong = (text: string) => field && el.maxLength >= 0 && text.length > el.maxLength
    const pending = () => (field ? el.value : editorText(el))
    type EditFailure = 'blocked' | 'stale' | 'unconfirmed' | undefined
    const afterRender = () => new Promise<void>((resolve) => setTimeout(resolve, 0)).then(checkAccess)
    const draft = !field && (el.matches('.public-DraftEditor-content') || el.querySelector(draftBlock))
    const editContent = (text: string): EditFailure => {
      const doc = el.ownerDocument
      const selection = doc.getSelection()
      const paragraph = embedded && text && !draft ? framedParagraph(el) : undefined
      const standalone = () => {
        if (el.isContentEditable === false || (!designBody(el) && el.parentElement?.isContentEditable))
          return false
        if (!paragraph) return !el.querySelector('input,select,textarea,button,[contenteditable]')
        // This path inserts at an empty caret only. Reject mixed content,
        // nested editors and substitutions performed by a focus/input handler.
        if (
          framedParagraph(el) !== paragraph ||
          paragraph.childNodes.length !== 1 ||
          !isNode(paragraph.firstChild, HTMLBRElement) ||
          paragraph.isContentEditable === false ||
          el.querySelector('input,select,textarea,button,' + editor)
        )
          return false
        const bounds = box(paragraph)
        return !!bounds && editableHit(paragraph, bounds)
      }
      if (!selection) return blockedEdit('selection_unavailable')
      if (!standalone()) {
        if (el.isContentEditable === false) return blockedEdit('not_editable')
        if (el.querySelector('input,select,textarea,button')) return blockedEdit('nested_control')
        if (el.querySelector('[contenteditable="false" i]')) return blockedEdit('protected_region')
        return blockedEdit('nested_editor')
      }
      const old = editorText(el)
      const range = doc.createRange()
      range.selectNodeContents(paragraph ?? el)
      if (paragraph) range.collapse(true)
      // Draft maps the selection to offset keys on the individual text leaves.
      if (draft) {
        // An empty edge block has only a <br>. Draft represents its
        // selection as offset zero in the parent span.
        const leaves = el.querySelectorAll('[data-text="true"],br')
        const first = leaves[0]
        const last = leaves[leaves.length - 1]
        if (isNode(first?.firstChild, Text)) range.setStart(first.firstChild, 0)
        else if (first?.localName === 'br') range.setStartBefore(first)
        if (isNode(last?.lastChild, Text)) range.setEnd(last.lastChild, last.lastChild.length)
        else if (last?.localName === 'br') range.setEndBefore(last)
      }
      const { startContainer, startOffset, endContainer, endOffset } = range
      selection.removeAllRanges()
      selection.addRange(range)
      const checkSelection = (): EditFailure => {
        const problem = validate(true)
        if (problem) return problem
        if (
          !standalone() ||
          selection.rangeCount !== 1 ||
          !el.contains(startContainer) ||
          !el.contains(endContainer) ||
          selection.anchorNode !== startContainer ||
          selection.anchorOffset !== startOffset ||
          selection.focusNode !== endContainer ||
          selection.focusOffset !== endOffset ||
          editorText(el) !== old
        )
          return 'stale'
        return
      }
      const initial = checkSelection()
      if (initial) return initial
      // Draft owns its document model. Offer plain text to its paste handler
      // once. This in-memory payload never reads or writes the OS clipboard.
      if (draft && text) {
        doc.dispatchEvent(new Event('selectionchange'))
        const problem = checkSelection()
        if (problem) return problem
        if (typeof DataTransfer !== 'function' || typeof ClipboardEvent !== 'function') return 'blocked'
        const clipboardData = new DataTransfer()
        clipboardData.setData('text/plain', text)
        const paste = new ClipboardEvent('paste', {
          bubbles: true,
          composed: true,
          cancelable: true,
          clipboardData,
        })
        if (el.dispatchEvent(paste)) return 'unconfirmed'
        return
      }
      const edit = { bubbles: true, composed: true, inputType: 'insertText', data: text }
      if (!el.dispatchEvent(new InputEvent('beforeinput', { ...edit, cancelable: true })))
        return blockedEdit('input_cancelled')
      const problem = checkSelection()
      if (problem) return problem
      // Even a false command result may have dispatched input. Never issue a
      // second edit or overwrite the editor's children after a native attempt.
      if (typeof doc.execCommand === 'function') {
        let edited = false
        const mark = (e: Event) => {
          if (e.target === el) edited = true
        }
        el.addEventListener('input', mark, true)
        try {
          insertText(el, text)
          return edited ? undefined : 'unconfirmed'
        } catch {
          return blockedEdit('edit_rejected')
        } finally {
          el.removeEventListener('input', mark, true)
        }
      }
      // Plain editing hosts without a native command can use a scoped Range.
      if (draft) return 'blocked'
      range.deleteContents()
      range.insertNode(doc.createTextNode(text))
      el.dispatchEvent(new InputEvent('input', edit))
      return
    }
    const insert = (text: string, data = text): EditFailure => {
      if (!field) return editContent(text.replace(/\r\n?/g, '\n'))
      const edit = { bubbles: true, composed: true, inputType: 'insertText', data }
      if (!el.dispatchEvent(new InputEvent('beforeinput', { ...edit, cancelable: true })))
        return blockedEdit('input_cancelled')
      const changed = validate(true)
      if (changed) return changed
      // Never fall back after an event, even if the widget consumed the value.
      if (tags && isNode(el, HTMLInputElement) && typeof el.ownerDocument.execCommand === 'function') {
        const old = el.value
        const start = text === data ? 0 : old.length
        if (text !== data && old + data !== text) return 'stale'
        el.setSelectionRange(start, old.length)
        if (
          validate(true) ||
          el.value !== old ||
          el.selectionStart !== start ||
          el.selectionEnd !== old.length
        )
          return 'stale'
        let handled = false
        const mark = () => {
          handled = true
        }
        el.addEventListener('beforeinput', mark, true)
        el.addEventListener('input', mark, true)
        try {
          if (insertText(el, data) || handled || el.value !== old) return
        } catch {
          return 'blocked'
        } finally {
          el.removeEventListener('beforeinput', mark, true)
          el.removeEventListener('input', mark, true)
        }
        if (validate(true)) return 'stale'
      }
      const proto = isNode(el, HTMLTextAreaElement)
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
      if (!setter || tooLong(text)) return 'blocked'
      setter.call(el, text)
      el.dispatchEvent(new InputEvent('input', edit))
      return
    }
    if (tags) {
      const { scope, container, list, observe } = tags
      if (tags.ambiguous)
        return { ok: false, code: 'unconfirmed', committed: [], unconfirmed: parts, uncommitted: [] }
      if (
        !scope ||
        !parts.length ||
        (isNode(el, HTMLInputElement) &&
          (!['text', 'search'].includes(el.type) ||
            /password|one-time-code|cc-/iu.test(el.autocomplete))) ||
        parts.some(tooLong)
      )
        return { ok: false, code: 'blocked' }
      const comma = input.commit ? input.commit === 'comma' : value.trimEnd().endsWith(',')
      const key = comma ? ',' : 'Enter'
      const press = (type: string) => {
        const num = comma ? (type === 'keypress' ? 44 : 188) : 13
        return el.dispatchEvent(
          new KeyboardEvent(type, {
            key,
            code: comma ? 'Comma' : 'Enter',
            keyCode: num,
            which: num,
            charCode: type === 'keypress' ? num : 0,
            bubbles: true,
            composed: true,
            cancelable: true,
          }),
        )
      }
      const commit = async (): Promise<PageOutput> => {
        const problem = focus()
        if (problem) return { ok: false, code: problem }
        let actual = observe()
        // Once seen or attempted a value can no longer be treated as safe to
        // submit, even if a later render drops the chip.
        const seen = new Set(actual.committed)
        const failed = (code: PageOutput['code'] = 'unconfirmed'): PageOutput => {
          const { committed, uncertain } = actual
          const unknown = new Set([...uncertain, ...seen])
          const remaining = parts.filter((s) => !committed.includes(s))
          return {
            ok: false,
            code,
            committed,
            unconfirmed: remaining.filter((s) => unknown.has(s)),
            uncommitted: remaining.filter((s) => !unknown.has(s)),
          }
        }
        if (actual.uncertain.length) return failed()
        for (const part of parts) {
          if (actual.committed.includes(part)) continue
          const invalid = validate(true)
          if (invalid) return failed(invalid)
          seen.add(part)
          let error = insert(part) ?? validate(true)
          const missing = () => {
            if (pending() !== part) return false
            const now = observe()
            return !now.committed.includes(part) && !now.uncertain.includes(part)
          }
          if (!error && missing()) {
            // A canceled keydown usually means the widget handled the key.
            // Untrusted key events have no automatic text insertion in Chrome.
            const down = press('keydown')
            error = validate(true)
            if (!error && down && missing() && press('keypress')) {
              error = validate(true)
              if (!error && comma && missing()) error = insert(part + ',', ',')
            }
            error ??= validate(true)
            if (!error) press('keyup')
          }
          const confirmed = () => !pending() && observe().committed.includes(part)
          // Wait only for rendering, within the original injection deadline.
          // No retries of input events, keys or publication actions.
          const left = (input.deadline ?? 0) - Date.now()
          if (!error && !confirmed() && left > 0) {
            await new Promise<void>((resolve) => {
              const done = () => {
                observer.disconnect()
                clearTimeout(timer)
                resolve()
              }
              const observer = new MutationObserver(() => {
                if (confirmed() || !el.isConnected) done()
              })
              const timer = setTimeout(done, left)
              const options = {
                childList: true,
                subtree: true,
                characterData: true,
                attributes: true,
              }
              observer.observe(container, options)
              if (list && !container.contains(list)) observer.observe(list, options)
            })
          }
          if (recheckOwnership && (await checkAccess()) !== true) return { ok: false, code: 'scope' }
          if (cache.href !== location.href || !el.isConnected || !scope.contains(el))
            return failed('stale')
          actual = observe()
          if (error) return failed(error)
          if (
            pending() ||
            actual.uncertain.length ||
            [...seen].some((s) => !actual.committed.includes(s))
          )
            return failed()
          for (const value of actual.committed) seen.add(value)
        }
        return actual.committed.length === parts.length && !pending()
          ? { ok: true, target, committed: actual.committed }
          : failed()
      }
      return commit()
    }
    if (tooLong(value)) return { ok: false, code: 'blocked' }
    const failedEdit = (code: NonNullable<PageOutput['code']>): PageOutput => {
      if (code !== 'blocked' || !editIssue) return { ok: false, code }
      const issues: PageIssue[] = embedded ? ['frame', editIssue] : [editIssue]
      if (!field && el.querySelector(':scope > p > br:only-child')) issues.push('empty_paragraph')
      if (!field && el.querySelector(':scope > [contenteditable],:scope > input,:scope > button'))
        issues.push('sibling_widget')
      return { ok: false, code, issues }
    }
    const problem = focus()
    if (problem) return failedEdit(problem)
    const apply = (): PageOutput | Promise<PageOutput> => {
      const changed = insert(value)
      if (changed) return failedEdit(changed)
      if (!field) {
        const problem = validate(true)
        if (problem) return failedEdit(problem)
      }
      el.dispatchEvent(new Event('change', { bubbles: true, composed: !field }))
      // Native fields use the asynchronous ownership-checked path for
      // blur and framework settlement. Rich editors always require blur.
      if ((!field || recheckOwnership) && !validate(true)) HTMLElement.prototype.blur.call(el)
      const confirm = (): PageOutput => {
        if (validate(false) || el.matches('[aria-invalid="true"]') || el.closest('[aria-busy="true"]'))
          return { ok: false, code: 'unconfirmed' }
        const confirmed = pending() === (field ? value : value.replace(/\r\n?/g, '\n'))
        return el.isConnected && cache.href === location.href && confirmed
          ? { ok: true, target }
          : { ok: false, code: 'unconfirmed' }
      }
      // Let the framework process pending paste / blur work, including an
      // immediate rollback. Background tabs may never get an animation frame.
      return settleEdit(confirm)
    }
    // Concurrent React can ignore selection changes while focus is
    // rendering. Let it finish before selecting the text to be replaced.
    if (draft && recheckOwnership) {
      const old = pending()
      return afterRender().then((allowed): PageOutput | Promise<PageOutput> => {
        if (allowed !== true) return { ok: false, code: 'scope' }
        const problem = validate(true)
        if (problem || old !== pending()) return { ok: false, code: problem ?? 'stale' }
        return apply()
      })
    }
    return apply()
  } else if (
    input.mode === 'select' &&
    (current.role === 'checkbox' || current.role === 'radio') &&
    current.checked !== undefined
  ) {
    if (!current.options?.includes(value)) return { ok: false, code: 'blocked' }
    const problem = focus()
    if (problem) return { ok: false, code: problem }
    const desired = value === 'checked'
    if (current.checked !== desired) el.click()
    if (current.pinField || !isNode(el, HTMLInputElement)) {
      // A framework may reject or roll back a change. Never click again.
      const confirm = (): PageOutput => {
        const latest = description(el)
        return cache.href === location.href &&
          latest &&
          latest.pinField === current.pinField &&
          latest.role === current.role &&
          latest.label === current.label &&
          sameDialog(found) &&
          latest?.proxy === found.proxy &&
          latest?.checked === desired
          ? { ok: true, target }
          : { ok: false, code: 'unconfirmed' }
      }
      return settleEdit(confirm)
    }
    return confirmChoice(
      () => el.isConnected && el.type === current.role && !el.indeterminate && el.checked === desired,
    )
  } else if (input.mode === 'select' && isNode(el, HTMLSelectElement)) {
    let match: HTMLOptionElement | undefined
    for (const option of el.options) {
      if (!allowedOption(option) || optionLabel(option) !== value) continue
      if (match) return { ok: false, code: 'blocked' }
      match = option
    }
    if (!match) return { ok: false, code: 'blocked' }
    const problem = focus()
    if (problem) return { ok: false, code: problem }
    if (el.options[match.index] !== match) return { ok: false, code: 'stale' }
    el.selectedIndex = match.index
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
    return confirmChoice(
      () =>
        el.selectedOptions.length === 1 &&
        el.selectedOptions[0] === match &&
        allowedOption(match!) &&
        optionLabel(match!) === value,
    )
  } else return { ok: false, code: 'blocked' }
}
