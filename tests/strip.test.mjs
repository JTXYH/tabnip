import test from 'node:test'
import assert from 'node:assert/strict'
import { Script } from 'node:vm'
import { JSDOM } from 'jsdom'
import { mountStrip } from '../dist/extension/strip.js'
import { createMascot, mascotArt } from '../dist/extension/mascot.js'

function fixture(t) {
  const dom = new JSDOM('<!doctype html><title>Inbox</title><body>Mail', {
    url: 'https://mail.test/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  })
  const w = dom.window
  const d = w.document
  t.after(() => w.close())
  const roots = []
  const attach = w.Element.prototype.attachShadow
  w.Element.prototype.attachShadow = function (args) {
    const root = attach.call(this, args)
    roots.push(root)
    return root
  }
  w.CSSStyleSheet.prototype.replaceSync ??= () => {}
  // jsdom events are always untrusted. Capture the original callbacks as well
  // to exercise both normal dispatch and accepted user input.
  const handlers = {}
  const drag = {}
  const listen = w.HTMLElement.prototype.addEventListener
  w.HTMLElement.prototype.addEventListener = function (type, fn, options) {
    if (this.className === 'dock') handlers[type] = fn
    if (this.className === 'grip') drag[type] = fn
    listen.call(this, type, fn, options)
  }
  const sent = []
  const port = {
    onMessage: { addListener: (fn) => (port.update = fn) },
    onDisconnect: { addListener: (fn) => (port.close = fn) },
    postMessage: (message) => sent.push(message),
  }
  w.chrome = {
    runtime: {
      connect: ({ name }) => {
        assert.equal(name, 'strip')
        return port
      },
    },
  }
  const inject = new Script('(' + mountStrip.toString() + ')').runInContext(dom.getInternalVMContext())
  inject(w.location.origin, 'strip', JSON.parse(JSON.stringify(mascotArt)))
  const get = (selector) => roots[0].querySelector(selector)
  const event = (type, selector, extra) => {
    const target = get(selector)
    target.checkVisibility = () => !target.hidden
    d.elementFromPoint = () => roots[0].host
    roots[0].elementFromPoint = () => target
    handlers[type]({ target, isTrusted: true, button: 0, stopPropagation() {}, ...extra })
  }
  const click = (selector, extra) => {
    event('pointerdown', selector)
    event('click', selector, extra)
  }
  const send = (phase, extra) =>
    port.update({
      round: 1,
      phase,
      language: 'zh',
      agent: '助理',
      activity: '正在阅读',
      motion: 'read',
      ...extra,
    })
  const hide = (value) => {
    Object.defineProperty(d, 'hidden', { value, configurable: true })
    d.dispatchEvent(new w.Event('visibilitychange'))
  }
  return { w, d, roots, port, sent, send, hide, get, event, click, drag }
}

test('the strip waits for state, updates in place and keeps the page separate', (t) => {
  const { d, roots, send } = fixture(t)
  assert.equal(d.querySelector('html > div'), null)
  send('running')
  const [strip, glow] = roots
  assert.equal(strip.mode, 'closed')
  assert.equal(glow.mode, 'closed')
  assert.ok(glow.host.inert && glow.host.isConnected)
  assert.equal(glow.host.getAttribute('aria-hidden'), 'true')
  assert.equal(d.title, 'Inbox')
  assert.equal(d.documentElement.textContent, 'InboxMail')
  const main = strip.querySelector('.main')
  const dock = strip.querySelector('.dock')
  assert.equal(strip.querySelector('strong').textContent, '助理')
  assert.equal(main.textContent, '接管')
  assert.equal(dock.classList.contains('need'), false)
  assert.doesNotMatch(dock.textContent, /仅显示|主动接管/)
  dock.classList.add('fold')
  send('verify', { activity: '核对中' })
  assert.equal(main.textContent, '接管')
  assert.equal(dock.classList.contains('need'), false)
  assert.equal(strip.querySelector('.activity').textContent, '核对中')
  assert.ok(dock.classList.contains('fold'))
  send('running', { round: 2 })
  assert.ok(!dock.classList.contains('fold'))
  for (const phase of ['manual', 'paused']) {
    send(phase)
    assert.equal(main.textContent, '接管')
    assert.equal(dock.classList.contains('need'), true)
    assert.ok(!glow.host.isConnected)
  }
  send('human')
  assert.equal(main.textContent, '交还')
  send('returned', { language: 'en' })
  assert.equal(strip.querySelector('.main'), main)
  assert.equal(main.textContent, 'Returning')
  assert.ok(main.disabled)
  assert.equal(dock.classList.contains('need'), false)
})

test('the same twenty local scenes animate only the current prop in both surfaces', (t) => {
  const { d, w, get, send } = fixture(t)
  const scene = d.createElement('div')
  d.body.append(scene)
  const style = d.createElement('style')
  style.textContent = mascotArt.css
  d.querySelector('head').append(style)
  const cat = createMascot(scene)
  const actions =
    'open read find up down click hover fill select verify think idle loading login confirm blocked human returned paused error done'.split(
      ' ',
    )
  assert.deepEqual(Object.keys(mascotArt.props).sort(), [...actions].sort())
  const face = get('.tn-head')
  for (const motion of actions) {
    send('running', { motion })
    cat.set(motion)
    const svg = get('.tn-cat')
    assert.equal(get('.cat').dataset.motion, motion)
    assert.equal(scene.dataset.motion, motion)
    assert.equal(svg.outerHTML, scene.firstElementChild.outerHTML)
    assert.equal(svg.children.length, 2)
    assert.equal(get('.tn-head'), face)
    assert.equal(svg.querySelector('use,foreignObject,image,script,[href]'), null)
    const prop = svg.lastElementChild
    send('running', { motion, activity: '新进度' })
    assert.equal(svg.lastElementChild, prop)
  }
  const value = (selector, css) => w.getComputedStyle(scene.querySelector(selector))[css]
  cat.set('up')
  assert.equal(value('.tn-scrollpaper', 'animationDirection'), 'reverse')
  cat.set('down')
  assert.notEqual(value('.tn-scrollpaper', 'animationDirection'), 'reverse')
  for (const [mode, badge] of [
    ['login', 'padlock'],
    ['confirm', 'question'],
    ['blocked', 'notice'],
  ]) {
    cat.set(mode)
    for (const icon of ['padlock', 'question', 'notice'])
      assert.equal(value('.tn-' + icon, 'display'), badge === icon ? 'block' : 'none')
  }
  cat.set('human')
  assert.equal(value('.tn-look', 'display'), 'none')
  assert.equal(value('.tn-asleep', 'display'), 'block')
  assert.match(mascotArt.css, /prefers-reduced-motion:\s*reduce/)
  assert.match(mascotArt.css, /animation-play-state:\s*paused/)
})

test('take over and return are direct, including in compact mode', (t) => {
  const { sent, send, get, click } = fixture(t)
  send('running')
  assert.equal(get('.menu,.more'), null)
  click('.cat')
  assert.ok(get('.dock').classList.contains('fold'))
  assert.equal(get('.cat').getAttribute('aria-expanded'), 'false')
  assert.ok(!get('.main').hidden && !get('.stop').hidden)
  click('.main')
  send('human', { round: 2, motion: 'human' })
  assert.equal(get('strong').textContent, '由你操作')
  click('.main', { detail: 2 })
  click('.main')
  send('returned', { round: 3, motion: 'returned' })
  click('.main')
  assert.deepEqual(
    sent.map((v) => ({ ...v })),
    [
      { op: 'take', round: 1 },
      { op: 'give', round: 2 },
    ],
  )
})

test('accepting a handoff always offers Return directly in Chrome', (t) => {
  const { send, get } = fixture(t)
  send('manual', { round: 3 })
  send('human', { round: 4, motion: 'human' })
  assert.equal(get('strong').textContent, '由你操作')
  assert.equal(get('.buttons').hidden, false)
  assert.match(get('.main').textContent, /交还/)
  assert.ok(!get('.dock').matches('.chat,.fold'))
  send('human', { round: 4, language: 'en', motion: 'human' })
  assert.match(get('.main').textContent, /Return/)
})

test('stop only posts on explicit confirmation, surviving same-round motion changes', (t) => {
  const { sent, send, get, click, event, roots } = fixture(t)
  send('running')
  click('.confirm')
  click('.stop')
  assert.equal(get('strong').textContent, '停止当前任务？')
  assert.equal(get('.activity').textContent, '页面会保留')
  assert.ok(get('.main').hidden && get('.stop').hidden)
  assert.equal(roots[0].activeElement, get('.cancel'))
  click('.cancel', { detail: 2 })
  assert.equal(roots[0].activeElement, get('.stop'))
  click('.cat')
  click('.stop')
  event('keydown', '.cancel', { key: 'Escape' })
  assert.ok(get('.confirm').hidden)
  click('.stop')
  send('verify', { motion: 'verify' })
  assert.equal(get('.cat').dataset.motion, 'verify')
  assert.equal(get('strong').textContent, '停止当前任务？')
  assert.equal(sent.length, 0)
  event('keydown', '.confirm', { key: 'Enter' })
  event('click', '.confirm')
  click('.confirm')
  assert.deepEqual(
    sent.map((v) => ({ ...v })),
    [{ op: 'stop', round: 1 }],
  )
})

test('changes to ownership, tab visibility, language or round invalidate confirmation', (t) => {
  const { sent, send, get, click, hide, event } = fixture(t)
  send('running')
  for (const change of [
    () => send('human'),
    () => send('human', { round: 2 }),
    () => send('human', { round: 2, language: 'en' }),
    () => {
      hide(true)
      hide(false)
    },
    () => send('human', { round: 2, language: 'en', error: 'Retry' }),
  ]) {
    click('.stop')
    event('pointerdown', '.confirm')
    change()
    event('click', '.confirm')
    assert.ok(get('.confirm').hidden)
    assert.equal(sent.length, 0)
  }
  assert.equal(get('.cat').dataset.motion, 'error')
  click('.stop')
  assert.equal(get('strong').textContent, 'Stop this task?')
  click('.confirm')
  assert.deepEqual({ ...sent[0] }, { op: 'stop', round: 2 })
})

test('synthetic pointer and click events cannot change task ownership', (t) => {
  const { w, d, roots, sent, send } = fixture(t)
  const [strip] = roots
  const button = strip.querySelector('.main')
  button.checkVisibility = () => true
  d.elementFromPoint = () => strip.host
  strip.elementFromPoint = () => button
  for (const phase of ['running', 'verify', 'manual', 'human', 'returned']) {
    send(phase)
    button.dispatchEvent(new w.MouseEvent('pointerdown', { bubbles: true }))
    button.click()
  }
  assert.deepEqual(sent, [])
})

test('dragging the grip cancels confirmation and snaps the compact controls to an edge', (t) => {
  const { w, sent, send, get, click, drag } = fixture(t)
  send('running')
  click('.cat')
  click('.stop')
  const dock = get('.dock')
  get('.grip').setPointerCapture = (pointerId) => assert.equal(pointerId, 2)
  dock.getBoundingClientRect = () => ({ top: 25, height: 60 })
  const move = (clientY) => {
    drag.pointerdown({ isTrusted: true, isPrimary: true, button: 0, pointerId: 2, clientY: 30 })
    drag.pointermove({ isTrusted: true, pointerId: 2, clientY })
    drag.lostpointercapture({ pointerId: 2 })
    assert.equal(dock.style.top, '')
    assert.equal(dock.style.bottom, '')
  }
  move(0)
  assert.ok(dock.matches('.top.fold'))
  assert.ok(get('.confirm').hidden)
  move(w.innerHeight)
  assert.ok(!dock.classList.contains('top'))
  assert.deepEqual(sent, [])
})

test('hiding detaches the animated edge and disconnect removes both surfaces for good', (t) => {
  const { w, d, roots, port, send, hide } = fixture(t)
  send('running')
  hide(true)
  send('verify')
  assert.ok(roots.every((root) => !root.host.isConnected))
  hide(false)
  assert.ok(roots.every((root) => root.host.isConnected))
  assert.equal(w[Symbol.for('Tabnip.strip')], roots[0].host)
  port.close()
  hide(true)
  hide(false)
  assert.equal(w[Symbol.for('Tabnip.strip')], undefined)
  assert.equal(d.querySelector('html > div'), null)
})

test('the input guard opens only on takeover, seals immediately on return and releases on disconnect', (t) => {
  const { w, d, port, send, get, click, hide } = fixture(t)
  const key = Symbol.for('Tabnip.inputShield')
  const shield = get('.shield')
  for (const phase of ['running', 'verify', 'paused', 'manual', 'returned']) {
    send(phase)
    assert.equal(shield.hidden, false)
  }
  send('human')
  assert.ok(shield.hidden)
  click('.main')
  assert.equal(shield.hidden, false)
  send('human', { error: 'Try again' })
  assert.ok(shield.hidden)
  send('running', { round: 2 })
  const until = Date.now() + 2000
  assert.equal(w[key].permit(d.body, 1, 2, 'release', until), true)
  assert.ok(shield.style.clipPath)
  w[key].close(until)
  assert.equal(shield.style.clipPath, '')
  hide(true)
  assert.equal(w[key], undefined)
  hide(false)
  assert.ok(w[key])
  port.close()
  assert.equal(w[key], undefined)
})
