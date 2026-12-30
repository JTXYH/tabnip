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
  mode: 'read' | 'check' | 'receipt' | 'upload' | Action
  detail?: 'links' | 'media' | 'pin' | 'field'
  timing?: boolean
  inspect?: boolean
  upload?: UploadChunk
  uploadCount?: number
  resumeUpload?: boolean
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
    | 'duplicate_file'
    | 'upload_failed'
    | 'no_media'
    | 'media_unavailable'
  urls?: string[]
  field?: FieldReceipt
  verified?: 'account' | 'submitted' | 'saved' | 'uploaded' | 'attached'
  currentUrl?: string
  pin?: PinReceipt
  expanded?: boolean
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
  const checkAccess = () => chrome.runtime.sendMessage({ op: 'task-access', fillId: input.fillId })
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
    signature: string
    proxy?: HTMLLabelElement
    dialog?: Element | null
    isCurrent?: () => boolean
    prepareUpload?: PrepareUpload
  }
  type Proof = {
    view: string
    href: string
    form: Element | null
    dialog: Element | null
    draft: Element | null
    draftId: string | null
    priorLinks?: Set<string>
  }
  type UploadProof = Proof & {
    picker: HTMLInputElement
    files: WeakRef<File>[]
    keys: Set<string>
    recovered?: true
    video: boolean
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
    __tabnipUpload?: UploadProof
    __tabnipDraft?: { probe: string; href: string; draft?: string }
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

  const pinterest = /^https:\/\/(?:www\.)?pinterest\.com$/.test(input.origin)
  const textControl = 'input,textarea,' + editor
  const pinPath = /^\/pin\/[1-9]\d{0,19}\/?$/
  const creating = /^\/(?:pin-creation-tool|pin-builder)\/?$/.test(location.pathname)
  const editMarker =
    '#TitleField,[data-test-id="story-pin-description"],[data-test-id="save-pin-button"]'
  const draftForm = '[data-test-id="pin-draft"],[data-test-id="pin-creation-form"]'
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
    const roots = creating
      ? find(edits[0] ?? document.body, draftForm)
          .filter(shown)
          .filter((draft) => !find(draft, draftForm).some(shown))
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
  function description(el: HTMLElement) {
    const file = el instanceof HTMLInputElement && el.type === 'file'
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
    const label = controlLabel(el, role, caption, pin?.pinField)
    // Only the label is sent to the client. Bind a choice to its original
    // identity so that a replacement with the same text cannot inherit a ref.
    const choices =
      el instanceof HTMLSelectElement ? Array.from(el.options).filter(allowedOption) : undefined
    return {
      role,
      label: clip(mask(label) || pin?.pinField || role, 96),
      submitter:
        method?.toLowerCase() === 'post' ||
        /^(?:submit|publish|post|send)$/iu.test(el.getAttribute('data-action') ?? ''),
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
      const name = el.getAttribute('name') ?? ''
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
      const candidates = find(root, selector)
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
    if (creating && input.inspect && input.view) {
      const draft = root.getAttribute('data-draft-id') ?? root.id
      const prior = isolated.__tabnipDraft
      if (
        prior?.probe === input.view &&
        (prior.href !== location.href || (prior.draft && prior.draft !== draft))
      )
        return { ok: false, code: 'pin_changed' }
      isolated.__tabnipDraft = { probe: input.view, href: location.href, draft }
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
      aiDisclosure: observe(pinSwitches.aiDisclosure, toggle, missing, switchVisible),
      syntheticPerformer: observe(pinSwitches.syntheticPerformer, toggle, missing, switchVisible),
    }
    const expanded = find(root, '[aria-expanded="true"]').some(
      (el) =>
        shown(el) &&
        (el.matches('[data-test-id="story-pin-show-more-options-dropdown"]') ||
          /^(?:more options|show more options|更多选项|更多選項)$/iu.test(controlLabel(el))),
    )
    return { ok: true, ...(currentUrl ? { currentUrl } : {}), pin, ...(expanded ? { expanded } : {}) }
  }

  const urls = new Set<string>()
  const media: MediaInfo[] = []
  let sawPlayer = false
  const x = /^https:\/\/(?:www\.)?(?:x|twitter)\.com$/.test(input.origin)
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
    // An adjacent link is independent of the message. Ignore hidden text,
    // user input and suggestions when checking an exact notice.
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    let text = ''
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const parent = n.parentElement
      if (!parent || parent.closest('a[href],' + omitEvidence) || !shown(parent)) continue
      text += n.nodeValue
    }
    return mask(text)
  }
  function contextOf(target: HTMLElement): Proof {
    const draft = draftOf(target)
    return {
      view: input.view,
      href: location.href,
      form: formOf(target),
      dialog: dialogOf(target),
      draft,
      draftId: draft?.getAttribute('data-draft-id') ?? null,
    }
  }
  const sameEditor = (el: HTMLElement, proof: Proof) =>
    formOf(el) === proof.form && dialogOf(el) === proof.dialog && draftOf(el) === proof.draft

  // Only the original document compares file objects and editor identities.
  // Neither file metadata nor private draft URLs travel back to the worker.
  function uploadSignals(proof: Proof, notice?: string, before = false) {
    const scoped = (selector: string) =>
      findControls(document.body, selector).filter((el) => sameEditor(el, proof))
    const visibleHere = (el: HTMLElement) => shown(el) && !closest(el, '[aria-busy="true"]')
    const studio = input.origin === 'https://studio.youtube.com'
    const messages = scoped(studio ? notices + ',ytcp-video-upload-progress' : notices)
      .filter((el) => visibleHere(el) && !closest(el, omitEvidence))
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
    const videos = x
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
      notice: messages.filter((s) => s === notice).length,
      failed: messages.some((s) => /^(?:upload failed|上传失败|上傳失敗)$/iu.test(s)),
      complete: messages.filter((s) =>
        /^(?:upload complete|upload finished|上传完毕|上傳完畢|上传完成|上傳完成)$/iu.test(s),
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

  function inspectUpload(): PageOutput {
    const proof = isolated.__tabnipUpload
    const pending = { ok: true }
    if (
      !proof ||
      proof.view !== input.view ||
      proof.files.length !== input.uploadCount ||
      proof.href !== location.href ||
      !proof.picker.isConnected ||
      proof.picker.ownerDocument !== document ||
      proof.picker.type !== 'file' ||
      !sameEditor(proof.picker, proof) ||
      (proof.draft && proof.draft.getAttribute('data-draft-id') !== proof.draftId)
    )
      return pending
    const { picker, files, before } = proof
    const live = picker.files
    if (
      !live ||
      (live.length &&
        (live.length !== files.length || files.some((file, i) => file.deref() !== live[i])))
    )
      return pending
    if (picker.matches('[aria-invalid="true"]') || (live.length && picker.matches(':invalid')))
      return { ok: false, code: 'upload_failed' }
    const now = uploadSignals(proof, proof.notice)
    if (now.pickers !== 1 || before.pickers !== 1 || closest(picker, '[aria-busy="true"]'))
      return pending
    const scoped = proof.dialog || proof.draft || proof.form
    if (!live.length && !scoped) return pending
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
    if (proof.notice && !before.notice && now.notice === 1) return { ok: true, verified: 'uploaded' }
    return pending
  }

  function inspectEvidence(before: boolean, target?: HTMLElement): PageOutput | undefined {
    const condition = input.expected
    if (!condition || typeof condition !== 'object' || 'control' in condition) return
    const active = 'account' in condition
    const needle = active
      ? condition.account
      : 'saved' in condition
        ? condition.saved
        : 'submitted' in condition
          ? condition.submitted
          : condition.uploaded
    const selector = active
      ? '[data-active-account],[data-current-account],[data-account][aria-current="true"]'
      : notices
    const markers = findControls(document.body, selector).filter(
      (el) => shown(el) && !closest(el, omitEvidence) && !(active && dialogOf(el)),
    )
    const exact = (el: HTMLElement) => {
      if (el.closest('[aria-busy="true"]') && !before) return false
      if (active) return mask(el.innerText ?? el.textContent ?? '') === needle
      return noticeText(el) === needle
    }
    const matches = markers.filter(exact)
    if (before) {
      if (matches.length) return { ok: false, code: 'stale' }
      if (!target) return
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
      const proof = contextOf(target)
      if ('submitted' in condition) {
        // An existing recommendation can later move inside a toast. Never
        // accept that link as evidence that a new post was created.
        collect(location.href)
        for (const link of document.links) {
          if (input.deadline !== undefined && Date.now() > input.deadline)
            return { ok: false, code: 'stale' }
          collect(link.href)
        }
        proof.priorLinks = urls
      }
      isolated.__tabnipProof = proof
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
    if ('uploaded' in condition) return pending
    // A page-level toast may outlive the submitting modal. A receipt
    // explicitly owned by another form, draft or dialog is never ours.
    const receiptDraft = draftOf(only)
    if (
      (formOf(only) && formOf(only) !== proof.form) ||
      (dialogOf(only) && dialogOf(only) !== proof.dialog) ||
      (receiptDraft &&
        (receiptDraft !== proof.draft || receiptDraft.getAttribute('data-draft-id') !== proof.draftId))
    )
      return pending
    const links = find(only, 'a[href]').filter(shown)
    if (links.length !== 1 || !(links[0] instanceof HTMLAnchorElement)) return pending
    const link = links[0]
    const raw = link.getAttribute('href')
    if (raw && (raw === link.href || input.origin + raw === link.href)) collect(link.href)
    const url = urls.values().next().value
    return urls.size === 1 && url && proof.priorLinks && !proof.priorLinks.has(url)
      ? { ok: true, verified: 'submitted', urls: [url] }
      : pending
  }

  if (input.mode === 'read' || input.mode === 'check') {
    if (input.mode === 'check' && input.uploadCount !== undefined) {
      const result = inspectUpload()
      if (input.resumeUpload && result.verified && isolated.__tabnipUpload)
        isolated.__tabnipUpload.recovered = true
      return result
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
      return inspectEvidence(true, entry.element) ?? { ok: true }
    }
    const proof = inspectEvidence(input.mode === 'read')
    if (proof) return proof
  }

  // Bound page responses for the native messaging frame.
  const pageSize = 40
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
        !node.matches(actionTarget)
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
      if (info.role === 'file' && node instanceof HTMLInputElement) {
        const context = contextOf(node)
        entry.isCurrent = () =>
          node.ownerDocument === document &&
          sameEditor(node, context) &&
          (!context.draft || context.draft.getAttribute('data-draft-id') === context.draftId) &&
          description(node)?.signature === signature
        entry.prepareUpload = (files, notice) => {
          // A new action ID must not select the recovered file again. These
          // comparison keys live only in this document, never in task storage.
          const keys = new Set(
            files.map((file) => JSON.stringify([file.name, file.size, file.lastModified])),
          )
          const prior = isolated.__tabnipUpload
          if (
            prior?.recovered &&
            sameEditor(node, prior) &&
            prior.draftId === context.draftId &&
            [...keys].some((key) => prior.keys.has(key))
          )
            return 'duplicate'
          components.clear()
          const before = uploadSignals(context, notice, true)
          if (before.notice) return
          const proof: UploadProof = {
            ...context,
            picker: node,
            files: files.map((file) => new WeakRef(file)),
            keys,
            video: files.length === 1 && files[0]!.type.startsWith('video/') && files[0]!.size > 0,
            notice,
            before,
          }
          return () => {
            isolated.__tabnipUpload = proof
            // A later choice (including a manual one during a handoff)
            // invalidates the association even if the site clears it again.
            node.addEventListener(
              'change',
              () => {
                if (isolated.__tabnipUpload === proof) delete isolated.__tabnipUpload
              },
              { once: true },
            )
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
          ? { submitter: true as const }
          : actionLink
            ? { submitter: 'check-label' as const }
            : {}),
        ...(info.pinField ? { pinField: info.pinField } : {}),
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
    if (input.expected && inspectEvidence(true, el)) return 'stale' as const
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
