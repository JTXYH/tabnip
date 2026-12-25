import type { Action, Box, Control, Snapshot } from './protocol.js'

export interface PageInput {
  deadline?: number
  viewport?: boolean
  controlsOnly?: boolean
  expected?: string
  mode: 'read' | 'check' | Action
  origin: string
  view: string
  ref?: string
  value?: string
  direction?: 'up' | 'down'
  offset?: number
}
export interface PageOutput {
  ok: boolean
  code?: 'scope' | 'stale' | 'blocked' | 'unknown'
  page?: Snapshot
  target?: Box
  lines?: Box[]
}

// Chrome serializes this function. Keep all runtime helpers inside its body,
// never reference worker variables, and never evaluate page-supplied code.
export function execute(input: PageInput): PageOutput {
  if (input.deadline !== undefined && Date.now() > input.deadline) return { ok: false, code: 'stale' }
  if (
    location.protocol !== 'https:' ||
    location.origin !== input.origin ||
    window.top !== window ||
    !document.body
  ) {
    return { ok: false, code: 'scope' }
  }
  type Entry = { element: HTMLElement; signature: string }
  type Cache = { view: string; href: string; entries: Map<string, Entry> }
  const isolated = globalThis as typeof globalThis & { __driveMyTabView?: Cache }
  const cache = isolated.__driveMyTabView
  const omittedTags =
    'script,style,noscript,template,svg,canvas,iframe,object,embed,video,audio,textarea,option'
  const hidden = '[hidden],[inert],[aria-hidden="true"],[contenteditable]:not([contenteditable="false"])'
  const omit = omittedTags + ',' + hidden
  const width = innerWidth,
    height = innerHeight
  const secret =
    /(pass(?:word|code|wd)|pin\b|token|two.factor|secret|authenticat|[oa]tp\b|one.time|captcha|cv[vcd]|cc-|credit|payment|card.?number|(?:security|verification|recovery).?code|session.?id|api.?key|密码|口令|验证码|密钥|银行卡|信用卡|身份证|短信码|私钥|动态码|安全码|授权码)/iu
  const risky =
    /(submit|confirm|save|delete|remove|cancel|sign.?in|sign.?out|login|log.?out|pay|buy|checkout|place.?order|purchase|upload|download|subscribe|publish|post\b|send|allow|approve|grant|accept|reset|revoke|share|transfer|install|authorize|提交|确认|保存|删除|移除|注销|登录|登陆|退出|付款|支付|购买|下单|上传|下载|订阅|发布|发送|同意|允许|审批|授权|重置|撤销|分享|转账|安装|开通|清空|取消|添加|新建|创建|修改|编辑)/iu
  const ordinary =
    /(\b(?:search|query|find|filter|next|prev(?:ious)?|back|more|show|expand|collapse|details?|view|sort|refresh|look.?up)\b|搜索|查询|查找|筛选|上一页|下一页|更多|显示|展开|收起|详情|查看|排序|刷新|检索)/iu
  const clip = (text: string, limit: number) => text.slice(0, limit).replace(/[\ud800-\udfff]/gu, '')
  const mask = (text: string): string =>
    text
      .replace(/(?:https?:\/\/|www\.)\S+|[\w./-]+[?#]\S*=\S*/giu, '[url]')
      .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, '[email]')
      .replace(/(?:bearer|basic)\s+\S+|[a-z0-9_+/-]{24,}={0,2}|\b(?:\d[ -]?){6,19}\b/gi, '[redacted]')
      .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim()
  const visible = (el: HTMLElement): boolean => {
    if (!el.isConnected || el.closest(omit) || el.isContentEditable) return false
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
  const forms = new Map<HTMLFormElement, boolean>()
  function sensitiveForm(form: HTMLFormElement | null): boolean {
    if (!form) return false
    const known = forms.get(form)
    if (known !== undefined) return known
    // form.elements includes fields attached via an external form attribute.
    const fields = form.elements
    const sensitive =
      !(fields instanceof HTMLFormControlsCollection) ||
      fields.length > 500 ||
      Array.prototype.some.call(fields, (field: Element) =>
        field.matches(
          'input[type="password"],[autocomplete~="one-time-code" i],[autocomplete*="password" i],[autocomplete*="cc-" i]',
        ),
      )
    forms.set(form, sensitive)
    return sensitive
  }
  function allowedOption(o: HTMLOptionElement) {
    return (
      !o.disabled &&
      !o.closest('optgroup[disabled],[hidden],[inert],[aria-hidden="true"]') &&
      o.label.length <= 64 &&
      o.value.length <= 256 &&
      !secret.test(o.label) &&
      !risky.test(o.label) &&
      mask(o.label) === o.label
    )
  }
  function description(el: HTMLElement) {
    if (
      !visible(el) ||
      el.matches(':disabled,[aria-disabled="true"]') ||
      el.closest('[aria-disabled="true"],[role="dialog"],[aria-modal="true"]')
    )
      return
    const field = el instanceof HTMLInputElement || el instanceof HTMLSelectElement
    if (
      sensitiveForm(el.closest('form')) ||
      ((field || el instanceof HTMLButtonElement) && sensitiveForm(el.form))
    )
      return
    const named = el.getAttribute('aria-labelledby')?.trim().split(/\s+/) ?? []
    if (named.length > 8 || (field && (el.labels?.length ?? 0) > 8)) return
    const labels = [
      ...named.map((id) => document.getElementById(id)?.textContent ?? ''),
      ...(field ? Array.from(el.labels ?? [], (label) => label.innerText) : []),
    ]
    if (labels.some((s) => s.length > 256 || secret.test(s) || risky.test(s))) return
    if (
      !field &&
      (el.querySelector('input,textarea,[contenteditable]') ||
        risky.test(el.innerText?.slice(0, 1024) ?? ''))
    )
      return
    const label = (
      el.getAttribute('aria-label') ||
      labels[0] ||
      el.getAttribute('placeholder') ||
      el.getAttribute('title') ||
      (!field && el.innerText) ||
      ''
    ).trim()
    const fingerprint = [
      el.id,
      el.getAttribute('name'),
      el.getAttribute('autocomplete'),
      el.getAttribute('aria-label'),
      el.getAttribute('placeholder'),
      label,
    ].join(' ')
    if (
      !label ||
      label.length > 128 ||
      fingerprint.length > 1024 ||
      secret.test(fingerprint) ||
      risky.test(fingerprint) ||
      secret.test(label) ||
      risky.test(label) ||
      /[\u202a-\u202e\u2066-\u2069]/u.test(label)
    )
      return
    let role: string
    if (el instanceof HTMLInputElement) {
      if (
        !['text', 'search'].includes(el.type) ||
        el.readOnly ||
        (el.autocomplete && el.autocomplete !== 'off') ||
        (el.type !== 'search' && !ordinary.test(fingerprint))
      )
        return
      role = 'searchbox'
    } else if (el instanceof HTMLSelectElement) {
      if (el.multiple || !ordinary.test(fingerprint)) return
      role = 'select'
    } else if (el instanceof HTMLAnchorElement) {
      if (
        el.download ||
        el.hasAttribute('download') ||
        el.hasAttribute('ping') ||
        !el.hasAttribute('href') ||
        (el.target && el.target !== '_self') ||
        document.querySelector('base[target]')
      )
        return
      let dest: URL
      try {
        dest = new URL(el.href)
      } catch {
        return
      }
      let path: string
      try {
        path = decodeURIComponent(dest.pathname)
      } catch {
        return
      }
      if (
        dest.origin !== input.origin ||
        dest.username ||
        dest.password ||
        dest.protocol !== 'https:' ||
        dest.search ||
        dest.hash ||
        secret.test(path) ||
        risky.test(path) ||
        /%[a-f0-9]{2}/i.test(path)
      )
        return
      role = 'link'
    } else {
      if (!(el instanceof HTMLButtonElement) && el.getAttribute('role') !== 'button') return
      if (
        !ordinary.test(label) ||
        el.closest('a, label') ||
        (el instanceof HTMLButtonElement && (el.type === 'reset' || (el.form && el.type !== 'button')))
      )
        return
      role = 'button'
    }
    // Keep option identities only inside the isolated world. The public
    // snapshot contains labels, never form values.
    const choices =
      el instanceof HTMLSelectElement
        ? Array.from({ length: Math.min(16, el.options.length) }, (_, i) => el.options[i]!).filter(
            allowedOption,
          )
        : undefined
    return {
      role,
      label: clip(mask(label), 96),
      options: choices?.map((o) => o.label),
      signature: JSON.stringify([
        role,
        fingerprint,
        choices?.map((o) => [o.index, o.label, o.value]),
        el.getAttribute('type'),
        el instanceof HTMLAnchorElement ? el.href : null,
        el.getAttribute('aria-pressed'),
        el.getAttribute('aria-expanded'),
        el.getAttribute('data-id'),
      ]),
    }
  }

  if (input.mode === 'read' || input.mode === 'check') {
    const controls: Control[] = []
    const entries = new Map<string, Entry>()
    const chunks: string[] = []
    const lines: Box[] = []
    const offset = input.offset ?? 0
    let length = 0,
      index = 0,
      count = 0,
      next: number | undefined,
      truncated = false
    // Reject whole hidden subtrees and cap traversal even on hostile or huge pages.
    const skipped = new Set(omittedTags.split(','))
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          if (
            node instanceof Element &&
            (skipped.has(node.localName) || (node.hasAttributes() && node.matches(hidden)))
          )
            return NodeFilter.FILTER_REJECT
          return NodeFilter.FILTER_ACCEPT
        },
      },
    )
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (++count > 5000) {
        truncated = true
        break
      }
      if (node.nodeType === Node.TEXT_NODE && length < 8000) {
        const parent = node.parentElement
        if (!parent) continue
        const sample =
          input.mode === 'read' &&
          lines.length < 16 &&
          node === parent.firstChild &&
          parent.matches('h1,h2,h3,p,li,td,th')
        if (input.controlsOnly && !sample) continue
        const visibleBox = input.viewport ? box(parent) : undefined
        if (input.viewport && !visibleBox) continue
        const value = node.nodeValue ?? ''
        const text = clip(value, 1024).trim()
        if (
          !text ||
          !visible(parent) ||
          parent.closest('input,textarea,select,option') ||
          secret.test(text) ||
          secret.test(parent.getAttribute('aria-label') ?? '')
        )
          continue
        if (!input.controlsOnly) {
          const masked = mask(text)
          if (value.length > 1024 || masked.length > 8000 - length) truncated = true
          const clean = clip(masked, 8000 - length)
          if (!clean) continue
          chunks.push(clean)
          length += clean.length + 1
          if (input.mode === 'check' && input.expected && clean.includes(input.expected)) break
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
        input.mode === 'check' ||
        !(node instanceof HTMLElement) ||
        !(
          node.localName === 'button' ||
          node.localName === 'input' ||
          node.localName === 'select' ||
          (node.localName === 'a' && node.hasAttribute('href')) ||
          node.getAttribute('role') === 'button'
        )
      )
        continue
      const bounds = box(node)
      if (input.viewport && !bounds) continue
      const info = description(node)
      if (!info || index++ < offset) continue
      if (controls.length >= 40) {
        next = offset + 40
        continue
      }
      const ref = input.view + '-' + index
      entries.set(ref, { element: node, signature: info.signature })
      if (node instanceof HTMLSelectElement && node.options.length > 16) truncated = true
      controls.push({ ref, role: info.role, label: info.label, options: info.options, box: bounds })
    }
    if (input.mode === 'read')
      isolated.__driveMyTabView = { view: input.view, href: location.href, entries }
    return {
      ok: true,
      lines,
      page: {
        view: input.view,
        text: chunks.join('\n'),
        controls,
        incompleteControls: count > 5000 || undefined,
        next: next && next <= 500 ? next : undefined,
        truncated: truncated || length >= 8000 || !!next,
        aspect: width / Math.max(height, 1),
      },
    }
  }

  if (
    !cache ||
    cache.view !== input.view ||
    cache.href !== location.href ||
    !(cache.entries instanceof Map)
  ) {
    return { ok: false, code: 'stale' }
  }
  // Invalidate before any event can run. A page re-render cannot redirect an old ref.
  delete isolated.__driveMyTabView
  if (input.mode === 'open') return { ok: true }
  if (input.mode === 'scroll') {
    const start = window.scrollY
    window.scrollBy({
      top: (input.direction === 'down' ? 1 : -1) * Math.floor(innerHeight * 0.8),
      behavior: 'instant',
    })
    return { ok: window.scrollY !== start, code: window.scrollY !== start ? undefined : 'blocked' }
  }
  const found = cache.entries.get(input.ref ?? '')
  if (!found) return { ok: false, code: 'stale' }
  const el = found.element
  const current = description(el)
  if (!current || current.signature !== found.signature) return { ok: false, code: 'stale' }
  const target = box(el)
  if (!target) return { ok: false, code: 'blocked' }
  const top = document.elementFromPoint(
    (target.x + target.w / 2) * innerWidth,
    (target.y + target.h / 2) * innerHeight,
  )
  if (!top || !el.contains(top)) return { ok: false, code: 'blocked' }
  // Focus is checked at the Chrome window boundary. The active document
  // of a minimized window can still report document.hasFocus() as true.
  if (input.deadline !== undefined && Date.now() > input.deadline) return { ok: false, code: 'stale' }
  if (input.mode === 'click' && ['button', 'link'].includes(current.role)) {
    el.click()
    return { ok: true, target }
  }
  const value = input.value ?? ''
  if (input.mode === 'fill' && el instanceof HTMLInputElement && current.role === 'searchbox') {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    if (!setter || (el.maxLength >= 0 && value.length > el.maxLength))
      return { ok: false, code: 'blocked' }
    setter.call(el, value)
  } else if (input.mode === 'select' && el instanceof HTMLSelectElement) {
    if (el.options.length > 500) return { ok: false, code: 'blocked' }
    let match: HTMLOptionElement | undefined
    for (const option of el.options) {
      if (option.label !== value || !allowedOption(option)) continue
      if (match || option.index >= 16) return { ok: false, code: 'blocked' }
      match = option
    }
    if (!match) return { ok: false, code: 'blocked' }
    el.selectedIndex = match.index
  } else return { ok: false, code: 'blocked' }
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
  const confirmed =
    el.isConnected &&
    (el instanceof HTMLInputElement
      ? el.value === value
      : el instanceof HTMLSelectElement && el.selectedOptions[0]?.label === value)
  return confirmed ? { ok: true, target } : { ok: false, code: 'unknown' }
}
