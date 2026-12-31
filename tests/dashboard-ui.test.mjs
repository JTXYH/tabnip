import assert from 'node:assert/strict'
import test from 'node:test'
import { defaults, limits, readLimits } from '../dist/extension/limits.js'
import { fixture } from './ui-fixture.mjs'
const first = { phase: 'running', round: 2, hasPage: true }
test('dashboard separates task totals from tabs, warns about stopping tasks and guards preview clicks', async (t) => {
  const { get, receive, fire, sent } = await fixture(t, 'options')
  receive({
    type: 'settings',
    value: {
      connection: 'connected',
      language: 'zh',
      days: 7,
      revision: 0,
      anchor: true,
      busy: true,
      automatic: true,
      phase: 'running',
      waiting: true,
      taskCount: 3,
      tabs: 4,
    },
  })
  const rows = Array.from({ length: 3 }, (_, i) => ({
    ...first,
    id: String(i),
    domain: 'catalog.test',
    count: 0,
  }))
  assert.equal(sent.at(-1).op, 'observe')
  receive({ type: 'live', rows })
  assert.equal(get('running').textContent, '3 组运行中')
  assert.equal(get('tabs').textContent, '3 个 + 1 个待命页')
  assert.match(get('autoWarning').textContent, /停止所有任务/)
  assert.equal(get('window').hidden, true)
  const preview = get('tasks').querySelector('button.intent')
  assert.equal(preview.textContent, '预览')
  preview.click()
  assert.equal(sent.at(-1).op, 'observe')
  fire(preview)
  assert.deepEqual(sent.at(-1), { op: 'control', action: 'watch', task: '0', round: 2 })
  receive({ type: 'controlled' })
  receive({
    type: 'live',
    rows: [{ ...rows[0], phase: 'manual', reason: 'login', round: 3 }, ...rows.slice(1)],
  })
  assert.ok(!preview.isConnected)
  fire(preview)
  assert.equal(sent.at(-1).action, 'watch')
  assert.equal(get('pending').textContent, '1 组待处理')
  const take = get('tasks').querySelector('.attention .intent')
  assert.equal(take.textContent, '接管')
  fire(take)
  assert.deepEqual(sent.at(-1), { op: 'control', action: 'take', task: '0', round: 3 })
})

