import type { PrepareUpload, UploadChunk } from './upload.js'
import type {
  Action,
  Box,
  Control,
  Expectation,
  FieldReceipt,
  MediaInfo,
  MouseInput,
  PinField,
  PinNavigation,
  PinReceipt,
  ScrollResult,
  Snapshot,
  TagReceipt,
} from './protocol.js'

export interface PageInput {
  // These flags are set by the task driver, never read from a page.
  forcePointer?: boolean
  submission?: boolean
  draftScope?: string
  studioVideoId?: string
  refreshId?: string
  retryView?: string
  // Internal re-check only. The native protocol never accepts a pixel position.
  pointerPhase?: 'move' | 'press' | 'release'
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
  expected?: Expectation
  mode: 'read' | 'check' | 'receipt' | 'upload' | 'refreshStudio' | Action
  detail?: 'links' | 'media' | 'pin' | 'field'
  timing?: boolean
  inspect?: boolean
  upload?: UploadChunk
  uploadCount?: number
  resumeUpload?: boolean
  pinDraft?: string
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
  ok: boolean
  pointer?: true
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
  urls?: string[]
  sameDraft?: true
  field?: FieldReceipt
  verified?: 'account' | 'submitted' | 'saved' | 'uploaded' | 'attached'
  currentUrl?: string
  pin?: PinReceipt
  // Internal, bound to a single selection. Never forwarded to the CLI.
  pinDraft?: string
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
  // A filtered read can legitimately have zero matches on a nonempty page.
  filteredOut?: boolean
  page?: Snapshot
  target?: Box
  lines?: Box[]
}

