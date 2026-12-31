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
        params: { uri: 'ui://tabnip/progress-v8.html' },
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
    clicks = new Map(),
    timers = new Map()
  let n = 0,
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
        if (name === 'click') clicks.set(this, cb)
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
  const begin = async (state = base, displayMode = 'inline') => {
    assert.equal(messages[0].method, 'ui/initialize')
    assert.deepEqual(Array.from(messages[0].params.appCapabilities.availableDisplayModes), ['inline'])
    send({ id: messages[0].id, result: {} }, null)
    send({ method: 'ui/notifications/tool-result', params: { _meta: { state: handoff } } }, null)
    assert.equal(messages.length, 1)
    send({ id: messages[0].id, result: { hostContext: { displayMode } } })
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
    click: (node = el('take')) => clicks.get(node)({ isTrusted: true }),
    row: (index) => el('tasks').querySelector('[data-index="' + index + '"]'),
    hide(value) {
      hidden = value
      w.document.dispatchEvent(new w.Event('visibilitychange'))
    },
  }
}
test('the inline card never requests another placement when polling, hiding or closing', async (t) => {
  const f = fixture(t)
  await f.begin()
  assert.ok(!f.w.document.body.hidden)
  await f.next(0)
  f.hide(true)
  await f.reply(handoff)
  assert.equal(f.timers.size, 0)
  f.hide(false)
  await f.next(0)
  f.w.dispatchEvent(new f.w.Event('pagehide'))
  await f.reply(base)
  f.hide(true)
  f.hide(false)
  assert.equal(f.timers.size, 0)
  assert.deepEqual(
    f.messages.map((m) => m.method),
    ['ui/initialize', 'ui/notifications/initialized', 'tools/call', 'tools/call'],
  )
})

test('an obsolete side panel cannot initiate requests or revive a hidden handoff', async (t) => {
  const f = fixture(t)
  const placement = (displayMode) =>
    f.send({ method: 'ui/notifications/host-context-changed', params: { displayMode } })
  assert.ok(f.w.document.body.hidden)
  await f.begin(handoff, 'fullscreen')
  assert.ok(f.w.document.body.hidden)
  assert.ok(f.el('take').hidden)
  assert.equal(f.timers.size, 0)
  placement('inline')
  assert.ok(!f.w.document.body.hidden)
  await f.next(0)
  await f.reply(handoff)
  assert.ok(!f.el('take').hidden)
  await f.next(900)
  placement('fullscreen')
  await f.reply(handoff)
  assert.ok(f.w.document.body.hidden)
  assert.ok(f.el('take').hidden)
  assert.equal(f.timers.size, 0)
  assert.ok(f.messages.every((m) => m.method !== 'ui/request-display-mode'))
})

