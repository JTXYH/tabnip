import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { Driver } from '../dist/extension/driver.js'
import { defaults, protocolLimits } from '../dist/extension/limits.js'
import { motionFor } from '../dist/extension/motion.js'
import { Unsafe } from '../dist/extension/browser.js'
import {
  isRequest,
  validUrl,
  pattern,
  safeNavigation,
  safeSummary,
  random,
  lang,
} from '../dist/extension/protocol.js'

export const task = 'ddccaa443322',
  grant = random(32)
export const req = (op, args = {}, opts = {}) => ({
  v: 1,
  id: random(12),
  op,
  args,
  task,
  grant,
  ...opts,
})
const id = { win: 8, tab: 19 }
const sample = {
  aspect: 1.6,
  controls: [{ ref: 'r1', box: { x: 0.2, y: 0.3, w: 0.1, h: 0.1 }, role: 'button', label: 'Query' }],
  text: 'Previous results',
  view: 'first',
  truncated: false,
}

function setup(t, access) {
  const calls = []
  let persisted, savedFailure
  const pages = {
    async begin() {
      calls.push('create')
      return id
    },
    async show() {
      calls.push('show')
    },
    async minimize() {
      calls.push('minimize')
    },
    async check() {
      calls.push('check')
    },
    async close() {
      calls.push('close')
    },
    async execute(p, input, guard, doc) {
      assert.deepEqual(p, id)
      assert.equal(input.origin, 'https://example.test')
      guard()
      calls.push(input.mode)
      if (!['read', 'check'].includes(input.mode)) assert.equal(doc, 'document-1')
      return { ok: true, documentId: 'document-1', page: sample, target: sample.controls[0].box }
    },
  }
  const hooks = {
    access,
    async save(value) {
      if (savedFailure) throw new Error('storage full')
      persisted = structuredClone(value)
    },
    changed() {},
    notify(kind) {
      calls.push('notify ' + kind)
    },
  }
  const worker = new Driver(pages, hooks, '0.0.1')
  const cmd = (...args) => worker.dispatch(req(...args))
  const click = (op, round = worker.task?.round) => worker.intent({ op, task, round })
  const start = (interact = true) =>
    cmd('start', { url: 'https://example.test/start', summary: 'Read results', interact })
  const ready = async (interact = true) => {
    await start(interact)
    assert.ok((await click('approve')).ok)
  }
  const wait = () => cmd('wait', { seconds: 2 })
  t.after(async () => {
    if (worker.task) await worker.interrupt('expired')
  })
  return {
    worker,
    cmd,
    click,
    ready,
    start,
    wait,
    calls,
    pages,
    hooks,
    saved: () => persisted,
    failStore: () => {
      savedFailure = true
    },
  }
}

test('HTTP and HTTPS handle local, IPv6, default and alternate ports without widening an origin', () => {
  for (const site of [
    'http://localhost:3000',
    'http://127.0.0.1:8080',
    'http://[::1]:5173',
    'http://intranet',
    'http://dev.test:443',
    'https://dev.test:80',
    'https://dev.test:65535',
  ]) {
    assert.equal(validUrl(site + '/docs?q=sample#list')?.origin, site)
    assert.equal(pattern(site), site + '/*')
    assert.ok(safeNavigation(site + '/docs?page=2', site))
    assert.ok(safeNavigation(site + '/login', site))
  }
  assert.equal(validUrl('http://site.test:80/').origin, 'http://site.test')
  assert.equal(validUrl('https://site.test:443/').origin, 'https://site.test')
  assert.ok(!safeNavigation('http://localhost:3001', 'http://localhost:3000'))
  assert.ok(!safeNavigation('https://localhost:3000', 'http://localhost:3000'))
  for (const site of ['file:///private', 'http://*.test', 'https://test/path', 'ftp://test'])
    assert.throws(() => pattern(site))
})

test('URL validation, commands, summaries and locale fallbacks', () => {
  for (const input of [
    'http://user:pass@site.test:8080/',
    'http://@site.test/',
    'http://site.test:/',
    'http://site.test:0/',
    'http://site.test:65536/',
    'http:///site.test',
    'http://*.test:8080/',
    'blob:http://site.test:8080/id',
    'file:///etc',
    'chrome://tabs',
    'data:,no',
    'https://a:b@site.test/',
    'https://a.test\\@b.test',
    'https://*.test',
    'https:///user.test',
    'https://example.test/%0D',
    'javascript:alert(1)',
  ])
    assert.equal(validUrl(input), undefined, input)
  assert.equal(validUrl('https://site.test:8443/a')?.origin, 'https://site.test:8443')
  assert.equal(pattern('https://site.test:8443'), 'https://site.test:8443/*')
  for (const v of ['zh-CN', 'ZH_tw', 'zh-Hant', 'zh']) assert.equal(lang(v), 'zh')
  for (const v of ['en', 'ja', 'it-IT', 'zhh']) assert.equal(lang(v), 'en')
  assert.ok(safeSummary('查找公开文档'))
  for (const s of ['https://private.test', 'token=private', '订单号 123456']) assert.ok(safeSummary(s))
  for (const s of ['\u202Ehidden', ' '.repeat(3), 'x'.repeat(97)]) assert.ok(!safeSummary(s))
  for (const raw of [
    null,
    [],
    req('eval'),
    req('ack', {}, { grant: '' }),
    req('read', {}, { v: 0 }),
    req('finish', [], {}),
  ])
    assert.ok(!isRequest(raw))
})

test('search, pagination and simple fragments are accepted only within the approved origin', () => {
  const origin = 'https://example.test:8443'
  for (const path of [
    '/search?q=blue+sky&page=2&size=20&sort=created_at&order=desc#results',
    '/?keyword=中文&limit=10&offset=0',
    '/?search=C%2B%2B&sort=-date',
    '/#x',
    '/#第二章',
    '/#/docs/list?query=red%20car&page=1',
    '/#!/docs/list/',
  ]) {
    const url = origin + path
    assert.equal(validUrl(url)?.href, new URL(url).href, path)
    assert.equal(safeNavigation(url, origin), true, path)
    assert.equal(safeNavigation(url, 'https://example.test'), false, path)
  }
  assert.equal(safeNavigation(origin + '/%6Cogout?q=demo#help', origin), true)
})

test('same-origin queries and hash routes do not depend on keywords or parameter names', () => {
  const origin = 'https://example.test'
  for (const path of [
    '/?q=x&q=y',
    '/?q=x&redirect=other',
    '/?%71=x',
    '/?q=x&%74oken=private',
    '/?query=%70assword',
    '/?q=123456',
    '/?page=-1',
    '/?order=buy',
    '/?q=one%26two%3Dx',
    '/?q=https%3A%2F%2Fother.test',
    '/?q=%250a',
    '/?q=%e0%a4',
    '/?q=%E2%80%AEabc',
    '/#//other.test',
    '/#javascript:alert(1)',
    '/#/../docs',
    '/#/%2Fother.test',
    '/#/%64elete',
    '/#/%2564elete',
    '/#/sign/out',
    '/#/checkout?sort=name',
    '/#/list?token=secret',
    '/#/list?q=blue?page=1',
    '/%250A',
  ]) {
    assert.equal(validUrl(origin + path)?.origin, origin, path)
    assert.equal(safeNavigation(origin + path, origin), true, path)
    assert.equal(safeNavigation(origin + path, 'https://other.test'), false, path)
  }
  assert.equal(validUrl(origin + '/#x%0D'), undefined)
  assert.equal(validUrl('https://@example.test/?q=x'), undefined)
})

test('start accepts an optional short agent label without changing the task identity', async (t) => {
  const f = setup(t)
  const start = (agent) =>
    f.cmd('start', { url: 'https://example.test', summary: 'Search', interact: true, agent })
  for (const name of [
    null,
    1,
    '',
    ' x',
    'x ',
    'x@y',
    '-Agent',
    'https://a',
    'x\n',
    'x\u202ey',
    'A'.repeat(33),
    '𠮷'.repeat(17),
    '🟦',
  ]) {
    assert.equal((await start(name)).code, 'request')
    assert.equal(f.saved(), undefined)
  }
  for (const name of [
    'Codex',
    'Claude Code',
    '助手 2-beta.1_中文',
    'A'.repeat(32),
    '𠮷'.repeat(16),
    'A',
  ]) {
    assert.equal((await start(name)).state, 'approval')
    assert.equal(f.worker.task.agent, name)
    assert.equal(f.saved().agent, name)
    assert.equal(f.saved().id, task)
    await f.click('stop')
  }
  await f.start()
  assert.ok(!('agent' in f.saved()))
})

test('tab group names are cosmetic and prefer explicit name, agent, then hostname', async (t) => {
  const f = setup(t)
  const start = (labels) =>
    f.cmd('start', {
      url: 'https://example.test/path',
      summary: 'Private summary',
      interact: false,
      ...labels,
    })
  const titles = []
  f.pages.begin = async (_url, guard, title) => {
    guard()
    titles.push(title)
    return id
  }
  for (const name of [null, 1, '', ' x', 'bad\nname', 'A'.repeat(33), 'https://x.test']) {
    assert.equal((await start({ name })).code, 'request')
    assert.equal(f.saved(), undefined)
  }
  for (const labels of [
    { name: 'GitHub 文档', agent: '研发助手' },
    { name: '查价' },
    { agent: '调研助手' },
    {},
  ]) {
    assert.equal((await start(labels)).state, 'approval')
    assert.equal(f.saved().id, task)
    assert.equal(f.saved().name, labels.name)
    assert.ok((await f.click('approve')).ok)
    await f.click('stop')
  }
  assert.deepEqual(titles, ['GitHub 文档', '查价', '调研助手', 'example.test'])
})

test('agent hints only affect the display between authorized operations', async (t) => {
  const f = setup(t)
  const hint = (kind) => f.cmd('activity', { kind })
  const motion = () => motionFor(f.worker.task)
  await f.start()
  assert.equal(motion(), 'confirm')
  assert.equal((await hint('think')).code, 'approval')
  await f.click('approve')
  assert.equal(motion(), 'open')
  await f.cmd('read', { offset: 0 })
  const saved = f.saved()
  for (const kind of ['find', 'idle', 'think']) {
    assert.ok((await hint(kind)).ok)
    assert.equal(motion(), kind)
  }
  assert.equal((await f.cmd('activity', { kind: 'idle' }, { grant: random(32) })).code, 'task')
  for (const args of [
    { kind: 'done' },
    { kind: 'login' },
    { kind: 'click' },
    { kind: 'idle', text: 'raw' },
  ])
    assert.equal((await f.cmd('activity', args)).code, 'request')
  assert.equal(motion(), 'think')
  assert.equal(f.saved(), saved)
  assert.deepEqual(f.calls, ['create', 'read'])
  assert.equal((await f.cmd('click', { ref: 'r1', action: 'query' })).state, 'running')
  assert.equal(motion(), 'click')
  assert.equal((await hint('find')).state, 'running')
  f.worker.loading(id.tab)
  assert.equal(motion(), 'loading')
  f.worker.loaded(id.tab)
  assert.equal(motion(), 'idle')
  await f.worker.interrupt('interrupted')
  assert.equal(motion(), 'paused')
  assert.equal((await hint('find')).code, 'manual')
})

