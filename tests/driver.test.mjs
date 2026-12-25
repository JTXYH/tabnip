import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { Driver } from '../dist/extension/driver.js'
import { Unsafe } from '../dist/extension/browser.js'
import { isRequest, validUrl, pattern, safeSummary, random, lang } from '../dist/extension/protocol.js'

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
    saved: () => persisted,
    failStore: () => {
      savedFailure = true
    },
  }
}

test('URL validation, commands, summaries and locale fallbacks', () => {
  for (const input of [
    'http://no.test',
    'file:///etc',
    'chrome://tabs',
    'data:,no',
    'https://a:b@site.test/',
    'https://site.test/?token=x',
    'https://a.test/#x',
    'https://a.test\\@b.test',
    'https://*.test',
    'https:///user.test',
    'https://example.test/%0D',
    'javascript:alert(1)',
  ])
    assert.equal(validUrl(input), undefined, input)
  assert.equal(validUrl('https://site.test:8443/a')?.origin, 'https://site.test:8443')
  assert.equal(pattern('https://site.test:8443'), 'https://site.test/*')
  for (const v of ['zh-CN', 'ZH_tw', 'zh-Hant', 'zh']) assert.equal(lang(v), 'zh')
  for (const v of ['en', 'ja', 'it-IT', 'zhh']) assert.equal(lang(v), 'en')
  assert.ok(safeSummary('查找公开文档'))
  for (const s of ['https://private.test', 'token=private', '\u202Ehidden', ' '.repeat(3)])
    assert.ok(!safeSummary(s))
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
  assert.equal(
    (await f.cmd('open', { url: 'https://other.test', view: 'first', action: 'b' })).code,
    'scope',
  )
  assert.equal((await f.cmd('finish')).ok, true)
  assert.deepEqual(f.calls, ['create', 'read', 'close'])
  assert.equal(f.saved(), undefined)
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
  assert.equal((await f.cmd('click', { ref: 'r1', action: 'query' })).state, 'verify')
  assert.equal((await f.cmd('expect', { text: 'Previous', seconds: 1 })).code, 'stale')
  assert.equal((await f.cmd('click', { ref: 'r1', action: 'query' })).code, 'verify')
  f.pages.execute = async () => ({
    ok: true,
    documentId: 'doc-2',
    page: { ...sample, text: 'New results' },
  })
  assert.equal((await f.cmd('expect', { text: 'New results', seconds: 1 })).state, 'running')
  assert.equal((await f.cmd('click', { ref: 'r1', action: 'query' })).code, 'duplicate')
  assert.equal(f.calls.filter((c) => c === 'click').length, 1)
})

test('ignored click with unchanged results yields human control, never auto-retries', async (t) => {
  const f = setup(t)
  await f.ready()
  await f.cmd('read', { offset: 0 })
  await f.cmd('click', { ref: 'r1', action: 'once' })
  const result = await f.cmd('expect', { text: 'Not present', seconds: 1 })
  assert.equal(result.code, 'manual')
  assert.equal(f.worker.task.reason, 'blocked')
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

test('an authenticated stop fences queued work even with a full command queue', async (t) => {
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
  const queue = Array.from({ length: 7 }, () => f.cmd('status'))
  const stopped = f.cmd('stop')
  release()
  assert.ok((await stopped).ok)
  assert.equal((await pending).ok, false)
  assert.ok(!(await Promise.all(queue)).some((x) => x.state === 'running'))
  assert.equal(f.worker.task, undefined)
})

test('a stale read cannot leave the previous control available', async (t) => {
  const f = setup(t)
  await f.ready()
  await f.cmd('read', { offset: 0 })
  const perform = f.pages.execute
  f.pages.execute = async () => {
    throw new Unsafe('loading')
  }
  assert.equal((await f.cmd('read', { offset: 0 })).code, 'loading')
  f.pages.execute = perform
  assert.equal((await f.cmd('click', { ref: 'r1', action: 'click1' })).code, 'stale')
  assert.ok(!f.calls.includes('click'))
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
  const cancelled = f.worker.cancelWait(id)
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

test('page actions must match the observed role and cannot open sensitive routes', async (t) => {
  const f = setup(t)
  await f.ready()
  await f.cmd('read', { offset: 0 })
  assert.equal((await f.cmd('fill', { action: 'a', ref: 'r1', value: 'query' })).code, 'scope')
  assert.equal(
    (await f.cmd('open', { action: 'b', view: 'first', url: 'https://example.test/logout' })).code,
    'scope',
  )
  assert.equal(f.worker.task.actions.length, 0)
  assert.equal(
    (await f.cmd('open', { action: 'c', view: 'first', url: 'https://example.test/products' })).code,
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
