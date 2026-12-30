import test from 'node:test'
import assert from 'node:assert/strict'
import { runBatch } from '../dist/extension/batch.js'
import { Driver } from '../dist/extension/driver.js'
import { defaults } from '../dist/extension/limits.js'
import { motionFor } from '../dist/extension/motion.js'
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
  assert.equal(JSON.stringify(result), '{"ok":true,"done":5,"code":"ready","text":"New result"}')
})
test('a scroll boundary permits inspection but cannot redirect a later write to the old row', async () => {
  const seen = []
  const call = async (op) => {
    seen.push(op)
    if (op === 'read') return { ok: true, page: observe() }
    if (op === 'scroll') return { ok: true, scroll: 'bottom' }
    assert.fail('unexpected write')
  }
  const done = await runBatch(
    t,
    args([
      ['scroll', 'down'],
      ['read', 'text'],
    ]),
    call,
  )
  assert.equal(done.done, 2)
  assert.equal(done.scroll, 'bottom')
  assert.equal(done.text, 'Title\nNew result\nAnother line')
  const halted = await runBatch(
    t,
    args([
      ['scroll', 'down'],
      ['click', 'Query'],
      ['expect', 'Done'],
    ]),
    call,
  )
  assert.equal(halted.code, 'scroll_unchanged')
  assert.equal(halted.at, 2)
  assert.equal(halted.scroll, 'bottom')
  assert.deepEqual(seen, ['read', 'scroll', 'read', 'read', 'scroll'])
})
test('batch open passes through approved search and route parameters unchanged', async () => {
  const url = 'https://shop.test/search?q=blue+sky&page=2#/docs/list?sort=date'
  const result = await runBatch(
    t,
    args([
      ['open', url],
      ['expect', 'Results'],
    ]),
    async (op, a) => {
      if (op === 'read') return { ok: true, page: observe() }
      if (op === 'open') assert.equal(a.url, url)
      return { ok: true }
    },
  )
  assert.equal(result.done, 2)
  assert.equal(result.code, 'ready')
})
test('click and open need no expectation, and following steps rebind instead of reusing refs', async () => {
  const steps = [
    ['click', 'Query'],
    ['open', 'https://shop.test/publish?draft=7'],
    ['click', 'Query'],
  ]
  const ops = []
  const result = await runBatch(t, args(steps), async (op, data) => {
    ops.push(op)
    if (op === 'read') return { ok: true, page: observe(String(ops.length)) }
    assert.ok((data.ref ?? data.view).startsWith(String(ops.length - 1)))
    return { ok: true, code: 'dispatched' }
  })
  assert.equal(result.done, 3)
  assert.equal(result.code, 'dispatched')
  assert.deepEqual(ops, ['read', 'click', 'read', 'open', 'read', 'click'])
})

test('a final read preserves the last dispatch even after an earlier result was verified', async () => {
  const next = [
    ['open', 'https://shop.test/create'],
    ['read', 'text'],
  ]
  const checked = [
    ['click', 'Query'],
    ['expect', { control: 'Title', role: 'textbox' }],
  ]
  for (const steps of [next, [...checked, ...next]]) {
    const reply = await runBatch(t, args(steps), async (op) =>
      op === 'read' ? { ok: true, page: observe() } : { ok: true },
    )
    assert.equal(reply.code, 'dispatched')
    assert.equal(reply.text, observe().text)
  }
})

test('larger batches and multiline values are forwarded intact within the configured action budget', async () => {
  const values = ['', '123456', 'Title\n\nhttps://shop.test/pin/23', '中'.repeat(3200)]
  const steps = [
    ...Array.from({ length: 17 }, () => ['click', 'Query']),
    ...values.map((value) => ['fill', 'Search', value]),
  ]
  const filled = []
  const result = await runBatch(t, args(steps), async (op, data) => {
    if (op === 'read') return { ok: true, page: observe() }
    if (op === 'fill') filled.push(data.value)
    return { ok: true }
  })
  assert.deepEqual(filled, values)
  assert.equal(result.done, steps.length)
})

