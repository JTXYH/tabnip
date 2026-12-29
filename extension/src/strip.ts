import type { mascotArt, Shape } from './mascot.js'
import type { Motion } from './motion.js'

export interface StripState {
  round: number
  phase: 'running' | 'verify' | 'manual' | 'paused' | 'human' | 'returned'
  language: 'zh' | 'en'
  agent: string
  motion: Motion
  activity: string
  error?: string
}

// Chrome serializes this whole function into the extension's isolated world.
// Keep the passive edge and the small interactive surface in separate closed roots.
export function mountStrip(origin: string, name: string, art: typeof mascotArt) {
  const url = new URL(location.href)
  if (
    window.top !== window ||
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    url.origin !== origin ||
    url.username ||
    url.password
  )
    return
  const port = chrome.runtime.connect({ name })
  const overlays = globalThis as typeof globalThis & { [key: symbol]: HTMLElement | undefined }
  const key = Symbol.for('Tabnip.strip')
  const host = document.createElement('div')
  const root = host.attachShadow({ mode: 'closed' })
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(`
    :host {
      all: initial !important; direction: ltr !important; position: fixed !important;
      inset: 0 !important; z-index: 2147483647 !important; contain: strict !important;
      display: block !important; pointer-events: none !important; user-select: none !important;
      color-scheme: light dark !important;
    }
    :host::before, :host::after { content: none !important }
    * { box-sizing: border-box }
    [hidden] { display: none !important }

    .dock {
      --surface: light-dark(#20232b,#292e39); --quiet: #c6d0df; --pad: min(19px,4vh);
      position: absolute; bottom: var(--pad); left: 50%; transform: translateX(-50%);
      width: 398px; max-width: calc(100% - 24px); color: #f7f9ff;
      font: 13px/1.45 -apple-system,BlinkMacSystemFont,"PingFang SC","Segoe UI",sans-serif;
    }
    .dock:lang(en) { width: 440px }
    .bar {
      display: flex; align-items: center; min-height: 66px; gap: 9px; pointer-events: auto;
      padding: 6px 10px 6px 11px; background: var(--surface); border: 1px solid #ffffff24;
      border-radius: 22px; box-shadow: 0 9px 24px #10182833,0 2px 6px #1d24362b;
    }
    button {
      display: flex; align-items: center; justify-content: center; gap: 5px;
      margin: 0; padding: 0; border: 0; background: transparent; cursor: pointer;
      white-space: nowrap; color: inherit; font: inherit; font-weight: 550; border-radius: 11px;
    }
    button:focus-visible { outline: 2px solid var(--quiet); outline-offset: 2px }
    button:disabled { cursor: default; opacity: .7 }
    .grip { flex: none; display: grid; place-items: center; width: 13px; height: 34px;
      cursor: grab; touch-action: none }
    .grip:active { cursor: grabbing }
    .grip::after { content: ""; width: 10px; height: 20px; opacity: .58;
      background: radial-gradient(circle,var(--quiet) 1px,transparent 1.5px) 0 0 / 5px 5px }
    .cat { flex: none; width: 56px; height: 51px }
    .copy { display: grid; gap: 2px; flex: 1; min-width: 0 }
    .copy > * { overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
    strong { font-size: 14px; font-weight: 600 }
    .activity { color: #adcaff; font-size: 12px; line-height: 1.5; font-weight: 450;
      font-variant-numeric: tabular-nums }
    .need .activity { color: #ffc471 }
    .quiet .activity, .confirming .activity { color: var(--quiet) }
    .activity.error { color: #ffaaa5 }
    .buttons { flex: none; display: flex; gap: 7px }
    .buttons button { height: 36px }
    .buttons svg { width: 17px; height: 17px; stroke: currentColor; stroke-width: 1.9;
      fill: none; stroke-linecap: round; stroke-linejoin: round; pointer-events: none }
    .main,.confirm { min-width: 85px; padding: 0 11px; color: white; background: #3164ee }
    .main:enabled:hover { background: #2457dc }
    .stop,.cancel { color: var(--quiet); width: 69px }
    .stop svg { color: #ffaaa5 }
    .stop:hover,.cancel:hover { background: #c6d0df21 }
    .confirm { background: #c6373c }
    .confirm:hover { background: #ad252a }
    .dock.fold { width: max-content }
    .fold .bar { min-height: 51px; padding: 4px 7px; gap: 7px; border-radius: 19px }
    .fold .cat { width: 45px; height: 42px }
    .fold:not(.confirming) .copy { display: none }
    .fold.confirming .copy {
      position: absolute; right: 0; bottom: calc(100% + 5px); background: var(--surface);
      border-radius: 13px; padding: 8px 12px; box-shadow: 0 4px 14px #0002;
    }
    .top { bottom: auto; top: var(--pad) }
    .top.fold.confirming .copy { top: calc(100% + 5px); bottom: auto }
    @media (max-width: 420px) {
      .dock { max-width: calc(100% - 12px) }
      .bar { gap: 5px; padding: 6px; min-height: 56px; border-radius: 17px }
      .grip { width: 9px }
      .cat { width: 42px; height: 43px }
      .buttons { gap: 3px }
      .buttons button { font-size: 12px }
      .main,.confirm { min-width: 65px; padding: 0 7px }
      .stop,.cancel { width: 56px; gap: 3px }
      .buttons:lang(en) svg { display: none }
      strong { font-size: 13px }
      .activity { font-size: 11.5px }
    }
    @media (max-width: 325px) {
      .bar { flex-wrap: wrap }
      .copy { min-width: 105px }
      .buttons { margin-left: auto }
    }
    @media (pointer: coarse) { .buttons button { min-height: 44px } }
    @media (forced-colors: active) { .bar,button { border: 1px solid ButtonText } }
    @media print { :host { display: none !important } }
    ${art.css}
  `)
  root.adoptedStyleSheets = [sheet]

  function make<K extends keyof HTMLElementTagNameMap>(tag: K, parent: Node, cls = '') {
    const item = document.createElement(tag)
    item.className = cls
    parent.appendChild(item)
    return item
  }
  function button(parent: Node, cls = '') {
    const item = make('button', parent, cls)
    item.type = 'button'
    return item
  }

  function draw([tag, attrs, ...children]: Shape): SVGElement {
    const element = document.createElementNS('http://www.w3.org/2000/svg', tag)
    for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, String(value))
    for (const child of children) element.append(draw(child))
    return element
  }
  function icon(path: string) {
    return draw(['svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, ['path', { d: path }]])
  }
  const hand = icon(
    'M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 5.5v-2a1.5 1.5 0 1 1 3 0V12M14 5.5a1.5 1.5 0 0 1 3 0V12M17 7.5a1.5 1.5 0 0 1 3 0V16a6 6 0 0 1-6 6h-2a6 6 0 0 1-5-2.7L3.5 13a1.7 1.7 0 0 1 2.8-1.9L8 13',
  )
  const back = icon('M9 14l-4-4 4-4M5 10h11a4 4 0 1 1 0 8h-1')
  const square = icon('M7.5 5h9Q19 5 19 7.5v9q0 2.5-2.5 2.5h-9Q5 19 5 16.5v-9Q5 5 7.5 5Z')
  const dock = make('div', root, 'dock')
  dock.setAttribute('role', 'group')
  dock.setAttribute('aria-label', 'Tabnip')
  const bar = make('div', dock, 'bar')
  const grip = make('span', bar, 'grip')
  const cat = button(bar, 'cat')
  const face = draw(art.face)
  cat.append(face)
  const copy = make('div', bar, 'copy')
  copy.id = 'caption'
  const title = make('strong', copy)
  const activity = make('span', copy, 'activity')
  const buttons = make('div', bar, 'buttons')
  const main = button(buttons, 'main')
  const stop = button(buttons, 'stop')
  const confirm = button(buttons, 'confirm')
  const cancel = button(buttons, 'cancel')
  cancel.setAttribute('aria-describedby', copy.id)
  confirm.hidden = cancel.hidden = true

  function createGlow() {
    const frame = document.createElement('div')
    frame.setAttribute('aria-hidden', 'true')
    frame.inert = true
    const root = frame.attachShadow({ mode: 'closed' })
    const sheet = new CSSStyleSheet()
    // Only the four narrow bands animate. The soft inset light stays static.
    sheet.replaceSync(`
      :host {
        all: initial !important;
        position: fixed !important;
        inset: 0 !important;
        z-index: 2147483647 !important;
        display: block !important;
        pointer-events: none !important;
        user-select: none !important;
        contain: strict !important;
      }
      :host::before, :host::after { content: none !important }
      div {
        --edge: clamp(24px, 6.6vmin, 76px);
        position: absolute;
        inset: 0;
        overflow: clip;
        pointer-events: none;
        box-shadow:
          inset 0 0 0 1.5px rgb(32 134 255 / 68%),
          inset 0 0 15px 1px rgb(18 128 255 / 27%),
          inset 0 0 var(--edge) 3px rgb(23 113 246 / 31%);
      }
      i {
        position: absolute;
        width: 86%;
        height: var(--edge);
        left: 7%;
        top: 0;
        background: radial-gradient(ellipse farthest-side at var(--source),
          rgb(63 174 255 / 68%), rgb(30 127 255 / 32%) 42%, transparent 100%);
        animation: along 5.2s ease-in-out infinite alternate;
      }
      i:nth-child(1) { --source: 50% 0% }
      i:nth-child(2), i:nth-child(4) {
        width: var(--edge);
        height: 86%;
        top: 7%;
        animation-name: down;
      }
      i:nth-child(2) { --source: 100% 50%; left: auto; right: 0; animation-delay: -2.6s }
      i:nth-child(3) { --source: 50% 100%; top: auto; bottom: 0; animation-delay: -5.2s }
      i:nth-child(4) { --source: 0% 50%; left: 0; animation-delay: -7.8s }
      @keyframes along {
        from { transform: translateX(-53%); opacity: .65 }
        50% { opacity: 1 }
        to { transform: translateX(53%); opacity: .65 }
      }
      @keyframes down {
        from { transform: translateY(53%); opacity: .65 }
        50% { opacity: 1 }
        to { transform: translateY(-53%); opacity: .65 }
      }
      @media (prefers-reduced-motion: reduce), (forced-colors: active) {
        i { display: none }
      }
      @media (forced-colors: active) {
        div { outline: 2px solid Highlight; outline-offset: -2px }
      }
      @media print { :host { display: none !important } }
    `)
    root.adoptedStyleSheets = [sheet]
    const edge = document.createElement('div')
    for (let i = 0; i < 4; i++) edge.append(document.createElement('i'))
    root.append(edge)
    return frame
  }

  let state: StripState | undefined
  let glow: HTMLDivElement | undefined
  let pressed: HTMLButtonElement | undefined
  let drag: { id: number; offset: number; height: number; y: number } | undefined

  function caption() {
    if (!state) return
    const { phase, language, agent, error } = state
    const zh = language === 'zh'
    let heading = agent
    let detail = error || state.activity
    if (!confirm.hidden) {
      heading = zh ? '停止当前任务？' : 'Stop this task?'
      detail = zh ? '页面会保留' : 'This tab stays open'
    } else if (phase === 'human') heading = zh ? '由你操作' : 'You’re in control'
    if (title.textContent !== heading) title.title = title.textContent = heading
    if (activity.textContent !== detail) activity.title = activity.textContent = detail
    activity.classList.toggle('error', confirm.hidden && !!error)
    const expand = zh ? '展开操作条' : 'Expand controls'
    const fold = zh ? '精简操作条' : 'Compact controls'
    const hint = (dock.classList.contains('fold') ? expand : fold) + ' · ' + detail
    if (cat.title !== hint) {
      cat.title = hint
      cat.setAttribute('aria-label', hint)
    }
  }
  function asking(value: boolean) {
    if (dock.classList.contains('confirming') === value) return
    pressed = undefined
    dock.classList.toggle('confirming', value)
    main.hidden = stop.hidden = value
    confirm.hidden = cancel.hidden = !value
    caption()
  }
  function folded(value: boolean) {
    asking(false)
    dock.classList.toggle('fold', value)
    cat.setAttribute('aria-expanded', String(!value))
    caption()
  }
  function place() {
    if (document.hidden || !state) {
      pressed = undefined
      asking(false)
      host.remove()
      glow?.remove()
      return
    }
    if (state.phase === 'running' || state.phase === 'verify') {
      glow ??= createGlow()
      if (!glow.isConnected) document.documentElement.append(glow)
    } else glow?.remove()
    if (!host.isConnected) document.documentElement.append(host)
    overlays[key] = host
  }
  function clean() {
    state = undefined
    place()
    if (overlays[key] === host) delete overlays[key]
    document.removeEventListener('visibilitychange', place)
    window.removeEventListener('pagehide', leave)
  }
  function leave() {
    clean()
    port.disconnect()
  }
  window.addEventListener('pagehide', leave, { once: true })
  document.addEventListener('visibilitychange', place)
  port.onDisconnect.addListener(clean)

  port.onMessage.addListener((next: StripState) => {
    const { phase, round, language, error } = next
    const run = phase === 'running' || phase === 'verify'
    const stillRunning = run && (state?.phase === 'running' || state?.phase === 'verify')
    // Activity updates must not close the question, transfer focus, or restart
    // a repeated animation. A new ownership round invalidates pending input.
    const reset =
      state?.round !== round ||
      (!stillRunning && state.phase !== phase) ||
      state.language !== language ||
      error
    if (reset) pressed = undefined
    state = next
    const motion = error ? 'error' : next.motion
    if (cat.dataset.motion !== motion) {
      if (cat.dataset.motion) face.lastElementChild!.remove()
      face.append(draw(art.props[motion]))
      cat.dataset.motion = motion
    }
    if (reset) {
      const zh = language === 'zh'
      const need = phase === 'manual' || phase === 'paused'
      dock.lang = language
      dock.classList.toggle('need', need)
      dock.classList.toggle('quiet', !run && !need)
      main.disabled = phase === 'returned'
      if (phase === 'returned') main.replaceChildren(zh ? '交还中' : 'Returning')
      else if (phase === 'human') main.replaceChildren(back, zh ? '交还' : 'Return')
      else main.replaceChildren(hand, zh ? '接管' : 'Take over')
      stop.replaceChildren(square, zh ? '停止' : 'Stop')
      cancel.textContent = zh ? '取消' : 'Cancel'
      confirm.textContent = zh ? '确认停止' : 'Confirm stop'
      confirm.setAttribute(
        'aria-label',
        zh ? '确认停止当前任务，保留页面' : 'Confirm stop and keep this tab',
      )
      folded(false)
      place()
    } else caption()
  })

  // Shadow DOM isolates the controls but is not proof of visibility. Recheck
  // both the document hit and the internal target on a trusted interaction.
  function visible(button: HTMLButtonElement) {
    if (
      !state ||
      (buttons.hidden && button !== cat) ||
      document.hidden ||
      overlays[key] !== host ||
      host.parentNode !== document.documentElement ||
      !button.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    )
      return false
    const { left, top, width, height } = button.getBoundingClientRect()
    const x = left + width / 2
    const y = top + height / 2
    return document.elementFromPoint(x, y) === host && root.elementFromPoint(x, y) === button
  }

  function focus(button: HTMLButtonElement) {
    button.focus({ preventScroll: true })
  }
  dock.addEventListener('pointerdown', (e) => {
    pressed =
      e.isTrusted && e.button === 0 && e.target instanceof HTMLButtonElement && visible(e.target)
        ? e.target
        : undefined
  })
  dock.addEventListener('pointercancel', () => {
    pressed = undefined
  })
  dock.addEventListener('keydown', (e) => {
    if (!e.isTrusted) return
    if (e.key === 'Escape' && !confirm.hidden) {
      asking(false)
      focus(stop)
      e.stopPropagation()
    }
    if (!e.repeat && (e.key === 'Enter' || e.key === ' ') && e.target instanceof HTMLButtonElement)
      pressed = e.target
  })
  dock.addEventListener('focusout', (e) => {
    // Swapping the two action buttons can blur the previous one synchronously.
    if (e.target instanceof HTMLButtonElement && e.target.hidden) return
    if (!(e.relatedTarget instanceof Node && dock.contains(e.relatedTarget))) asking(false)
  })
  dock.addEventListener('click', (e) => {
    const b = e.target
    if (!e.isTrusted || !(b instanceof HTMLButtonElement) || !state) return
    e.stopPropagation()
    const valid = pressed === b
    pressed = undefined
    if (!valid || b.hidden || b.disabled || !visible(b)) return
    const { phase, round } = state
    if (b === stop) {
      asking(true)
      focus(cancel)
    } else if (b === cancel) {
      asking(false)
      focus(stop)
    } else if (b === cat) {
      folded(!dock.classList.contains('fold'))
      focus(cat)
    } else {
      if (e.detail > 1) return
      let op
      if (b === confirm && !confirm.hidden) op = 'stop'
      else if (b === main && confirm.hidden && phase !== 'returned')
        op = phase === 'human' ? 'give' : 'take'
      else return
      asking(false)
      try {
        port.postMessage({ op, round })
      } catch {
        leave()
      }
    }
  })

  grip.addEventListener('pointerdown', (e) => {
    if (!e.isTrusted || !e.isPrimary || e.button !== 0) return
    asking(false)
    const { top, height } = dock.getBoundingClientRect()
    grip.setPointerCapture(e.pointerId)
    drag = { id: e.pointerId, offset: e.clientY - top, height, y: top }
  })
  grip.addEventListener('pointermove', (e) => {
    if (!e.isTrusted || drag?.id !== e.pointerId) return
    drag.y = Math.max(0, Math.min(innerHeight - drag.height, e.clientY - drag.offset))
    dock.style.top = drag.y + 'px'
    dock.style.bottom = 'auto'
  })
  grip.addEventListener('lostpointercapture', (e) => {
    if (drag?.id !== e.pointerId) return
    dock.classList.toggle('top', drag.y + drag.height / 2 < innerHeight / 2)
    dock.style.removeProperty('top')
    dock.style.removeProperty('bottom')
    drag = undefined
  })
}