async function setup(t, extra = {}) {
  const f = await fixture(t, 'options')
  f.receive({
    type: 'settings',
    value: {
      connection: 'connected',
      language: 'zh',
      days: 7,
      revision: 4,
      anchor: true,
      automatic: true,
      notify: false,
      busy: false,
      taskCount: 0,
      tabs: 1,
      ...extra,
    },
  })
  return f
}
test('a window holding a stopped page is not offered for closure', async (t) => {
  const { get } = await setup(t, { prepared: true, tabs: 2 })
  assert.equal(get('window').hidden, true)
})
test('auto-close defaults on for upgrades, survives settings changes and respects an opt-out', async (t) => {
  const { get, receive, trigger, sent } = await setup(t)
  trigger('settings')
  receive({ type: 'sites', blocked: [], revision: 4 })
  assert.equal(get('autoCloseWindow').checked, true)
  assert.equal(get('minimizeOnReturn').checked, true)
  get('autoCloseWindow').checked = false
  trigger('save')
  assert.equal(sent.at(-1).autoCloseWindow, false)
  assert.equal(sent.at(-1).minimizeOnReturn, true)
  receive({ type: 'saved' })
  receive({
    type: 'settings',
    value: { connection: 'connected', language: 'zh', days: 7, revision: 5, autoCloseWindow: false },
  })
  trigger('settings')
  receive({ type: 'sites', blocked: [], revision: 5 })
  assert.equal(get('autoCloseWindow').checked, false)
})
test('return minimization can be disabled independently during a takeover', async (t) => {
  const { get, receive, trigger, sent } = await setup(t, {
    minimizeOnReturn: 'false',
    busy: true,
    taskCount: 1,
    phase: 'human',
  })
  trigger('settings')
  receive({ type: 'sites', blocked: [], revision: 4 })
  const toggle = get('minimizeOnReturn')
  assert.equal(toggle.checked, true, 'malformed preferences fall back to the default')
  assert.equal(toggle.disabled, false)
  assert.match(toggle.closest('label').textContent, /交还后最小化窗口/)
  toggle.checked = false
  trigger('save')
  assert.equal(toggle.disabled, true)
  assert.equal(sent.at(-1).minimizeOnReturn, false)
  assert.equal(sent.at(-1).autoCloseWindow, true)
  receive({ type: 'saved' })
  receive({
    type: 'settings',
    value: { connection: 'connected', language: 'en', days: 7, revision: 5, minimizeOnReturn: false },
  })
  trigger('settings')
  receive({ type: 'sites', blocked: [], revision: 5 })
  assert.match(toggle.closest('label').textContent, /Minimize the window on return/)
  assert.equal(toggle.checked, false)
  assert.equal(get('autoCloseWindow').checked, true)
})
test('recovery only offers a new empty window, with cancel and a trusted confirmation', async (t) => {
  const { get, receive, trigger, sent } = await setup(t, { anchor: false, prepared: false, tabs: 0 })
  receive({ type: 'live', rows: [] })
  const prompt = (token) => {
    trigger('window')
    assert.deepEqual(sent.at(-1), { op: 'prepare' })
    receive({ type: 'windowRecovery', token })
    assert.ok(get('confirmation').open)
    assert.ok(get('closeChoice').hidden)
    assert.match(get('consequences').textContent, /保留原窗口和所有标签/)
  }
  prompt('cancel')
  get('continue').click()
  assert.equal(sent.at(-1).op, 'prepare')
  get('reject').click()
  assert.equal(get('confirmation').open, false)
  prompt('confirmed')
  get('continue').onclick({ isTrusted: true })
  assert.deepEqual(sent.at(-1), { op: 'recoverWindow', token: 'confirmed' })
})
test('disconnect confirms exact counts, starts checked and permits keeping the pages', async (t) => {
  const { get, receive, trigger, sent } = await setup(t, { busy: true, taskCount: 2 })
  trigger('settings')
  receive({ type: 'sites', blocked: [], revision: 4 })
  assert.equal(get('disconnect').disabled, false)
  const prompt = (token) => {
    trigger('disconnect')
    assert.deepEqual(sent.at(-1), { op: 'disconnectPlan' })
    receive({ type: 'disconnectPlan', token, tasks: 2, windows: 3, kept: 0 })
    assert.equal(get('confirmation').open, true)
    assert.equal(get('closeChoice').hidden, false)
    assert.equal(get('closeWindows').checked, true)
    assert.match(get('closeLabel').textContent, /3 个/)
    assert.match(get('consequences').textContent, /2 个任务/)
  }
  prompt('first')
  get('continue').click()
  assert.equal(sent.at(-1).op, 'disconnectPlan')
  get('closeWindows').checked = false
  get('reject').click()
  assert.equal(get('confirmation').open, false)
  assert.equal(sent.at(-1).op, 'disconnectPlan')
  prompt('second')
  get('closeWindows').checked = false
  get('continue').onclick({ isTrusted: true })
  assert.deepEqual(sent.at(-1), { op: 'disconnect', token: 'second', closeWindows: false })
})
test('disconnecting without any task window offers no misleading close option', async (t) => {
  const { get, receive, trigger, sent } = await setup(t, { language: 'en', anchor: false })
  trigger('settings')
  receive({ type: 'sites', blocked: [], revision: 4 })
  trigger('disconnect')
  receive({ type: 'disconnectPlan', token: 'only', windows: 0, tasks: 0, kept: 0 })
  assert.equal(get('closeChoice').hidden, true)
  assert.equal(get('closeWindows').checked, false)
  get('continue').onclick({ isTrusted: true })
  assert.deepEqual(sent.at(-1), { op: 'disconnect', token: 'only', closeWindows: false })
})
test('enabling automatic tasks covers both protocols by default without a runtime grant', async (t) => {
  const { get, receive, trigger, sent, window } = await setup(t, { automatic: false })
  trigger('settings')
  receive({ type: 'sites', blocked: [], revision: 4 })
  assert.ok(get('scopeField').hidden)
  get('automatic').checked = true
  get('automatic').dispatchEvent(new window.Event('change'))
  assert.equal(get('automaticScope').value, 'both')
  assert.ok(!get('scopeField').hidden)
  assert.ok(!get('insecure').hidden)
  trigger('save')
  assert.equal(sent.at(-1).op, 'save')
  assert.equal(sent.at(-1).automatic, true)
  assert.equal(sent.at(-1).automaticScope, 'both')
})