test('approval and control changes preempt activity until a verified return', async (t) => {
  const f = setup(t)
  await f.ready(false)
  const motion = () => motionFor(f.worker.task)
  for (const reason of ['login', 'confirm', 'blocked', 'other']) {
    assert.ok((await f.cmd('activity', { kind: 'think' })).ok)
    const waiting = f.cmd('handoff', { reason, seconds: 2 })
    await new Promise(setImmediate)
    assert.equal(motion(), reason === 'other' ? 'blocked' : reason)
    f.worker.loading(id.tab)
    await f.click('take')
    assert.equal(motion(), 'human')
    assert.equal((await f.cmd('activity', { kind: 'idle' })).code, 'manual')
    await f.click('give')
    assert.equal(motion(), 'returned')
    const { ticket } = await waiting
    assert.equal((await f.cmd('activity', { kind: 'idle' })).code, 'manual')
    assert.ok((await f.cmd('ack', { ticket })).ok)
    assert.equal(motion(), 'idle')
  }
})

test('preview exposes control shapes and scroll direction without changing the CLI snapshot', async (t) => {
  const f = setup(t)
  await f.ready()
  const execute = f.pages.execute
  const roles = ['button', 'link', 'textbox', 'searchbox', 'checkbox', 'radio', 'select']
  f.pages.execute = async (...params) => {
    const result = await execute(...params)
    const controls = roles.map((role) => ({ ...sample.controls[0], role }))
    return { ...result, page: { ...sample, controls } }
  }
  for (const direction of ['up', 'down']) {
    const { page } = await f.cmd('read', { offset: 0 })
    assert.equal(motionFor(f.worker.task), 'read')
    assert.ok(page.controls.every((c) => !('kind' in c.box)))
    assert.deepEqual(
      f.worker.preview.boxes.map((box) => box.kind),
      ['button', 'link', 'input', 'input', 'check', 'check', 'select'],
    )
    assert.equal(f.worker.preview.direction, undefined)
    assert.ok(!JSON.stringify(f.worker.preview).includes('Query'))
    assert.ok((await f.cmd('scroll', { view: page.view, direction, action: direction })).ok)
    assert.equal(f.worker.preview.direction, direction)
    assert.equal(motionFor(f.worker.task), direction)
  }
})

test('stationary scrolling leaves reads enabled and does not report a fictitious movement', async (t) => {
  const f = setup(t)
  await f.ready()
  const execute = f.pages.execute
  for (const scroll of ['top', 'bottom', 'none', 'ambiguous', 'unavailable']) {
    f.pages.execute = async (...args) =>
      args[1].mode === 'scroll' ? { ok: true, scroll } : execute(...args)
    const { page } = await f.cmd('read', { offset: 0 })
    const result = await f.cmd('scroll', { view: page.view, direction: 'down', action: scroll })
    assert.equal(result.state, 'running')
    assert.equal(result.scroll, scroll)
    assert.equal(motionFor(f.worker.task), 'idle')
    assert.equal(f.worker.preview.action, 'read')
    assert.equal((await f.cmd('read', { offset: 0 })).ok, true)
    assert.equal(
      (await f.cmd('scroll', { view: page.view, direction: 'down', action: scroll })).code,
      'duplicate',
    )
  }
  assert.ok(!f.calls.includes('notify manual'))
})

test('approval shows the exact destination without persisting the search or fragment', async (t) => {
  const f = setup(t)
  const path = '/search?q=blue+sky&page=2#/docs/intro?code=x'
  const url = 'https://example.test' + path
  const start = (url) => f.cmd('start', { url, summary: 'Search', interact: true })
  assert.equal((await start(url + '%0D')).code, 'url')
  assert.equal((await start(url)).state, 'approval')
  assert.equal(f.worker.requestedPath, path)
  assert.equal(f.saved().origin, 'https://example.test')
  assert.ok(!JSON.stringify(f.saved()).includes('blue+sky'))
  f.pages.begin = async (address) => {
    assert.equal(address, url)
    return id
  }
  assert.equal((await f.click('approve')).state, 'running')
  assert.equal(f.worker.requestedPath, undefined)
  await f.cmd('read', { offset: 0 })
  const open = (url) => f.cmd('open', { view: 'first', action: 'go', url })
  assert.equal((await open(url + '%0D')).code, 'scope')
  assert.equal((await open(url)).code, 'dispatched')
})

test('no page before approval, no arbitrary host, grant required, read-only enforcement', async (t) => {
  const f = setup(t)
  assert.equal((await f.start(false)).state, 'approval')
  assert.equal((await f.cmd('read', { offset: 0 })).code, 'approval')
  assert.equal((await f.start()).code, 'busy')
  assert.deepEqual(f.calls, [])
  const approval = f.wait()
  await f.click('approve')
  assert.equal((await approval).state, 'running')
  assert.equal((await f.cmd('read', { offset: 0 }, { grant: random(32) })).code, 'task')
  assert.equal((await f.cmd('read', { offset: 0 })).page.view, 'first')
  assert.equal((await f.cmd('click', { ref: 'r1', action: 'a' })).code, 'scope')
  assert.equal((await f.cmd('hover', { ref: 'r1', action: 'h' })).code, 'scope')
  assert.equal(
    (await f.cmd('cdpClick', { ref: 'r1', action: 'direct', inputMode: 'cdp' })).code,
    'scope',
  )
  assert.equal(
    (await f.cmd('open', { url: 'https://other.test', view: 'first', action: 'b' })).code,
    'scope',
  )
  assert.equal((await f.cmd('finish')).ok, true)
  assert.deepEqual(f.calls, ['create', 'read', 'close'])
  assert.equal(f.saved(), undefined)
})

test('explicit CDP takes no coordinates, shares ordinary click IDs and uses just one gesture', async (t) => {
  const f = setup(t)
  await f.ready()
  const execute = f.pages.execute
  f.pages.execute = async (page, input, ...rest) => {
    const reply = await execute(page, input, ...rest)
    if (input.mode !== 'click') return reply
    assert.equal(input.forcePointer, true)
    return { ...reply, inputMode: 'cdp' }
  }
  const args = { ref: 'r1', action: 'direct' }
  const force = { ...args, inputMode: 'cdp' }
  assert.equal((await f.cmd('cdpClick', force)).code, 'stale')
  await f.cmd('read', { offset: 0 })
  assert.equal((await f.cmd('cdpClick', args)).code, 'request')
  assert.equal((await f.cmd('cdpClick', { ...force, x: 10 })).code, 'request')
  assert.equal((await f.cmd('click', force)).code, 'request')
  const reply = await f.cmd('cdpClick', force)
  assert.equal(reply.code, 'dispatched')
  assert.equal(reply.inputMode, 'cdp')
  assert.equal((await f.cmd('click', args)).code, 'duplicate')
  assert.deepEqual(f.calls, ['create', 'read', 'click'])
})

test('a partial mouse gesture keeps its phase and never retries the click', async (t) => {
  const f = setup(t)
  await f.ready()
  const execute = f.pages.execute
  f.pages.execute = async (page, input, ...rest) => {
    const reply = await execute(page, input, ...rest)
    return input.mode === 'click'
      ? { ...reply, ok: false, code: 'unknown', inputMode: 'cdp', pointerPhase: 'move' }
      : reply
  }
  const plan = {
    batch: 'sidebar',
    steps: [
      ['click', 'Query'],
      ['expect', 'New results'],
    ],
  }
  const result = await f.cmd('batch', plan)
  assert.deepEqual([result.code, result.state, result.done], ['unknown', 'running', 0])
  assert.deepEqual(result.steps, [
    { op: 'click', phase: 'unknown', inputMode: 'cdp', pointerPhase: 'move' },
  ])
  assert.equal((await f.cmd('batch', plan)).code, 'duplicate')
  assert.deepEqual(f.calls, ['create', 'read', 'click'])
})

test('hover consumes one fresh ref and action, without claiming a menu opened', async (t) => {
  const f = setup(t)
  await f.ready()
  const args = { ref: 'r1', action: 'menu' }
  assert.equal((await f.cmd('hover', args)).code, 'stale')
  await f.cmd('read', { offset: 0 })
  assert.equal((await f.cmd('hover', { ...args, x: 10, y: 20 })).code, 'request')
  const result = await f.cmd('hover', args)
  assert.equal(result.ok, false)
  assert.equal(result.code, 'dispatched')
  assert.equal(result.outcome, 'unknown')
  assert.equal(f.worker.preview.action, 'hover')
  assert.equal(f.saved().lastOperation.op, 'hover')
  assert.equal(f.saved().lastOperation.phase, 'dispatched')
  assert.equal((await f.cmd('hover', args)).code, 'duplicate')
  assert.equal((await f.cmd('hover', { ...args, action: 'again' })).code, 'stale')
  assert.equal((await f.cmd('expect', { text: sample.text, seconds: 1 })).code, 'stale')
  assert.deepEqual(f.calls, ['create', 'read', 'hover'])
})

test('hover verifies a newly rendered menu without sending a second pointer action', async (t) => {
  const f = setup(t)
  await f.ready()
  const execute = f.pages.execute
  const control = { control: 'New connection', role: 'button' }
  f.pages.execute = async (page, input, guard, doc) => {
    const result = await execute(page, input, guard, doc)
    if (input.mode === 'check') {
      assert.deepEqual(input.expected, control)
      result.page = { ...sample, controls: [{ role: 'button', label: control.control, ref: 'r2' }] }
    }
    return result
  }
  const args = {
    batch: 'menu',
    steps: [
      ['hover', 'Query'],
      ['expect', control, 1],
    ],
  }
  const result = await f.cmd('batch', args)
  assert.equal(result.outcome, 'ready')
  assert.deepEqual(result.steps, [
    { op: 'hover', phase: 'dispatched' },
    { op: 'expect', phase: 'ready' },
  ])
  assert.equal((await f.cmd('batch', args)).code, 'duplicate')
  assert.deepEqual(f.calls, ['create', 'read', 'hover', 'check'])
})

test('taking over immediately cancels pointer input before the queued handoff', async (t) => {
  const f = setup(t)
  await f.ready()
  await f.cmd('read', { offset: 0 })
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  f.pages.execute = async (_page, input, guard) => {
    started.resolve(input.mode)
    await release.promise
    guard()
    return { ok: true }
  }
  const cancelled = []
  f.pages.cancelInput = (page) => cancelled.push(page)
  const hover = f.cmd('hover', { ref: 'r1', action: 'menu' })
  assert.equal(await started.promise, 'hover')
  const take = f.click('take')
  assert.deepEqual(cancelled, [id])
  assert.ok(!f.calls.includes('show'))
  release.resolve()
  assert.equal((await hover).ok, false)
  assert.equal((await take).state, 'human')
  assert.equal(f.calls.at(-1), 'show')
})