// Chrome serializes this function. Keep all runtime helpers inside its body,
// never reference worker variables, and never evaluate page-supplied code.
export function execute(input: PageInput, recheckOwnership = false): PageOutput | Promise<PageOutput> {
  if (input.deadline !== undefined && Date.now() > input.deadline) return { ok: false, code: 'stale' }
  // A delayed injection can arrive after the user asked to take over. Ask Chrome
  // about this exact sender before touching the document. No page data leaves.
  const checkAccess = () =>
    chrome.runtime.sendMessage({ op: 'task-access', fillId: input.fillId, refreshId: input.refreshId })
  if (input.checkOwnership) {
    return checkAccess().then((allowed): PageOutput | Promise<PageOutput> => {
      if (allowed !== true) return { ok: false, code: 'scope' }
      if (
        (input.mode === 'check' || input.mode === 'read' || input.mode === 'receipt') &&
        (!document.body ||
          (document.readyState === 'loading' && !(input.mode === 'receipt' && input.detail === 'pin')))
      )
        return { ok: false, code: 'loading' }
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
    element: HTMLElement
    studioVideoId?: string
    account?: string | null
    signature: string
    proxy?: HTMLLabelElement
    dialog?: Element | null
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
    video: boolean
    image: boolean
    originalImage?: ReturnType<typeof imageIdentity>
    mismatchedCompletion?: true
    rejected?: true
    wasInvalid?: boolean
    notice?: string
    before: ReturnType<typeof uploadSignals>
  }
  type Cache = { view: string; href: string; entries: Map<string, Entry> }
  const isolated = globalThis as typeof globalThis & {
    __tabnipView?: Cache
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
    __tabnipStudio?: { view: string; href: string; id: string }
    __tabnipUpload?: UploadProof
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
  const hidden = '[hidden],[inert],[aria-hidden="true"]'
  const editor = '[contenteditable="true" i],[contenteditable=""],[contenteditable="plaintext-only" i]'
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
  // Match the open shadow trees visited by refs. A control inherits its
  // host's visibility, busy state and modal boundary.
  const closest = (el: HTMLElement, selector: string): Element | null => {
    for (let node: Element = el; ;) {
      const match = node.closest(selector)
      if (match) return match
      const tree = node.getRootNode()
      if (!(tree instanceof ShadowRoot)) return null
      node = tree.host
    }
  }
  const dialogOf = (el: HTMLElement) => closest(el, dialogSelector)
  const formOf = (el: HTMLElement) =>
    ((el instanceof HTMLInputElement ||
      el instanceof HTMLTextAreaElement ||
      el instanceof HTMLSelectElement ||
      el instanceof HTMLButtonElement) &&
      el.form) ||
    closest(el, 'form,[role="form"]')
  const sameDialog = (entry: Entry) =>
    entry.dialog === undefined || entry.dialog === dialogOf(entry.element)
  const omit = omittedTags + ',' + hidden
  const width = innerWidth,
    height = innerHeight
  const clip = (text: string, limit: number) => text.slice(0, limit).replace(/[\ud800-\udfff]/gu, '')
  const mask = (text: string): string =>
    text
      // Start at the beginning of each run. Retrying the same long word
      // at every character is costly when masking a whole document node.
      .replace(/(?:https?:\/\/|www\.)\S+|(?<![\w./-])[\w./-]+[?#][^\s=]*=\S*/giu, '[url]')
      .replace(/(?<![\w.+-])[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, '[email]')
      .replace(
        /(?:token|secret|api.?key|passw(?:or)?d|密码|密钥|验证码)\s*[:=：]\s*\S+/giu,
        '[redacted]',
      )
      .replace(/(?:bearer|basic)\s+\S+|[a-z0-9_+/-]{24,}={0,2}|\b(?:\d[ -]?){6,19}\b/gi, '[redacted]')
      .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim()
  const visible = (el: HTMLElement, excluded = omit): boolean => {
    if (!el.isConnected || closest(el, excluded)) return false
    if (
      typeof el.checkVisibility === 'function' &&
      !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    )
      return false
    return el.getClientRects().length > 0
  }
  function box(el: HTMLElement): Box | undefined {
    const r = el.getBoundingClientRect()
    const x = Math.max(0, r.left),
      y = Math.max(0, r.top)
    const w = Math.min(width, r.right) - x,
      h = Math.min(height, r.bottom) - y
    if (w < 1 || h < 1) return
    return { x: x / width, y: y / height, w: w / width, h: h / height }
  }
  function hitTest(
    el: HTMLElement,
    target: Box,
    proxy?: HTMLLabelElement,
    point?: { x: number; y: number },
  ) {
    const x = point?.x ?? (target.x + target.w / 2) * innerWidth
    const y = point?.y ?? (target.y + target.h / 2) * innerHeight
    let top = document.elementFromPoint(x, y)
    // Skip only the original strip host registered in this extension's isolated
    // world. The first page element underneath still has to belong to the target.
    const overlays = globalThis as typeof globalThis & { [key: symbol]: HTMLElement | undefined }
    const strip = overlays[Symbol.for('Tabnip.strip')]
    if (!point && strip && top === strip && strip.parentNode === document.documentElement) {
      top = document.elementsFromPoint(x, y).find((hit) => hit !== strip) ?? null
    }
    // document.elementFromPoint returns the host for a shadow tree hit.
    // Re-check the topmost element inside each open root on the path.
    while (top?.shadowRoot && !el.contains(top)) {
      const inner = top.shadowRoot.elementFromPoint(x, y)
      if (!inner || inner === top) break
      top = inner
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
        x: (bounds.x + bounds.w * u) * width,
        y: (bounds.y + bounds.h * v) * height,
      }
      if (hitTest(el, bounds, undefined, point)) return point
    }
    return
  }
  // A wrapping label may contain the initial contents of a textarea, or
  // private option values. Never use those descendants to name a control.
  const excludeLabel = omit + ',input,textarea,select,' + editor
  function labelText(el: Element | null) {
    if (!el || el.closest(excludeLabel)) return ''
    if (!el.querySelector(excludeLabel))
      return el instanceof HTMLElement ? el.innerText : (el.textContent ?? '')
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    let text = '',
      count = 0
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (++count > 64 || text.length > 256) return ''
      if (!n.parentElement?.closest(excludeLabel)) text += n.nodeValue ?? ''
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
      el instanceof HTMLInputElement ||
      el instanceof HTMLSelectElement ||
      el instanceof HTMLTextAreaElement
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
      (!field && labelText(el)) ||
      el.querySelector('img[alt]')?.getAttribute('alt') ||
      (!field && iconName(el)) ||
      fallback ||
      el.getAttribute('name') ||
      role
    ).trim()
  }

  // A lone <br> in an empty block is a caret placeholder. Draft and
  // paragraph editors store line breaks between blocks, not in textContent.
  const draftBlock = '[data-block="true"][data-offset-key]'
  function editorText(el: HTMLElement): string {
    const text = (node: HTMLElement) => {
      const value = node.innerText ?? node.textContent ?? ''
      return value === '\n' && node.querySelector('br:only-child') ? '' : value.replace(/\r\n?/g, '\n')
    }
    const paragraphs =
      el.childNodes.length === el.childElementCount && !el.querySelector(':scope > :not(p)')
    const blocks = Array.from(el.querySelectorAll<HTMLElement>(paragraphs ? ':scope > p' : draftBlock))
    if (blocks.length && blocks.every((block) => visible(block))) return blocks.map(text).join('\n')
    // Chrome can leave the first line as a bare text node (or <br>),
    // followed by one div per line. innerText counts a blank div twice.
    if (el.querySelector(':scope > div')) {
      const [first, ...rest] = Array.from(el.childNodes)
      if (first instanceof HTMLDivElement) rest.unshift(first)
      else if (!(first instanceof Text || first instanceof HTMLBRElement)) return text(el)
      const lines = first instanceof HTMLDivElement ? [] : [first.textContent ?? '']
      for (const line of rest) {
        if (!(line instanceof HTMLDivElement) || !visible(line)) return text(el)
        lines.push(text(line))
      }
      return lines.join('\n')
    }
    return text(el)
  }

  function optionLabel(o: HTMLOptionElement) {
    return mask(o.label)
  }
  function allowedOption(o: HTMLOptionElement) {
    return !o.disabled && !o.closest('optgroup[disabled],' + hidden)
  }

  // Use the effective submitter destination, including form-level overrides.
  // The signature never includes values entered in this or other fields.
  function destination(url: string, target: string | null) {
    const where = target || document.querySelector('base[target]')?.getAttribute('target') || '_self'
    if (where.toLowerCase() !== '_self') return
    try {
      const dest = new URL(url, document.baseURI)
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
    if (el instanceof HTMLInputElement && el.type === 'checkbox')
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
  function pinRegions() {
    const dialogs = find(document.body, dialogSelector).filter(shown)
    const edits = dialogs.filter(
      (dlg) =>
        dlg.querySelector(editMarker) ||
        (/^(?:edit pin|编辑\s*pin\s*图|編輯\s*pin\s*圖)$/iu.test(controlLabel(dlg)) &&
          !!dlg.querySelector(textControl)),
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
    return { dialogs, edits, view, roots } as const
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
  const controlTarget = x ? actionTarget + ',' + xCandidates : actionTarget
  function xHandle(el: HTMLElement) {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    const handles = new Set<string>()
    const active = el.matches(xActive)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const parent = n.parentElement
      if (!parent || !shown(parent) || parent.closest(excludeLabel)) continue
      if (active && parent.closest(xMenu)) continue
      for (const match of (n.nodeValue ?? '').matchAll(/(?:^|\s)(@\w{1,15})(?=\s|$)/g))
        handles.add(match[1]!)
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
  function description(el: HTMLElement) {
    const file = el instanceof HTMLInputElement && el.type === 'file'
    const account = x ? xChoice(el) : undefined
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
          (el instanceof HTMLButtonElement && el.form && el.type !== 'button') ||
          proxy?.closest('a[href],button') ||
          find(pin.root, pinSwitches[pin.pinField]).filter(
            (node) => shown(node) || pinLabel(node, pin.root),
          ).length !== 1)) ||
      el.matches(':disabled,[aria-readonly="true"]') ||
      (el.closest('a[href]') && !(el instanceof HTMLAnchorElement)) ||
      el.closest('[inert],[aria-disabled="true"]')
    )
      return
    let role: string
    let checked: boolean | undefined
    let caption: string | undefined
    let route: string | undefined
    let method: string | undefined
    if (el instanceof HTMLInputElement) {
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
    } else if (el instanceof HTMLTextAreaElement) {
      if (el.readOnly) return
      role = 'textbox'
    } else if (el instanceof HTMLSelectElement) role = 'select'
    else if (el.matches(editor)) role = 'textbox'
    else if (el instanceof HTMLAnchorElement && el.hasAttribute('href')) {
      route = destination(el.href, el.getAttribute('target'))
      if (!route) return
      role = 'link'
    } else {
      checked = toggleState(el)
      const switchRole = el.matches('[role="switch"],[role="checkbox"]')
      if (switchRole && checked === undefined) return
      role = pin || switchRole ? 'checkbox' : 'button'
    }

    if (
      (el instanceof HTMLButtonElement || el instanceof HTMLInputElement) &&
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
        route = destination(action || location.href, target)
        if (!route) return
      }
    }
    const label = account ?? controlLabel(el, role, caption, pin?.pinField)
    // Only the label is sent to the client. Bind a choice to its original
    // identity so that a replacement with the same text cannot inherit a ref.
    const choices =
      el instanceof HTMLSelectElement ? Array.from(el.options).filter(allowedOption) : undefined
    return {
      role,
      label: clip(mask(label) || pin?.pinField || role, 96),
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
        account,
        pin?.pinField,
        el.getAttribute('name'),
        el.getAttribute('role'),
        label,
        route,
        method,
        checked,
        checked !== undefined && el instanceof HTMLInputElement ? el.value : null,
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
  const safeText = (raw: string, detail = false): PinField => {
    if (raw.length > 4096 || /[\p{Cf}\p{Cs}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(raw))
      return unavailable('redacted')
    const value = raw.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ')
    if (!value || (detail && !value.trim())) return detail ? missing : { status: 'empty' }
    // Withhold the entire field if the normal page filter would mask it.
    if (
      mask(value) !== value.replace(/\s+/gu, ' ').trim() ||
      /(?:password|passcode|token|secret|api.?key|密码|密钥|验证码)\s*[:=：]/iu.test(value)
    )
      return unavailable('redacted')
    return { status: 'value', value }
  }
  const readText = (el: HTMLElement, detail = false): PinField => {
    if (
      /(?:passw(?:or)?d|passcode|(?:^|\W)(?:otp|cvv|cvc)(?:\W|$)|(?:one.time|security|verification).?code|secret|token|api.?key|cc-(?:number|csc)|密码|验证码|密钥)/iu.test(
        [
          el.id,
          el.getAttribute('name'),
          el.getAttribute('aria-label'),
          el.getAttribute('autocomplete'),
          !detail && controlLabel(el),
        ].join(' '),
      )
    )
      return unavailable('redacted')
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      if (el instanceof HTMLInputElement && !['text', 'search'].includes(el.type))
        return unavailable('unsupported')
      if (el.autocomplete && el.autocomplete !== 'off') return unavailable('redacted')
      return safeText(el.value, detail)
    }
    // innerText alone can include transparent descendants. Do not read
    // nested fields, hidden instructions, placeholders or mixed widgets.
    if (el.querySelector('input,textarea,select,' + editor)) return unavailable('unsupported')
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (input.deadline !== undefined && Date.now() > input.deadline) return unavailable('loading')
      if (
        n.nodeValue?.trim() &&
        (!(n.parentElement instanceof HTMLElement) || !visible(n.parentElement))
      )
        return unavailable('not_visible')
    }
    return safeText(el.matches(editor) ? editorText(el) : (el.innerText ?? el.textContent ?? ''), detail)
  }

  // The list and counter are resolved identically for an edit and a
  // subsequent independent receipt. Never treat suggestions as chips.
  function tagEditor(el: HTMLElement, label: string, parts?: string[]) {
    const widget =
      'ytcp-free-text-chip-bar,ytcp-tag-input,[data-tag-input],[data-chip-input],.tag-input,.tags-input,.chip-input'
    const root = el.getRootNode()
    const bar =
      el.parentElement?.closest(widget) ??
      (root instanceof ShadowRoot && root.host.matches(widget) ? root : null)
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
        !(node instanceof HTMLElement) ||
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
        !(scope instanceof Element) ||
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
    const wrapper = scope instanceof Element && scope.matches('label,' + widget)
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
        current.length || (scope instanceof Element && scope.matches(lists))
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
  function readField(el: HTMLElement): FieldReceipt {
    if (!el.isConnected || el.ownerDocument !== document) return unavailable('not_exposed')
    if (closest(el, '[aria-busy="true"]')) return unavailable('loading')
    if (el instanceof HTMLInputElement && el.type === 'file') {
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
      const value = el instanceof HTMLInputElement && el.type === 'radio' ? el.checked : toggleState(el)
      return value === undefined
        ? unavailable('unsupported')
        : { status: 'value', value, disabled: disabledSwitch(el) }
    }
    if (el instanceof HTMLSelectElement) {
      const selected = Array.from(el.selectedOptions)
      if (!selected.length) return { status: 'empty' }
      if (selected.length !== 1 || !allowedOption(selected[0]!)) return unavailable('unsupported')
      return safeText(selected[0]!.label)
    }
    if (el instanceof HTMLInputElement && el.type === 'url')
      return { status: el.value ? 'present' : 'empty' }
    if (!el.matches(textControl)) return unavailable('unsupported')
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
        committed.some((value) => safeText(value).status !== 'value')
      )
        return unavailable('redacted')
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
  function inPinEditor(el: HTMLElement, root: HTMLElement, specific: boolean) {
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
      if (key === 'destination')
        return el instanceof HTMLInputElement && ['text', 'url'].includes(el.type)
          ? { status: el.value ? 'present' : 'empty' }
          : unavailable('unsupported')
      return readText(el)
    }
  }

  // Explicit Pin receipts only. Do not expose field values through ordinary
  // reads, mix editor and detail evidence, or inspect recommendation cards.
  function readPin(currentUrl?: string, parsing = false): PageOutput {
    if (!pinterest || (!currentUrl && !creating)) return { ok: false, code: 'not_pin' }
    const { dialogs, edits, view, roots } = pinRegions()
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
          field = safeText(raw.trim())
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
            return /(?:…|\.{3})$/.test(line) ? unavailable('collapsed') : safeText(line)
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
            const safe = safeText(name)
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
    const media = creating ? pinAsset(root) : undefined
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
      if (!parent || parent.closest('a[href],' + omitEvidence) || !present(parent)) continue
      text += n.nodeValue
    }
    return mask(text)
  }
  function contextOf(target: HTMLElement): Proof {
    const draft = draftOf(target)
    const composer = x && target.matches('input[type="file"]') ? xComposer(target) : undefined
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
  function xComposer(picker: HTMLElement) {
    if (draftOf(picker) || formOf(picker) || dialogOf(picker)) return
    const marker = '[data-testid^="tweetTextarea_"][contenteditable],textarea'
    for (let node = picker.parentElement; node && node !== document.body; node = node.parentElement) {
      if (node.matches('article,aside,nav') || node.querySelector('article')) return
      if (node.matches('[data-testid="tweetComposer"]') || find(node, marker).filter(shown).length === 1)
        return node
    }
    return
  }

  function decodedImage(el?: HTMLElement): el is HTMLImageElement {
    return el instanceof HTMLImageElement && el.complete && el.naturalWidth > 0 && el.naturalHeight > 0
  }

  // Some editors paint the image as a background and keep a transparent
  // <img> as the decoder. Count it only if a visible layer of the same
  // preview actually paints that exact resource.
  function displayedImage(el: HTMLElement) {
    if (shown(el)) return true
    if (!(el instanceof HTMLImageElement) || closest(el, '[hidden],[inert]')) return false
    const parent = el.parentElement
    const src = el.currentSrc || el.src
    if (!parent || !src || !shown(parent)) return false
    return [parent, ...parent.children].some(
      (layer) =>
        layer !== el &&
        layer instanceof HTMLElement &&
        shown(layer) &&
        getComputedStyle(layer).backgroundImage === 'url("' + src + '")',
    )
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

  // An image picker, alt text or an "Uploaded image" button alone is not
  // proof of an upload. Inspect only the draft's own decoded preview.
  function pinAsset(root: HTMLElement) {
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
      if (editors.length === 1) root = editors[0]!
    }
    const here = (selector: string) =>
      findControls(root, selector).filter(
        (el) =>
          dialogOf(el) === dialogOf(root) &&
          inPinEditor(el, root, false) &&
          !closest(el, 'article,[role="menu"],[role="listbox"],' + editor),
      )
    const pickers = here('input[type="file"]')
    const picker = pickers.length === 1 ? pickers[0] : undefined
    const imageLabel =
      /^(?:(?:uploaded|edit) (?:image|photo)|(?:pin |image )?preview|pin image|已上传的?图片|已上傳的?圖片|编辑图片|編輯圖片|图片预览|圖片預覽|预览|預覽)$/iu
    const previewRegion =
      '[data-test-id="pin-draft-image"],[data-test-id="media-preview"],[data-test-id="uploaded-image"],[data-test-id="pin-image-preview"],[data-test-id="pin-draft-media"],[data-test-id="story-pin-media"],[data-test-id="story-pin-image"],[data-test-id="pin-builder-image"]'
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
      if (
        closest(el, previewRegion) ||
        imageLabel.test(el.alt) ||
        imageLabel.test(el.getAttribute('aria-label') ?? '') ||
        (button instanceof HTMLElement && imageLabel.test(controlLabel(button)))
      )
        return true
      // A restored draft may render a plain CDN picture next to the editor
      // and omit the picker and its upload button entirely.
      return !button && !!pinImageId(el) && root !== document.body
    })
    const alerts = here(notices).filter(
      (el) => shown(el) && !closest(el, '[aria-busy="true"],' + omitEvidence),
    )
    const messages = alerts.map(noticeText)
    const completed = messages.filter((s) =>
      /^(?:(?:image )?upload (?:complete|finished)|(?:图片|圖片)?(?:上传完成|上傳完成|上传成功|上傳成功))$/iu.test(
        s,
      ),
    ).length
    const failed =
      !!picker?.matches('[aria-invalid="true"]') ||
      messages.some((s) =>
        /^(?:(?:image )?upload failed|(?:图片|圖片)?(?:上传失败|上傳失敗))$/iu.test(s),
      )
    const visible = images.filter(displayedImage)
    const img = visible.length === 1 ? visible[0] : undefined
    const busy =
      closest(root, '[aria-busy="true"]') ||
      (img && closest(img, '[aria-busy="true"]')) ||
      (picker && closest(picker, '[aria-busy="true"]')) ||
      here('progress,[role="progressbar"]').some(shown)
    const mixedForms = new Set([...pickers, ...visible, ...alerts].map(formOf)).size > 1
    const ambiguous = mixedForms || pickers.length > 1 || visible.length > 1 || (failed && !!completed)
    let asset: NonNullable<PinReceipt['asset']> = { status: 'unknown' }
    if (!busy && !ambiguous) {
      if (failed) asset = { status: 'failed' }
      else if (decodedImage(img)) {
        const id = pinImageId(img)
        asset = {
          status: id && completed === 1 ? 'uploaded' : 'preview',
          width: img.naturalWidth,
          height: img.naturalHeight,
          ...(id ? { id } : {}),
        }
      }
    }
    const saved =
      !!root.getAttribute('data-draft-id') ||
      messages.some((s) => /^(?:draft saved|草稿已保存|已保存草稿|草稿已儲存)[.!。！]?$/iu.test(s))
    const mounting =
      !visible.length &&
      here(previewRegion).some((el) => shown(el) && (closest(el, '[aria-busy="true"]') || saved))
    return {
      root,
      draftKey: draftKeyOf(root),
      asset,
      picker,
      // readyState describes the document, not a lazily restored preview.
      loading:
        asset.status === 'unknown' &&
        !ambiguous &&
        (mounting ||
          !!busy ||
          (img instanceof HTMLImageElement && (!img.complete || (!img.currentSrc && !img.src)))),
      settling: asset.status === 'unknown' && !ambiguous && !images.length && saved,
      singleImage:
        picker instanceof HTMLInputElement &&
        !picker.multiple &&
        picker.accept
          .split(',')
          .every((type) =>
            /^(?:image\/\*|(?:image\/|\.)(?:jpe?g|png|webp|gif|avif|heic))$/i.test(type.trim()),
          ),
      images: images.length,
      completed,
      occupied: !!(images.length || failed || completed || busy || mounting || ambiguous),
    }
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
    if (!id || !/^[\w-]{1,128}$/.test(id) || !crypto.subtle) return pending
    const account = activeOwner()
    if (account === null) return pending
    const href = location.href
    const binding = new TextEncoder().encode(
      JSON.stringify(account ? [view, href, id, account] : [view, href, id]),
    )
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
      JSON.stringify(current.asset) !== JSON.stringify(asset)
    )
      return picker ? { ok: false, code: 'stale' } : pending
    const pinDraft = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('')
    if (picker) {
      isolated.__tabnipPinSelection = { view, account }
      return { ok: true, pinDraft }
    }
    if (pinDraft !== input.pinDraft) return pending
    return asset.status === 'uploaded'
      ? { ok: true, verified: 'uploaded', pinDraft }
      : { ok: false, code: 'upload_failed', pinDraft }
  }

  // A cleared picker no longer exposes a File. Compare the decoded content
  // in the isolated document. Never request the URL, read the screen or send
  // pixels or a file fingerprint to the worker. Inaccessible previews fail closed.
  async function imageIdentity(source: File | HTMLImageElement) {
    let bitmap: ImageBitmap | undefined
    try {
      if (source instanceof File && source.type === 'image/svg+xml') return
      const picture = source instanceof File ? (bitmap = await createImageBitmap(source)) : source
      const w = picture instanceof HTMLImageElement ? picture.naturalWidth : picture.width
      const h = picture instanceof HTMLImageElement ? picture.naturalHeight : picture.height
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

  function imageSignals(scoped: (selector: string) => HTMLElement[], before: boolean) {
    const attachments = '[data-testid="attachments"]'
    const regions = attachments + ',[data-testid="mediaPreview"],[data-testid="tweetPhoto"]'
    const active = (el: HTMLElement) =>
      !closest(el, 'article,[data-testid="UserCell"],[data-testid*="avatar" i],' + omitEvidence) &&
      (before || (displayedImage(el) && !closest(el, '[aria-busy="true"]')))
    const preview = /^(?:preview|(?:image|media|photo) preview|预览|預覽|图片预览|圖片預覽)$/iu
    const controls = scoped('button,[role="button"]').filter(
      (el) => active(el) && (before || !disabledSwitch(el)),
    )
    const buttons = (label: RegExp) => controls.filter((el) => label.test(controlLabel(el)))
    const edits = buttons(
      /^(?:edit(?: image| photo| media)?|编辑(?:图片|照片|媒体)?|編輯(?:圖片|相片|媒體)?)$/iu,
    )
    const removals = buttons(
      /^(?:remove(?: image| photo| media)?|(?:移除|删除|刪除)(?:图片|圖片|照片|相片|媒体|媒體)?)$/iu,
    )
    const images = scoped('img').filter(
      (el) =>
        active(el) &&
        (closest(el, regions + ',[aria-label="Preview" i],[aria-label="预览"],[aria-label="預覽"]') ||
          preview.test(el.getAttribute('alt') ?? '') ||
          preview.test(el.getAttribute('aria-label') ?? '')),
    )
    const img = images.length === 1 ? images[0] : undefined
    const group = img && closest(img, attachments)
    const unique =
      edits.length === 1 &&
      removals.length === 1 &&
      [...edits, ...removals].every((el) => closest(el, attachments) === group)
    return {
      existing: !!(images.length || edits.length || removals.length || buttons(preview).length),
      photo: unique && decodedImage(img) ? img : undefined,
    }
  }

  // Only the original document compares file objects and editor identities.
  // Neither file metadata nor private draft URLs travel back to the worker.
  function uploadSignals(proof: Proof, notice?: string, before = false, image = false) {
    const scoped = (selector: string) =>
      findControls(document.body, selector).filter((el) => sameEditor(el, proof))
    const visibleHere = (el: HTMLElement) => shown(el) && !closest(el, '[aria-busy="true"]')
    const studio = input.origin === 'https://studio.youtube.com'
    const messages = scoped(studio ? notices + ',ytcp-video-upload-progress' : notices)
      .filter((el) => visibleHere(el) && !closest(el, 'article,' + omitEvidence))
      .map(noticeText)
    const links = new Set<string>()
    if (studio) {
      // An existing recommendation moved into the dialog is still old.
      for (const el of findControls(document.body, 'a[href],input[readonly],#video-url')) {
        if (
          !before &&
          (!sameEditor(el, proof) ||
            !visibleHere(el) ||
            !box(el) ||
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
    const videos =
      x || image
        ? scoped('video').filter(
            (el) =>
              before ||
              (visible(
                el,
                hidden + ',iframe,object,embed,article,aside,nav,[aria-busy="true"],' + editor,
              ) &&
                box(el)),
          )
        : []
    const video = videos[0]
    const remove = x
      ? scoped('button,[role="button"]').filter(
          (el) =>
            /^(?:remove (?:media|video)|移除媒体|移除媒體|移除视频|移除影片)$/iu.test(
              controlLabel(el),
            ) &&
            (before ||
              (visibleHere(el) &&
                box(el) &&
                !disabledSwitch(el) &&
                !closest(el, 'article,' + omitEvidence))),
        ).length
      : 0
    return {
      pickers: scoped('input[type="file"]').length,
      pin: draftAsset(),
      picture: image && !(pinterest && creating) ? imageSignals(scoped, before) : undefined,
      account: activeOwner(),
      busy: scoped('[role="progressbar"],progress,[aria-busy="true"]').some(
        (el) => shown(el) && !closest(el, 'article,' + omitEvidence),
      ),
      notice: messages.filter((s) => s === notice).length,
      failed: messages.some((s) =>
        /^(?:(?:(?:image|photo|media) )?upload failed|(?:图片|圖片|媒体|媒體)?(?:上传失败|上傳失敗))[.!。！]?$/iu.test(
          s,
        ),
      ),
      complete: messages.filter((s) =>
        /^(?:(?:(?:image|photo|media) )?upload (?:complete|finished)|(?:图片|圖片|媒体|媒體)?(?:上传完毕|上傳完畢|上传完成|上傳完成|上传成功|上傳成功))[.!。！]?$/iu.test(
          s,
        ),
      ).length,
      ids,
      remove,
      videos: videos.length,
      preview:
        video instanceof HTMLVideoElement &&
        !video.error &&
        video.readyState >= HTMLMediaElement.HAVE_METADATA &&
        [video.duration, video.videoWidth, video.videoHeight].every((n) => Number.isFinite(n) && n > 0),
    }
  }

  function inspectUpload(matched?: {
    img: HTMLImageElement
    src: string
  }): PageOutput | Promise<PageOutput> {
    const proof = isolated.__tabnipUpload
    const pending = { ok: true }
    if (
      !proof ||
      proof.view !== input.view ||
      proof.files.length !== input.uploadCount ||
      proof.href !== location.href ||
      proof.picker.ownerDocument !== document ||
      proof.picker.type !== 'file' ||
      (proof.draft && proof.draft.getAttribute('data-draft-id') !== proof.draftId)
    )
      return pending
    const { picker, files, before } = proof
    // An image composer may consume the picker entirely. A replacement picker
    // cannot inherit this selection, even in a draft with the same name.
    const consumed = !picker.isConnected
    const pinImage = proof.image && pinterest && creating
    if (
      consumed
        ? !input.resumeUpload ||
          !proof.image ||
          (pinImage && (!proof.draftId || proof.draft !== before.pin?.root))
        : !sameEditor(picker, proof)
    )
      return pending
    const live = picker.files
    if (
      !live ||
      (live.length &&
        (live.length !== files.length || files.some((file, i) => file.deref() !== live[i])))
    )
      return pending
    const invalid =
      !consumed &&
      (picker.matches('[aria-invalid="true"]') || (live.length && picker.matches(':invalid')))
    const now = uploadSignals(proof, proof.notice, false, proof.image)
    if (
      now.pickers !== (consumed ? 0 : 1) ||
      before.pickers !== 1 ||
      now.account === null ||
      now.account !== before.account ||
      (invalid && proof.wasInvalid) ||
      closest(picker, '[aria-busy="true"]')
    )
      return pending
    const pin = now.pin
    const scoped =
      proof.dialog || proof.draft || proof.form || proof.composer || (pin && pin.root !== document.body)
    if ((!live.length || consumed) && !scoped) return pending
    if (invalid && !pinImage) return { ok: false, code: 'upload_failed' }
    if (now.busy || (now.failed && (now.complete || now.notice))) return pending
    // Standard form/dialog editors can expose the same preview evidence as
    // X. An image's exact pixels and its controls must belong to this editor.
    if (proof.image && !pinImage && (x || now.picture?.existing || before.picture?.existing)) {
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
      const src = img.currentSrc || img.src
      if (!src) return pending
      if (!matched) {
        return proof.originalImage.then(async (original) => {
          const preview =
            original && original.w === img.naturalWidth && original.h === img.naturalHeight
              ? await imageIdentity(img)
              : undefined
          if (
            (recheckOwnership && (await checkAccess()) !== true) ||
            isolated.__tabnipUpload !== proof ||
            (input.deadline !== undefined && Date.now() > input.deadline)
          )
            return pending
          if (!original || original.digest !== preview?.digest) {
            if (now.complete) proof.mismatchedCompletion = true
            return pending
          }
          // Decoding and hashing yield. Revalidate the file, controls, account,
          // preview and editor after the last await, including any late error.
          components.clear()
          return inspectUpload({ img, src })
        })
      }
      if (matched.img !== img || matched.src !== src) return pending
      if (now.failed) return { ok: false, code: 'upload_failed' }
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
      if (invalid || pin.asset.status === 'failed')
        return before.pin.asset.status === 'failed' ? pending : { ok: false, code: 'upload_failed' }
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
          return pending
        const previous = before.pin.asset
        if (
          before.pin.images &&
          (before.pin.images !== 1 ||
            !('id' in previous) ||
            !previous.id ||
            previous.id === pin.asset.id)
        )
          return pending
        return { ok: true, verified: 'uploaded' }
      }
    }
    if (now.failed) return before.failed ? pending : { ok: false, code: 'upload_failed' }
    if (input.resumeUpload && proof.video && (x || input.origin === 'https://studio.youtube.com')) {
      // Even a requested notice cannot identify the current video by itself.
      if (!scoped) return pending
      if (x) {
        if (!before.remove && !before.videos && now.remove === 1 && now.videos === 1 && now.preview)
          return { ok: true, verified: 'attached' }
      } else if (
        !before.complete &&
        now.complete === 1 &&
        now.ids.size === 1 &&
        !before.ids.has([...now.ids][0]!)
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
  const studioDialogs =
    dialogSelector + ',ytcp-video-share-dialog,ytcp-video-published-dialog,tp-yt-paper-dialog'
  type StudioState = 'draft' | 'covered' | 'unknown' | 'public' | 'failed'
  const publishFailure = /^(?:publish failed|publishing failed|发布失败|發布失敗|發佈失敗)$/iu
  const publishNotice =
    /^(?:(?:已)?(?:发布于|發佈於|發布於)\s*\d{4}年\s*\d{1,2}月\s*\d{1,2}日|published (?:on )?[a-z]+ \d{1,2}, \d{4}|video published|视频已发布|影片已發佈|影片已發布)$/iu
  function studioListRefresh(state: StudioState | undefined, modal: ReturnType<typeof studioModal>) {
    const proof = isolated.__tabnipStudio
    if (
      !proof ||
      proof.view !== input.view ||
      proof.href !== location.href ||
      (state && state !== 'draft' && state !== 'covered') ||
      location.origin !== 'https://studio.youtube.com' ||
      !/^\/channel\/[\w-]+\/videos(?:\/(?:upload|shorts?|live))?\/?$/.test(location.pathname) ||
      location.hash ||
      [...new URLSearchParams(location.search).keys()].some((key) => key !== 'filter' && key !== 'sort')
    )
      return
    if (
      modal &&
      (!modal.published ||
        modal.failed ||
        modal.blocked ||
        (modal.ids.size && (modal.ids.size !== 1 || !modal.ids.has(proof.id))))
    )
      return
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

  function studioModal() {
    // Ignore a wrapper around the actual modal, but never skip a second one.
    const dialogs = findControls(document.body, studioDialogs).filter(shown)
    const modal = dialogs.filter((el) => !findControls(el, studioDialogs).some(shown))
    const dialog = modal[0]
    if (!dialog) return
    const ids = studioIds(dialog)
    let blocked = modal.length > 1 || !!closest(dialog, 'form,[role="form"],[aria-busy="true"]')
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
        return { ids, published, failed, blocked: true }
      if (!shown(el) || closest(el, 'aside,nav,article,' + editor)) continue
      for (const id of studioIds(el)) ids.add(id)
      if (el instanceof HTMLAnchorElement) {
        inspectLink(el.href)
        const id = el.origin === input.origin && studioEditId(el.pathname)
        if (id) ids.add(id)
      }
      if (el instanceof HTMLInputElement && el.readOnly) inspectLink(el.value)
      if (
        el.matches('button,[role="button"],[role="alert"]') &&
        /^(?:publish|save|submit|discard|发布|發布|發佈|保存|提交|放弃|放棄)$/iu.test(controlLabel(el))
      )
        blocked = true
      if (closest(el, 'button,a,input,[role="button"],#video-title')) continue
      // The date can be a direct text node next to Close or a share link.
      const text = [...el.childNodes]
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.nodeValue)
        .join('')
        .trim()
        .replace(/\s+/gu, ' ')
      if (publishFailure.test(text)) failed = true
      if (publishNotice.test(text) || (el.children.length && publishNotice.test(noticeText(el))))
        published = true
    }
    return { ids, published, failed, blocked }
  }

  // Only the persisted visibility column in the content list is evidence.
  // A radio button, a toast or even a watch URL can exist while still a draft.
  function studioStatus(target?: HTMLElement): PageOutput {
    const rows = 'ytcp-video-row,[role="row"],tr'
    const visibility = '.tablecell-visibility,#visibility,#visibility-text,[data-video-visibility]'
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
    const modal = studioModal()
    // A conflicting post-publish message must not authorize either a new
    // publish attempt or a close, even when its underlying list is visible.
    if (modal) {
      for (const [id, state] of states) {
        if (
          (state === 'public' && modal.failed) ||
          (state === 'failed' && modal.published) ||
          (proof?.id === id &&
            (modal.published || modal.failed) &&
            (modal.blocked || modal.ids.size > 1 || (modal.ids.size && !modal.ids.has(id))))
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
      ...(studioFailed.length ? { studioFailed } : {}),
      ...(studioRefresh ? { studioRefresh } : {}),
    }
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
    delete isolated.__tabnipView
    location.replace(location.href)
    return { ok: true }
  }

  // Treat a switch of account just like a switch of draft. Keep handles in
  // the isolated document, never in the task or a verification reply.
  function activeOwner() {
    const accounts = findControls(
      document.body,
      (x ? xActive + ',' : '') + '[data-active-account],[data-current-account]',
    ).filter((el) => shown(el) && !closest(el, xMenu + ',article,aside [role="option"],' + editor))
    if (!accounts.length) return
    if (accounts.length !== 1) return null
    const el = accounts[0]!
    return (
      (x
        ? xHandle(el)
        : el.getAttribute('data-active-account') ||
          el.getAttribute('data-current-account') ||
          el.textContent.trim()) || null
    )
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
      if (active) return mask(el.innerText ?? el.textContent ?? '') === needle
      return noticeText(el) === needle
    }
    const matches = markers.filter(exact)
    if (before) {
      if (matches.length) return { ok: false, code: 'stale' }
      if (!target) return
      if (active && x) {
        const choice = xChoice(target)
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
    const only = matches[0]
    if (!only || matches.length !== 1 || (active && markers.length !== 1)) return pending
    if (active) return { ok: true, verified: 'account' }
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

  if (input.mode === 'read' || input.mode === 'check') {
    if (input.mode === 'check' && input.uploadCount !== undefined && !input.inspect) {
      if (input.pinDraft && !isolated.__tabnipUpload && input.resumeUpload)
        return pinSelection(input.view)
      const proof = isolated.__tabnipUpload
      const finish = (result: PageOutput) => {
        if (proof && isolated.__tabnipUpload === proof) {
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
        !sameDialog(entry)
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
        return status
      }
      if (input.submission && input.draftScope) return reserveDraft(entry, input.draftScope)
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
    if (input.detail === 'field') {
      const cache = isolated.__tabnipView
      const entry = cache?.entries.get(input.ref ?? '')
      if (
        !cache ||
        cache.view !== input.view ||
        cache.href !== location.href ||
        !entry ||
        !sameDialog(entry)
      )
        return { ok: false, code: 'stale' }
      const el = entry.element
      if (!el.isConnected || el.ownerDocument !== document) return { ok: false, code: 'stale' }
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
      return result
    }
    if (links) {
      if (!x && !youtube && !pinterest && !local) return { ok: false, code: 'no_public_link' }
      collect(location.href)
      currentUrl = urls.values().next().value
    }
    const walk = (root: Node) =>
      document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | (links ? NodeFilter.SHOW_TEXT : 0))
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
    // Match only sanitized content, before pagination and output clipping.
    // An action always uses its own exact label, never a search substring.
    const filter = checking || input.forAction ? undefined : input.filter?.toLowerCase()
    const textLimit = input.textLimit ?? 8000
    // A compact excerpt is cut from the sanitized text, never the raw node.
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
    // Walk open component trees within the same document. Editors contribute
    // one textbox, never the text nodes containing an existing draft.
    const walker = (root: Node) =>
      document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          if (node.parentElement?.matches('textarea,' + editor)) return NodeFilter.FILTER_REJECT
          if (node instanceof Element) {
            if (skipped.has(node.localName)) return NodeFilter.FILTER_REJECT
            if (node.hasAttributes() && node.matches(hidden) && !node.matches('input[type=file]')) {
              // Upload pickers are frequently nested in a hidden container.
              return node.querySelector('input[type=file]')
                ? NodeFilter.FILTER_SKIP
                : NodeFilter.FILTER_REJECT
            }
          }
          return NodeFilter.FILTER_ACCEPT
        },
      })
    const trees = [walker(document.body)]
    while (trees.length) {
      const node = trees[trees.length - 1]!.nextNode()
      if (!node) {
        trees.pop()
        continue
      }
      if (
        node instanceof HTMLElement &&
        node.shadowRoot &&
        !node.matches(editor) &&
        !node.closest(hidden)
      )
        trees.push(walker(node.shadowRoot))
      if (input.deadline !== undefined && Date.now() > input.deadline) {
        incompleteControls = true
        truncated = true
        break
      }
      const image = node instanceof HTMLImageElement && node.alt && !node.matches(actionTarget)
      if (node.nodeType === Node.TEXT_NODE || image) {
        // The pre-action lookup must check the same text as later probes,
        // including nodes beyond the ordinary snapshot's character limit.
        if ((checking && expectedControl) || (length >= textLimit && !expectedText)) continue
        const parent = image ? node : node.parentElement
        if (!(parent instanceof HTMLElement)) continue
        const sample =
          input.mode === 'read' &&
          lines.length < 16 &&
          node === parent.firstChild &&
          parent.matches('h1,h2,h3,p,li,td,th')
        if (input.controlsOnly && !sample && (observed || input.forAction)) continue
        const value = image ? node.alt : (node.nodeValue ?? '')
        // A single long paragraph may contain the receipt. Mask the full
        // node before looking for it or cutting an excerpt. Never expose
        // a partial address, token or password at a clipping boundary.
        const text = value.trim()
        if (!text) continue
        const candidate = expectedText && (checking || length >= textLimit) ? mask(text) : undefined
        if (candidate !== undefined && !candidate.includes(expectedText!)) continue
        const visibleBox = input.viewport ? box(parent) : undefined
        if (input.viewport && !visibleBox && (!checking || candidate === undefined)) continue
        if (!visible(parent) || parent.closest('input,textarea,select,option,' + editor)) continue
        if (input.controlsOnly) observed = true
        else {
          const masked = candidate ?? mask(text)
          if (input.viewport && !visibleBox) {
            // Only the driver can tell if a different document committed.
            // Never include offscreen content in a viewport snapshot.
            outsideViewport = true
            continue
          }
          if (!checking && expectedText && masked.includes(expectedText))
            return { ok: false, code: 'stale' }
          if (!masked) continue
          observed = true
          if (checking && expectedText) {
            // This evidence is internal. Returning just the match also works
            // when it occurs beyond the ordinary per-node or total text cap.
            chunks.push(expectedText)
            break
          }
          const snippet = excerpt(masked)
          if (snippet) {
            const clean = clip(snippet, Math.min(1024, textLimit - length))
            if (clean.length < snippet.length || snippet !== masked) {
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
        (input.textOnly && observed) ||
        !(node instanceof HTMLElement) ||
        !node.matches(controlTarget)
      )
        continue
      let bounds = box(node)
      if (
        input.viewport &&
        !bounds &&
        !(
          node instanceof HTMLInputElement &&
          (node.type === 'file' || (pinterest && node.type === 'checkbox'))
        )
      )
        continue
      const info = description(node)
      if (!info) continue
      if (info.proxy) bounds = box(info.proxy)
      if (input.viewport && !bounds && info.role !== 'file') continue
      observed = true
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
      if (node instanceof HTMLAnchorElement && info.role === 'link') links[ref] = node.href
      if (checking) {
        // The worker validates link destinations and uniqueness. No live
        // references, option lists or checked states are needed by a probe.
        controls.push({ ref, role: info.role, label: info.label })
        continue
      }
      const { signature } = info
      const entry: Entry = {
        element: node,
        signature,
        proxy: info.proxy,
        dialog: dialogOf(node),
      }
      if (!input.inspect && ['file', 'button', 'link'].includes(info.role)) {
        account ??= { value: activeOwner() }
        entry.account = account.value
      }
      if (
        input.origin === 'https://studio.youtube.com' &&
        (info.role === 'button' || info.role === 'link')
      )
        entry.studioVideoId = studioDraft(node)
      if (info.role === 'file' && node instanceof HTMLInputElement) {
        const context = contextOf(node)
        const draft = pinterest && creating ? closest(node, draftForm) : null
        const draftKey = draft && draftKeyOf(draft)
        entry.isCurrent = (checkAccount = true) => {
          if (checkAccount) {
            components.clear()
            if (entry.account === null || entry.account !== activeOwner()) return false
          }
          return (
            node.ownerDocument === document &&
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
          const image = files.length === 1 && files[0]!.type.startsWith('image/') && files[0]!.size > 0
          const before = uploadSignals(context, notice, true, image)
          if (before.pin?.singleImage && before.pin.occupied && before.pin.asset.status === 'unknown')
            return
          // Clearing files asynchronously does not undo the selection.
          // Scope this guard to the original draft, including anonymous
          // editors whose DOM nodes are recycled for another draft.
          const protectedSelection =
            pinterest && creating && prior?.image
              ? before.pin &&
                prior.before.pin &&
                before.pin.root === prior.before.pin.root &&
                before.pin.draftKey === prior.before.pin.draftKey &&
                prior.href === location.href &&
                (prior.recovered ||
                  (!node.matches('[aria-invalid="true"]') && before.pin.asset.status !== 'failed'))
              : prior?.href === location.href &&
                (prior.recovered || prior.image || (prior.picker === node && !!node.files?.length))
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
          const proof: UploadProof = {
            ...context,
            picker: node,
            files: files.map((file) => new WeakRef(file)),
            keys,
            video: files.length === 1 && files[0]!.type.startsWith('video/') && files[0]!.size > 0,
            image,
            wasInvalid: node.matches('[aria-invalid="true"]') || node.validity.customError,
            notice,
            before,
          }
          return () => {
            isolated.__tabnipUpload = proof
            if (before.picture) proof.originalImage = imageIdentity(files[0]!)
            // A later choice (including a manual one during a handoff)
            // invalidates the association even if the site clears it again.
            const invalidate = () => {
              node.removeEventListener('input', invalidate)
              node.removeEventListener('change', invalidate)
              if (isolated.__tabnipUpload === proof) delete isolated.__tabnipUpload
            }
            node.addEventListener('input', invalidate)
            node.addEventListener('change', invalidate)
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
        ...(input.refs && entry.dialog ? { inDialog: true as const } : {}),
        options: info.options,
        box: bounds,
      })
    }
    if (input.mode === 'read' && !input.inspect) {
      delete isolated.__tabnipPointer
      isolated.__tabnipView = { view: input.view, href: location.href, entries }
    }
    return {
      ok: true,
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
  // Invalidate before any event can run. A page re-render cannot redirect an old ref.
  delete isolated.__tabnipView
  delete isolated.__tabnipPointer
  const lastClick = isolated.__tabnipDomClick
  delete isolated.__tabnipDomClick
  if (input.mode === 'open') return { ok: true }
  if (input.mode === 'scroll') {
    // Probe the visible reading area, never enumerate the DOM or store a
    // frame handle. Only the scroll branch touches same-origin frame geometry.
    // Text, controls, references and other actions stay in the top document.
    const candidates = new Map<Element, number>()
    const inspected = new Map<Element, boolean>()
    let inaccessible = false
    function pane(doc: Document, x: number, y: number, depth: number): Element | undefined {
      const win = doc.defaultView
      if (!win) return
      const hit = doc.elementFromPoint(x, y)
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
  if (!found || !sameDialog(found)) return { ok: false, code: 'stale' }
  const el = found.element
  const current = description(el)
  if (!current || current.signature !== found.signature || current.proxy !== found.proxy)
    return { ok: false, code: 'stale' }
  if (current.role === 'file') return { ok: false, code: 'blocked' }
  if (input.mode === 'click' && alreadySubmitted(el, current.signature))
    return { ok: false, code: 'duplicate' }
  let target: Box | undefined
  // Both focus (including the previous field's blur) and beforeinput can run
  // application code synchronously. Never reuse geometry across those events.
  const validate = (afterFocus: boolean): 'stale' | 'blocked' | undefined => {
    const live = description(el)
    if (
      cache.href !== location.href ||
      el.ownerDocument !== document ||
      live?.signature !== found.signature ||
      live.proxy !== found.proxy ||
      !sameDialog(found) ||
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
      return 'blocked'
    target = box(found.proxy ?? el)
    if (!target || !hitTest(el, target, found.proxy)) return 'blocked'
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
        (el instanceof HTMLButtonElement || el instanceof HTMLInputElement) &&
        el.form &&
        (el.type === 'submit' || el.type === 'image')
      )
    if (input.forcePointer && !ordinary) return { ok: false, code: 'blocked' }
    const complex =
      current.role === 'button' &&
      (el.matches('[role="treeitem"],[aria-haspopup="menu"],[aria-haspopup="true"]') ||
        (el.matches('[role="menuitem"]') && el.childElementCount > 0) ||
        (el.matches('button,[role="button"]') && el.querySelector('svg') && !labelText(el).trim()))
    let fallback = Boolean(
      ordinary &&
      !input.forcePointer &&
      input.retryView &&
      lastClick &&
      lastClick.view === input.retryView &&
      lastClick.href === cache.href &&
      lastClick.element.deref() === el &&
      lastClick.signature === found.signature &&
      (lastClick.dialog ? lastClick.dialog.deref() === found.dialog : !found.dialog),
    )
    if (
      !pending &&
      input.mode === 'click' &&
      !input.forcePointer &&
      !fallback &&
      !(ordinary && complex)
    ) {
      const problem = focus()
      if (!problem) {
        if (ordinary)
          isolated.__tabnipDomClick = {
            view: input.view,
            href: cache.href,
            element: new WeakRef(el),
            signature: found.signature,
            ...(found.dialog ? { dialog: new WeakRef(found.dialog) } : {}),
          }
        if (studioSubmission && input.studioVideoId)
          isolated.__tabnipStudio = { view: input.view, href: location.href, id: input.studioVideoId }
        el.click()
        return { ok: true, target, inputMode: 'dom' }
      }
      // Once focus can have run page code, do not second-guess its decision.
      if (!ordinary || startedFocus || problem !== 'blocked')
        return { ok: false, code: problem, inputMode: 'dom' }
      fallback = true
    }
    if (pending && input.mode === 'click' && !ordinary) return { ok: false, code: 'stale' }
    // Real tree items may delegate only to a child with no href. Hit the
    // named leaf, never an expand arrow or a different child in its subtree.
    let anchor = el
    if (el.matches('[role="treeitem"],[role="menuitem"]')) {
      const leaf = el.querySelector('a:not([href])')
      if (
        leaf instanceof HTMLElement &&
        leaf.closest('[role="treeitem"],[role="menuitem"]') === el &&
        mask(labelText(leaf)) === current.label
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
    return pending
      ? { ok: true, target: bounds, point }
      : { ok: true, pointer: true, ...(fallback ? { fallback: true } : {}) }
  }
  const confirmChoice = (matches: () => boolean): PageOutput | Promise<PageOutput> => {
    const verify = (): PageOutput =>
      cache.href === location.href &&
      sameDialog(found) &&
      el.ownerDocument === document &&
      el.isConnected &&
      !el.matches('[aria-invalid="true"]') &&
      !el.closest('[aria-busy="true"]') &&
      description(el)?.label === current.label &&
      matches()
        ? { ok: true, target }
        : { ok: false, code: 'unknown' }
    if (!recheckOwnership) return verify()
    return new Promise<void>((resolve) => setTimeout(resolve, 0))
      .then(checkAccess)
      .then((allowed): PageOutput => (allowed === true ? verify() : { ok: false, code: 'scope' }))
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
    const field = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
    const tooLong = (text: string) => field && el.maxLength >= 0 && text.length > el.maxLength
    const pending = () => (field ? el.value : editorText(el))
    type EditFailure = 'blocked' | 'stale' | 'unconfirmed' | undefined
    const afterRender = () => new Promise<void>((resolve) => setTimeout(resolve, 0)).then(checkAccess)
    const draft = !field && (el.matches('.public-DraftEditor-content') || el.querySelector(draftBlock))
    const editContent = (text: string): EditFailure => {
      const selection = document.getSelection()
      const standalone = () =>
        el.isContentEditable !== false &&
        !el.parentElement?.isContentEditable &&
        !el.querySelector('input,select,textarea,button,[contenteditable]')
      if (!selection || !standalone()) return 'blocked'
      const old = editorText(el)
      const range = document.createRange()
      range.selectNodeContents(el)
      // Draft maps the selection to offset keys on the individual text leaves.
      if (draft) {
        // An empty edge block has only a <br>. Draft represents its
        // selection as offset zero in the parent span.
        const leaves = el.querySelectorAll('[data-text="true"],br')
        const first = leaves[0]
        const last = leaves[leaves.length - 1]
        if (first?.firstChild instanceof Text) range.setStart(first.firstChild, 0)
        else if (first?.localName === 'br') range.setStartBefore(first)
        if (last?.lastChild instanceof Text) range.setEnd(last.lastChild, last.lastChild.length)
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
        document.dispatchEvent(new Event('selectionchange'))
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
        return 'blocked'
      const problem = checkSelection()
      if (problem) return problem
      // Even a false command result may have dispatched input. Never issue a
      // second edit or overwrite the editor's children after a native attempt.
      if (typeof document.execCommand === 'function') {
        let edited = false
        const mark = (e: Event) => {
          if (e.target === el) edited = true
        }
        el.addEventListener('input', mark, true)
        try {
          document.execCommand('insertText', false, text)
          return edited ? undefined : 'unconfirmed'
        } catch {
          return 'blocked'
        } finally {
          el.removeEventListener('input', mark, true)
        }
      }
      // Plain editing hosts without a native command can use a scoped Range.
      if (draft) return 'blocked'
      range.deleteContents()
      range.insertNode(document.createTextNode(text))
      el.dispatchEvent(new InputEvent('input', edit))
      return
    }
    const insert = (text: string, data = text): EditFailure => {
      if (!field) return editContent(text.replace(/\r\n?/g, '\n'))
      const edit = { bubbles: true, composed: true, inputType: 'insertText', data }
      if (!el.dispatchEvent(new InputEvent('beforeinput', { ...edit, cancelable: true })))
        return 'blocked'
      const changed = validate(true)
      if (changed) return changed
      // Never fall back after an event, even if the widget consumed the value.
      if (tags && el instanceof HTMLInputElement && typeof document.execCommand === 'function') {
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
          if (document.execCommand('insertText', false, data) || handled || el.value !== old) return
        } catch {
          return 'blocked'
        } finally {
          el.removeEventListener('beforeinput', mark, true)
          el.removeEventListener('input', mark, true)
        }
        if (validate(true)) return 'stale'
      }
      const proto =
        el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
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
        (el instanceof HTMLInputElement &&
          (!['text', 'search'].includes(el.type) ||
            /password|one-time-code|cc-/iu.test(el.autocomplete))) ||
        parts.some(
          (s) =>
            tooLong(s) ||
            mask(s) !== s ||
            /(?:token|secret|api.?key|passw(?:or)?d|密码|密钥|验证码)\s*[:=：]/iu.test(s),
        )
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
    const problem = focus()
    if (problem) return { ok: false, code: problem }
    const apply = (): PageOutput | Promise<PageOutput> => {
      const changed = insert(value)
      if (changed) return { ok: false, code: changed }
      if (!field) {
        const problem = validate(true)
        if (problem) return { ok: false, code: problem }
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
      if (!recheckOwnership) return confirm()
      const access = afterRender()
      return access.then((allowed): PageOutput =>
        allowed === true ? confirm() : { ok: false, code: 'scope' },
      )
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
    if (current.pinField || !(el instanceof HTMLInputElement)) {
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
      if (!recheckOwnership) return confirm()
      return new Promise<void>((resolve) => setTimeout(resolve, 0))
        .then(checkAccess)
        .then((allowed): PageOutput => (allowed === true ? confirm() : { ok: false, code: 'scope' }))
    }
    return confirmChoice(
      () => el.isConnected && el.type === current.role && !el.indeterminate && el.checked === desired,
    )
  } else if (input.mode === 'select' && el instanceof HTMLSelectElement) {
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
