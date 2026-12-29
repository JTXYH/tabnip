import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { JSDOM } from 'jsdom'

// Use the complete MCP resource, including the same styles and mascot as the client.
const html = JSON.parse(
  execFileSync(process.execPath, ['scripts/tabnip-card/mcp.mjs'], {
    input:
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'resources/read',
        params: { uri: 'ui://tabnip/progress-v3.html' },
      }) + '\n',
    encoding: 'utf8',
    timeout: 5000,
  }),
).result.contents[0].text
const base = {
  phase: 'running',
  session: 'a'.repeat(24),
  round: 2,
  activity: 'think',
  count: 2,
  intervalMs: 900,
}
const handoff = { ...base, phase: 'manual', reason: 'login', button: 'b'.repeat(24), round: 3 }
const flush = () => new Promise((r) => setImmediate(r))
function fixture(t, lang = 'zh-CN') {
  const messages = [],
    timers = new Map()
  let n = 0,
    click,
    hidden = false
  const dom = new JSDOM(html, {
    pretendToBeVisual: true,
    runScripts: 'dangerously',
    beforeParse(w) {
      Object.defineProperty(w.navigator, 'language', { value: lang })
      Object.defineProperty(w.document, 'hidden', { get: () => hidden })
      w.postMessage = (message) => messages.push(structuredClone(message))
      w.setTimeout = (fn, ms) => {
        timers.set(++n, { fn, ms })
        return n
      }
      w.clearTimeout = (id) => timers.delete(id)
      const listen = w.EventTarget.prototype.addEventListener
      w.EventTarget.prototype.addEventListener = function (name, cb, options) {
        if (name === 'click' && this.id === 'take') click = cb
        return listen.call(this, name, cb, options)
      }
    },
  })
  const w = dom.window
  t.after(() => w.close())
  const el = (id) => w.document.getElementById(id)
  const send = (message, source = w) =>
    w.dispatchEvent(new w.MessageEvent('message', { data: { jsonrpc: '2.0', ...message }, source }))
  const next = async (ms) => {
    const [id, { fn }] = [...timers].find(([, t]) => t.ms === ms) ?? assert.fail('timer ' + ms)
    timers.delete(id)
    fn()
    await flush()
  }
  const reply = async (state) => {
    const id = messages.at(-1).id
    assert.ok(id)
    send({ id, result: { _meta: { state } } })
    await flush()
  }
  const begin = async (state = base) => {
    assert.equal(messages[0].method, 'ui/initialize')
    send({ id: messages[0].id, result: {} }, null)
    send({ method: 'ui/notifications/tool-result', params: { _meta: { state: handoff } } }, null)
    assert.equal(messages.length, 1)
    send({ id: messages[0].id, result: {} })
    await flush()
    assert.equal(messages[1].method, 'ui/notifications/initialized')
    send({ method: 'ui/notifications/tool-result', params: { _meta: { state } } })
    await flush()
  }
  return {
    w,
    el,
    begin,
    messages,
    send,
    next,
    reply,
    timers,
    click: () => click({ isTrusted: true }),
    hide(value) {
      hidden = value
      w.document.dispatchEvent(new w.Event('visibilitychange'))
    },
  }
}
test('a progress card never forwards scrolling, keys, typing or synthetic button clicks', async (t) => {
  const f = fixture(t)
  await f.begin()
  assert.equal(f.el('step').textContent, '正在分析')
  assert.equal(f.el('count').textContent, '已执行 2 步')
  assert.ok(f.el('track').hidden && f.el('take').hidden)
  assert.equal(f.w.document.querySelector('input,img,textarea,form,canvas,iframe,a'), null)
  assert.equal(f.w.document.querySelectorAll('button').length, 1)
  await f.next(0)
  assert.equal(f.messages.at(-1).params.name, 'tabnip_card_state')
  await f.reply(handoff)
  assert.equal(f.el('step').textContent, '需要你登录')
  assert.equal(f.el('take').hidden, false)
  const m = f.messages.length
  f.el('take').click()
  f.w.document.body.dispatchEvent(new f.w.WheelEvent('wheel', { bubbles: true, deltaY: 150 }))
  f.w.document.body.dispatchEvent(new f.w.KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }))
  assert.equal(f.messages.length, m)
  f.click()
  f.click()
  assert.equal(f.messages.length, m + 1)
  assert.deepEqual(f.messages.at(-1).params, {
    name: 'tabnip_card_request',
    arguments: { session: base.session, round: 3, button: handoff.button },
  })
  await f.reply({ ...base, phase: 'human', round: 4 })
  assert.ok(f.el('take').hidden)
  assert.match(f.el('count').textContent, /Chrome 交还/)
  await f.next(900)
  await f.reply({ ...base, round: 6, activity: 'verify', progress: { step: 2, total: 5, op: 'expect' } })
  assert.equal(f.el('step').textContent, '正在等待结果')
  assert.equal(f.el('count').textContent, '第 2 步，共 5 步')
  assert.equal(f.el('fill').style.width, '40%')
  assert.equal(f.el('track').getAttribute('aria-valuenow'), '2')
  assert.ok(f.el('take').hidden)
  await f.next(900)
  await f.reply({ phase: 'ended' })
  assert.equal(f.el('step').textContent, '任务已结束')
  assert.equal(f.el('count').textContent, '已记录 2 步')
  assert.ok(f.el('track').hidden)
  assert.equal(f.timers.size, 0)
})
test('a missed response does not masquerade as an ended task or resubmit a handoff', async (t) => {
  const f = fixture(t, 'en')
  await f.begin()
  await f.next(0)
  await f.reply(handoff)
  f.click()
  await f.next(8000)
  assert.equal(f.el('step').textContent, 'Reconnecting')
  assert.ok(f.el('take').hidden)
  await f.next(1800)
  assert.equal(f.messages.at(-1).params.name, 'tabnip_card_state')
  await f.reply({ ...base, phase: 'human', round: 4 })
  assert.equal(f.el('step').textContent, 'You’re in control')
  assert.equal(f.el('count').textContent, 'Return in Chrome when done')
  assert.equal(f.messages.filter((m) => m.params?.name === 'tabnip_card_request').length, 1)
})
test('a click during refresh only accepts the same pending request', async (t) => {
  const f = fixture(t)
  await f.begin()
  await f.next(0)
  await f.reply(handoff)
  await f.next(900)
  f.click()
  await f.reply({ ...handoff, button: 'c'.repeat(24) })
  assert.equal(f.messages.at(-1).params.name, 'tabnip_card_state')
  await f.next(900)
  f.click()
  await f.reply({ ...handoff, button: 'c'.repeat(24) })
  assert.equal(f.messages.at(-1).params.name, 'tabnip_card_request')
})
test('hidden cards stop polling and resume without rebinding on scroll back', async (t) => {
  const f = fixture(t)
  await f.begin()
  await f.next(0)
  await f.reply(handoff)
  f.hide(true)
  assert.ok(f.w.document.documentElement.hasAttribute('data-paused'))
  assert.equal(f.timers.size, 0)
  assert.ok(f.el('take').hidden)
  f.hide(false)
  assert.ok(!f.w.document.documentElement.hasAttribute('data-paused'))
  await f.next(0)
  assert.deepEqual(f.messages.at(-1).params.arguments, { session: base.session, round: 3 })
  await f.reply({ ...base, session: 'c'.repeat(24), round: 4 })
  assert.match(f.el('step').textContent, /重新打开/)
  assert.ok(f.el('take').hidden)
  assert.equal(f.timers.size, 0)
})
test('no invented progress or handoff on approval, blocked task, missed or replaced wait', async (t) => {
  const f = fixture(t)
  await f.begin({ ...base, phase: 'approval', button: handoff.button })
  assert.ok(f.el('take').hidden)
  await f.next(0)
  await f.reply({ ...base, phase: 'paused', reason: 'scope' })
  assert.ok(f.el('take').hidden)
  await f.next(900)
  await f.reply({
    ...base,
    activity: 'idle',
    latest: 'read',
    progress: { step: 4, total: 2, op: 'read' },
  })
  assert.equal(f.el('step').textContent, '已读取页面')
  assert.equal(f.el('mark').dataset.motion, 'read')
  assert.ok(f.el('track').hidden)
  f.send({ method: 'ui/notifications/tool-result', params: { _meta: { state: handoff } } })
  assert.ok(f.el('take').hidden)
})
test('one stationary mascot follows real operations, without restarting on each poll', async (t) => {
  const f = fixture(t)
  const mark = f.el('mark')
  const cat = mark.querySelector('.tn-cat')
  assert.ok(cat)
  assert.equal(mark.getAttribute('aria-hidden'), 'true')
  assert.equal(f.el('scene').getAttribute('aria-hidden'), 'true')
  const state = { ...base, activity: 'idle', latest: 'read', count: 6 }
  await f.begin(state)
  const book = mark.querySelector('.tn-read')
  assert.ok(book.querySelector('.turn-page'))
  assert.equal(f.el('count').textContent, '已执行 6 步')
  assert.ok(f.el('track').hidden)
  await f.next(0)
  await f.reply(state)
  assert.equal(mark.querySelector('.tn-read'), book)
  for (const [change, motion, selector] of [
    [{ activity: 'find' }, 'find', '.tn-search-lens'],
    [{ activity: 'idle', progress: { step: 1, total: 3, op: 'fill' } }, 'fill', '.tn-keyleft'],
    [{ progress: { step: 2, total: 3, op: 'scroll' } }, 'down', '.tn-scroll'],
    [{ activity: 'up', progress: { step: 2, total: 3, op: 'scroll' } }, 'up', '.tn-scroll'],
    [{ progress: { step: 3, total: 3, op: 'expect' } }, 'loading', '.tn-spinner'],
    [{ phase: 'verify', activity: 'idle' }, 'verify', '.tn-tick'],
    [{ activity: 'untrusted', latest: '__proto__' }, 'idle', '.tn-idle'],
    [{ phase: 'manual', reason: 'confirm' }, 'confirm', '.tn-hello'],
    [{ phase: 'manual', reason: 'login', button: handoff.button }, 'login', '.tn-padlock'],
    [{ phase: 'human' }, 'human', '.tn-snooze'],
    [{ phase: 'returned' }, 'returned', '.tn-fly'],
    [{ phase: 'reconnecting' }, 'loading', '.tn-spinner'],
  ]) {
    await f.next(900)
    await f.reply({ ...base, ...change })
    assert.equal(mark.querySelector('.tn-cat'), cat)
    assert.equal(mark.dataset.motion, motion)
    assert.ok(mark.querySelector(selector), selector)
    assert.equal(f.el('take').hidden, !change.button)
  }
  await f.next(1800)
  await f.reply({ phase: 'ended' })
  assert.equal(mark.dataset.motion, 'done')
  assert.ok(cat.querySelector('.tn-yay'))
  assert.ok(f.el('track').hidden)
  assert.equal(f.timers.size, 0)
})
test('a final state without an observed count never invents steps or a full bar', async (t) => {
  const f = fixture(t)
  await f.begin({ phase: 'ended' })
  assert.equal(f.el('mark').dataset.motion, 'done')
  assert.equal(f.el('count').textContent, '')
  assert.ok(f.el('track').hidden && f.el('take').hidden)
  assert.equal(f.timers.size, 0)
})
test('a pending reply received after hiding cannot reshow the takeover button', async (t) => {
  const f = fixture(t)
  await f.begin()
  await f.next(0)
  f.hide(true)
  await f.reply(handoff)
  assert.ok(f.el('take').hidden)
  f.hide(false)
  assert.ok(f.el('take').hidden)
  await f.next(0)
  await f.reply(handoff)
  assert.ok(!f.el('take').hidden)
})