test('manual ownership stops reading, clears preview, and requires an authenticated acknowledgement', async (t) => {
  const f = setup(t)
  await f.ready()
  await f.cmd('read', { offset: 0 })
  assert.ok(f.worker.preview)
  assert.ok(!JSON.stringify(f.worker.preview).includes('Previous'))
  assert.ok(!JSON.stringify(f.saved()).includes('Previous'))
  const pending = f.cmd('handoff', { reason: 'login', seconds: 2 })
  await delay(0)
  assert.equal(f.worker.task.phase, 'manual')
  assert.equal(f.worker.preview, undefined)
  assert.equal((await f.wait()).code, 'wait_busy')
  assert.ok((await f.click('take')).ok)
  assert.equal((await f.cmd('read', { offset: 0 })).code, 'manual')
  assert.equal((await f.cmd('finish')).ok, false)
  const round = f.worker.task.round
  const returns = await Promise.all([f.click('give', round), f.click('give', round)])
  assert.equal(returns.filter((v) => v.ok).length, 1)
  assert.equal(f.worker.task.phase, 'returned')
  const returned = await pending
  assert.equal((await f.cmd('ack', { ticket: 'fake' })).code, 'stale')
  assert.equal((await f.cmd('read', { offset: 0 })).code, 'manual')
  assert.equal((await f.cmd('ack', { ticket: returned.ticket })).state, 'running')
  assert.equal((await f.cmd('ack', { ticket: returned.ticket })).code, 'stale')
  assert.equal((await f.cmd('click', { ref: 'r1', action: 'new' })).code, 'stale')
  assert.equal(f.calls.filter((c) => c === 'minimize').length, 1)
  assert.equal(f.calls.filter((c) => c === 'read').length, 1)
})

test('early return is replayable when a waiter reconnects, old tickets expire', async (t) => {
  const f = setup(t)
  await f.ready()
  await f.click('take')
  await f.click('give')
  assert.equal(f.worker.task.phase, 'returned')
  const a = await f.wait()
  const b = await f.wait()
  assert.notEqual(a.ticket, b.ticket)
  assert.equal((await f.cmd('ack', { ticket: a.ticket })).ok, false)
  assert.equal((await f.cmd('ack', { ticket: b.ticket })).ok, true)
})

test('discard stale commands and refuse cross-site or repeated write attempts', async (t) => {
  const f = setup(t)
  await f.ready()
  await f.cmd('read', { offset: 0 })
  assert.equal(
    (await f.cmd('open', { view: 'first', url: 'https://other.test/', action: 'jump' })).code,
    'scope',
  )
  assert.equal((await f.cmd('fill', { ref: 'r1', value: '234567', action: 'fill' })).code, 'scope')
  assert.equal((await f.cmd('click', { ref: 'r1', action: 'query' })).state, 'running')
  assert.equal((await f.cmd('expect', { text: 'Previous', seconds: 1 })).code, 'stale')
  assert.equal((await f.cmd('click', { ref: 'r1', action: 'query' })).code, 'duplicate')
  f.pages.execute = async () => ({
    ok: true,
    documentId: 'doc-2',
    page: { ...sample, text: 'New results' },
  })
  const result = await f.cmd('expect', { text: 'New results', seconds: 1 })
  assert.equal(result.state, 'running')
  assert.equal(result.code, 'ready')
  assert.equal((await f.cmd('click', { ref: 'r1', action: 'query' })).code, 'duplicate')
  assert.equal(f.calls.filter((c) => c === 'click').length, 1)
})

test('only a targeted preflight can prove new text beyond a truncated baseline', async (t) => {
  const f = setup(t)
  await f.ready()
  const perform = f.pages.execute
  f.pages.execute = async (...args) => {
    const result = await perform(...args)
    if (args[1].mode === 'read') return { ...result, incompleteText: true }
    if (args[1].mode === 'check') return { ...result, page: { ...sample, text: 'New' } }
    return result
  }
  await f.cmd('read', { offset: 0 })
  await f.cmd('click', { ref: 'r1', action: 'once' })
  assert.equal((await f.cmd('expect', { text: 'New', seconds: 1 })).code, 'stale')
  assert.equal(f.calls.includes('check'), false)
  const result = await f.cmd('batch', {
    batch: 'targeted',
    steps: [
      ['open', 'https://example.test/edit'],
      ['expect', 'New', 1],
    ],
  })
  assert.equal(result.code, 'ready')
})

test('reading the previous view after dispatch never signals completion', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const f = setup(t)
  await f.ready()
  const result = await f.cmd('batch', {
    batch: 'once',
    steps: [
      ['click', 'Query'],
      ['read', 'text'],
    ],
  })
  assert.equal(result.code, 'dispatched')
  assert.equal(result.text, sample.text)
  t.mock.timers.tick(900)
  assert.notEqual(motionFor(f.worker.task), 'done')
  assert.deepEqual(f.calls, ['create', 'read', 'click', 'read'])
})

test('a batch waits through a previous account and loading before returning the new identity', async (t) => {
  const f = setup(t)
  await f.ready()
  const perform = f.pages.execute
  const current = 'Signed in as @studio.'
  let checks = 0
  f.pages.execute = async (...args) => {
    const input = args[1]
    const result = await perform(...args)
    if (input.mode === 'check') {
      assert.equal(input.expected, current)
      if (++checks === 2) throw new Unsafe('loading')
    }
    const text = checks < 3 ? 'Signed in as @old.\n@studio' : current
    return { ...result, page: { ...sample, text } }
  }
  const result = await f.cmd('batch', {
    batch: 'switch',
    steps: [
      ['click', 'Query'],
      ['expect', current, 2],
      ['read', 'text'],
    ],
  })
  assert.equal(result.code, 'ready')
  assert.equal(result.text, current)
  assert.deepEqual(f.calls, ['create', 'read', 'click', 'check', 'check', 'check', 'read'])
})

test('a control wait cannot pass on ambiguous or incomplete results or replay on timeout', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 })
  const f = setup(t)
  f.hooks.limits = () => ({ expectSeconds: 1, taskMinutes: 30 })
  await f.ready()
  const target = { control: 'Title' }
  const plan = {
    batch: 'create',
    steps: [
      ['open', 'https://example.test/create'],
      ['expect', target],
      ['click', 'Query'],
    ],
  }
  const perform = f.pages.execute
  const field = { role: 'textbox', label: 'Title' }
  let checks = 0
  f.pages.execute = async (...args) => {
    const result = await perform(...args)
    const input = args[1]
    if (input.mode !== 'check') return result
    assert.deepEqual(input.expected, target)
    const page =
      ++checks === 1
        ? { ...sample, controls: [field, field] }
        : { ...sample, controls: [field], incompleteControls: true }
    return { ...result, page }
  }
  const pending = f.cmd('batch', plan)
  await new Promise(setImmediate)
  assert.equal(f.worker.task.phase, 'verify')
  t.mock.timers.tick(1000)
  const reply = await pending
  assert.equal(reply.code, 'timeout')
  assert.equal(reply.state, 'running')
  assert.equal(reply.done, 1)
  assert.equal(reply.at, 2)
  assert.equal((await f.cmd('batch', plan)).code, 'duplicate')
  assert.deepEqual(reply.unmatched, target)
  assert.deepEqual(reply.dispatched, [1])
  assert.deepEqual(f.calls, ['create', 'read', 'open', 'check', 'check', 'read'])
  assert.equal(f.worker.task.actions.length, 1)
  assert.ok((await f.cmd('read', { offset: 0 })).ok)
})

test('offscreen text can only verify a newly committed document', async (t) => {
  const f = setup(t)
  await f.ready()
  const perform = f.pages.execute
  let changes = 0
  f.pages.execute = async (...args) => {
    if (args[1].mode !== 'check') return perform(...args)
    assert.equal(args[1].viewport, true)
    return {
      ok: true,
      documentId: changes++ ? 'destination' : 'document-1',
      page: { ...sample, text: '' },
      outsideViewport: true,
    }
  }
  const result = await f.cmd('batch', {
    batch: 'about',
    steps: [
      ['click', 'Query'],
      ['expect', 'About us', 2],
    ],
  })
  assert.equal(result.done, 2)
  assert.equal(changes, 2)
  assert.equal(f.calls.filter((c) => c === 'click').length, 1)
})

test('no verification timer pauses an ordinary click or navigation, and finish remains available', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 })
  const f = setup(t)
  await f.ready()
  await f.cmd('read', { offset: 0 })
  const reply = await f.cmd('click', { ref: 'r1', action: 'publish' })
  assert.equal(reply.code, 'dispatched')
  assert.equal(reply.state, 'running')
  assert.equal(f.saved().phase, 'running')
  t.mock.timers.tick(60_000)
  assert.ok((await f.cmd('read', { offset: 0 })).ok)
  assert.equal(
    (await f.cmd('open', { view: 'first', action: 'next', url: 'https://example.test/edit' })).state,
    'running',
  )
  t.mock.timers.tick(60_000)
  assert.equal((await f.cmd('finish')).kept, false)
  assert.deepEqual(f.calls, ['create', 'read', 'click', 'read', 'open', 'close'])
})

test('obscured controls and unconfirmed edits return a recoverable error without replay', async (t) => {
  const f = setup(t)
  await f.ready()
  const perform = f.pages.execute
  for (const code of ['blocked', 'unknown']) {
    f.pages.execute = async (...args) =>
      args[1].mode === 'read' ? perform(...args) : { ok: false, code, documentId: 'document-1' }
    assert.ok((await f.cmd('read', { offset: 0 })).ok)
    const write = () => f.cmd('click', { ref: 'r1', action: code })
    const result = await write()
    assert.equal(result.code, code)
    assert.equal(result.state, 'running')
    assert.equal((await write()).code, 'duplicate')
  }
  assert.ok(!f.calls.includes('notify manual'))
})

test('native select can match a value beyond the preview and read accepts later offsets', async (t) => {
  const f = setup(t)
  await f.ready()
  f.pages.execute = async (_page, input) => {
    if (input.mode === 'read') {
      assert.equal(input.offset, 800)
      return {
        ok: true,
        documentId: 'document-1',
        page: {
          ...sample,
          controls: [{ ref: 'more', role: 'select', label: 'Year', options: ['2025'] }],
        },
      }
    }
    assert.equal(input.mode, 'select')
    assert.equal(input.value, '2034')
    return { ok: true, documentId: 'document-1' }
  }
  assert.ok((await f.cmd('read', { offset: 800 })).ok)
  assert.ok((await f.cmd('select', { ref: 'more', action: 'choose', value: '2034' })).ok)
})

test('the final backoff does not hide a result arriving near the deadline', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 })
  const f = setup(t)
  await f.ready()
  await f.cmd('read', { offset: 0 })
  await f.cmd('click', { ref: 'r1', action: 'click' })
  let checks = 0
  f.pages.execute = async () => ({
    ok: true,
    documentId: 'new',
    page: { ...sample, text: ++checks && Date.now() >= 100995 ? 'Arrived' : 'Loading' },
  })
  const check = f.cmd('expect', { text: 'Arrived', seconds: 1 })
  await new Promise(setImmediate)
  for (const ms of [120, 240, 480, 160]) {
    t.mock.timers.tick(ms)
    await new Promise(setImmediate)
  }
  assert.equal((await check).state, 'running')
  assert.equal(checks, 5)
  assert.equal(f.calls.filter((c) => c === 'click').length, 1)
})

test('saved verification can finish at 1000 seconds without replaying a click', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 })
  const f = setup(t)
  f.hooks.limits = () => ({ ...defaults, expectSeconds: 1000 })
  await f.ready()
  await f.cmd('read', { offset: 0 })
  await f.cmd('click', { ref: 'r1', action: 'once' })
  assert.equal((await f.cmd('expect', { text: 'Late', seconds: 1001 })).code, 'request')
  const result = f.cmd('expect', { text: 'Late', useDefault: true, seconds: 8 })
  await new Promise(setImmediate)
  t.mock.timers.tick(999_999)
  await new Promise(setImmediate)
  assert.equal(f.worker.task.phase, 'verify')
  f.pages.execute = async () => ({ ok: true, documentId: 'new', page: { ...sample, text: 'Late' } })
  t.mock.timers.tick(1)
  assert.equal((await result).state, 'running')
  assert.equal(f.calls.filter((v) => v === 'click').length, 1)
})

