import { favicon } from './favicon.js'
import { popupAlternate, primaryAction } from './dashboard-feed.js'
import { motionLabel } from './motion-label.js'
import type { PopupState, PopupTask } from './protocol.js'
import { siteLabel } from './web.js'
import type { Words } from './words.js'

type ShownTask = PopupTask & { finished?: true }
type View = Omit<PopupState, 'tasks'> & { tasks: ShownTask[] }
type Action = 'take' | 'give' | 'watch' | 'approve' | 'prepare' | 'stop'
type Send = (task: PopupTask, op: Action, button: HTMLButtonElement) => Promise<void>

function rowAction(task: ShownTask, state: PopupState, occupied: boolean) {
  if (task.finished || state.connection !== 'connected') return
  const primary = primaryAction(task)
  if (primary !== 'review') return primary
  if (!occupied)
    return !state.prepared && (task.needsWindow || state.windowVisible) ? 'prepare' : 'approve'
  return undefined
}

function mode(task: ShownTask, online: boolean) {
  if (task.finished) return 'done'
  if (!online) return 'offline'
  if (task.phase === 'human') return 'human'
  return ['approval', 'manual', 'paused'].includes(task.phase) ? 'ask' : 'run'
}

function text(el: Element, value: string) {
  if (el.textContent !== value) el.textContent = value
}

// Only the total is shown next to the wordmark. Keep the full breakdown on hover and for assistive technology.
function summarize(counts: HTMLElement, active: ShownTask[], state: View, w: Words) {
  const total = state.tasks.length
  const human = active.filter((t) => t.phase === 'human').length
  const pending = active.filter((t) => !['running', 'verify', 'human'].includes(t.phase))
  const running = active.length - pending.length - human
  const returned = total === 1 && pending[0]?.phase === 'returned'
  const takeover = pending.every((t) => primaryAction(t) === 'take')
  const request = returned
    ? motionLabel('returned', state.language)
    : (takeover ? w.takeoverCount : w.pendingCount)(pending.length)
  const heading = w.taskCount(total)
  const summary = [
    heading,
    pending.length && request,
    human && w.humanCount(human),
    running && w.runningCount(running),
    !active.length && w.finished,
  ]
    .filter(Boolean)
    .join(' · ')
  if (counts.title !== summary) {
    counts.title = summary
    counts.setAttribute('aria-label', summary)
  }
  text(document.getElementById('taskCount')!, heading)
}

function review(task: PopupTask, state: PopupState, occupied: boolean, w: Words, notice: HTMLElement) {
  // The short group name never replaces the full request at approval time.
  if (task.name && task.name !== task.summary) {
    const request = document.createElement('p')
    request.textContent = task.summary
    notice.append(request)
  }
  const scope = document.createElement('p')
  scope.className = 'scope'
  scope.textContent = task.interact ? w.noticeWrite : w.noticeRead
  const icon = document.createElement('i')
  icon.className = 'icon'
  scope.prepend(icon)
  notice.append(scope, task.origin.startsWith('http:') ? w.httpHint : w.about)
  if (!state.prepared && (occupied || state.windowVisible || task.needsWindow)) {
    const help = document.createElement('p')
    help.textContent = occupied ? w.window : state.windowVisible ? w.minimizeHint : w.restoreWindow
    notice.append(help)
  }
}

