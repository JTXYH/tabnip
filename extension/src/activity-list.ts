import { day as dayMs, defaults, retention } from './limits.js'
import { primaryAction } from './dashboard-feed.js'
import {
  button,
  click,
  confirmAction,
  daysText,
  el,
  input,
  language,
  node,
  notice,
  pressed,
  put,
  select,
  stepText,
  tr,
  words,
} from './options-ui.js'
import type { ArchiveRow, LiveRow, RecordedStep, SettingsState, TaskLabel } from './protocol.js'

type Send = (message: Record<string, unknown>) => void
type Action = NonNullable<ReturnType<typeof primaryAction>> | 'stop'

function favicon(domain: string) {
  const site = domain.startsWith('http://') ? domain : 'https://' + domain
  const box = node('span', 'favicon')
  box.setAttribute('aria-hidden', 'true')
  const image = node('img')
  image.alt = ''
  image.loading = 'lazy'
  image.width = image.height = 23
  image.onerror = () =>
    box.replaceChildren(
      domain
        .replace(/^http:\/\//, '')
        .replace(/^www\./, '')
        .charAt(0)
        .toUpperCase(),
    )
  image.src = chrome.runtime.getURL('/_favicon/?pageUrl=' + encodeURIComponent(site + '/') + '&size=32')
  box.append(image)
  return box
}

function title(row: TaskLabel) {
  return row.name || row.domain
}

function identity(row: TaskLabel) {
  const text = node('span', 'identity')
  const name = node('bdi', 'name', title(row))
  const sub = [row.agent, row.domain !== name.textContent ? row.domain : '']
    .filter(Boolean)
    .join('  ·  ')
  name.title = name.textContent ?? ''
  const meta = node('bdi', 'meta', sub)
  meta.title = sub
  meta.hidden = !sub
  text.append(name, meta)
  return text
}

function matches(row: TaskLabel, query: string) {
  return !query || [row.name, row.agent, row.domain].some((x) => x?.toLowerCase().includes(query))
}

function time(value: number, seconds = false) {
  const date = new Date(value)
  const result = node('time', '', date.toTimeString().slice(0, seconds ? 8 : 5))
  result.dateTime = date.toISOString()
  result.title = date.toLocaleString(language)
  return result
}

function trace(steps: RecordedStep[] | undefined, count: number) {
  const view = node('div', 'trace')
  if (!steps?.length) {
    view.append(node('p', '', tr('暂无操作记录', 'No recorded steps')))
    return view
  }
  if (steps.length < count)
    view.append(
      node('p', '', tr('仅显示最近 ' + steps.length + ' 步', 'Last ' + steps.length + ' steps')),
    )
  for (const [at, step] of steps) {
    const line = node('div', 'step')
    line.append(time(at, true), node('span', '', stepText(step)))
    view.append(line)
  }
  return view
}

function running(row: LiveRow) {
  return row.phase === 'running' || row.phase === 'verify'
}
function status(row: LiveRow) {
  if (row.phase === 'approval') return tr('等待你批准', 'Awaiting review')
  if (row.phase === 'manual' && row.reason === 'login') return words.loginShort
  if (row.phase === 'manual' && row.reason === 'confirm') return tr('等待你确认', 'Needs confirmation')
  if (running(row) && row.progress) return words.working[row.progress.op]
  if (row.phase === 'running' && row.last) return stepText(row.last)
  return words[row.phase]
}

function activeCard(
  initial: LiveRow,
  expand: (id: string) => void,
  control: (row: LiveRow, op: Action) => void,
) {
  const card = node('article', 'task')
  const summary = node('div', 'summary')
  const toggle = node('button', 'toggle')
  const state = node('span', 'status')
  const latest = node('span')
  const meter = node('span', 'batch')
  const progress = node('progress')
  const fraction = node('span')
  meter.append(progress, fraction)
  state.append(latest, meter)
  let text = identity(initial)
  toggle.append(favicon(initial.domain), text, state, node('i', 'icon down'))
  click(toggle, () => expand(initial.id))
  summary.append(toggle)
  card.append(summary)
  let prior: LiveRow | undefined
  let action: HTMLButtonElement | undefined
  let details: HTMLElement | undefined
  let detailKey = ''
  let locale = ''
  function update(row: LiveRow, expanded: boolean, disabled: boolean, online: boolean) {
    const op = primaryAction(row)
    const changed =
      prior?.round !== row.round || !prior || primaryAction(prior) !== op || locale !== language
    if (prior && (prior.name !== row.name || prior.agent !== row.agent)) {
      const next = identity(row)
      text.replaceWith(next)
      text = next
    }
    card.classList.toggle('attention', op === 'take' || op === 'review')
    if (toggle.getAttribute('aria-expanded') !== String(expanded))
      toggle.setAttribute('aria-expanded', String(expanded))
    const current = status(row)
    if (latest.textContent !== current) latest.textContent = current
    const batch = running(row) ? row.progress : undefined
    if (meter.hidden === !!batch) meter.hidden = !batch
    if (batch && (prior?.progress?.total !== batch.total || prior?.progress?.step !== batch.step)) {
      const { step, total } = batch
      if (progress.max !== total) progress.max = total
      progress.value = step
      fraction.textContent = step + ' / ' + total
    }
    // Replacing the control on a round or action change also cancels a
    // pointer-down on a previous Preview button before it can become Take over.
    if (changed) {
      action?.remove()
      action = undefined
      if (op) {
        const labels = {
          watch: words.watch,
          take: words.takeShort,
          give: words.give,
          review: words.approveShort,
        }
        action = node('button', 'intent', labels[op])
        action.dataset.action = op
        if (op === 'watch') action.title = words.watchHint
        click(action, () => control(row, op))
        summary.append(action)
      }
    }
    if (action && (changed || row.name !== prior?.name))
      action.setAttribute('aria-label', action.textContent + ' · ' + title(row))
    if (action && action.disabled !== (disabled || !online)) action.disabled = disabled || !online
    const key = expanded ? JSON.stringify([row.steps, row.round, row.reason, language]) : ''
    if (detailKey !== key) {
      details?.remove()
      details = undefined
      if (expanded) {
        details = trace(row.steps, row.count)
        if (row.reason === 'moved' || row.reason === 'permission' || row.reason === 'scope')
          details.prepend(node('p', '', words[row.reason]))
        const stop = node('button', 'quiet danger', words.stop)
        click(stop, () =>
          confirmAction(
            tr('停止这组任务？', 'Stop this task?'),
            title(row) + '\n' + words.stopped,
            words.stop,
            () => control(row, 'stop'),
          ),
        )
        details.append(stop)
        card.append(details)
      }
      detailKey = key
    }
    const stop = details?.querySelector('button')
    if (stop && stop.disabled !== disabled) stop.disabled = disabled
    prior = row
    locale = language
  }
  return { card, update }
}

export class ActivityList {
  private live: LiveRow[] = []
  private entries: ArchiveRow[] = []
  private cards = new Map<string, ReturnType<typeof activeCard>>()
  private open?: { row: ArchiveRow; view: HTMLElement }
  private filter: 'running' | 'pending' | '' = ''
  private taskTerm = ''
  private historyNodes = new Map<string, HTMLElement>()
  private dates?: Intl.DateTimeFormat
  private deferred = new WeakMap<Element, () => void>()
  private observer?: IntersectionObserver
  private state?: SettingsState
  private busy = false
  private controlling = false
  expanded?: string
  constructor(private send: Send) {
    // Full-length native scrolling, including the scrollbar thumb and End key.
    // Only build offscreen icons and timestamps as the rows approach the viewport.
    if (typeof IntersectionObserver !== 'undefined')
      this.observer = new IntersectionObserver(
        (items) => {
          for (const item of items) if (item.isIntersecting) this.deferred.get(item.target)?.()
        },
        { root: el('list'), rootMargin: '480px 0px' },
      )
    for (const id of ['running', 'pending'] as const)
      click(id, () => {
        this.filter = this.filter === id ? '' : id
        this.current()
        el('list').scrollTop = 0
      })
    input('query').addEventListener('input', () => {
      this.taskTerm = input('query').value.trim().toLowerCase()
      this.current()
      el('list').scrollTop = 0
    })
    const filterHistory = () => {
      const list = el('list')
      if (list.scrollTop) list.scrollTop = Math.min(list.scrollTop, el('archive').offsetTop)
      this.history()
    }
    input('historyQuery').addEventListener('input', filterHistory)
    select('range').addEventListener('change', filterHistory)
  }

  settings(value: SettingsState, busy: boolean) {
    const local = this.state?.language !== value.language
    const days = this.state?.days !== value.days
    const stepLimit = value.limits?.historySteps ?? defaults.historySteps
    if (this.open && stepLimit < (this.state?.limits?.historySteps ?? defaults.historySteps)) {
      // Reducing retention also removes an already expanded copy of the old trace.
      this.collapseTrace()
    }
    this.state = value
    this.busy = busy
    if (local) {
      this.dates = undefined
      this.open = undefined
      this.observer?.disconnect()
      this.historyNodes.clear()
      el('entries').replaceChildren()
    }
    if (days || local) {
      const range = select('range')
      const period = Number(range.value)
      const periods = retention.choices.filter((d) => !d || d <= value.days)
      range.replaceChildren()
      for (const d of periods)
        range.add(
          new Option(
            !d
              ? tr('全部时间', 'All time')
              : d === 1
                ? tr('近 24 小时', 'Last 24 hours')
                : tr('近 ' + d + ' 天', 'Last ' + d + ' days'),
            String(d),
          ),
        )
      range.value = String(periods.includes(period) ? period : 0)
    }
    this.current()
    if (days || local) this.history()
  }

  tasks(rows: LiveRow[]) {
    this.live = rows
    if (!rows.some((r) => r.id === this.expanded)) this.expanded = undefined
    this.current()
  }

  controlled() {
    this.controlling = false
    this.current()
  }

  private control(row: LiveRow, action: Action) {
    if (
      this.busy ||
      this.controlling ||
      !this.live.some((r) => r.id === row.id && r.round === row.round)
    )
      return
    this.controlling = true
    this.current()
    this.send({ op: 'control', action, task: row.id, round: row.round })
  }

  private expand(id: string) {
    this.expanded = this.expanded === id ? undefined : id
    this.send({ op: 'expand', task: this.expanded })
    this.current()
  }

  private current() {
    const state = this.state
    if (!state) return
    const online = state.connection === 'connected'
    const active = this.live.filter(running).length
    const pending = this.live.length - active
    const taskSearch = input('query').parentElement!
    const hideSearch = !this.live.length && !this.taskTerm
    if (taskSearch.hidden !== hideSearch) taskSearch.hidden = hideSearch
    put('running', tr(active + ' 组运行中', active + ' running'))
    put('pending', tr(pending + ' 组待处理', pending + ' pending'))
    for (const id of ['running', 'pending']) {
      pressed(id, id === this.filter)
      button(id).disabled = !this.filter && (id === 'running' ? !active : !pending)
    }
    const rows = this.live
      .filter(
        (r) => matches(r, this.taskTerm) && (!this.filter || running(r) === (this.filter === 'running')),
      )
      .sort((a, b) => Number(running(a)) - Number(running(b)))
    const container = el('tasks')
    for (const [id, item] of this.cards)
      if (!rows.some((r) => r.id === id)) {
        item.card.remove()
        this.cards.delete(id)
      }
    rows.forEach((row, i) => {
      let item = this.cards.get(row.id)
      if (!item) {
        item = activeCard(
          row,
          (id) => this.expand(id),
          (task, action) => this.control(task, action),
        )
        this.cards.set(row.id, item)
      }
      item.update(row, this.expanded === row.id, this.busy || this.controlling, online)
      const before = container.children.item(i)
      if (before !== item.card) container.insertBefore(item.card, before)
    })
    el('idle').hidden = !!rows.length
    if (rows.length) return
    put(
      'state',
      this.filter || this.taskTerm
        ? tr('没有匹配的当前任务', 'No matching tasks')
        : !online
          ? tr('请在工具栏打开 Tabnip 连接本机', 'Connect Tabnip from the toolbar')
          : state.windowVisible
            ? words.restored
            : state.prepared
              ? tr('暂无任务，窗口待命中', 'No tasks. Window ready.')
              : words.prepared,
    )
    const standby = button('window')
    standby.hidden =
      state.busy ||
      state.tabs > Number(state.anchor) ||
      !!this.filter ||
      !!this.taskTerm ||
      (!online && !state.prepared)
    standby.disabled = this.busy || state.preparing
    standby.textContent = state.preparing
      ? words.preparing
      : state.windowVisible
        ? words.minimize
        : state.prepared
          ? tr('关闭窗口', 'Close window')
          : words.prepare
  }

  archive(rows: ArchiveRow[], problem: boolean) {
    this.entries = rows
    notice(
      'historyError',
      problem
        ? tr('本机历史写入失败，请检查扩展存储。', 'Could not save history. Check extension storage.')
        : '',
    )
    this.history()
  }

  details(key: string, steps?: RecordedStep[]) {
    if (!this.open || this.open.row.key !== key) return
    const { row, view } = this.open
    const next = trace(steps, row.count)
    view.replaceWith(next)
    this.open.view = next
  }

  private collapseTrace() {
    if (!this.open) return
    this.open.view.parentElement?.querySelector('button')?.setAttribute('aria-expanded', 'false')
    this.open.view.remove()
    this.open = undefined
  }

  private historyCard(row: ArchiveRow, defer: boolean) {
    const card = node('article', 'task')
    const toggle = node('button', 'toggle')
    toggle.setAttribute('aria-expanded', 'false')
    card.append(toggle)
    const fill = () => {
      this.observer?.unobserve(card)
      this.deferred.delete(card)
      toggle.removeEventListener('focus', fill)
      const stamp = node('span', 'stamp')
      stamp.append(
        time(row.ended),
        node('small', '', tr(row.count + ' 步', row.count + (row.count === 1 ? ' step' : ' steps'))),
      )
      toggle.replaceChildren(
        favicon(row.domain),
        identity(row),
        node('span', 'last', stepText(row.last)),
        stamp,
        node('i', 'icon down'),
      )
    }
    if (defer && this.observer) {
      // Reserve a real, focusable row so jumping to the bottom needs no
      // intermediate loads. Keyboard users can focus it before observation.
      toggle.append(node('bdi', 'name', title(row)))
      this.deferred.set(card, fill)
      toggle.addEventListener('focus', fill)
      this.observer.observe(card)
    } else fill()
    click(toggle, () => {
      this.deferred.get(card)?.()
      const prior = this.open
      if (prior) {
        this.collapseTrace()
        if (prior.row.key === row.key) return
      }
      const view = node('div', 'trace', '…')
      card.append(view)
      toggle.setAttribute('aria-expanded', 'true')
      this.open = { row, view }
      this.send({ op: 'details', key: row.key })
    })
    return card
  }

  private history() {
    const days = this.state?.days ?? 0
    const range = select('range')
    const search = input('historyQuery')
    if (!days || !this.entries.length) {
      range.value = '0'
      search.value = ''
    }
    const term = search.value.trim().toLowerCase()
    const period = Number(range.value)
    const since = period ? Date.now() - period * dayMs : 0
    const rows = days ? this.entries.filter((row) => row.ended > since && matches(row, term)) : []
    const total = rows.length
    const entries = el('entries')
    // History records are immutable. Leave existing nodes in place so
    // prepending a finished task preserves focus, expansion and scroll anchoring.
    const prior = this.historyNodes
    const next = new Map<string, HTMLElement>()
    const now = new Date()
    const today = now.toDateString()
    now.setDate(now.getDate() - 1)
    const yesterday = now.toDateString()
    let day = ''
    rows.forEach((row, i) => {
      const date = new Date(row.ended).toDateString()
      if (date !== day) {
        const relative =
          date === today ? tr('今天', 'Today') : date === yesterday ? tr('昨天', 'Yesterday') : ''
        const key = date + relative
        let heading = prior.get(key)
        if (!heading) {
          if (!relative) this.dates ??= new Intl.DateTimeFormat(language, { dateStyle: 'medium' })
          heading = node('h3', 'date', relative || this.dates!.format(row.ended))
        }
        next.set(key, heading)
        day = date
      }
      next.set(row.key, prior.get(row.key) ?? this.historyCard(row, i >= 8))
    })
    for (const [key, item] of prior) {
      if (next.has(key)) continue
      if (this.open?.row.key === key) this.open = undefined
      this.observer?.unobserve(item)
      this.deferred.delete(item)
      item.remove()
    }
    let before = entries.firstElementChild
    for (const item of next.values()) {
      if (item === before) before = before.nextElementSibling
      else entries.insertBefore(item, before)
    }
    this.historyNodes = next
    el('empty').hidden = !!total
    put(
      'emptyText',
      !days
        ? tr('未开启操作历史', 'History is off')
        : term || period
          ? tr('没有匹配的记录', 'No matching records')
          : tr('暂无操作历史', 'No activity history yet'),
    )
    el('historyTools').hidden = !days || !this.entries.length
    put(
      'kept',
      !days
        ? tr('不记录', 'Not recorded')
        : tr('本机保留 ' + daysText(days), 'Kept locally for ' + daysText(days)),
    )
    put('total', total ? tr('共 ' + total + ' 条', total + (total === 1 ? ' record' : ' records')) : '')
  }
}