test('optional expectation timeout leaves the task running and never repeats the click', async (t) => {
  const f = setup(t)
  await f.ready()
  await f.cmd('read', { offset: 0 })
  await f.cmd('click', { ref: 'r1', action: 'once' })
  const result = await f.cmd('expect', { text: 'Not present', seconds: 1 })
  assert.equal(result.code, 'timeout')
  assert.equal(result.state, 'running')
  assert.equal(f.worker.task.reason, undefined)
  assert.equal(motionFor(f.worker.task), 'idle')
  assert.ok((await f.cmd('read', { offset: 0 })).ok)
  assert.ok(!f.calls.includes('notify manual'))
  assert.equal(f.calls.filter((v) => v === 'click').length, 1)
  assert.ok(!f.calls.includes('show'))
  await f.click('take')
  assert.equal(f.worker.task.phase, 'human')
})

test('preempting an in-flight operation rejects queued reads before takeover', async (t) => {
  const f = setup(t)
  await f.ready()
  let release
  f.pages.execute = async (_p, _input, guard) => {
    await new Promise((resolve) => {
      release = resolve
    })
    guard()
    throw new Error('operation resumed')
  }
  const reading = f.cmd('read', { offset: 0 })
  await delay(0)
  const queued = f.cmd('read', { offset: 0 })
  const take = f.click('take')
  release()
  assert.equal((await reading).ok, false)
  assert.equal((await queued).ok, false)
  assert.equal((await take).state, 'human')
  assert.equal(f.worker.preview, undefined)
})

test('revocation, unexpected windows, page moves and lost connections fail closed', async (t) => {
  const f = setup(t)
  await f.ready()
  for (const reason of ['permission', 'window', 'moved', 'offline']) {
    await f.worker.interrupt(reason)
    assert.equal(f.worker.task.phase, 'paused')
    assert.equal((await f.cmd('read', { offset: 0 })).ok, false)
    assert.equal((await f.cmd('finish')).ok, false)
  }
  assert.ok((await f.cmd('stop')).kept)
  assert.ok(!f.calls.includes('close'))
})

test('a failed return cannot hand a login page to the agent', async (t) => {
  const f = setup(t)
  await f.ready()
  await f.click('take')
  f.pages.minimize = async () => {
    throw new Unsafe('scope')
  }
  assert.equal((await f.click('give')).ok, false)
  assert.equal(f.worker.task.phase, 'human')
  assert.equal(f.worker.task.reason, 'scope')
  assert.equal((await f.cmd('read', { offset: 0 })).code, 'manual')
})

test('interrupted sessions pause and expire without closing anything', async (t) => {
  const f = setup(t)
  await f.ready()
  const g = setup(t)
  await g.worker.recover(f.saved())
  assert.equal(g.worker.task.phase, 'paused')
  const pending = g.wait()
  await delay(0)
  await g.worker.interrupt('expired')
  assert.equal((await pending).code, 'ended')
  assert.equal(g.worker.task, undefined)
  assert.ok(!g.calls.includes('close'))
})

test('an abandoned wait releases its slot without taking control from the human', async (t) => {
  const f = setup(t)
  await f.ready()
  const id = random(12)
  const first = f.cmd('handoff', { reason: 'login', seconds: 5 }, { id })
  await delay(0)
  await f.click('take')
  assert.equal(f.worker.waiting, true)
  await f.worker.cancelWait(random(12))
  assert.equal(f.worker.waiting, true)
  await f.worker.cancelWait(id)
  assert.equal((await first).code, 'disconnected')
  assert.equal(f.worker.waiting, false)
  assert.equal(f.worker.task.phase, 'human')
  const second = f.wait()
  await f.worker.cancelWait(id)
  assert.equal(f.worker.waiting, true)
  await f.click('give')
  assert.equal((await f.cmd('ack', { ticket: (await second).ticket })).state, 'running')
})

test('storage failure before dispatch prevents writing', async (t) => {
  const f = setup(t)
  await f.ready()
  await f.cmd('read', { offset: 0 })
  f.failStore()
  assert.equal((await f.cmd('click', { ref: 'r1', action: 'step' })).ok, false)
  assert.ok(!f.calls.includes('click'))
  assert.equal(f.worker.task.phase, 'paused')
})

test('a read submitted during approval cannot borrow the next control round', async (t) => {
  const f = setup(t)
  await f.start()
  const approved = f.click('approve')
  const premature = f.cmd('read', { offset: 0 })
  assert.ok((await approved).ok)
  assert.equal((await premature).ok, false)
  assert.ok(!f.calls.includes('read'))
})

test('authenticated status and stop remain available with a full command queue', async (t) => {
  const f = setup(t)
  await f.ready()
  let release
  f.pages.execute = async (_p, _input, guard) => {
    await new Promise((done) => {
      release = done
    })
    guard()
    return { ok: true, documentId: 'doc', page: sample }
  }
  const pending = f.cmd('read', { offset: 0 })
  await delay(0)
  const queue = Array.from({ length: protocolLimits.queuedRequests - 1 }, () =>
    f.cmd('read', { offset: 0 }),
  )
  assert.equal((await f.cmd('read', { offset: 0 })).code, 'busy')
  assert.equal((await f.cmd('status', {}, { grant: random(32) })).code, 'task')
  assert.equal((await f.cmd('status')).state, 'running')
  const stopped = f.cmd('stop')
  release()
  assert.ok((await stopped).ok)
  assert.equal((await pending).ok, false)
  assert.ok((await Promise.all(queue)).every((x) => !x.ok))
  assert.equal(f.worker.task, undefined)
})

test('a stale read cannot leave the previous control available', async (t) => {
  const f = setup(t)
  await f.ready()
  await f.cmd('read', { offset: 0 })
  f.hooks.limits = () => ({ expectSeconds: 1 })
  const perform = f.pages.execute
  f.pages.execute = async () => {
    throw new Unsafe('loading')
  }
  assert.equal((await f.cmd('read', { offset: 0 })).code, 'loading')
  f.pages.execute = perform
  assert.equal((await f.cmd('click', { ref: 'r1', action: 'click1' })).code, 'stale')
  assert.ok(!f.calls.includes('click'))
})

test('batch progress is cleared on lookup failure and omitted for a standalone snapshot', async (t) => {
  const f = setup(t)
  await f.ready()
  const changes = []
  f.hooks.changed = () => changes.push(f.worker.progress)
  const failed = await f.cmd('batch', {
    batch: 'lookup',
    steps: [
      ['click', 'Missing'],
      ['expect', 'Done'],
    ],
  })
  assert.equal(failed.code, 'not_found')
  assert.deepEqual(changes, [{ step: 1, total: 2, op: 'click' }, undefined])
  assert.equal(f.worker.progress, undefined)
  changes.length = 0
  assert.ok((await f.cmd('batch', { batch: 'snapshot', steps: [['read']] })).ok)
  // Start and completion both publish a read, neither invents batch progress.
  assert.deepEqual(changes, [undefined, undefined])
  assert.equal(motionFor(f.worker.task), 'read')
  assert.ok(!('progress' in f.saved()))
})

test('takeover removes progress during verification and prevents later steps', async (t) => {
  const f = setup(t)
  await f.ready()
  const plan = f.cmd('batch', {
    batch: 'takeover',
    steps: [
      ['click', 'Query'],
      ['expect', { control: 'Title', role: 'textbox' }],
      ['scroll', 'down'],
    ],
  })
  await new Promise(setImmediate)
  assert.equal(f.worker.task.phase, 'verify')
  assert.deepEqual(f.worker.progress, { step: 2, total: 3, op: 'expect' })
  assert.ok(!('progress' in f.saved()))
  const takeover = f.click('take')
  assert.equal(f.worker.progress, undefined)
  assert.equal((await takeover).state, 'human')
  assert.equal((await plan).ok, false)
  assert.equal(f.worker.progress, undefined)
  assert.ok(!f.calls.includes('scroll'))
})

test('cancelling a disconnected batch stops remaining actions and preserves the page', async (t) => {
  const f = setup(t)
  await f.ready()
  let release
  const perform = f.pages.execute
  f.pages.execute = async (...params) => {
    if (params[1].mode === 'read')
      await new Promise((resolve) => {
        release = resolve
      })
    return perform(...params)
  }
  const id = random(12)
  const plan = f.cmd(
    'batch',
    {
      batch: 'a',
      steps: [
        ['click', 'Query'],
        ['expect', 'New'],
      ],
    },
    { id },
  )
  await delay(0)
  assert.deepEqual(f.worker.progress, { step: 1, total: 2, op: 'click' })
  const cancelled = f.worker.cancelWait(id)
  assert.equal(f.worker.progress, undefined)
  release()
  await cancelled
  assert.equal((await plan).ok, false)
  assert.ok(!f.calls.includes('click'))
  assert.equal(f.worker.task.phase, 'paused')
  assert.ok(!f.calls.includes('close'))
})

test('a rejected stop cannot interrupt the owner or invalidate a pending read', async (t) => {
  const f = setup(t)
  await f.ready()
  const reading = f.cmd('read', { offset: 0 })
  assert.equal((await f.cmd('stop', {}, { grant: random(32) })).code, 'task')
  assert.equal((await reading).ok, true)
  assert.equal(f.worker.task.phase, 'running')
})

test('an unfinished acknowledgement cannot release a read queued from human control', async (t) => {
  const f = setup(t)
  await f.ready()
  await f.click('take')
  await f.click('give')
  const { ticket } = await f.wait()
  const ack = f.cmd('ack', { ticket })
  const read = f.cmd('read', { offset: 0 })
  assert.equal((await ack).state, 'running')
  assert.equal((await read).code, 'stale')
  assert.ok(!f.calls.includes('read'))
  assert.ok((await f.cmd('read', { offset: 0 })).ok)
})

test('failed session storage cannot leave approval or a runnable task behind', async (t) => {
  const f = setup(t)
  f.failStore()
  assert.ok(!(await f.start()).ok)
  assert.equal(f.worker.task, undefined)
  assert.equal(f.worker.requestedPath, undefined)
  const g = setup(t)
  await g.ready()
  await g.cmd('read', { offset: 0 })
  g.failStore()
  await g.cmd('click', { ref: 'r1', action: 'one' })
  assert.equal(g.worker.task.phase, 'paused')
  assert.equal(g.worker.preview, undefined)
  assert.equal((await g.cmd('read', { offset: 0 })).code, 'manual')
})

test('page actions match observed roles and can open same-origin publishing routes', async (t) => {
  const f = setup(t)
  await f.ready()
  await f.cmd('read', { offset: 0 })
  assert.equal((await f.cmd('fill', { action: 'a', ref: 'r1', value: 'query' })).code, 'scope')
  assert.equal(
    (await f.cmd('open', { action: 'b', view: 'first', url: 'https://other.test/logout' })).code,
    'scope',
  )
  assert.equal(f.worker.task.actions.length, 0)
  assert.equal(
    (await f.cmd('open', { action: 'c', view: 'first', url: 'https://example.test/publish' })).code,
    'dispatched',
  )
})

