import { lang, pattern, type Box, type PopupState, type Preview } from './protocol.js'
import { strings, type Words } from './words.js'
import { PreviewPlayer } from './preview.js'

const port = chrome.runtime.connect({ name: 'task-card' })
let words = strings(lang(chrome.i18n.getUILanguage()))
let current: PopupState | undefined
const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const main = byId('body'),
  actions = byId('actions'),
  preview = byId('preview'),
  hint = byId('hint')
const settings = byId('settings')
const notify = byId<HTMLInputElement>('notify')
const error = byId('error')
const waiting = byId('waiting')
function prepare(s: PopupState) {
  hint.textContent = words.standbyHint
  button('prepare', s.preparing ? words.preparing : words.prepare)
  byId<HTMLButtonElement>('prepare').disabled = s.preparing
}
let lastSeq = -1,
  lastTask = '',
  stale: ReturnType<typeof setTimeout> | undefined
const player = new PreviewPlayer((frame) => draw(frame, words))
const motion = matchMedia('(prefers-reduced-motion: no-preference)')
function resetPreview() {
  player.reset()
  lastSeq = -1
  clearTimeout(stale)
  preview.replaceChildren()
}
function updatePreview(s: PopupState) {
  if (
    document.hidden ||
    !settings.hidden ||
    s.connection !== 'connected' ||
    !s.task ||
    !['running', 'verify'].includes(s.task.phase)
  )
    return resetPreview()
  player.push(s.preview, motion.matches)
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', style = '') {
  const el = document.createElement(tag)
  if (text) el.textContent = text
  if (style) el.className = style
  return el
}

function pct(n: number) {
  return (Math.max(0, Math.min(1, n)) * 100).toFixed(2) + '%'
}
function rect(b: Box, target = false) {
  const el = element('div', '', target ? 'box target' : 'box')
  Object.assign(el.style, { left: pct(b.x), top: pct(b.y), width: pct(b.w), height: pct(b.h) })
  return el
}

function draw(p: Preview | undefined, t: Words) {
  if (p && Date.now() - p.time >= 15000) p = undefined
  if (p && p.sequence === lastSeq && preview.childElementCount) return
  const prior = preview.querySelector<HTMLElement>('.pointer')
  const animate = lastSeq !== -1
  clearTimeout(stale)
  preview.replaceChildren()
  const label = element('div', '', 'caption')
  const lock = element('span', t.locked)
  lock.prepend(element('i', '', 'icon'))
  label.append(element('b', p ? t[p.action] : t.waiting), lock)
  const stage = element('div', '', 'stage')
  preview.append(label, stage)
  if (!p || !Number.isFinite(p.aspect) || p.aspect <= 0) {
    stage.textContent = t.first
    lastSeq = -1
    return
  }
  stale = setTimeout(() => draw(undefined, words), 15000 - (Date.now() - p.time))
  lastSeq = p.sequence
  const view = element('div', '', 'viewport ' + p.action)
  const width = Math.min(292, 132 * p.aspect)
  view.style.width = width + 'px'
  view.style.height = width / p.aspect + 'px'
  for (const box of p.lines ?? []) {
    const line = rect(box)
    line.className = 'line'
    view.append(line)
  }
  for (const box of p.boxes) view.append(rect(box))
  if (!p.boxes.length && !p.target && !p.lines?.length) {
    stage.textContent = t.only
    return
  }
  const frame = element('div', '', 'frame')
  frame.append(view)
  stage.append(frame)
  if (p.target) {
    const target = p.target
    view.append(rect(target, true))
    const pointer = element('div', '', 'pointer')
    const left = pct(target.x + target.w / 2),
      top = pct(target.y + target.h / 2)
    pointer.style.left = animate ? prior?.style.left || '48%' : left
    pointer.style.top = animate ? prior?.style.top || '68%' : top
    view.append(pointer)
    if (p.action === 'click' && animate) {
      const pulse = element('div', '', 'pulse')
      Object.assign(pulse.style, { left, top })
      view.append(pulse)
    }
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (pointer.isConnected) Object.assign(pointer.style, { left, top })
      }),
    )
  }
}