test('an HTTPS-only profile can opt into both protocols by saving once', async (t) => {
  const { get, receive, trigger, sent, window } = await setup(t, { automaticScope: 'https' })
  trigger('settings')
  receive({ type: 'sites', blocked: [], revision: 4 })
  assert.equal(get('automaticScope').value, 'https')
  assert.ok(get('insecure').hidden)
  get('automaticScope').value = 'both'
  get('automaticScope').dispatchEvent(new window.Event('change'))
  assert.ok(!get('insecure').hidden)
  trigger('save')
  assert.equal(sent.at(-1).op, 'save')
  assert.equal(sent.at(-1).automaticScope, 'both')
})

test('dashboard distinguishes local ports and asks only the Chrome cache for HTTP icons', async (t) => {
  const { get, receive } = await setup(t)
  receive({
    type: 'live',
    rows: [{ ...first, id: '1', name: 'Local', domain: 'http://localhost:3000', count: 0 }],
  })
  assert.match(get('tasks').textContent, /http:\/\/localhost:3000/)
  assert.equal(
    get('tasks').querySelector('img').src,
    'chrome-extension://test/_favicon/?pageUrl=http%3A%2F%2Flocalhost%3A3000%2F&size=32',
  )
})

test('all eight live groups stay above a continuous history list and empty state', async (t) => {
  const { get, receive, window, fire, sent } = await setup(t, { busy: true })
  const rows = Array.from({ length: 8 }, (_, i) => ({
    ...first,
    id: String(i),
    agent: 'Agent ' + i,
    domain: 'shop-' + i + '.test',
    name: 'Store ' + i,
  }))
  rows[1].phase = 'human'
  rows[2].phase = 'approval'
  rows[3].phase = 'paused'
  receive({ type: 'live', rows })
  receive({ type: 'history', rows: [] })
  assert.equal(get('tasks').children.length, 8)
  assert.equal(get('empty').hidden, false)
  assert.ok(get('empty').querySelector('img'))
  assert.equal(get('tasks').querySelectorAll('[data-action="watch"]').length, 5)
  assert.equal(get('tasks').querySelector('[data-action="give"]').textContent, '交还给 Agent')
  const icon = get('tasks').querySelector('img')
  assert.match(icon.src, /chrome-extension:\/\/test\/_favicon\/\?pageUrl=https%3A%2F%2Fshop-1.test%2F/)
  const entries = Array.from({ length: 20 }, (_, i) => ({
    key: 'k' + i,
    name: 'History ' + i,
    domain: 'archive.test',
    count: 1,
    last: 'read',
    ended: Date.now() - 1000 * i,
  }))
  receive({ type: 'history', rows: entries })
  assert.equal(get('entries').querySelectorAll('article').length, 20)
  assert.ok(get('empty').hidden)
  for (const id of ['next', 'prev', 'more', 'back']) assert.equal(get(id), null)
  assert.equal(get('total').textContent, '共 20 条')
  assert.equal(get('tasks').querySelector('img'), icon)
  const fourth = get('entries').querySelectorAll('button')[3]
  fire(fourth)
  assert.deepEqual(sent.at(-1), { op: 'details', key: 'k3' })
  receive({ type: 'details', key: 'k3', steps: [[Date.now(), 'read']] })
  assert.equal(get('entries').querySelectorAll('.step').length, 1)
  const added = { ...entries[0], key: 'added', ended: Date.now() }
  get('list').scrollTop = 330
  fourth.focus()
  receive({ type: 'history', rows: [added, ...structuredClone(entries)] })
  assert.equal(get('entries').querySelectorAll('button')[4], fourth)
  assert.equal(window.document.activeElement, fourth)
  assert.equal(fourth.getAttribute('aria-expanded'), 'true')
  assert.equal(get('entries').querySelectorAll('.step').length, 1)
  assert.equal(get('list').scrollTop, 330)
  assert.equal(get('tasks').children.length, 8)
  get('historyQuery').value = 'History 15'
  get('historyQuery').dispatchEvent(new window.Event('input'))
  assert.equal(get('tasks').children.length, 8)
  assert.equal(get('entries').querySelectorAll('article').length, 1)
  assert.equal(get('historyQuery').closest('section').id, 'archive')
  assert.equal(get('range').closest('section').id, 'archive')
  get('query').value = 'shop-6.test'
  get('query').dispatchEvent(new window.Event('input'))
  assert.equal(get('tasks').children.length, 1)
  assert.equal(get('empty').hidden, true)
  assert.equal(get('entries').querySelector('.name').textContent, 'History 15')
  assert.equal(get('list').scrollTop, 0)
})