test('a progress card never forwards scrolling, keys, typing or synthetic button clicks', async (t) => {
  const f = fixture(t)
  await f.begin()
  assert.equal(f.el('step').textContent, '正在分析')
  assert.equal(f.el('count').textContent, '已执行 2 步')
  assert.ok(f.el('track').hidden && f.el('take').hidden)
  assert.equal(f.w.document.querySelector('input,img,textarea,form,canvas,iframe,a'), null)
  assert.ok(f.el('preview').hidden)
  assert.equal(f.w.document.querySelectorAll('button').length, 2)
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
test('panel preview and handoff are separate trusted actions across refresh and visibility changes', async (t) => {
  const f = fixture(t)
  const preview = f.el('preview')
  const take = f.el('take')
  const running = { ...base, preview: 'c'.repeat(24) }
  await f.begin(running)
  assert.equal(preview.parentNode, f.el('step').parentNode)
  assert.equal(take.parentNode, preview.parentNode)
  assert.equal(preview.textContent.trim(), '预览')
  assert.ok(!preview.hidden && take.hidden)
  const requests = () => f.messages.filter((m) => m.params?.name === 'tabnip_card_request')
  preview.click()
  f.click(take)
  assert.equal(requests().length, 0)
  await f.next(0)
  f.click(preview)
  await f.reply({ ...running, phase: 'verify' })
  assert.deepEqual(
    requests().map((m) => m.params.arguments),
    [{ session: base.session, round: base.round, button: running.preview }],
  )
  await f.reply({ ...running, previewFailed: true })
  assert.match(f.el('step').textContent, /未能打开预览/)
  assert.equal(f.el('count').textContent, '已执行 2 步')
  f.hide(true)
  assert.ok(preview.hidden)
  f.click(preview)
  f.hide(false)
  await f.next(0)
  await f.reply(running)
  await f.next(900)
  f.click(preview)
  await f.reply(handoff)
  assert.ok(preview.hidden && !take.hidden && f.el('source').hidden)
  assert.equal(take.textContent.trim(), '接管')
  f.click(preview)
  assert.equal(requests().length, 1)
  f.click(take)
  assert.equal(requests()[1].params.arguments.button, handoff.button)
  await f.reply({ ...running, round: 4, phase: 'human' })
  assert.ok(preview.hidden && take.hidden)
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
  assert.equal(f.el('scene'), null)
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
test('the activity list keeps a real run once across polls and handoff, never across tasks', async (t) => {
  const f = fixture(t)
  const reading = {
    index: 1,
    phase: 'running',
    round: 2,
    latest: 'read',
    count: 14,
    recent: [
      [1, 'open'],
      [2, 'read'],
      [8, 'click'],
      [9, 'expect'],
      [10, 'read'],
    ],
  }
  await f.begin(group(reading))
  const log = f.el('log')
  const latest = log.firstElementChild
  assert.ok(f.el('recent').hidden)
  f.el('details').click()
  assert.ok(!f.el('recent').hidden)
  assert.equal(f.el('source').textContent, '任务 1')
  assert.equal(log.children.length, 5)
  assert.equal(latest.textContent, '读取页面第 10–14 步')
  assert.equal(log.lastElementChild.textContent, '打开网页第 1 步')
  await f.next(0)
  await f.reply(group(reading))
  assert.equal(log.firstElementChild, latest)
  await f.next(900)
  await f.reply(group({ ...login, index: 1 }))
  assert.equal(log.firstElementChild, latest)
  assert.ok(!f.el('take').hidden)
  await f.next(900)
  await f.reply(group(ended(1), login))
  assert.equal(log.children.length, 0)
  assert.ok(f.el('recent').hidden)
  assert.ok(!f.row(2).querySelector('.take').hidden)
})
test('a legacy resource or a failed projection never fabricates or renders untrusted operations', async (t) => {
  const f = fixture(t, 'en')
  await f.begin({ ...base, latest: 'read' })
  assert.ok(f.el('recent').hidden)
  await f.next(0)
  await f.reply({
    ...base,
    latest: 'read',
    recent: [
      [1, 'open'],
      [2, 'read'],
    ],
  })
  assert.equal(f.el('log').firstElementChild.textContent, 'Read pageStep 2')
  await f.next(900)
  await f.reply({
    ...base,
    latest: 'read',
    recent: [
      [1, '<img src=x>'],
      [2, 'read'],
    ],
  })
  assert.ok(f.el('recent').hidden)
  assert.equal(f.el('log').children.length, 0)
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

const group = (...tasks) => ({
  phase: 'group',
  session: base.session,
  round: 0,
  intervalMs: base.intervalMs,
  tasks,
})
const reading = { index: 1, phase: 'running', round: 2, activity: 'read', count: 3 }
const login = { index: 2, phase: 'manual', round: 3, reason: 'login', button: handoff.button }
const confirm = { ...login, index: 3, reason: 'confirm', round: 7, button: 'c'.repeat(24) }
const ended = (index) => ({ index, phase: 'ended' })
test('multiple tasks open immediately and keep the user’s choice across polls and reconnects', async (t) => {
  const f = fixture(t)
  await f.begin(group(reading, login))
  const toggle = f.el('toggle')
  const expanded = (value) => {
    assert.equal(f.el('toggle'), toggle)
    assert.equal(toggle.getAttribute('aria-expanded'), String(value))
    assert.equal(f.el('tasks').hidden, !value)
  }
  expanded(true)
  toggle.click()
  expanded(false)
  await f.next(0)
  await f.reply(group(reading, login, confirm))
  expanded(false)
  assert.equal(toggle.getAttribute('aria-label'), 'Tabnip · 3 个任务')
  await f.next(900)
  await f.next(8000)
  assert.equal(f.el('toggle'), null)
  await f.next(1800)
  await f.reply(group(ended(1), login, confirm))
  expanded(false)
  toggle.click()
  expanded(true)
  await f.next(900)
  await f.reply(group(ended(1), ended(2), confirm))
  expanded(true)
  assert.ok(f.messages.every((m) => m.params?.name !== 'tabnip_card_request'))
})
test('only the selected running group member can be previewed and a stale click cannot take over', async (t) => {
  const f = fixture(t, 'en-US')
  const running = { ...reading, preview: 'e'.repeat(24) }
  const tasks = group(running, login, ended(3))
  await f.begin(tasks)
  const preview = f.row(1).querySelector('.preview')
  const requests = () => f.messages.filter((m) => m.params?.name === 'tabnip_card_request')
  assert.equal(preview.getAttribute('aria-label'), 'Preview Task 1')
  assert.ok(f.el('preview').hidden)
  f.el('toggle').click()
  assert.ok(f.el('tasks').hidden)
  f.click(preview)
  assert.equal(requests().length, 0)
  f.el('toggle').click()
  assert.ok(f.row(2).querySelector('.preview').hidden)
  assert.ok(!f.row(2).querySelector('.take').hidden)
  assert.equal(f.row(3).querySelector('button:not([hidden])'), null)
  f.click(preview)
  f.click(preview)
  assert.deepEqual(
    requests().map((m) => m.params.arguments),
    [{ session: base.session, round: 0, button: running.preview }],
  )
  await f.reply(tasks)
  await f.next(900)
  f.click(preview)
  await f.reply(group({ ...confirm, index: 1 }, login, ended(3)))
  assert.ok(preview.hidden && !f.row(1).querySelector('.take').hidden)
  assert.equal(requests().length, 1)
})
test('one card discovers later tasks after idle, without polling a task per row', async (t) => {
  const f = fixture(t)
  await f.begin(group(reading))
  assert.equal(f.el('step').textContent, '正在读取页面')
  assert.equal(f.el('toggle'), null)
  assert.ok(f.el('tasks').hidden)
  await f.next(0)
  await f.reply(group(ended(1)))
  assert.equal(f.el('step').textContent, '任务已结束')
  assert.equal(f.el('count').textContent, '已记录 3 步')
  await f.next(900)
  const batch = { ...reading, index: 3, count: 9, progress: { step: 2, total: 4, op: 'expect' } }
  await f.reply(group(ended(1), login, batch))
  assert.equal(f.el('toggle').getAttribute('aria-label'), 'Tabnip · 3 个任务')
  assert.match(f.el('count').textContent, /待接管 1.*进行中 1.*已结束 1/)
  assert.equal(f.el('mark').dataset.motion, 'login')
  assert.ok(f.el('take').hidden && f.el('track').hidden)
  assert.ok(!f.el('tasks').hidden)
  assert.equal(f.el('toggle').getAttribute('aria-expanded'), 'true')
  assert.match(f.row(1).textContent, /已记录 3 步/)
  assert.match(f.row(2).textContent, /需要你登录/)
  assert.equal(f.row(3).querySelector('.title').textContent, '正在等待结果')
  assert.equal(f.row(3).querySelector('.status').textContent, '第 2 步，共 4 步')
  assert.equal(f.timers.size, 1)
  await f.next(900)
  await f.reply(group(ended(1), ended(2), ended(3)))
  assert.equal(f.el('count').textContent, '已结束 3')
  assert.equal(f.row(2).querySelector('.status').textContent, '')
  assert.match(f.row(3).textContent, /已记录 9 步/)
  assert.ok(f.el('tasks').hidden)
  assert.equal(f.el('toggle').getAttribute('aria-expanded'), 'false')
  assert.equal(f.el('mark').dataset.motion, 'done')
  await f.next(900)
  await f.reply(group(ended(1), ended(2), ended(3), { ...reading, index: 4 }))
  assert.equal(f.el('tasks').children.length, 4)
  assert.ok(!f.el('tasks').hidden)
  const calls = f.messages.filter((m) => m.method === 'tools/call')
  assert.equal(calls.length, 4)
  for (const call of calls) {
    assert.deepEqual(call.params, {
      name: 'tabnip_card_state',
      arguments: { session: base.session, round: 0 },
    })
  }
})
test('finishing collapses just once, including a restored finished list, and preserves a manual choice', async (t) => {
  const f = fixture(t)
  const done = group(ended(1), ended(2))
  await f.begin(done)
  assert.ok(f.el('tasks').hidden)
  assert.match(f.el('toggle').textContent, /2 个任务已结束/)
  f.el('toggle').click()
  await f.next(0)
  await f.reply(done)
  assert.ok(!f.el('tasks').hidden)
  await f.next(900)
  await f.reply(group(ended(1), ended(2), { index: 3, phase: 'human', round: 4 }))
  assert.ok(!f.el('tasks').hidden)
  f.el('toggle').click()
  await f.next(900)
  await f.reply(group(ended(1), ended(2), ended(3)))
  assert.ok(f.el('tasks').hidden)
  await f.next(900)
  await f.reply(group(ended(1), ended(2), ended(3), { ...login, index: 4 }))
  assert.ok(f.el('tasks').hidden)
  assert.match(f.el('count').textContent, /待接管 1/)
})
test('single task disclosure collapses at end and can be reopened without a tool call', async (t) => {
  const f = fixture(t)
  await f.begin(
    group({
      ...reading,
      latest: 'read',
      recent: [
        [1, 'open'],
        [2, 'read'],
      ],
    }),
  )
  const button = f.el('details')
  assert.ok(f.el('recent').hidden)
  button.click()
  assert.equal(button.getAttribute('aria-expanded'), 'true')
  await f.next(0)
  await f.reply(group(ended(1)))
  assert.equal(button.getAttribute('aria-expanded'), 'false')
  assert.ok(f.el('recent').hidden)
  const count = f.messages.length
  button.click()
  assert.ok(!f.el('recent').hidden)
  assert.equal(f.messages.length, count)
  await f.next(900)
  await f.reply(group(ended(1)))
  assert.equal(f.el('details'), button)
  assert.ok(!f.el('recent').hidden)
  assert.equal(f.el('log').children.length, 2)
})
test('individual takeovers stay bound to their row across polls, hiding and return', async (t) => {
  const f = fixture(t, 'en')
  const approval = { ...reading, phase: 'approval', button: 'd'.repeat(24) }
  const tasks = group(approval, login, confirm)
  await f.begin(tasks)
  assert.match(f.el('count').textContent, /2 awaiting takeover.*1 awaiting approval/)
  const chosen = f.row(3).querySelector('button')
  assert.equal(chosen.getAttribute('aria-label'), 'Take over Task 3')
  const sent = () => f.messages.filter((m) => m.params?.name === 'tabnip_card_request')
  f.el('toggle').click()
  assert.ok(f.el('tasks').hidden)
  f.click(chosen)
  f.el('toggle').click()
  assert.ok(f.row(1).querySelector('button').hidden)
  chosen.click()
  assert.equal(sent().length, 0)
  await f.next(0)
  f.click(chosen)
  assert.match(f.row(3).textContent, /Opening Chrome/)
  assert.match(f.row(2).textContent, /Sign-in needed/)
  await f.reply(group(approval, login, { ...confirm, button: 'f'.repeat(24) }))
  assert.equal(sent().length, 0)
  await f.next(900)
  await f.reply(tasks)
  assert.equal(chosen, f.row(3).querySelector('button'))
  await f.next(900)
  f.click(chosen)
  f.click(f.row(2).querySelector('button'))
  await f.reply(tasks)
  f.click(chosen)
  assert.equal(sent().length, 1)
  assert.deepEqual(sent()[0].params.arguments, {
    session: base.session,
    round: 0,
    button: confirm.button,
  })
  await f.reply(group(approval, login, { index: 3, phase: 'human', round: 8 }))
  assert.ok(chosen.hidden)
  assert.match(f.row(3).textContent, /Return in Chrome/)
  assert.ok(!f.row(2).querySelector('button').hidden)
  f.hide(true)
  assert.equal(f.timers.size, 0)
  assert.ok(f.row(2).querySelector('button').hidden)
  f.hide(false)
  await f.next(0)
  await f.reply(group(approval, login, { ...reading, index: 3, round: 9 }))
  assert.match(f.row(3).textContent, /Reading page/)
  assert.ok(!f.row(2).querySelector('button').hidden)
  f.el('toggle').click()
  assert.ok(f.el('tasks').hidden)
})
test('ambiguous group identities never expose a takeover action', async (t) => {
  for (const other of [
    { ...confirm, index: login.index },
    { ...confirm, button: login.button },
    { ...reading, preview: login.button },
  ]) {
    const f = fixture(t)
    await f.begin(group(login, other))
    assert.match(f.el('step').textContent, /重新打开/)
    assert.ok(f.el('take').hidden && f.el('tasks').hidden)
    assert.equal(f.timers.size, 0)
  }
})
test('a timed-out group request refreshes the original list without replaying the click', async (t) => {
  const f = fixture(t)
  await f.begin(group(login))
  assert.ok(!f.el('take').hidden)
  await f.next(0)
  f.click()
  await f.reply(group(login, confirm))
  assert.deepEqual(f.messages.at(-1).params, {
    name: 'tabnip_card_request',
    arguments: { session: base.session, round: 0, button: login.button },
  })
  assert.ok(!f.el('tasks').hidden)
  await f.next(8000)
  assert.match(f.el('step').textContent, /重新连接/)
  assert.ok(f.el('tasks').hidden && f.el('take').hidden)
  await f.next(1800)
  assert.equal(f.messages.at(-1).params.name, 'tabnip_card_state')
  await f.reply(group({ index: 2, phase: 'human', round: 4 }, confirm))
  assert.ok(!f.el('tasks').hidden)
  assert.match(f.row(2).textContent, /Chrome 交还/)
  assert.equal(f.messages.filter((m) => m.params?.name === 'tabnip_card_request').length, 1)
})
test('earlier ended tasks count toward the total without changing live row numbers', async (t) => {
  const f = fixture(t)
  await f.begin({ ...group(reading, ended(301), { ...login, index: 302 }), total: 302 })
  assert.ok(!f.el('tasks').hidden)
  assert.equal(f.el('toggle').getAttribute('aria-label'), 'Tabnip · 302 个任务')
  assert.match(f.el('count').textContent, /待接管 1.*进行中 1.*已结束 300/)
  assert.match(f.el('earlier').textContent, /299 项较早结束/)
  assert.ok(!f.row(302).querySelector('button').hidden)
  assert.equal(f.row(2), null)
  await f.next(0)
  await f.reply({ ...group(ended(302)), total: 302 })
  assert.equal(f.el('count').textContent, '已结束 302')
  assert.match(f.el('earlier').textContent, /301 项较早结束/)
  assert.equal(f.row(1), null)
  assert.equal(f.el('tasks').querySelectorAll('[data-index]').length, 1)
  await f.next(900)
  await f.reply({ ...group(ended(1), ended(2)), total: 1 })
  assert.match(f.el('step').textContent, /重新打开/)
  assert.ok(f.el('tasks').hidden)
})