test('load completion for the task tab wakes a read without waiting for the timer', async (t) => {
  const f = setup(t)
  await f.ready()
  const execute = f.pages.execute
  let reads = 0
  f.pages.execute = async (...args) => {
    if (++reads === 1) throw new Unsafe('loading')
    return execute(...args)
  }
  const result = f.cmd('batch', { batch: 'load', steps: [['read', 'text']] })
  await new Promise(setImmediate)
  f.worker.loaded(id.tab + 1)
  await new Promise(setImmediate)
  assert.equal(reads, 1)
  f.worker.loaded(id.tab)
  await new Promise(setImmediate)
  assert.equal(reads, 2)
  assert.equal((await result).text, sample.text)
})

test('read and snapshot both retry empty app shells until the first content, recording one read', async (t) => {
  const f = setup(t)
  await f.ready(false)
  let calls = 0
  const history = []
  f.hooks.record = (_t, step) => history.push(step)
  f.pages.execute = async (_page, input) => {
    assert.equal(input.mode, 'read')
    return {
      ok: true,
      documentId: 'document-1',
      page: ++calls % 2 ? { ...sample, text: '', controls: [] } : sample,
    }
  }
  const reading = f.cmd('read', { offset: 0 })
  await new Promise(setImmediate)
  f.worker.loaded(id.tab)
  assert.equal((await reading).page.text, sample.text)
  const snapshot = f.cmd('batch', { batch: 'snapshot', steps: [['read']] })
  await new Promise(setImmediate)
  f.worker.loaded(id.tab)
  assert.equal((await snapshot).text, sample.text)
  assert.equal(calls, 4)
  assert.deepEqual(history, ['read', 'read'])
})

function pinObservation(description = { status: 'empty' }) {
  const missing = { status: 'unavailable', reason: 'not_exposed' }
  return {
    ok: true,
    currentUrl: 'https://www.pinterest.com/pin/42/',
    documentId: 'doc',
    pin: {
      view: 'edit',
      title: { status: 'value', value: 'Example' },
      description,
      altText: missing,
      board: missing,
      destination: { status: 'empty' },
      aiDisclosure: missing,
      syntheticPerformer: missing,
    },
  }
}

test('Pin checks distinguish delayed rendering from a persistently empty editor without writes', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 })
  const f = setup(t)
  f.hooks.limits = () => ({ ...defaults, expectSeconds: 1 })
  await f.ready(false)
  const history = []
  f.hooks.record = (_t, step) => history.push(step)
  const rendered = { status: 'value', value: 'After hydration' }
  let reads = 0
  f.pages.execute = async (_page, input, guard) => {
    guard()
    assert.equal(input.mode, 'receipt')
    assert.equal(input.detail, 'pin')
    assert.equal(input.inspect, true)
    return pinObservation(++reads === 2 ? rendered : undefined)
  }
  const receipt = () => f.cmd('receipt', { detail: 'pin' })
  const delayed = receipt()
  await new Promise(setImmediate)
  t.mock.timers.tick(1000)
  const result = await delayed
  assert.deepEqual(result.pin.renderedLater, ['description'])
  assert.deepEqual(result.pin.description, rendered)
  const empty = receipt()
  await new Promise(setImmediate)
  t.mock.timers.tick(1000)
  const checked = await empty
  assert.deepEqual(checked.pin.description, { status: 'empty' })
  assert.equal(checked.pin.renderedLater, undefined)
  assert.deepEqual(history, ['read', 'read'])
  assert.deepEqual(f.worker.task.actions, [])
  assert.doesNotMatch(JSON.stringify(f.saved()), /After hydration|Example|pin\/42/)
})

test('Pin checks discard evidence after navigation, a replaced document or loss of ownership', async (t) => {
  for (const change of ['url', 'document', 'stop']) {
    const f = setup(t)
    await f.ready(false)
    let reads = 0
    f.pages.execute = async () => {
      if (!reads++) return pinObservation()
      const other = pinObservation({ status: 'value', value: 'wrong item' })
      if (change === 'url') other.currentUrl = 'https://www.pinterest.com/pin/43/'
      if (change === 'document') other.documentId = 'different'
      return other
    }
    const reading = f.cmd('receipt', { detail: 'pin' })
    await new Promise(setImmediate)
    if (change === 'stop') assert.ok((await f.cmd('stop')).ok)
    else f.worker.loaded(id.tab)
    const result = await reading
    assert.equal(result.ok, false)
    if (change !== 'stop') assert.equal(result.code, 'pin_changed')
    else assert.equal(reads, 1)
    assert.equal(result.pin, undefined)
  }
})

test('an unreadable dialog retries without exposing placeholder refs or suspending the task', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 })
  const f = setup(t)
  await f.ready()
  for (const unreadable of ['restricted_frame', 'unreadable_dialog', 'hidden_content']) {
    f.pages.execute = async () => ({
      ok: true,
      documentId: 'document-1',
      unreadable,
      issues: ['background'],
      page: { ...sample, text: '', controls: [{ role: 'file', label: 'file', ref: 'placeholder' }] },
    })
    const pending = f.cmd('read', { offset: 0 })
    await new Promise(setImmediate)
    t.mock.timers.tick(protocolLimits.batchOverheadMs)
    const reply = await pending
    assert.equal(reply.code, unreadable)
    assert.deepEqual(reply.issues, ['background'])
    assert.equal(reply.ok, false)
    assert.equal(reply.page, undefined)
    assert.equal(reply.state, 'running')
  }
})

test('ready but empty views report visibility separately from pending navigation', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 })
  const f = setup(t)
  await f.ready()
  let visibility = 'hidden'
  f.pages.execute = async () => ({
    ok: true,
    documentId: 'document-1',
    visibility,
    page: { ...sample, text: '', controls: [] },
  })
  for (const [state, code] of [
    ['hidden', 'hidden_page'],
    ['visible', 'empty_page'],
  ]) {
    visibility = state
    const read = f.cmd('read', { offset: 0 })
    await new Promise(setImmediate)
    t.mock.timers.tick(protocolLimits.batchOverheadMs)
    const reply = await read
    assert.equal(reply.code, code)
    assert.equal(reply.state, 'running')
    assert.equal(reply.ok, false)
  }
  visibility = 'hidden'
  const batch = f.cmd('batch', { batch: 'hidden', steps: [['click', 'Preview']] })
  await new Promise(setImmediate)
  t.mock.timers.tick(protocolLimits.batchOverheadMs)
  const failed = await batch
  assert.equal(failed.code, 'hidden_page')
  assert.equal(failed.done, 0)
  assert.equal(failed.at, 1)
  assert.equal(f.worker.task.phase, 'running')
  assert.equal(f.worker.task.actions.length, 0)
  const pending = f.cmd('read', { offset: 0 })
  await new Promise(setImmediate)
  assert.equal((await f.click('take')).state, 'human')
  assert.equal((await pending).code, 'stale')
})

test('only the same persistently empty hidden document gets one paint attempt per read', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 })
  const f = setup(t)
  await f.ready()
  let paint = 0,
    selected = false,
    trigger = 'ready'
  const seen = []
  f.pages.execute = async (_, input) => {
    assert.equal(input.mode, 'read')
    seen.push(selected)
    return {
      ok: true,
      documentId: 'document-1',
      visibility: 'hidden',
      page: { ...sample, text: selected ? 'Content after selection' : '', controls: [] },
      ...(trigger === 'filtered' ? { filteredOut: true } : {}),
    }
  }
  f.pages.render = async (_, origin, guard, wait) => {
    guard()
    paint++
    if (trigger === 'busy') return 'handoff_in_use'
    selected = true
    try {
      await wait()
    } finally {
      selected = false
    }
    return 'needs_preview'
  }
  const tick = async (n) => {
    await new Promise(setImmediate)
    t.mock.timers.tick(n)
    await new Promise(setImmediate)
  }
  const reading = f.cmd('read', { offset: 0 })
  await tick(protocolLimits.readRetryMs)
  await tick(protocolLimits.readRetryMs)
  assert.equal((await reading).page.text, 'Content after selection')
  assert.equal(selected, false)
  assert.equal(paint, 1)
  assert.deepEqual(seen, [false, false, true])
  trigger = 'busy'
  const busy = f.cmd('read', { offset: 0 })
  await tick(protocolLimits.readRetryMs)
  await tick(protocolLimits.readRetryMaxMs)
  await tick(protocolLimits.batchOverheadMs)
  const failed = await busy
  assert.equal(failed.code, 'hidden_page')
  assert.deepEqual(failed.issues, ['background', 'handoff_in_use'])
  assert.equal(failed.state, 'running')
  assert.equal(paint, 2)
  trigger = 'filtered'
  assert.ok((await f.cmd('read', { offset: 0, filter: 'missing', focus: 'refs' })).ok)
  assert.equal(paint, 2)
  assert.deepEqual(f.worker.task.actions, [])
})

test('a step after a fast navigation waits for its own tab and never repeats the click', async (t) => {
  const f = setup(t)
  await f.ready()
  const modes = []
  const execute = f.pages.execute
  let checking = false
  let loaded = false
  f.pages.execute = async (page, input, ...args) => {
    modes.push(input.mode)
    if (input.mode === 'check') {
      checking = true
      return { ok: true, page: { ...sample, text: 'New result' }, documentId: 'document-1' }
    }
    if (input.mode === 'read' && checking && input.forAction && !loaded) throw new Unsafe('loading')
    return execute(page, input, ...args)
  }
  const pending = f.cmd('batch', {
    batch: 'fastResult',
    steps: [['click', 'Query'], ['expect', 'New result'], ['scroll', 'down'], ['read']],
  })
  await new Promise(setImmediate)
  assert.deepEqual(modes, ['read', 'click', 'check', 'read'])
  assert.equal(f.worker.task.actions.length, 1)
  f.worker.loaded(id.tab + 1)
  await new Promise(setImmediate)
  assert.equal(modes.length, 4)
  loaded = true
  f.worker.loaded(id.tab)
  assert.equal((await pending).done, 4)
  assert.deepEqual(modes, ['read', 'click', 'check', 'read', 'read', 'scroll', 'read'])
  assert.equal(f.worker.task.actions.length, 2)
  assert.equal(f.worker.task.phase, 'running')
})

test('taking control cancels a pending lookup without dispatching an action', async (t) => {
  const f = setup(t)
  await f.ready()
  let reads = 0
  f.pages.execute = async (_page, input) => {
    assert.equal(input.mode, 'read')
    assert.equal(input.forAction, true)
    reads++
    throw new Unsafe('loading')
  }
  const pending = f.cmd('batch', { batch: 'slowPage', steps: [['scroll', 'down']] })
  await new Promise(setImmediate)
  assert.ok((await f.click('take')).ok)
  f.worker.loaded(id.tab)
  assert.equal((await pending).code, 'stale')
  assert.equal(f.worker.task.phase, 'human')
  assert.equal(f.worker.task.actions.length, 0)
  assert.equal(reads, 1)
})

test('loading at dispatch never replays a reserved action or forces a handoff', async (t) => {
  const f = setup(t)
  await f.ready()
  const execute = f.pages.execute
  let writes = 0
  f.pages.execute = async (page, input, ...args) => {
    if (input.mode === 'read') return execute(page, input, ...args)
    writes++
    throw new Unsafe('loading')
  }
  const plan = { batch: 'race', steps: [['scroll', 'up']] }
  assert.equal((await f.cmd('batch', plan)).code, 'loading')
  assert.equal((await f.cmd('batch', plan)).code, 'duplicate')
  assert.equal(writes, 1)
  assert.equal(f.worker.task.phase, 'running')
  assert.ok(!f.calls.includes('notify manual'))
})