test('a long history exposes every row, loading local icons on approach or focus only', async (t) => {
  let notify
  const pending = new Set()
  globalThis.IntersectionObserver = class {
    constructor(fn, options) {
      notify = fn
      assert.equal(options.root.id, 'list')
    }
    observe(item) {
      pending.add(item)
    }
    unobserve(item) {
      pending.delete(item)
    }
    disconnect() {
      pending.clear()
    }
  }
  t.after(() => delete globalThis.IntersectionObserver)
  const { get, receive, fire, sent, window } = await setup(t)
  const rows = Array.from({ length: 200 }, (_, i) => ({
    key: 'h' + i,
    name: 'Example ' + i,
    domain: 'example.test',
    count: 2,
    last: 'read',
    ended: Date.now() - (i < 4 ? 1000 : 172800000),
  }))
  receive({ type: 'history', rows })
  const entries = get('entries')
  const cards = entries.querySelectorAll('article')
  assert.equal(cards.length, 200)
  assert.equal(entries.querySelectorAll('h3').length, 2)
  assert.equal(entries.querySelectorAll('img').length, 8)
  assert.equal(pending.size, 192)
  notify([{ isIntersecting: true, target: cards[199] }])
  assert.equal(entries.querySelectorAll('img').length, 9)
  cards[198].querySelector('button').focus()
  assert.equal(entries.querySelectorAll('img').length, 10)
  assert.ok(!sent.some((m) => m.op === 'details'))
  fire(cards[199].querySelector('button'))
  assert.deepEqual(sent.at(-1), { op: 'details', key: 'h199' })
  get('range').value = '1'
  get('range').dispatchEvent(new window.Event('change'))
  assert.equal(entries.querySelectorAll('article').length, 4)
  assert.equal(get('total').textContent, '共 4 条')
  assert.equal(get('now').hidden, false)
  assert.equal(pending.size, 0)
  notify([{ isIntersecting: true, target: cards[105] }])
  receive({ type: 'details', key: 'h199', steps: [[Date.now(), 'open']] })
  assert.equal(entries.querySelector('.step'), null)
  assert.equal(cards[105].querySelector('img'), null)
  receive({ type: 'history', rows: [] })
  assert.equal(get('empty').hidden, false)
  assert.equal(get('historyTools').hidden, true)
  assert.equal(get('range').value, '0')
})

