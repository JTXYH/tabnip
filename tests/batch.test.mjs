import test from 'node:test'
import assert from 'node:assert/strict'
import { runBatch } from '../dist/extension/batch.js'
import { Driver } from '../dist/extension/driver.js'
import { random } from '../dist/extension/protocol.js'

const t = { interact: true, origin: 'https://shop.test', actions: [] }
const expected = [
  ['fill', 'Search', 'item'],
  ['select', 'Filter', 'Today'],
  ['click', 'Query'],
  ['expect', 'New result', 2],
  ['read', 'text', 'new'],
]
function observe(ref = 'test') {
  return {
    text: 'Title\nNew result\nAnother line',
    view: ref,
    aspect: 1.4,
    truncated: false,
    controls: [
      { role: 'searchbox', label: 'Search', ref: ref + '-1' },
      { role: 'select', label: 'Filter', options: ['Today', 'All'], ref: ref + '-2' },
      { role: 'button', label: 'Query', ref: ref + '-3' },
    ],
  }
}
const args = (steps) => ({ steps, batch: 's1' })

test('five steps rebind controls in order and return only filtered output', async () => {
  const operations = []
  let count = 0
  const result = await runBatch(t, args(expected), async (op, a) => {
    operations.push(op)
    if (op === 'read') {
      const page = observe(String(++count))
      if (count < 4) page.text = 'Previous result'
      return { ok: true, page }
    }
    if (a.ref) assert.ok(a.ref.startsWith(String(count) + '-'))
    return { ok: true }
  })
  assert.deepEqual(operations, ['read', 'fill', 'read', 'select', 'read', 'click', 'expect', 'read'])
  assert.equal(result.done, 5)
  assert.equal(JSON.stringify(result), '{"ok":true,"done":5,"text":"New result"}')
})
test('all steps are validated before the first write', async () => {
  for (const steps of [
    [],
    new Array(17).fill(['scroll', 'up']),
    new Array(16).fill(['fill', 'Search', '中'.repeat(200)]),
    [['click', 'Query']],
    [['expect', 'x']],
    [['read'], ['read']],
    [['scroll', 'left']],
    [
      ['open', 'https://shop.test/logout'],
      ['expect', 'Done'],
    ],
    [
      ['open', 'https://shop.test/%64elete'],
      ['expect', 'Done'],
    ],
    [
      ['open', 'https://shop.test/%2564elete'],
      ['expect', 'Done'],
    ],
    [['fill', 'Search', 'Basic secret']],
    [['eval', 'unknown']],
    [['fill', 'Search', 'a'], ['finish']],
    [
      ['fill', 'Search', 'item'],
      ['open', 'https://elsewhere.test/'],
      ['expect', 'ok'],
    ],
    [
      ['click', 'Search'],
      ['expect', 'x', 20],
      ['click', 'Search'],
      ['expect', 'y', 20],
    ],
    [
      ['fill', 'Search', 'item'],
      ['select', 'Filter', '123456'],
    ],
    [['approve']],
    [['give']],
    [null],
    [['read', 'script']],
  ]) {
    const out = await runBatch(t, args(steps), async () => assert.fail('dispatched invalid plan'))
    assert.equal(out.code, 'batch')
  }
  const restricted = await runBatch({ ...t, interact: false }, args(expected), async () => assert.fail())
  assert.equal(restricted.code, 'scope')
})
test('a manual step stops the rest, reporting only the failed position', async () => {
  let count = 0
  const reply = await runBatch(t, args(expected), async (op) => {
    count++
    if (op === 'read') return { ok: true, page: observe() }
    if (op === 'select') return { ok: false, state: 'manual', reason: 'blocked', code: 'manual' }
    return { ok: true }
  })
  assert.equal(count, 4)
  assert.equal(reply.at, 2)
  assert.equal(reply.done, 1)
  assert.equal(reply.code, 'manual')
  assert.ok(!JSON.stringify(reply).includes('Today'))
})
test('exact, unambiguous targets only', async () => {
  for (const extra of [
    { next: 40 },
    { incompleteControls: true },
    { controls: [] },
    { controls: [...observe().controls, ...observe().controls] },
  ]) {
    const result = await runBatch(t, args(expected), async (op) => {
      assert.equal(op, 'read')
      return { ok: true, page: { ...observe(), ...extra } }
    })
    assert.ok(['ambiguous', 'not_found'].includes(result.code))
  }
})
test('compact snapshots omit refs and enforce output limits', async () => {
  const result = await runBatch(t, args([['read']]), async () => ({
    ok: true,
    page: { ...observe(), text: 'a'.repeat(5000) },
  }))
  assert.equal(result.more, true)
  assert.equal(result.text.length, 1600)
  assert.deepEqual(result.controls[1], ['select', 'Filter', 'Today', 'All'])
  assert.ok(!JSON.stringify(result).includes('test-1'))
})

test('batch cannot bypass normal ownership, verification or deduplication', async (tcase) => {
  let changed = false
  const actions = []
  const bridge = {
    async begin() {
      return { win: 11, tab: 13, anchor: 12 }
    },
    async show() {},
    async execute(_p, input, guard) {
      guard()
      actions.push(input.mode)
      if (input.mode === 'click') changed = true
      const page = observe(input.view)
      if (!changed) page.text = 'Previous result'
      return { ok: true, page, documentId: 'doc' }
    },
  }
  const driver = new Driver(bridge, { async save() {}, notify() {}, changed() {} }, '0.0.1')
  tcase.after(() => driver.interrupt('expired'))
  const task = random(6),
    grant = random(32)
  const request = (op, args) => driver.dispatch({ v: 1, op, task, grant, id: random(12), args })
  const batch = () => request('batch', args(expected))
  await request('start', { url: 'https://shop.test', summary: 'Check products', interact: true })
  assert.equal((await batch()).code, 'approval')
  await driver.intent({ op: 'approve', task, round: 1 })
  assert.equal((await batch()).done, 5)
  assert.equal((await batch()).code, 'duplicate')
  assert.equal(actions.filter((s) => s === 'click').length, 1)
  await driver.intent({ op: 'take', task, round: 2 })
  assert.equal((await batch()).code, 'manual')
})

test('a plan checks its action limit and pre-existing expectations before clicking', async () => {
  const noWrite = async (op) => {
    assert.equal(op, 'read')
    return { ok: true, page: observe() }
  }
  const already = await runBatch(
    t,
    args([
      ['click', 'Query'],
      ['expect', 'New result'],
    ]),
    noWrite,
  )
  assert.equal(already.code, 'stale')
  assert.equal(already.done, 0)
  const excess = await runBatch(
    { ...t, actions: Array.from({ length: 99 }, (_, i) => String(i)) },
    args(expected),
    async () => assert.fail('cannot complete plan'),
  )
  assert.equal(excess.code, 'limit')
})
test('the text limit keeps surrogate pairs intact', async () => {
  const text = 'x'.repeat(1599) + '😀'
  const result = await runBatch(t, args([['read', 'text']]), async () => ({
    ok: true,
    page: { ...observe(), text },
  }))
  assert.equal(result.text.isWellFormed(), true)
  assert.ok(result.more)
})