test('a page that never becomes ready stays running and consumes no action', async (t) => {
  const f = setup(t)
  await f.ready()
  f.hooks.limits = () => ({ expectSeconds: 1 })
  f.pages.execute = async () => {
    throw new Unsafe('loading')
  }
  const result = await f.cmd('batch', { batch: 'slowAsset', steps: [['scroll', 'down']] })
  assert.equal(result.code, 'loading')
  assert.equal(result.done, 0)
  assert.equal(f.worker.task.phase, 'running')
  assert.equal(f.worker.task.actions.length, 0)
})

test('one approved profile starts ordinary tasks without prompts and keeps each task scoped', async (t) => {
  const f = setup(t, () => 'auto')
  const first = await f.start(false)
  assert.equal(first.state, 'running')
  assert.equal((await f.cmd('click', { ref: 'r1', action: 'one' })).code, 'scope')
  assert.equal((await f.wait()).state, 'running')
  assert.ok((await f.cmd('finish')).ok)
  const next = await f.start()
  assert.equal(next.state, 'running')
  assert.deepEqual(f.calls, ['create', 'close', 'create'])
  assert.equal((await f.cmd('read', { offset: 0 }, { grant: random(32) })).code, 'task')
  const waiting = f.cmd('handoff', { reason: 'login', seconds: 3 })
  await delay(5)
  assert.equal(f.worker.task.phase, 'manual')
  assert.equal(f.calls.at(-1), 'notify manual')
  await f.click('take')
  assert.equal((await f.cmd('read', { offset: 0 })).code, 'manual')
  await f.click('stop')
  assert.equal((await waiting).code, 'ended')
})

test('a blocked origin cannot create a task or be approved by a stale popup', async (t) => {
  let mode = 'blocked'
  const f = setup(t, () => mode)
  assert.equal((await f.start()).code, 'site_blocked')
  assert.equal(f.worker.task, undefined)
  assert.deepEqual(f.calls, [])
  mode = 'attention'
  assert.equal((await f.start()).state, 'approval')
  assert.deepEqual(f.calls, ['notify approval'])
  mode = 'blocked'
  assert.equal((await f.click('approve')).ok, false)
  assert.ok(!f.calls.includes('create'))
})

test('permission change during automatic startup prevents page creation', async (t) => {
  let times = 0
  const f = setup(t, () => (++times === 1 ? 'auto' : 'ask'))
  assert.equal((await f.start()).code, 'permission')
  assert.ok(!f.calls.includes('create'))
  assert.equal(f.worker.task, undefined)
  assert.equal(f.saved(), undefined)
})

test('failed automatic start does not claim success or trap the user in a task', async (t) => {
  const f = setup(t, () => 'auto')
  f.pages.begin = async () => {
    throw new Unsafe('window')
  }
  const result = await f.start()
  assert.equal(result.ok, false)
  assert.equal(result.code, 'window')
  assert.equal(f.worker.task, undefined)
  assert.equal(f.saved(), undefined)
})

test('untrusted request fields cannot turn on automatic access', async (t) => {
  const f = setup(t)
  const r = await f.cmd(
    'start',
    { url: 'https://example.test/', summary: 'Read', interact: false, automatic: true },
    { automatic: true },
  )
  assert.equal(r.state, 'approval')
  assert.deepEqual(f.calls, [])
})

test('stop during approval cannot open a tab or report control to a waiter', async (t) => {
  const f = setup(t)
  await f.start()
  const approval = f.click('approve')
  const stop = f.cmd('stop')
  assert.equal((await approval).ok, false)
  assert.ok((await stop).ok)
  assert.ok(!f.calls.includes('create'))
})
test('stop during return cancels the offer even when minimization finishes', async (t) => {
  const f = setup(t)
  await f.ready()
  await f.click('take')
  let release
  f.pages.minimize = async () =>
    new Promise((resolve) => {
      release = resolve
    })
  const waiting = f.wait()
  const give = f.click('give')
  await new Promise(setImmediate)
  const stop = f.cmd('stop')
  release()
  assert.ok((await stop).ok)
  assert.equal((await waiting).code, 'ended')
  assert.equal((await give).ok, false)
  assert.equal(f.worker.task, undefined)
})

test('completion racing the pending check cannot be lost or cause a duplicate action', async (t) => {
  const f = setup(t)
  await f.ready()
  const execute = f.pages.execute
  let reads = 0
  f.pages.execute = async (...args) => {
    if (++reads === 1) {
      f.worker.loaded(id.tab)
      throw new Unsafe('loading')
    }
    return execute(...args)
  }
  const result = f.cmd('batch', { batch: 'early', steps: [['read', 'text']] })
  await new Promise(setImmediate)
  assert.equal(reads, 2)
  assert.equal((await result).text, sample.text)
})

const pinPlan = (id, seconds) => ({
  batch: id,
  steps: [
    ['click', 'Query'],
    seconds === undefined ? ['expect', '上传文件'] : ['expect', '上传文件', seconds],
    ['read', 'both'],
  ],
})

test('a missing result returns a current snapshot and the exact spent click after the configured wait', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 })
  const f = setup(t)
  await f.ready()
  const run = f.pages.execute
  const recorded = []
  f.hooks.record = (_, op) => recorded.push(op)
  f.pages.execute = async (...args) => {
    const result = await run(...args)
    if (args[1].inspect) result.page = { ...sample, text: '创建 Pin 图' }
    return result
  }
  const plan = pinPlan('createPin')
  const waiting = f.cmd('batch', plan)
  await new Promise(setImmediate)
  const state = await f.cmd('status')
  assert.equal(state.expectUntil, Date.now() + defaults.expectSeconds * 1000)
  t.mock.timers.tick(defaults.expectSeconds * 1000)
  const result = await waiting
  assert.equal(result.ok, false)
  assert.equal(result.code, 'timeout')
  assert.equal(result.unmatched, '上传文件')
  assert.equal(result.seconds, defaults.expectSeconds)
  assert.equal(result.at, 2)
  assert.equal(result.done, 1)
  assert.deepEqual(result.dispatched, [1])
  assert.equal(result.text, '创建 Pin 图')
  assert.deepEqual(result.controls, [['button', 'Query']])
  assert.equal(result.state, 'running')
  assert.equal(f.worker.progress, undefined)
  assert.equal((await f.cmd('batch', plan)).code, 'duplicate')
  assert.equal(f.saved().actions.length, 1)
  assert.deepEqual(recorded, ['read', 'click'])
  assert.ok((await f.cmd('read', { offset: 0 })).ok)
  assert.ok((await f.cmd('finish')).ok)
})

test('verify allows inspection and cancellation even when the renderer never answers the probe', async (t) => {
  const f = setup(t)
  await f.ready()
  const run = f.pages.execute
  let late
  f.pages.execute = async (...args) => {
    const input = args[1]
    if (input.mode === 'check')
      return new Promise((resolve) => {
        late = resolve
      })
    if (input.mode === 'receipt') return { ok: true, urls: ['https://x.com/team/status/42'] }
    return run(...args)
  }
  const plan = pinPlan('once')
  plan.steps.splice(2, 0, ['click', 'Query'])
  const waiting = f.cmd('batch', plan)
  await new Promise(setImmediate)
  assert.equal((await f.cmd('status')).state, 'verify')
  for (const op of ['cancel', 'finish', 'read', 'receipt']) {
    assert.equal((await f.cmd(op, {}, { grant: random(32) })).code, 'task')
  }
  const checked = await f.cmd('read', { offset: 0 })
  assert.equal(checked.state, 'verify')
  assert.equal(checked.page.controls[0].ref, '')
  assert.equal(
    (await f.cmd('batch', { batch: 'snapshot', steps: [['read', 'text']] })).text,
    sample.text,
  )
  assert.equal((await f.cmd('receipt', { detail: 'links' })).urls.length, 1)
  assert.equal((await f.cmd('click', { ref: 'r1', action: 'extra' })).code, 'busy')
  assert.equal((await f.cmd('batch', { batch: 'more', steps: [['scroll', 'down']] })).code, 'busy')
  assert.equal(f.worker.progress.step, 2)
  assert.equal((await f.cmd('cancel')).state, 'running')
  assert.ok((await f.cmd('batch', { batch: 'read', steps: [['read']] })).ok)
  assert.equal((await waiting).code, 'cancelled')
  assert.deepEqual((await waiting).dispatched, [1])
  assert.equal((await f.cmd('cancel')).code, 'not_verifying')
  late({ ok: true, documentId: 'new', page: { ...sample, text: '上传文件' } })
  await new Promise(setImmediate)
  assert.equal((await f.cmd('batch', plan)).code, 'duplicate')
  assert.equal(f.calls.filter((c) => c === 'click').length, 1)
  assert.equal(f.calls.includes('close'), false)
})

test('a hung verification and unavailable timeout snapshot cannot hold the task indefinitely', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 })
  const f = setup(t)
  await f.ready()
  const run = f.pages.execute
  f.pages.execute = (...args) =>
    args[1].mode === 'check' || args[1].inspect ? new Promise(() => {}) : run(...args)
  const waiting = f.cmd('batch', pinPlan('hung', 1))
  await new Promise(setImmediate)
  t.mock.timers.tick(1000)
  await new Promise(setImmediate)
  t.mock.timers.tick(protocolLimits.timeoutSnapshotMs)
  const reply = await waiting
  assert.equal(reply.code, 'timeout')
  assert.equal(reply.readError, 'timeout')
  assert.equal(reply.text, undefined)
  assert.equal(reply.state, 'running')
  assert.ok((await f.cmd('read', { offset: 0 })).ok)
})

test('finish and stop preempt only the authenticated wait, with different page lifetimes', async (t) => {
  for (const action of ['finish', 'stop']) {
    const f = setup(t)
    await f.ready()
    f.pages.close = async (identity, origin, guard) => {
      guard()
      assert.equal(identity, id)
      assert.equal(origin, 'https://example.test')
      f.calls.push('close')
    }
    const waiting = f.cmd('batch', pinPlan(action))
    await new Promise(setImmediate)
    assert.equal((await f.cmd(action)).kept, action === 'stop')
    assert.equal((await waiting).code, 'cancelled')
    assert.equal((await waiting).state, undefined)
    assert.equal(f.calls.includes('close'), action === 'finish')
    assert.equal(f.worker.task, undefined)
  }
})

test('a click finishing after the batch start budget still gets bounded verification and evidence', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 })
  const f = setup(t)
  await f.ready()
  const run = f.pages.execute
  f.pages.execute = async (...args) => {
    const input = args[1]
    const result = await run(...args)
    if (input.mode === 'read' && !input.inspect) t.mock.timers.tick(2200)
    if (input.mode === 'click') t.mock.timers.tick(1900)
    return result
  }
  const plan = pinPlan('late', 30)
  plan.steps.unshift(['click', 'Query'])
  const waiting = f.cmd('batch', plan)
  await new Promise(setImmediate)
  const state = await f.cmd('status')
  assert.equal(state.state, 'verify')
  assert.equal(state.expectUntil, 100000 + protocolLimits.batchOverheadMs + 30000)
  t.mock.timers.tick(state.expectUntil - Date.now())
  const reply = await waiting
  assert.equal(reply.code, 'timeout')
  assert.equal(reply.state, 'running')
  assert.equal(reply.unmatched, '上传文件')
  assert.equal(reply.text, sample.text)
  assert.deepEqual(reply.dispatched, [1, 2])
  assert.equal((await f.cmd('batch', plan)).code, 'duplicate')
})