test('site search and scrolling keep a bounded draft and preserve selections offscreen', async (t) => {
  const { get, receive, trigger, fire, sent, window } = await setup(t)
  const blocked = Array.from({ length: 1300 }, (_, i) => 'site-' + i + '.test')
  trigger('settings')
  assert.deepEqual(sent.at(-1), { op: 'sites' })
  receive({ type: 'sites', revision: 4, blocked })
  assert.ok(get('preferences').open)
  assert.equal(get('save').disabled, false)
  assert.equal(get('cancel').disabled, false)
  assert.equal(get('blocked').children.length, 0)
  assert.equal(get('siteCount').textContent, '1300')
  trigger('sitesTab')
  for (const id of ['sitePage', 'sitePrev', 'siteNext']) assert.equal(get(id), null)
  const list = get('blocked')
  const viewport = get('siteList')
  const scroll = (start) => {
    viewport.scrollTop = start * parseFloat(list.style.getPropertyValue('--site-height'))
    viewport.dispatchEvent(new window.Event('scroll'))
    assert.ok(list.children.length <= 30)
    assert.ok(list.querySelector('[aria-posinset="' + (start + 1) + '"]'))
  }
  const choose = (item) => {
    item.checked = true
    fire(item)
  }
  choose(list.querySelector('input'))
  scroll(1299)
  assert.equal(list.lastElementChild.querySelector('bdi').textContent, 'site-1299.test')
  choose(list.lastElementChild.querySelector('input'))
  trigger('generalTab')
  trigger('sitesTab')
  assert.equal(list.lastElementChild.querySelector('bdi').textContent, 'site-1299.test')
  assert.ok(list.lastElementChild.querySelector('input').checked)
  scroll(500)
  const retained = list.querySelector('[aria-posinset="501"]')
  scroll(510)
  assert.equal(list.querySelector('[aria-posinset="501"]'), retained)
  scroll(0)
  assert.ok(list.querySelector('input').checked)
  assert.ok(get('selectMatches').indeterminate)
  trigger('remove')
  assert.equal(get('siteCount').textContent, '1298')
  trigger('undo')
  assert.equal(get('siteCount').textContent, '1300')
  get('site').value = 'site-12'
  get('site').dispatchEvent(new window.Event('input'))
  assert.equal(get('siteTotal').textContent, '全选 111 项')
  assert.equal(get('selectMatches').getAttribute('aria-label'), '全选 111 项')
  choose(get('selectMatches'))
  scroll(110)
  assert.ok(list.lastElementChild.querySelector('input').checked)
  trigger('remove')
  assert.equal(get('siteCount').textContent, '1189')
  assert.equal(get('none').textContent, '没有匹配的域名')
  assert.equal(get('selectMatches').getAttribute('aria-label'), '域名')
  trigger('undo')
  get('site').value = 'https://sub.site-78.test/page?private=1'
  get('site').dispatchEvent(new window.Event('input'))
  assert.equal(viewport.scrollTop, 0)
  assert.equal(get('blocked').querySelector('bdi').textContent, 'site-78.test')
  assert.equal(get('selectMatches').getAttribute('aria-label'), '全选 1 项')
  trigger('add')
  trigger('add')
  get('domains').value = 'https://extra.example/path?private=2\n*.EXTRA.EXAMPLE\nother.test'
  trigger('insert')
  assert.equal(get('siteCount').textContent, '1303')
  assert.equal(sent.at(-1).op, 'sites')
  trigger('save')
  const saved = sent.at(-1)
  assert.equal(saved.op, 'save')
  assert.equal(saved.blocked.length, 1303)
  assert.ok(saved.blocked.includes('sub.site-78.test'))
  assert.ok(saved.blocked.includes('extra.example'))
  assert.doesNotMatch(JSON.stringify(saved), /private|https:|path|page/)
  receive({ type: 'saved' })
  assert.equal(get('preferences').open, false)
  assert.equal(get('blocked').children.length, 0)
})