function button(id: string, title: string, secondary = false) {
  const b = element('button', title, secondary ? 'secondary' : '')
  b.id = id
  const glyph = element('i', '', 'icon')
  glyph.setAttribute('aria-hidden', 'true')
  b.prepend(glyph)
  const task = current?.task
  b.addEventListener('click', async (e) => {
    if (!e.isTrusted || b.disabled) return
    error.textContent = ''
    b.disabled = true
    try {
      if (id === 'approve' && task) {
        const granted = await chrome.permissions.request({ origins: [pattern(task.origin)] })
        if (!granted) {
          error.textContent = words.permission
          return
        }
      }
      port.postMessage({ op: id, task: task?.id, round: task?.round })
    } catch {
      error.textContent = words.error
    } finally {
      b.disabled = false
    }
  })
  actions.append(b)
}

function command(label: string, cmd: string) {
  const title = element('p', label, 'note')
  title.prepend(element('i', '', 'icon'))
  main.append(title, element('code', cmd))
}

function render(s: PopupState) {
  const focus = document.activeElement?.id
  const previous = current
  current = s
  document.documentElement.lang = s.language
  words = strings(s.language)
  const w = words,
    c = s.connection,
    task = s.task
  const online = c === 'connected'
  const heading = byId('heading')
  if (
    previous?.connection !== c ||
    previous.language !== s.language ||
    previous.task?.phase !== task?.phase
  ) {
    byId('connection').textContent = w[c]
    byId('connection').dataset.live = String(online)
    byId('prefs').title = w.preferences
    byId('prefs').setAttribute('aria-label', w.preferences)
    byId('settings-title').textContent = w.preferences
  }
  const phase = online ? (task?.phase ?? 'idle') : c
  document.body.dataset.phase = phase
  // A read or action arriving during pointer-down must not replace the
  // Stop or Take over button under the user's pointer.
  if (
    online &&
    previous?.connection === c &&
    task &&
    previous.task?.id === task.id &&
    previous.task.round === task.round &&
    previous.notify === s.notify &&
    ['running', 'verify'].includes(phase) &&
    ['running', 'verify'].includes(previous.task.phase) &&
    previous.language === s.language
  ) {
    if (previous.task.phase !== phase) {
      heading.textContent = w[task.phase]
      hint.textContent = phase === 'verify' ? w.verifying : w.stopped
    }
    updatePreview(s)
    return
  }
  byId('art').hidden = !['offline', 'idle', 'human', 'manual', 'paused', 'returned'].includes(phase)
  const site = byId('site')
  site.hidden = !task || !online
  site.querySelector('bdi')!.textContent =
    (task?.origin.replace(/^https:\/\//, '') ?? '') + (s.path && s.path !== '/' ? s.path : '')
  byId('profile').textContent = s.profile ? w.profile + ' · ' + s.profile : ''
  byId('notify-label').textContent = w.notifications
  notify.checked = s.notify
  byId('disconnect').textContent = w.disconnect
  byId('disconnect').hidden = Boolean(task) || c === 'offline'
  byId('release').textContent = w.release
  byId('release').hidden = !s.prepared || !!task || s.preparing
  if (!settings.hidden) void sites()
  main.replaceChildren()
  actions.replaceChildren()
  hint.textContent = ''
  error.textContent = ''
  waiting.replaceChildren()
  if (!online || !task || !['running', 'verify'].includes(task.phase) || lastTask !== task.id)
    resetPreview()
  lastTask = task?.id ?? ''
  if (!online) {
    heading.textContent = c === 'offline' ? w.welcome : w[c]
    if (c === 'pair' && s.code) {
      main.append(
        element('p', w.pairHint),
        element('code', 'drivemytab --profile ' + s.profile + ' pair'),
      )
      const pin = element('p', s.code, 'pin')
      pin.setAttribute('aria-label', w.pairCode + ' ' + s.code)
      main.append(pin)
      hint.textContent = w.code
    } else if (c === 'mismatch' || c === 'version') {
      main.append(element('p', c === 'mismatch' ? w.reset : w.update))
      if (c === 'mismatch') command(w.install, 'drivemytab forget ' + s.profile)
      button('connect', w.refresh)
    } else if (c === 'offline') {
      main.append(element('p', w.setup))
      command(w.install, 'drivemytab install ' + chrome.runtime.id)
      button('connect', w.connect)
    }
    if (task) button('stop', w.stop, true)
  } else if (!task && !s.prepared) {
    heading.textContent = w.standby
    prepare(s)
  } else if (!task) {
    heading.textContent = w.prepared
    main.append(element('p', w.readyHint))
    command(
      w.example,
      s.language === 'zh'
        ? 'drivemytab start https://example.org 示例'
        : 'drivemytab start https://example.org Demo',
    )
  } else {
    const phase = task.phase
    heading.textContent = w[phase]
    main.append(element('p', task.summary, 'summary'))
    if (phase === 'approval') {
      if (s.prepared) {
        const scope = element('p', task.interact ? w.noticeWrite : w.noticeRead, 'scope')
        scope.prepend(element('i', '', 'icon'))
        main.append(scope)
        hint.textContent = w.about
        button('approve', w.approve)
      } else prepare(s)
      button('stop', w.cancel, true)
    } else {
      if (phase === 'human') {
        main.append(element('p', w.humanHint))
        if (task.reason === 'scope' || task.reason === 'permission') hint.textContent = w[task.reason]
        button('give', w.give)
      } else {
        if (phase === 'returned') main.append(element('p', w.returnedHint))
        else if (phase === 'running' || phase === 'verify') {
          updatePreview(s)
          hint.textContent = phase === 'verify' ? w.verifying : w.stopped
        } else if (task.reason) main.append(element('p', w[task.reason]))
        if (task.hasPage && task.reason !== 'moved' && task.reason !== 'permission')
          button('take', w.take)
      }
      if (task.hasPage && ['manual', 'paused', 'human', 'returned'].includes(phase)) {
        waiting.textContent = s.waiting ? w.listening : w.missed
        if (s.waiting) waiting.prepend(element('i', '', 'icon'))
        if (!s.waiting) waiting.append(element('code', 'drivemytab wait ' + task.id))
      }
      button('stop', w.stop, true)
    }
  }
  if (focus && actions.querySelector('button') && document.activeElement === document.body)
    document.getElementById(focus)?.focus({ preventScroll: true })
}

async function sites() {
  const list = byId('sites')
  const permissions = await chrome.permissions.getAll()
  list.replaceChildren()
  byId('access').textContent = permissions.origins?.length ? words.remove : words.noSites
  for (const origin of permissions.origins ?? []) {
    const item = element('div', '', 'site')
    const revoke = element('button', words.clear, 'secondary')
    revoke.addEventListener('click', async (e) => {
      if (!e.isTrusted) return
      try {
        await chrome.permissions.remove({ origins: [origin] })
        await sites()
      } catch {
        error.textContent = words.error
      }
    })
    item.append(element('span', origin), revoke)
    list.append(item)
  }
}
notify.addEventListener('change', async (e) => {
  if (!e.isTrusted) return
  try {
    const p: chrome.permissions.Permissions = { permissions: ['notifications'] }
    if (notify.checked) notify.checked = await chrome.permissions.request(p)
    else await chrome.permissions.remove(p)
    port.postMessage({ op: 'permissions' })
  } catch {
    notify.checked = Boolean(current?.notify)
    error.textContent = words.error
  }
})
byId('prefs').addEventListener('click', () => {
  settings.hidden = !settings.hidden
  byId('panel').hidden = !settings.hidden
  byId('prefs').setAttribute('aria-expanded', String(!settings.hidden))
  if (!settings.hidden) void sites()
  if (current) updatePreview(current)
})
document.addEventListener('visibilitychange', () => {
  if (current) updatePreview(current)
})
motion.addEventListener('change', () => {
  if (current) updatePreview(current)
})
byId('disconnect').addEventListener('click', (e) => {
  if (e.isTrusted) port.postMessage({ op: 'disconnect' })
})
byId('release').addEventListener('click', (e) => {
  if (e.isTrusted) port.postMessage({ op: 'release' })
})
port.onMessage.addListener((msg) => {
  if (msg.type === 'state') render(msg.value)
  if (msg.type === 'error')
    error.textContent =
      msg.code === 'scope' ? words.scope : msg.code === 'window' ? words.window : words.error
})
port.onDisconnect.addListener(() => {
  current = undefined
  resetPreview()
  error.textContent = words.offline
  actions.replaceChildren()
})