test('an unconfirmed rich-text edit stops a batch before publication and spends the write ID', async (t) => {
  const f = setup(t)
  await f.ready()
  const calls = []
  f.pages.execute = async (_page, input) => {
    calls.push(input.mode)
    if (input.mode === 'read')
      return {
        ok: true,
        documentId: 'pin',
        page: {
          ...sample,
          controls: [
            { ref: 'draft', role: 'textbox', label: 'Description' },
            { ref: 'publish', role: 'button', label: 'Publish' },
          ],
        },
      }
    return { ok: false, code: 'unconfirmed', documentId: 'pin' }
  }
  const batch = {
    batch: 'edit',
    steps: [
      ['fill', 'Description', 'sensitive draft'],
      ['click', 'Publish'],
    ],
  }
  const result = await f.cmd('batch', batch)
  assert.equal(result.code, 'unconfirmed')
  assert.equal(result.done, 0)
  assert.equal((await f.cmd('batch', batch)).code, 'duplicate')
  assert.deepEqual(calls, ['read', 'fill'])
  assert.doesNotMatch(JSON.stringify([result, f.saved()]), /sensitive draft/)
})

test('a failed tag commit stops before publishing and never silently acknowledges an empty reply', async (t) => {
  const f = setup(t)
  await f.ready()
  let confirmed = false
  f.pages.execute = async (_page, input) => {
    if (input.mode === 'read')
      return {
        ok: true,
        documentId: 'doc',
        page: {
          ...sample,
          controls: [...sample.controls, { role: 'textbox', ref: 'tags', label: '标签' }],
        },
      }
    f.calls.push(input.mode)
    assert.equal(input.mode, 'fill')
    assert.equal(input.commit, 'comma')
    assert.ok(input.fillId && input.fillId === f.worker.fillId)
    return { ok: true, documentId: 'doc', committed: confirmed ? ['one', 'two'] : undefined }
  }
  const fill = ['fill', '标签', 'one,two,', 'comma']
  const failed = await f.cmd('batch', { batch: 'attempt', steps: [fill, ['click', 'Query']] })
  assert.equal(failed.code, 'unconfirmed')
  assert.equal(failed.done, 0)
  assert.equal(f.worker.fillId, undefined)
  assert.ok(!f.calls.includes('click'))
  confirmed = true
  const verified = await f.cmd('batch', { batch: 'checked', steps: [fill, ['read', 'both']] })
  assert.deepEqual(verified.committed, ['one', 'two'])
  assert.equal(
    (await f.cmd('batch', { batch: 'invalid', steps: [[...fill.slice(0, 3), 'tab']] })).code,
    'batch',
  )
})

test('tag receipts need every distinct requested chip, including for implicit commits', async (t) => {
  const f = setup(t)
  await f.ready()
  const page = { ...sample, controls: [{ role: 'textbox', ref: 'tags', label: '标签' }] }
  let report
  f.pages.execute = async (_page, input) => {
    if (input.mode === 'read') return { ok: true, documentId: 'doc', page }
    assert.equal(input.mode, 'fill')
    return { documentId: 'doc', ...report }
  }
  const fill = async (reply, commit, value = ' one, ,two, one,') => {
    report = reply
    assert.ok((await f.cmd('read', { offset: 0 })).ok)
    const args = { ref: 'tags', action: random(6), value, commit }
    const result = await f.cmd('fill', args)
    assert.equal((await f.cmd('fill', args)).code, 'duplicate')
    return result
  }
  for (const committed of [undefined, [], ['one'], ['one', 'one'], ['one', 'unrelated']]) {
    const result = await fill({ ok: true, committed })
    assert.equal(result.ok, false)
    assert.equal(result.code, 'unconfirmed')
    assert.equal(result.state, 'running')
    assert.ok(!JSON.stringify(result).includes('unrelated'))
  }
  const partial = { committed: ['one'], unconfirmed: ['two'], uncommitted: ['three'] }
  for (const code of ['unconfirmed', 'stale']) {
    const result = await fill({ ok: false, code, ...partial }, 'enter', 'one,two,three')
    assert.equal(result.code, code)
    for (const [key, values] of Object.entries(partial)) assert.deepEqual(result[key], values)
  }
  const missing = await fill({ ok: true }, 'comma', 'token=private,')
  assert.equal(missing.code, 'unconfirmed')
  assert.ok(!JSON.stringify(missing).includes('private'))
  const conflict = await fill({ ok: true, committed: ['one', 'two'], uncommitted: ['two'] })
  assert.equal(conflict.code, 'unconfirmed')
  assert.deepEqual(conflict.committed, ['one'])
  assert.deepEqual(conflict.unconfirmed, ['two'])
  assert.deepEqual(conflict.uncommitted, [])
  const full = await fill({ ok: true, committed: ['one', 'two'] }, 'comma')
  assert.equal(full.ok, true)
  assert.deepEqual(full.committed, ['one', 'two'])
  assert.equal(full.unconfirmed, undefined)
  assert.equal(full.uncommitted, undefined)
})

test('focused reads and filtered snapshots return an empty match immediately, even during verification', async (t) => {
  const f = setup(t)
  await f.ready()
  const perform = f.pages.execute
  const reads = []
  f.pages.execute = async (...args) => {
    const input = args[1]
    if (input.mode !== 'read' || !input.filter) return perform(...args)
    reads.push(input)
    return {
      ok: true,
      documentId: 'document-1',
      filteredOut: true,
      page: { ...sample, text: '', controls: [] },
    }
  }
  const find = { focus: 'find', filter: 'Needle', offset: 0 }
  const refs = { focus: 'refs', filter: 'file', offset: 0 }
  for (const invalid of [
    { ...find, offset: 1 },
    { ...find, filter: '' },
    { ...find, filter: 'x'.repeat(97) },
    { ...refs, focus: 'bad' },
  ]) {
    assert.equal((await f.cmd('read', invalid)).code, 'request')
  }
  const read = async (verify) => {
    assert.equal((await f.cmd('read', find)).page.text, '')
    assert.deepEqual((await f.cmd('read', refs)).page.controls, [])
    const snapshot = await f.cmd('batch', { batch: 'snapshot', steps: [['read', 'controls', 'Needle']] })
    assert.deepEqual(snapshot.controls, [])
    assert.equal(snapshot.more, undefined)
    const [doc, files, viewport] = reads.splice(0)
    assert.equal(doc.textLimit, protocolLimits.snapshotChars)
    assert.equal(doc.textOnly, true)
    assert.equal(doc.filter, 'Needle')
    assert.equal(doc.viewport, false)
    assert.equal(files.refs, true)
    assert.equal(files.controlsOnly, true)
    assert.equal(files.filter, 'file')
    assert.equal(viewport.viewport, true)
    assert.equal(viewport.filter, 'Needle')
    assert.equal(!!viewport.inspect, verify)
  }
  await read(false)
  const pending = f.cmd('batch', {
    batch: 'search',
    steps: [
      ['click', 'Query'],
      ['expect', 'Not yet', 10],
    ],
  })
  await new Promise(setImmediate)
  assert.equal(f.worker.task.phase, 'verify')
  await read(true)
  assert.equal((await f.cmd('cancel')).state, 'running')
  assert.equal((await pending).code, 'cancelled')
  assert.doesNotMatch(JSON.stringify(f.saved()), /Needle/)
  assert.equal(f.calls.filter((op) => op === 'click').length, 1)
})

test('only recognized bare YouTube permalinks change origin before approval and navigation', async (t) => {
  const base = 'https://youtube.com'
  const www = 'https://www.youtube.com'
  for (const [input, output] of [
    [base + '/shorts/abc01234567', www + '/shorts/abc01234567'],
    [base + '/watch?v=abc01234567', www + '/watch?v=abc01234567'],
    [base + '/live/abc01234567', www + '/live/abc01234567'],
    [www + '/shorts/abc01234567'],
    [base + '/shorts/abc01234567?private=1'],
    [base + ':8443/shorts/abc01234567'],
    [base + '.invalid/shorts/abc01234567'],
    [base + '/shorts/abc'],
    ['http://youtube.com/shorts/abc01234567'],
  ]) {
    const f = setup(t)
    const dest = output ?? input
    const seen = []
    f.hooks.access = (url) => {
      seen.push(url.href)
      return 'ask'
    }
    f.pages.begin = async (url) => {
      seen.push(url)
      return id
    }
    const approved = await f.cmd('start', { url: input, summary: 'Check public item', interact: false })
    assert.equal(approved.state, 'approval')
    assert.equal(f.worker.task.origin, new URL(dest).origin)
    await f.click('approve')
    assert.deepEqual(seen, [dest, dest, dest])
  }
  const blocked = setup(t, (url) => (url.origin === www ? 'blocked' : 'auto'))
  assert.equal(
    (
      await blocked.cmd('start', {
        url: base + '/shorts/abc01234567',
        summary: 'Check',
        interact: false,
      })
    ).code,
    'site_blocked',
  )
  assert.deepEqual(blocked.calls, [])
  assert.equal(safeNavigation(www + '/shorts/abc01234567', base), false)
})

test('Pin receipts stop at the first complete observation, including an explicitly blank link', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 })
  const f = setup(t)
  await f.ready(false)
  const known = { status: 'value', value: 'Paper art' }
  let calls = 0
  for (const view of ['edit', 'detail']) {
    f.pages.execute = async () => {
      calls++
      const result = pinObservation(known)
      result.pin.view = view
      result.pin.board = known
      if (view === 'detail') result.pin.destination = { status: 'unavailable', reason: 'not_exposed' }
      return result
    }
    assert.equal((await f.cmd('receipt', { detail: 'pin' })).pin.view, view)
  }
  assert.equal(calls, 2)
  assert.equal(Date.now(), 100000)
})

test('one Pin command waits for the first document and the late editor board without retrying writes', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 })
  const f = setup(t)
  await f.ready(false)
  const known = { status: 'value', value: 'Paper art' }
  let reads = 0
  f.pages.execute = async (_page, input) => {
    assert.equal(input.detail, 'pin')
    if (!reads++) throw new Unsafe('loading')
    const result = pinObservation(known)
    if (Date.now() >= 101600) result.pin.board = known
    return result
  }
  const reading = f.cmd('receipt', { detail: 'pin' })
  await new Promise(setImmediate)
  f.worker.loaded(id.tab)
  for (const ms of [100, 200, 400, 800, 500]) {
    await new Promise(setImmediate)
    t.mock.timers.tick(ms)
  }
  const result = await reading
  assert.deepEqual(result.pin?.renderedLater, ['board'])
  assert.deepEqual(result.pin.board, known)
  assert.equal(result.pin.destination.status, 'empty')
  assert.equal(f.worker.task.actions.length, 0)
})