test('reopening the site list aligns the first visible rows with the scroll position', async (t) => {
  const { get, receive, trigger, window } = await setup(t)
  const blocked = Array.from({ length: 10000 }, (_, i) => 'n-' + i + '.test')
  const open = () => {
    trigger('settings')
    receive({ type: 'sites', revision: 4, blocked })
    trigger('sitesTab')
  }
  open()
  const view = get('siteList')
  const list = get('blocked')
  view.scrollTop = 9994 * parseFloat(list.style.getPropertyValue('--site-height'))
  view.dispatchEvent(new window.Event('scroll'))
  assert.equal(list.lastElementChild.getAttribute('aria-posinset'), '10000')
  trigger('cancel')
  view.dispatchEvent(new window.Event('scroll'))
  assert.equal(list.children.length, 0)
  open()
  assert.equal(view.scrollTop, 0)
  assert.equal(list.firstElementChild.getAttribute('aria-posinset'), '1')
  assert.ok(list.children.length <= 30)
})

test('cancel discards switches, shortening retention needs confirmation and stale drafts cannot save', async (t) => {
  const { get, receive, trigger, sent } = await setup(t)
  const open = () => {
    trigger('settings')
    receive({ type: 'sites', revision: 4, blocked: [] })
  }
  open()
  get('notify').checked = true
  trigger('cancel')
  open()
  assert.equal(get('notify').checked, false)
  get('days').value = 'custom'
  get('customDays').value = '370'
  trigger('save')
  assert.ok(!get('feedback').hidden)
  get('customDays').value = '1'
  trigger('save')
  assert.ok(get('confirmation').open)
  get('continue').click()
  assert.equal(sent.at(-1).op, 'sites')
  get('continue').onclick({ isTrusted: true })
  assert.equal(sent.at(-1).days, 1)
  receive({ type: 'saved', code: 'conflict' })
  assert.ok(get('preferences').open)
  assert.match(get('feedback').textContent, /其他页面/)
})

test('metrics use byte precision, monotonic CPU deltas and no hidden sampling', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { receive, get, window, sent } = await setup(t, { metrics: true })
  const sample = (cpuUs, elapsedMs) =>
    receive({
      type: 'metrics',
      cpuUs,
      elapsedMs,
      rss: 2600468,
      clients: 2,
      pageCommands: 4,
      lastPageMs: 24.65,
    })
  sample(1000, 100)
  assert.equal(get('rss').textContent, '2.48MiB')
  assert.equal(get('cpu').textContent, '—')
  sample(1600, 3100)
  assert.equal(get('cpu').textContent, '<0.1%')
  sample(31600, 6100)
  assert.equal(get('cpu').textContent, '1.0%')
  t.mock.timers.tick(3000)
  assert.equal(sent.at(-1).op, 'metrics')
  Object.defineProperty(window.document, 'hidden', { value: true })
  window.document.dispatchEvent(new window.Event('visibilitychange'))
  assert.equal(sent.at(-1).visible, false)
  const count = sent.length
  t.mock.timers.tick(60000)
  assert.equal(sent.length, count)
  assert.equal(get('cpu').textContent, '—')
})

