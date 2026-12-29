import { click, el, input, node, notice, put, tr } from './options-ui.js'
import { hostname } from './sites.js'

const rowHeight = 42
// The dialog fits at most eight full rows. Keep a buffer on both sides
// so native scrolling, keyboard focus and dragging the scrollbar all work.
const buffer = 10

// Draft only. The worker revalidates canonical domains and applies the
// completed policy once, even for a large multi-line paste or removal.
export class SiteList {
  private domains: string[] = []
  private initial: readonly string[] = []
  private selected = new Set<string>()
  private undo?: string[]
  private start = -1
  private viewport = el('siteList')
  private list = el('blocked')
  private rendered = new Map<number, HTMLLIElement>()
  private matched: string[] = []
  private field = el<HTMLTextAreaElement>('domains')

  constructor() {
    this.list.style.setProperty('--site-height', rowHeight + 'px')
    this.viewport.addEventListener(
      'scroll',
      () => {
        if (this.start >= 0) this.draw()
      },
      { passive: true },
    )
    input('site').addEventListener('input', () => {
      notice('feedback')
      this.filter()
    })
    input('site').addEventListener('paste', (event) => {
      if (!event.isTrusted) return
      const text = event.clipboardData?.getData('text/plain')
      if (text?.trim().includes('\n')) {
        event.preventDefault()
        this.bulk(text)
      }
    })
    click('add', () => this.add())
    click('dismissAdd', () => {
      this.closeBatch()
      input('site').focus()
    })
    click('insert', () => this.insert(this.field.value))
    click('remove', () => this.remove([...this.selected]))
    click('undo', () => {
      if (!this.undo) return
      this.domains = this.undo
      this.undo = undefined
      this.filter(true)
    })
    click('selectMatches', () => {
      const checked = input('selectMatches').checked
      this.selected = new Set(checked ? this.matched : [])
      for (const checkbox of this.list.querySelectorAll('input')) checkbox.checked = checked
      this.actions()
    })
  }

  reset(domains: readonly string[]) {
    this.initial = domains
    this.domains = [...domains]
    this.undo = undefined
    this.selected.clear()
    this.start = -1
    this.matched = []
    this.rendered.clear()
    this.list.replaceChildren()
    put('siteCount', String(this.domains.length))
    input('site').value = ''
    this.closeBatch()
  }

  show() {
    // Chrome ignores scrollTop writes under display:none. Filter on the
    // first visible frame, and retain the position between tab switches.
    if (this.start < 0) this.filter()
    else this.draw()
  }

  get changed() {
    return (
      this.initial.length !== this.domains.length || this.initial.some((d, i) => this.domains[i] !== d)
    )
  }
  get draft() {
    return this.changed ? this.domains : undefined
  }
  get removed() {
    const kept = new Set(this.domains)
    return this.initial.filter((d) => !kept.has(d)).length
  }
  get pending() {
    return !el('batch').hidden && !!this.field.value.trim()
  }
  private closeBatch() {
    el('batch').hidden = true
    this.field.value = ''
    notice('feedback')
  }
  private bulk(text = '') {
    el('batch').hidden = false
    this.field.value = text
    this.field.focus()
  }
  private add() {
    const text = input('site').value.trim()
    if (text) this.insert(text)
    else this.bulk()
  }

  private insert(raw: string) {
    const sites = raw
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
    const next = new Set(this.domains)
    if (!sites.length) sites.push('')
    for (const [i, raw] of sites.entries()) {
      const site = hostname(raw)
      if (!site) {
        notice(
          'feedback',
          tr(
            '第 ' + (i + 1) + ' 行不是有效的域名或网址。',
            'Invalid domain or URL on line ' + (i + 1) + '.',
          ),
        )
        return
      }
      next.add(site)
    }
    if (next.size === this.domains.length) {
      notice('feedback', tr('这些域名已在名单中。', 'Already in the list.'))
      return
    }
    const added = [...next].slice(this.domains.length)
    this.domains = [...added, ...this.domains]
    this.undo = undefined
    input('site').value = ''
    this.closeBatch()
    this.filter()
    input('site').focus()
  }

  private remove(domains: string[]) {
    if (!domains.length) return
    const removed = new Set(domains)
    this.undo = this.domains
    this.domains = this.domains.filter((d) => !removed.has(d))
    this.filter(true)
  }

  private filter(keepScroll = false) {
    const text = input('site').value.trim().toLowerCase()
    const term = hostname(text) ?? text
    this.matched = term
      ? this.domains.filter((d) => d.includes(term) || term.endsWith('.' + d))
      : this.domains
    this.selected.clear()
    const count = this.matched.length
    const offset = keepScroll ? this.viewport.scrollTop : 0
    this.list.replaceChildren()
    this.rendered.clear()
    this.start = -1
    this.list.hidden = !count
    this.list.style.height = count * rowHeight + 'px'
    put('siteCount', String(this.domains.length))
    const total = count ? tr('全选 ' + count + ' 项', 'Select all ' + count) : tr('域名', 'Domain')
    put('siteTotal', total)
    // Chrome can cache an implicit label after only its nested text changes.
    input('selectMatches').setAttribute('aria-label', total)
    notice(
      'none',
      count
        ? ''
        : this.domains.length
          ? tr('没有匹配的域名', 'No matching domains')
          : tr('还没有禁止访问的网站', 'No blocked sites yet'),
    )
    this.viewport.scrollTop = offset
    this.draw()
    this.actions()
  }

  private draw() {
    const first = Math.floor(this.viewport.scrollTop / rowHeight)
    const start = Math.max(0, (Math.floor(first / buffer) - 1) * buffer)
    if (this.start === start) return
    this.start = start
    const end = Math.min(start + 3 * buffer, this.matched.length)
    for (const [index, item] of this.rendered) {
      if (index >= start && index < end) continue
      item.remove()
      this.rendered.delete(index)
    }
    let before = this.list.firstElementChild
    for (let i = start; i < end; i++) {
      const existing = this.rendered.get(i)
      if (existing) {
        before = existing.nextElementSibling
        continue
      }
      const row = this.row(i)
      this.rendered.set(i, row)
      this.list.insertBefore(row, before)
    }
  }

  private row(index: number) {
    const domain = this.matched[index]!
    const row = node('li')
    row.style.top = index * rowHeight + 'px'
    row.setAttribute('aria-posinset', String(index + 1))
    row.setAttribute('aria-setsize', String(this.matched.length))
    const name = node('label')
    name.title = domain
    const field = node('input')
    field.type = 'checkbox'
    field.checked = this.selected.has(domain)
    click(field, () => {
      if (field.checked) this.selected.add(domain)
      else this.selected.delete(domain)
      this.actions()
    })
    name.append(field, node('bdi', '', domain))
    const del = node('button', 'quiet square')
    del.append(node('i', 'icon trash'))
    del.setAttribute('aria-label', tr('移除 ', 'Remove ') + domain)
    click(del, () => this.remove([domain]))
    row.append(name, del)
    return row
  }

  private actions() {
    const { size } = this.selected
    const field = input('selectMatches')
    field.disabled = !this.matched.length
    field.checked = !!size && size === this.matched.length
    field.indeterminate = !!size && !field.checked
    el('blockHint').hidden = !!size || !!this.undo
    el('undo').hidden = !this.undo
    el('remove').hidden = !size
    put('remove', tr('移除所选 ' + size + ' 项', 'Remove ' + size + ' selected'))
  }
}