test('all steps are validated before the first write', async () => {
  for (const steps of [
    [],
    [['click']],
    [['click', 'Query', 'other']],
    [['click', 'Query', 'cdp', 'extra']],
    [
      ['click', 'Query'],
      ['click', 'Query', 'cdp'],
      ['expect', { submitted: 'Published' }],
    ],
    [['hover', 'Query', 42]],
    ...[
      { account: 'Other' },
      { saved: 'Done', fields: [{ control: 'Title', value: 'draft' }] },
      { submitted: 'Published' },
      { uploaded: 'Complete' },
    ].map((value) => [
      ['hover', 'Query'],
      ['expect', value],
    ]),
    [['expect', 'x']],
    ...[
      {},
      null,
      [],
      { control: ' ' },
      { control: 'a'.repeat(97) },
      { control: 'A', role: 'any' },
      { control: 'A', role: 1 },
      { control: 'A', text: 'B' },
      { control: 'A', selector: 'button' },
    ].map((value) => [
      ['click', 'Query'],
      ['expect', value],
    ]),
    [
      ['click', 'Query'],
      ['expect', { control: 'A' }, 0],
    ],
    [
      ['click', 'Query'],
      ['expect', { control: 'A' }, 1001],
    ],
    [['read'], ['read']],
    [['scroll', 'left']],
    [['open', 'javascript:alert(1)']],
    [['fill', 'Search', 3]],
    [['eval', 'unknown']],
    [['fill', 'Search', 'a'], ['finish']],
    [
      ['fill', 'Search', 'item'],
      ['open', 'https://elsewhere.test/'],
      ['expect', 'ok'],
    ],
    [
      ['click', 'Search'],
      ['expect', 'x', 1000],
      ['click', 'Search'],
      ['expect', 'y', 1001],
    ],
    [
      ['fill', 'Search', 'item'],
      ['select', 'Filter', null],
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

test('a second tag field replaces the entire receipt and stops before a publish click', async () => {
  const steps = [
    ['fill', 'Search', 'previous', 'enter'],
    ['fill', 'Search', 'existing,attempted,later,', 'comma'],
    ['click', 'Query'],
  ]
  const evidence = {
    committed: ['existing'],
    unconfirmed: ['attempted'],
    uncommitted: ['later'],
  }
  for (const result of [
    { ok: false, code: 'unconfirmed', ...evidence },
    { ok: true, committed: ['existing'] },
    { ok: false, code: 'blocked' },
  ]) {
    const reply = await runBatch(t, args(steps), async (op, a) => {
      if (op === 'read') return { ok: true, page: observe() }
      assert.equal(op, 'fill')
      return a.commit === 'enter' ? { ok: true, committed: ['previous'] } : result
    })
    assert.equal(reply.ok, false)
    assert.equal(reply.at, 2)
    assert.equal(reply.done, 1)
    assert.equal(reply.code, result.code ?? 'unconfirmed')
    for (const key of Object.keys(evidence)) assert.deepEqual(reply[key], result[key])
  }
})

test('later plain edits and failed verification retain both tag and click evidence', async () => {
  const steps = [
    ['fill', 'Search', 'one,two,', 'comma'],
    ['fill', 'Search', 'ordinary, text'],
    ['click', 'Query'],
    ['expect', 'Missing', 1],
  ]
  const reply = await runBatch(t, args(steps), async (op, a) => {
    if (op === 'read') return { ok: true, page: observe() }
    if (op === 'fill' && a.commit) return { ok: true, committed: ['one', 'two'] }
    if (op === 'expect') return { ok: false, code: 'timeout', unmatched: a.expected }
    return { ok: true }
  })
  assert.equal(reply.code, 'timeout')
  assert.equal(reply.done, 3)
  assert.deepEqual(reply.committed, ['one', 'two'])
  assert.deepEqual(reply.dispatched, [3])
  assert.equal(reply.unmatched, 'Missing')
  assert.ok(!JSON.stringify(reply).includes('ordinary'))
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
  assert.equal(result.code, undefined)
  assert.equal(result.text.length, 1600)
  assert.deepEqual(result.controls[1], ['select', 'Filter', 'Today', 'All'])
  assert.ok(!JSON.stringify(result).includes('test-1'))
})

test('batches fill labelled text and set exact native checked states', async () => {
  const controls = [
    { role: 'textbox', label: 'Title', ref: 'title' },
    {
      role: 'checkbox',
      label: 'In stock',
      ref: 'stock',
      checked: false,
      options: ['checked', 'unchecked'],
    },
    { role: 'radio', label: 'Price', ref: 'price', checked: false, options: ['checked'] },
  ]
  const writes = []
  const call = async (op, a) => {
    if (op === 'read') return { ok: true, page: { ...observe(), controls } }
    writes.push([op, a.ref, a.value])
    if (op === 'select') controls.find((c) => c.ref === a.ref).checked = a.value === 'checked'
    return { ok: true }
  }
  const reply = await runBatch(
    t,
    args([
      ['fill', 'Title', 'Report'],
      ['select', 'In stock', 'checked'],
      ['select', 'Price', 'checked'],
      ['read', 'controls'],
    ]),
    call,
  )
  assert.deepEqual(writes, [
    ['fill', 'title', 'Report'],
    ['select', 'stock', 'checked'],
    ['select', 'price', 'checked'],
  ])
  assert.deepEqual(reply.controls, [
    ['textbox', 'Title'],
    ['checkbox', 'In stock', 'checked'],
    ['radio', 'Price', 'checked'],
  ])
  const unsafe = await runBatch(
    t,
    args([
      ['click', 'In stock'],
      ['expect', 'Changed'],
    ]),
    call,
  )
  assert.equal(unsafe.code, 'not_found')
  assert.equal(writes.length, 3)
})

test('batch cannot bypass normal ownership, verification or deduplication', async (tcase) => {
  tcase.mock.timers.enable({ apis: ['setTimeout'] })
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
  const progress = []
  const motions = []
  const driver = new Driver(
    bridge,
    {
      async save() {},
      notify() {},
      changed(kind) {
        if (kind === 'activity') {
          if (progress.at(-1) !== driver.progress) progress.push(driver.progress)
          motions.push(motionFor(driver.task))
        }
      },
    },
    '0.0.1',
  )
  tcase.after(() => driver.interrupt('expired'))
  const task = random(6),
    grant = random(32)
  const request = (op, args) => driver.dispatch({ v: 1, op, task, grant, id: random(12), args })
  const batch = () => request('batch', args(expected))
  await request('start', { url: 'https://shop.test', summary: 'Check products', interact: true })
  assert.equal((await batch()).code, 'approval')
  await driver.intent({ op: 'approve', task, round: 1 })
  progress.length = 0
  assert.equal((await batch()).done, 5)
  assert.equal((await batch()).code, 'duplicate')
  assert.deepEqual(progress, [
    ...expected.map(([op], i) => ({ step: i + 1, total: expected.length, op })),
    undefined,
  ])
  assert.equal(driver.progress, undefined)
  assert.deepEqual(motions, [
    'find',
    'fill',
    'find',
    'select',
    'find',
    'click',
    'verify',
    'find',
    'find',
  ])
  tcase.mock.timers.tick(900)
  assert.equal(motionFor(driver.task), 'done')
  tcase.mock.timers.tick(2100)
  assert.equal(motionFor(driver.task), 'idle')
  assert.equal(actions.filter((s) => s === 'click').length, 1)
  await driver.intent({ op: 'take', task, round: 2 })
  assert.equal((await batch()).code, 'manual')
})

test('a plan checks its action limit and pre-existing expectations before clicking', async () => {
  const noWrite = async (op) => {
    assert.equal(op, 'read')
    return { ok: true, page: observe() }
  }
  for (const target of ['New result', { control: 'Search' }, { control: 'Filter', role: 'select' }]) {
    const already = await runBatch(
      t,
      args([
        ['click', 'Query'],
        ['expect', target],
      ]),
      noWrite,
    )
    assert.equal(already.code, 'stale')
    assert.equal(already.done, 0)
  }
  const excess = await runBatch(
    { ...t, actions: Array.from({ length: 999 }, (_, i) => String(i)) },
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

test('each batch expectation reserves its own default or explicit wait', async () => {
  const received = []
  const latest = []
  const step = async (op, a, latestStart) => {
    if (op === 'read') return { ok: true, page: observe() }
    if (op === 'expect') {
      received.push(a.seconds)
      latest.push(latestStart)
    }
    return { ok: true }
  }
  const plan = [
    ['click', 'Query'],
    ['expect', { control: 'Title' }],
    ['click', 'Query'],
    ['expect', 'Pending', 2],
  ]
  assert.equal((await runBatch(t, args(plan), step, undefined, 15)).ok, true)
  assert.deepEqual(received, [15, 2])
  const long = [...plan.slice(0, 3), ['expect', { control: 'Pending', role: 'button' }, 1000]]
  assert.equal((await runBatch(t, args(long), step)).done, 4)
  assert.deepEqual(received, [15, 2, defaults.expectSeconds, 1000])
  assert.equal(latest[3] - latest[2], defaults.expectSeconds * 1000)
})