test('duration presets, custom input and advanced ranges are editable in one draft', async (t) => {
  const { get, receive, trigger, window, sent } = await setup(t, {
    limits: { ...defaults, taskMinutes: 37 },
  })
  trigger('settings')
  receive({ type: 'sites', revision: 4, blocked: [], active: ['123456abcdef'] })
  assert.equal(get('taskMinutes').value, 'custom')
  assert.equal(get('minutes').value, '37')
  assert.equal(get('applyDuration').hidden, true)
  for (const n of ['0', '-1', '1.5', String(limits.taskMinutes.max + 1)]) {
    get('minutes').value = n
    trigger('save')
    assert.match(get('feedback').textContent, /整数/)
    assert.equal(sent.at(-1).op, 'sites')
  }
  get('minutes').value = '43'
  get('minutes').dispatchEvent(new window.Event('input'))
  assert.equal(get('applyDuration').hidden, false)
  assert.equal(get('includeCurrent').checked, false)
  trigger('advancedTab')
  assert.equal(get('advanced').hidden, false)
  for (const key of ['maxTasks', 'maxClients']) {
    assert.equal(get(key).value, '0')
    assert.match(get(key).closest('label').textContent, /0 表示不限制/)
    for (const invalid of ['', '-1', '1.5', String(Number.MAX_SAFE_INTEGER + 1)]) {
      get(key).value = invalid
      trigger('save')
      assert.match(get('feedback').textContent, /正整数/)
      assert.equal(get(key), window.document.activeElement)
      assert.equal(sent.at(-1).op, 'sites')
    }
    get(key).value = '24'
  }
  assert.match(get('maxClients').closest('label').textContent, /查询和停止另有预留/)
  trigger('resetLimits')
  assert.equal(get('maxTasks').value, '0')
  assert.equal(get('maxClients').value, '0')
  get('sampleSeconds').value = '7'
  trigger('save')
  const save = sent.at(-1)
  assert.equal(save.op, 'save')
  assert.deepEqual(save.limits, { ...defaults, taskMinutes: 43, sampleSeconds: 7 })
  assert.deepEqual(save.applyTo, [])
})

test('saved limits survive upgrades and reset restores independent defaults', async (t) => {
  const old = { maxActions: 100, waitSeconds: 600, expectSeconds: 8 }
  const { get, receive, trigger, sent } = await setup(t, { limits: readLimits(old) })
  trigger('settings')
  receive({ type: 'sites', revision: 4, blocked: [] })
  trigger('advancedTab')
  for (const [key, value] of Object.entries(old)) {
    assert.equal(get(key).valueAsNumber, value)
    assert.equal(get(key).min, '1')
    assert.equal(get(key).max, '1000')
    assert.match(get(key).closest('label').textContent, /1–1000/)
    for (const n of [0, 1.5, 1001]) {
      assert.throws(() => readLimits({ ...defaults, [key]: n }, true), /settings/)
      get(key).value = String(n)
      trigger('save')
      assert.equal(sent.at(-1).op, 'sites')
    }
    get(key).value = '1'
  }
  trigger('resetLimits')
  for (const key of Object.keys(old)) assert.equal(get(key).valueAsNumber, defaults[key])
  assert.equal(defaults.expectSeconds, 10)
  assert.equal(defaults.waitSeconds, 1000)
  assert.equal(readLimits({ expectSeconds: 1000 }).expectSeconds, 1000)
  trigger('save')
  assert.deepEqual(readLimits(sent.at(-1).limits, true), defaults)
})

test('task and CLI concurrency can independently exceed the old caps or be unlimited', async (t) => {
  const { get, receive, trigger, sent } = await setup(t, {
    language: 'en',
    limits: { ...defaults, maxTasks: 8, maxClients: 1 },
  })
  trigger('settings')
  receive({ type: 'sites', revision: 4, blocked: [] })
  trigger('advancedTab')
  assert.equal(get('maxTasks').value, '8')
  assert.equal(get('maxClients').value, '1')
  assert.match(get('maxClients').closest('label').textContent, /0 for no limit/)
  get('maxTasks').value = '9'
  get('maxClients').value = '32'
  trigger('save')
  assert.equal(sent.at(-1).op, 'save')
  assert.deepEqual(sent.at(-1).limits, { ...defaults, maxTasks: 9, maxClients: 32 })
})

