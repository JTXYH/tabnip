import { lang, pattern, type PopupState, type PopupTask } from './protocol.js'
import { createOverview } from './overview.js'
import { strings } from './words.js'
import { openSettings } from './settings-tab.js'

const port = chrome.runtime.connect({ name: 'task-card' })
let words = strings(lang(chrome.i18n.getUILanguage()))
let current: PopupState | undefined
let viewing: { id: string; round: number } | undefined
const stopping = new Map<string, HTMLButtonElement>()
const finished = new Map<
  string,
  { task: PopupTask; index: number; timer: ReturnType<typeof setTimeout> }
>()
const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const main = byId('body')
const actions = byId('actions')
const hint = byId('hint')
const error = byId('error')
const overview = createOverview(async (task, op, b) => {
  if (!current?.tasks.includes(task) || finished.has(task.id)) return
  error.textContent = ''
  b.disabled = true
  try {
    if (op === 'approve') {
      const granted = await chrome.permissions.contains({ origins: [pattern(task.origin)] })
      // A change of task, round, permission scope or controls detaches the button.
      if (!b.isConnected) return
      if (!granted) {
        error.textContent = words.permission
        return
      }
    }
    viewing = op === 'watch' ? { id: task.id, round: task.round } : undefined
    port.postMessage({ op, task: task.id, round: task.round })
    if (op === 'stop') stopping.set(task.id, b)
  } catch {
    if (b.isConnected) error.textContent = words.error
  } finally {
    b.disabled = stopping.get(task.id) === b
  }
})

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', style = '') {
  const el = document.createElement(tag)
  if (text) el.textContent = text
  if (style) el.className = style
  return el
}

function connectButton(title: string) {
  const b = element('button', title)
  b.id = 'connect'
  const glyph = element('i', '', 'icon')
  glyph.setAttribute('aria-hidden', 'true')
  b.prepend(glyph)
  b.addEventListener('click', (e) => {
    if (!e.isTrusted || b.disabled || !b.isConnected || !current) return
    error.textContent = ''
    port.postMessage({ op: 'connect' })
  })
  actions.append(b)
}

function copyButton(value: string) {
  const id = 'copyId'
  const copy = element('button')
  copy.id = id
  const label = element('span', words[id])
  label.setAttribute('aria-live', 'polite')
  copy.append(label)
  let writing = false
  copy.addEventListener('click', async (event) => {
    if (!event.isTrusted || !copy.isConnected || !current || writing) return
    writing = true
    error.textContent = ''
    label.textContent = words[id]
    try {
      await window.navigator.clipboard.writeText(value)
      if (copy.isConnected) label.textContent = words.copied
    } catch {
      if (copy.isConnected) error.textContent = words.manualCopy
    } finally {
      writing = false
    }
  })
  return copy
}

function identifier(label: string, value: string) {
  const title = element('p', label, 'note')
  title.append(copyButton(value))
  main.append(title, element('code', value))
}