export function createOverview(send: Send) {
  const board = document.getElementById('overview')!
  const template = document.getElementById('taskTile') as HTMLTemplateElement
  const tiles = new Map<string, ReturnType<typeof tile>>()
  let shared = ''
  let cancel: (() => void) | undefined
  // A menu in the top layer must never float over a different task on scroll.
  board.addEventListener('scroll', () =>
    board.querySelector<HTMLElement>('.task-menu:popover-open')?.hidePopover(),
  )
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !cancel) return
    e.preventDefault()
    cancel()
  })

  function tile(id: string) {
    const el = template.content.firstElementChild!.cloneNode(true) as HTMLElement
    el.dataset.task = id
    const find = (s: string) => el.querySelector<HTMLElement>(s)!
    const controls = find('.controls')
    const activity = find('.activity')
    const progress = find('.progress')
    const wait = find('.waiting')
    const notice = find('.notice')
    let task: ShownTask
    let words: Words
    let action: ReturnType<typeof rowAction>
    let icon: HTMLElement | undefined
    let controlKey = ''
    let noticeKey = ''
    let status = ''
    let statusHint = ''
    let preparing = false

    function button(
      op: Action | 'confirm' | 'cancel' | 'more',
      label: string,
      press: (b: HTMLButtonElement) => void,
      parent = controls,
    ) {
      const b = document.createElement('button')
      b.type = 'button'
      b.dataset.op = op
      if (op !== 'more') b.textContent = label
      if (op === 'watch') b.title = words.watchHint
      if (op === 'approve') b.title = words.approve
      if (op === 'prepare' || op === 'approve') b.disabled = preparing
      if (parent !== controls) {
        const glyph = document.createElement('i')
        glyph.className = 'icon'
        glyph.setAttribute('aria-hidden', 'true')
        b.prepend(glyph)
      }
      b.setAttribute(
        'aria-label',
        [label, task.name ?? task.summary, siteLabel(task.origin)].join(' · '),
      )
      b.addEventListener('click', (e) => {
        if (!e.isTrusted || !b.isConnected || b.disabled) return
        if (e.detail > 1 && op !== 'cancel') return
        if (parent !== controls) parent.hidePopover?.()
        return press(b)
      })
      parent.append(b)
      return b
    }

    function dismiss() {
      cancel = undefined
      buttons()
      controls
        .querySelector<HTMLButtonElement>('[data-op="more"], [data-op="stop"]')
        ?.focus({ preventScroll: true })
    }

    function buttons() {
      const approval = task.phase === 'approval'
      controls.replaceChildren()
      const checking = cancel === dismiss
      el.toggleAttribute('data-confirm', checking)
      if (checking) {
        activity.title = activity.textContent = approval ? words.declineHint : words.stopped
        button('confirm', approval ? words.confirmDecline : words.confirmStop, (b) =>
          send(task, 'stop', b),
        )
        // Default focus stays on the safe action.
        button('cancel', words.cancelStop, dismiss).focus({ preventScroll: true })
        return
      }
      activity.title = statusHint
      activity.textContent = status
      if (task.finished) return
      if (action) {
        const labels = {
          approve: words.allow,
          prepare: preparing ? words.preparing : words.prepareShort,
          watch: words.watch,
          take: words.takeShort,
          give: words.giveShort,
        }
        const op = action
        button(op, labels[op], (b) => {
          cancel?.()
          return send(task, op, b)
        })
      }
      const stop = () => {
        cancel?.()
        cancel = dismiss
        buttons()
      }
      if (approval || !action) {
        button('stop', approval ? words.cancel : words.stop, stop)
        return
      }
      const menu = document.createElement('div')
      menu.className = 'task-menu'
      menu.popover = 'auto'
      menu.setAttribute('role', 'group')
      menu.setAttribute('aria-label', words.moreActions)
      const more = button('more', words.moreActions, () => cancel?.())
      more.title = words.moreActions
      more.popoverTargetElement = menu
      const alternate = popupAlternate(task)
      if (alternate) {
        button(
          alternate,
          alternate === 'watch' ? words.viewPage : words.takePage,
          (b) => send(task, alternate, b),
          menu,
        )
      }
      button('stop', words.stopTask, stop, menu)
      controls.append(menu)
    }

    function update(next: ShownTask, state: PopupState, w: Words, occupied: boolean, redraw: boolean) {
      if (!redraw && next === task) return
      const { phase, reason, name, summary, motion, origin, hasPage } = next
      const live = phase === 'running' || phase === 'verify'
      const online = state.connection === 'connected'
      const approval = phase === 'approval'
      const done = !!next.finished
      if (!icon || task.origin !== origin) {
        const replacement = favicon(siteLabel(origin))
        if (icon) icon.replaceWith(replacement)
        else el.prepend(replacement)
        icon = replacement
      }
      task = next
      words = w
      el.dataset.phase = phase
      el.dataset.motion = motion
      action = rowAction(task, state, occupied)
      preparing = state.preparing
      el.dataset.mode = mode(task, online)
      const site = siteLabel(origin) + (approval && task.path && task.path !== '/' ? task.path : '')
      text(find('.site bdi'), site)
      find('.site').title = site
      const heading = find('.summary')
      text(heading, name ?? summary)
      heading.title = [summary, online && live && !done && task.title].filter(Boolean).join(' · ')
      el.setAttribute('aria-label', [name, site, summary].filter(Boolean).join(' · '))
      status = done
        ? w.finished
        : !online
          ? w.offline
          : approval
            ? task.needsWindow
              ? w.needsWindow
              : w.approval
            : phase === 'human'
              ? w.human
              : motionLabel(motion, state.language)
      statusHint =
        phase === 'human'
          ? w.humanHint
          : phase === 'returned'
            ? w.returnedHint
            : phase === 'verify'
              ? w.verifying
              : status
      if (cancel !== dismiss) {
        text(activity, status)
        activity.title = statusHint
      }
      const batch = live && !done && task.progress
      text(progress, batch ? `${batch.step}/${batch.total}` : '')
      progress.title = batch ? w.batch(batch.step, batch.total) : ''
      const handoff = online && !live && !approval && !done && hasPage
      wait.hidden = !handoff || !task.waiting
      wait.title = w.listening
      wait.setAttribute('role', 'img')
      wait.setAttribute('aria-label', w.listening)
      if (wait.hidden && wait.firstChild) wait.replaceChildren()
      if (!wait.hidden && !wait.firstChild) {
        const tick = document.createElement('i')
        tick.className = 'icon'
        wait.append(tick)
      }
      const missed = handoff && phase === 'returned' && !state.returnReceipt && !task.waiting
      // Replacing buttons on an ownership or permission change invalidates
      // pending clicks and permission checks. Activity alone keeps focus intact.
      const key = JSON.stringify([
        task.round,
        online,
        done,
        action,
        action && popupAlternate(task),
        state.language,
        origin,
        name,
        summary,
        approval && [
          task.path,
          task.interact,
          task.needsWindow,
          occupied,
          state.prepared,
          preparing,
          state.windowVisible,
        ],
      ])
      if (controlKey !== key) {
        controlKey = key
        if (cancel === dismiss) cancel = undefined
        buttons()
      }
      const help =
        reason &&
        [
          'scope',
          'permission',
          'unknown',
          'interrupted',
          'window',
          'moved',
          'site_blocked',
          'expired',
        ].includes(reason)
          ? w[reason]
          : ''
      const contentKey = JSON.stringify([key, missed, help])
      if (noticeKey !== contentKey) {
        noticeKey = contentKey
        notice.replaceChildren()
        if (approval && online) review(task, state, occupied, w, notice)
        if (help && !done) notice.append(help)
        if (missed) {
          const fallback = document.createElement('p')
          fallback.className = 'waiting'
          fallback.textContent = w.missed
          notice.append(fallback)
        }
      }
    }
    return {
      el,
      update,
      remove() {
        if (cancel === dismiss) cancel = undefined
        el.remove()
      },
    }
  }

  return function overview(state: View | undefined, w: Words) {
    const tasks = state?.tasks ?? []
    board.hidden = tasks.length === 0
    const online = state?.connection === 'connected'
    document.body.classList.toggle('list-view', online && !board.hidden)
    const counts = document.getElementById('counts')!
    counts.hidden = board.hidden || !online
    const ids = new Set(tasks.map((t) => t.id))
    for (const [id, item] of tiles) {
      if (!ids.has(id)) {
        item.remove()
        tiles.delete(id)
      }
    }
    if (!state || board.hidden) return
    board.setAttribute('aria-label', w.overview)
    const active = tasks.filter((t) => !t.finished)
    if (online) summarize(counts, active, state, w)
    const occupied = !state.prepared && active.some((t) => t.hasPage)
    const key = JSON.stringify([
      state.language,
      state.connection,
      state.prepared,
      state.preparing,
      state.windowVisible,
      state.returnReceipt,
      occupied,
    ])
    tasks.forEach((t, i) => {
      let item = tiles.get(t.id)
      if (!item) {
        item = tile(t.id)
        tiles.set(t.id, item)
      }
      if (board.children[i] !== item.el) board.insertBefore(item.el, board.children[i] ?? null)
      item.update(t, state, w, occupied, shared !== key)
    })
    shared = key
    if (state.focusTask) tiles.get(state.focusTask)?.el.scrollIntoView({ block: 'nearest' })
  }
}