test('legacy hosts show an update hint without blocking edits or discarding the draft', async (t) => {
  const { get, receive, trigger, sent } = await setup(t, { clientLimits: false })
  trigger('settings')
  receive({ type: 'sites', revision: 4, blocked: [] })
  trigger('advancedTab')
  const field = get('maxClients')
  const label = field.closest('label')
  assert.match(label.textContent, /更新本机程序后生效/)
  assert.doesNotMatch(label.textContent, /查询和停止另有预留/)
  assert.equal(field.disabled, false)
  field.value = '64'
  const update = (connection, clientLimits) =>
    receive({ type: 'settings', value: { connection, language: 'zh', revision: 4, clientLimits } })
  update('offline', false)
  assert.doesNotMatch(label.textContent, /更新本机程序/)
  update('connected', true)
  assert.match(label.textContent, /查询和停止另有预留/)
  update('connected', false)
  assert.match(label.textContent, /更新本机程序后生效/)
  trigger('save')
  assert.equal(sent.at(-1).op, 'save')
  assert.equal(sent.at(-1).limits.maxClients, 64)
})

test('no limit applied to existing tasks requires an explicit selection and confirmation', async (t) => {
  const { get, receive, trigger, window, sent } = await setup(t, { limits: defaults })
  trigger('settings')
  receive({ type: 'sites', revision: 4, blocked: [], active: ['123456abcdef'] })
  assert.equal(get('taskMinutes').value, String(defaults.taskMinutes))
  get('taskMinutes').value = '0'
  get('taskMinutes').dispatchEvent(new window.Event('change'))
  assert.equal(get('durationField').hidden, true)
  assert.equal(get('applyDuration').hidden, false)
  get('includeCurrent').checked = true
  trigger('save')
  assert.equal(get('confirmation').open, true)
  assert.match(get('consequences').textContent, /不再自动到期/)
  get('continue').onclick({ isTrusted: true })
  assert.equal(sent.at(-1).limits.taskMinutes, 0)
  assert.deepEqual(sent.at(-1).applyTo, ['123456abcdef'])
})

test('history filters track retention and metrics reschedule without double polling', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { receive, get, sent } = await setup(t, {
    metrics: true,
    limits: { ...defaults, sampleSeconds: 5 },
  })
  const read = () => sent.filter((m) => m.op === 'metrics').length
  const count = read()
  assert.ok(count > 0)
  t.mock.timers.tick(4999)
  assert.equal(read(), count)
  t.mock.timers.tick(1)
  assert.equal(read(), count + 1)
  const settings = {
    connection: 'connected',
    language: 'zh',
    days: 90,
    automatic: true,
    notify: true,
    busy: false,
    tabs: 1,
    metrics: true,
    limits: { ...defaults, sampleSeconds: 10 },
  }
  receive({ type: 'settings', value: settings })
  assert.ok([...get('range').options].some((option) => option.value === '90'))
  get('range').value = '30'
  t.mock.timers.tick(9999)
  assert.equal(read(), count + 1)
  t.mock.timers.tick(1)
  assert.equal(read(), count + 2)
  receive({ type: 'settings', value: { ...settings, days: 3 } })
  assert.equal(get('range').value, '0')
  assert.equal(
    [...get('range').options].some((option) => option.value === '30'),
    false,
  )
  assert.match(get('sampling').textContent, /10 秒/)
})

test('shrinking history detail discards expanded steps and stale replies', async (t) => {
  const { receive, get, fire } = await setup(t, { limits: defaults })
  const now = Date.now()
  receive({
    type: 'history',
    rows: [{ key: 'a', name: 'Test', domain: 'example.test', count: 2, last: 'read', ended: now }],
  })
  const btn = get('entries').querySelector('button')
  fire(btn)
  const old = {
    type: 'details',
    key: 'a',
    steps: [
      [now - 1, 'open'],
      [now, 'read'],
    ],
  }
  receive(old)
  assert.equal(get('entries').querySelectorAll('.step').length, 2)
  receive({
    type: 'settings',
    value: {
      connection: 'connected',
      language: 'zh',
      days: 7,
      tabs: 1,
      limits: { ...defaults, historySteps: 1 },
    },
  })
  receive(old)
  assert.equal(btn.getAttribute('aria-expanded'), 'false')
  assert.equal(get('entries').querySelectorAll('.step').length, 0)
})