let lastPanel = ''
function render(s: PopupState) {
  const previous = current
  current = s
  const { tasks, focusTask, ...panel } = s
  const online = s.connection === 'connected'
  if (!previous || previous.language !== s.language || previous.connection !== s.connection) {
    document.documentElement.lang = s.language
    words = strings(s.language)
    byId('connection').textContent = words[s.connection]
    byId('connection').dataset.live = String(online)
    byId('prefs').title = words.preferences
    byId('prefs').setAttribute('aria-label', words.preferences)
    byId('prefsLabel').textContent = words.preferences
    error.textContent = ''
  }
  // A completed task is no longer actionable. Keep its final frame in place
  // briefly, without retaining a full task in the worker or blocking siblings.
  const rows: (PopupTask & { finished?: true })[] = [...tasks]
  for (const { task, index, timer } of finished.values()) {
    const live = rows.findIndex((t) => t.id === task.id)
    if (live !== -1 && rows[live]?.round !== task.round) {
      clearTimeout(timer)
      finished.delete(task.id)
      continue
    }
    rows.splice(live !== -1 ? live : index, live !== -1 ? 1 : 0, {
      ...task,
      motion: 'done',
      finished: true,
    })
  }
  overview({ ...panel, tasks: rows, focusTask: previous ? undefined : focusTask }, words)
  for (const [id, b] of stopping) if (!b.isConnected) stopping.delete(id)
  byId('connection').hidden = online && rows.length > 0
  byId('panel').hidden = online && rows.length > 0
  if (byId('panel').hidden) {
    document.body.dataset.phase = 'tasks'
    if (!lastPanel) return
    lastPanel = ''
    main.replaceChildren()
    actions.replaceChildren()
    hint.textContent = ''
    return
  }
  // Unrelated window state changes must not interrupt copy feedback or keyboard focus.
  const key = JSON.stringify([
    s.connection,
    s.language,
    online ? s.automatic : s.profile,
    s.connection === 'pair' && s.pairRequest,
  ])
  if (key === lastPanel) return
  lastPanel = key
  const w = words
  const c = s.connection
  const heading = byId('heading')
  document.body.dataset.phase = online ? 'idle' : c
  byId('art').hidden = c !== 'offline'
  main.replaceChildren()
  actions.replaceChildren()
  hint.textContent = ''
  error.textContent = ''
  if (!online) {
    heading.textContent = c === 'offline' ? w.welcome : w[c]
    if (c === 'pair' && s.pairRequest) {
      main.append(element('p', w.pairHint))
      if (s.profile) main.append(element('p', w.profile + ' · ' + s.profile, 'note'))
      hint.textContent = w.pairExpiry
      for (const op of ['cancelPair', 'confirmPair'] as const) {
        const b = element('button', op === 'confirmPair' ? w.confirmPair : w.cancelStop)
        b.id = op
        b.addEventListener('click', (event) => {
          if (
            !event.isTrusted ||
            !b.isConnected ||
            b.disabled ||
            current?.connection !== 'pair' ||
            !s.pairRequest ||
            current.pairRequest !== s.pairRequest
          )
            return
          for (const button of actions.querySelectorAll('button')) button.disabled = true
          port.postMessage({ op, request: s.pairRequest })
        })
        actions.append(b)
      }
    } else if (c === 'mismatch' || c === 'version') {
      main.append(element('p', c === 'mismatch' ? w.reset : w.update))
      if (c === 'mismatch' && s.profile) identifier(w.profile + ' ID', s.profile)
      connectButton(w.refresh)
    } else if (c === 'offline') {
      main.append(element('p', w.setup))
      identifier(w.extensionId, chrome.runtime.id)
      connectButton(w.connect)
    }
  } else {
    heading.textContent = w.prepared
    main.append(element('p', w.connected))
    const setup = element('button', s.automatic ? w.manageAutomatic : w.setupAutomatic)
    setup.id = 'setupAutomatic'
    const arrow = element('i', '', 'icon')
    arrow.setAttribute('aria-hidden', 'true')
    setup.append(arrow)
    setup.addEventListener('click', showSettings)
    actions.append(setup)
  }
}

let openingSettings = false
async function showSettings(e: MouseEvent) {
  if (!e.isTrusted || !current || openingSettings) return
  openingSettings = true
  try {
    await openSettings(current.reserved)
    window.close()
  } catch {
    error.textContent = words.openSettingsManually
    error.append(element('code', chrome.runtime.getURL('options.html')))
  } finally {
    openingSettings = false
  }
}
byId('prefs').addEventListener('click', showSettings)

port.onMessage.addListener((msg) => {
  if (msg.type === 'state' || msg.type === 'update') {
    const { tasks: incoming, ...rest } = msg.value as PopupState
    if (msg.type === 'update' && current) {
      const changed = new Map(incoming.map((task) => [task.id, task]))
      render({ ...rest, tasks: current.tasks.map((task) => changed.get(task.id) ?? task) })
    } else render({ ...rest, tasks: incoming })
  }
  if (msg.type === 'finished' && current && !finished.has(msg.task)) {
    const index = current.tasks.findIndex((t) => t.id === msg.task && t.round === msg.round)
    const task = current.tasks[index]
    if (!task) return
    const timer = setTimeout(() => {
      finished.delete(task.id)
      if (current) render(current)
    }, 1600)
    finished.set(task.id, { task, index, timer })
    render(current)
  }
  if (
    msg.type === 'shown' &&
    viewing &&
    viewing.id === msg.task &&
    viewing.round === msg.round &&
    current?.tasks.some((t) => t.id === msg.task && t.round === msg.round) &&
    !finished.has(msg.task)
  )
    window.close()
  if (
    msg.type === 'error' &&
    (!msg.task ||
      current?.tasks.some(
        (t) => t.id === msg.task && (msg.round === undefined || t.round === msg.round),
      ))
  ) {
    if (viewing?.id === msg.task) viewing = undefined
    const stop = stopping.get(msg.task)
    if (stop) {
      stop.disabled = false
      stopping.delete(msg.task)
    }
    error.textContent =
      msg.code === 'scope' ? words.scope : msg.code === 'window' ? words.window : words.error
  }
})
port.onDisconnect.addListener(() => {
  current = undefined
  document.body.dataset.phase = 'offline'
  stopping.clear()
  for (const item of finished.values()) clearTimeout(item.timer)
  finished.clear()
  overview(undefined, words)
  byId('panel').hidden = true
  byId('connection').hidden = false
  byId('connection').textContent = words.offline
  byId('connection').dataset.live = 'false'
  error.textContent = words.offline
  main.replaceChildren()
  hint.textContent = ''
  lastPanel = ''
  actions.replaceChildren()
})