test('only a matching detail gives the first editor check extra time, never a board value', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 })
  for (const change of ['same', 'url', 'document', 'absent']) {
    const f = setup(t)
    f.hooks.limits = () => ({ ...defaults, expectSeconds: 4 })
    await f.ready(false)
    const refresh = () => f.cmd('receipt', { detail: 'pin' })
    const copy = { status: 'value', value: 'Description' }
    const detail = pinObservation(copy)
    detail.pin.view = 'detail'
    detail.pin.board = { status: 'value', value: 'Viewer choice', source: 'save_picker' }
    f.pages.execute = async () => detail
    assert.equal((await refresh()).pin.board.value, 'Viewer choice')
    const start = Date.now()
    f.pages.execute = async () => {
      const result = pinObservation(copy)
      if (change === 'url') result.currentUrl = 'https://www.pinterest.com/pin/43/'
      if (change === 'document') result.documentId = 'next-document'
      if (change !== 'absent' && Date.now() - start >= 3000)
        result.pin.board = { status: 'value', value: 'Saved board' }
      return result
    }
    const tick = async (ms) => {
      await new Promise(setImmediate)
      t.mock.timers.tick(ms)
      await new Promise(setImmediate)
    }
    const pending = refresh()
    await tick(2000)
    await tick(1000)
    await tick(1000)
    const result = await pending
    if (change === 'same') {
      assert.deepEqual(result.pin.renderedLater, ['board'])
      assert.equal(result.pin.board.value, 'Saved board')
    } else assert.deepEqual(result.pin.board, { status: 'unavailable', reason: 'not_exposed' })
    if (change === 'absent') {
      const again = refresh()
      await tick(2000)
      assert.equal((await again).pin.board.reason, 'not_exposed')
    }
    assert.doesNotMatch(JSON.stringify(f.saved()), /Viewer choice|Saved board|pin\/42/)
  }
})

test('loading retries share the configured limit and cannot cross documents or ownership', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 })
  for (const op of ['receipt', 'finish']) {
    for (const exit of ['timeout', 'take']) {
      const f = setup(t)
      await f.ready(false)
      f.hooks.limits = () => ({ ...defaults, expectSeconds: 1 })
      let attempts = 0
      f.pages[op === 'receipt' ? 'execute' : 'close'] = async () => {
        attempts++
        throw new Unsafe('loading')
      }
      const reading = f.cmd(op, op === 'receipt' ? { detail: 'pin' } : {})
      await new Promise(setImmediate)
      assert.equal(attempts, 1)
      if (exit === 'take') assert.ok((await f.click('take')).ok)
      else t.mock.timers.tick(1000)
      const reply = await reading
      assert.equal(reply.ok, false)
      if (exit === 'timeout') assert.equal(reply.code, 'loading')
      assert.equal(f.worker.task.phase, exit === 'take' ? 'human' : 'running')
      assert.equal(f.calls.includes('close'), false)
      if (exit === 'take') assert.equal(attempts, 1)
    }
  }
  const f = setup(t)
  await f.ready(false)
  let calls = 0
  f.pages.execute = async () => {
    if (++calls === 1) return pinObservation()
    throw new Unsafe('loading')
  }
  const reading = f.cmd('receipt', { detail: 'pin' })
  await new Promise(setImmediate)
  f.worker.loaded(id.tab)
  assert.equal((await reading).code, 'loading')
  assert.equal(calls, 2)
})

test('finish rechecks a pending navigation and stops on revocation before any tab removal', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 })
  for (const revoked of [false, true]) {
    const f = setup(t)
    await f.ready(false)
    const close = f.pages.close
    let checks = 0
    f.pages.close = async (page, origin, guard, discard) => {
      guard()
      assert.equal(page, id)
      assert.equal(discard, false)
      if (!checks++) throw new Unsafe('loading')
      if (revoked) throw new Unsafe('permission')
      return close()
    }
    const finishing = f.cmd('finish')
    await new Promise(setImmediate)
    f.worker.loaded(id.tab + 1)
    await new Promise(setImmediate)
    assert.equal(checks, 1)
    f.worker.loaded(id.tab)
    const result = await finishing
    assert.equal(checks, 2)
    assert.equal(result.ok, !revoked)
    assert.equal(f.calls.filter((c) => c === 'close').length, revoked ? 0 : 1)
    if (revoked) assert.equal(f.worker.task.reason, 'permission')
    else assert.equal(result.kept, false)
  }
})

test('Pin receipts mark delayed fields, bound stable absence and keep explicit loading distinct', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 })
  const f = setup(t)
  await f.ready(false)
  const observed = { status: 'value', value: 'Paper' }
  const busy = { status: 'unavailable', reason: 'loading' }
  let calls = 0
  f.pages.execute = async () => {
    calls++
    const result = pinObservation(calls < 3 ? busy : observed)
    result.pin.view = 'detail'
    if (calls >= 3) result.pin.board = observed
    return result
  }
  const run = () => f.cmd('receipt', { detail: 'pin' })
  const advance = async (ms) => {
    await new Promise(setImmediate)
    t.mock.timers.tick(ms)
  }
  const delayed = run()
  await advance(100)
  await advance(200)
  const result = await delayed
  assert.deepEqual(result.pin.renderedLater, ['description', 'board'])
  assert.equal(calls, 3)
  f.pages.execute = async () => pinObservation({ status: 'empty' })
  const empty = run()
  await advance(1000)
  const emptyPin = (await empty).pin
  assert.equal(emptyPin.board.reason, 'not_exposed')
  assert.equal(emptyPin.description.status, 'empty')
  assert.equal(emptyPin.destination.status, 'empty')
  f.pages.execute = async () => pinObservation(busy)
  const loading = run()
  await advance(1000)
  await advance(8000)
  assert.deepEqual((await loading).pin.description, busy)
})

test('Pin rendering distinguishes a delayed empty control from a link missing on every probe', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 })
  const f = setup(t)
  await f.ready(false)
  let count = 0
  const known = { status: 'value', value: 'Ready' }
  f.pages.execute = async () => {
    const result = pinObservation(known)
    result.pin.board = known
    result.pin.altText = { status: 'empty' }
    if (!count++) result.pin.destination = { status: 'unavailable', reason: 'loading' }
    return result
  }
  const reading = f.cmd('receipt', { detail: 'pin' })
  await new Promise(setImmediate)
  t.mock.timers.tick(100)
  const result = await reading
  assert.equal(result.pin.destination.status, 'empty')
  assert.deepEqual(result.pin.renderedLater, ['destination'])
  assert.equal(count, 2)
})

test('parsing a Pin returns only two identical complete samples, never a truncated first match', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 })
  const f = setup(t)
  await f.ready(false)
  let count = 0
  f.pages.execute = async (_page, input, guard) => {
    guard()
    assert.equal(input.timing, true)
    if (++count === 1) throw new Unsafe('loading')
    const result = pinObservation({ status: 'value', value: count === 3 ? 'Half' : 'Whole description' })
    result.pin.board = { status: 'value', value: 'Board' }
    result.pin.view = 'detail'
    const navigation = { state: 'loading', observedMs: Date.now() - 100000, responseStartMs: 70 }
    return count === 2
      ? {
          ok: false,
          code: 'pin_unavailable',
          documentId: result.documentId,
          currentUrl: result.currentUrl,
          parsing: true,
          navigation,
        }
      : { ...result, parsing: true, navigation }
  }
  const pending = f.cmd('receipt', { detail: 'pin', timing: true })
  for (let i = 0; i < 4; i++) {
    await new Promise(setImmediate)
    t.mock.timers.tick(protocolLimits.readRetryMs)
  }
  const reply = await pending
  assert.equal(reply.pin.description.value, 'Whole description')
  assert.deepEqual(reply.pin.renderedLater, ['title', 'description', 'board', 'destination'])
  assert.deepEqual(reply.timing, {
    probes: 5,
    elapsedMs: 400,
    probeMs: 0,
    firstDocumentMs: 100,
    navigation: { state: 'loading', observedMs: 400, responseStartMs: 70 },
  })
  assert.doesNotMatch(JSON.stringify(f.saved()), /Whole description|Half|responseStartMs/)
  assert.equal(f.worker.task.actions.length, 0)
  assert.equal((await f.cmd('receipt', { detail: 'links', timing: true })).code, 'request')
  assert.equal((await f.cmd('receipt', { detail: 'pin', timing: 'yes' })).code, 'request')
})

test('a slow final probe reports only the observed transfer blocker for the same load', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 })
  for (const changed of [undefined, 'loading', 'loaded']) {
    const f = setup(t)
    f.hooks.limits = () => ({ ...defaults, expectSeconds: 1 })
    await f.ready(false)
    let calls = 0
    f.pages.execute = async () => {
      if (++calls === 2) return new Promise(() => {})
      const pin = pinObservation()
      pin.pin.view = 'create'
      pin.pin.asset = { status: 'unknown' }
      return { ...pin, assetLoading: true, issues: ['upload_busy', 'progress_unbound'] }
    }
    const pending = f.cmd('receipt', { detail: 'pin', timing: true })
    await new Promise(setImmediate)
    t.mock.timers.tick(100)
    await new Promise(setImmediate)
    if (changed) f.worker[changed](id.tab)
    t.mock.timers.tick(900)
    const result = await pending
    assert.equal(result.code, 'timeout')
    assert.equal(result.pin, undefined)
    assert.equal(result.currentUrl, undefined)
    assert.deepEqual(result.issues, changed ? undefined : ['upload_busy', 'progress_unbound'])
    assert.equal(calls, 2)
    assert.equal(f.worker.task.actions.length, 0)
  }
})

test('Pin timing reports parsing without content and applies the remaining budget to an in-flight probe', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 })
  for (const blocked of [true, false]) {
    const f = setup(t)
    f.hooks.limits = () => ({ ...defaults, expectSeconds: 1 })
    await f.ready(false)
    const start = Date.now()
    let calls = 0
    f.pages.execute = async (_page, input) => {
      calls++
      assert.equal(input.deadline, start + 1000)
      if (blocked && calls === 2) return new Promise(() => {})
      return {
        ok: false,
        code: 'pin_unavailable',
        documentId: 'doc',
        currentUrl: 'https://www.pinterest.com/pin/42/',
        parsing: true,
        navigation: { state: 'loading', observedMs: Date.now() - start },
      }
    }
    const pending = f.cmd('receipt', { detail: 'pin', timing: true })
    await new Promise(setImmediate)
    t.mock.timers.tick(100)
    await new Promise(setImmediate)
    t.mock.timers.tick(blocked ? 900 : 950)
    const reply = await pending
    assert.equal(reply.code, blocked ? 'timeout' : 'loading')
    assert.equal(reply.pin, undefined)
    assert.equal(reply.currentUrl, undefined)
    assert.equal(reply.timing.probes, 2)
    assert.equal(reply.timing.probeMs, blocked ? 900 : 0)
    assert.equal(reply.timing.navigation.state, 'loading')
    assert.equal(f.worker.task.phase, 'running')
  }
})

test('early Pin observations and timings cannot outlive the page, URL, or grant', async (t) => {
  for (const change of ['document', 'url', 'take']) {
    const f = setup(t)
    await f.ready(false)
    let calls = 0
    f.pages.execute = async () => {
      const result = pinObservation({ status: 'value', value: 'Never return this' })
      result.pin.view = 'detail'
      result.pin.board = { status: 'value', value: 'Board' }
      if (++calls > 1) {
        if (change === 'document') result.documentId = 'next'
        if (change === 'url') result.currentUrl = 'https://www.pinterest.com/pin/43/'
      }
      return { ...result, parsing: true, navigation: { state: 'loading', observedMs: 10 } }
    }
    const pending = f.cmd('receipt', { detail: 'pin', timing: true })
    await new Promise(setImmediate)
    if (change === 'take') await f.click('take')
    else f.worker.loaded(id.tab)
    const reply = await pending
    assert.equal(reply.ok, false)
    assert.equal(reply.pin, undefined)
    assert.equal(reply.timing, undefined)
    assert.equal(calls, change === 'take' ? 1 : 2)
  }
})
