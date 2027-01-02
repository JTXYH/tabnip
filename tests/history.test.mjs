import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { defaults, limits, readLimits, validLimit } from '../dist/extension/limits.js'
import { ActivityHistory } from '../dist/extension/history.js'
import { DashboardFeed, primaryAction } from '../dist/extension/dashboard-feed.js'

function fixture(t) {
  const writes = []
  const log = new ActivityHistory(
    async (data) => {
      writes.push(data)
    },
    () => {},
  )
  t.after(() => log.configure(0, true))
  return { log, writes }
}
const task = (name = 'Check prices') => ({
  id: '0123456789ab',
  grant: 'a'.repeat(64),
  page: { url: 'chrome-extension://test/idle.html?slot=private' },
  origin: 'https://shop.test:9000/private?access=private',
  name,
  agent: 'Work',
  title: 'private content',
  summary: 'private details',
  actions: ['private-input'],
})
test('activity is memory-only until completion, bounded and reconstructed from an allowlist', async (t) => {
  const { log, writes } = fixture(t)
  const a = task(),
    b = task('123456789')
  for (let i = 0; i < 4096; i++) log.record(a, 'read')
  log.record(a, 'private-input')
  log.record(b, 'open')
  assert.equal(log.current(a).count, 4096)
  assert.equal(log.current(a).steps.length, defaults.historySteps)
  assert.equal(writes.length, 0)
  assert.deepEqual(log.rows, [])
  log.finish(a)
  log.finish(b)
  log.finish(a)
  await setImmediate()
  assert.equal(writes.length, 2)
  assert.equal(log.current(a), undefined)
  assert.equal(log.rows.length, 2)
  const [latest, first] = log.rows
  assert.equal(first.domain, 'shop.test')
  assert.equal(first.last, 'read')
  assert.equal(first.name, 'Check prices')
  assert.equal(latest.name, '123456789')
  assert.ok(!('steps' in first))
  assert.equal(log.lookup(first.key).length, defaults.historySteps)
  assert.doesNotMatch(
    JSON.stringify(writes),
    /0123456789ab|aaaaaaa|private|chrome-extension|https:|9000|summary|title|grant|actions/,
  )
})

test('uncertain closes retain only a valid operation category across reload and respect history settings', async (t) => {
  const { log, writes } = fixture(t)
  for (const kind of ['upload', 'submission']) {
    const active = task()
    active[kind === 'upload' ? 'pendingUpload' : 'pendingSubmission'] = { view: 'private' }
    log.record(active, kind === 'upload' ? 'upload' : 'click')
    log.finish(active)
  }
  await setImmediate()
  const saved = writes.at(-1).activityHistory
  assert.doesNotMatch(JSON.stringify(saved), /private|pending|view|grant/)
  const restored = fixture(t).log
  restored.restore(7, [...saved, { ...saved[0], key: 'feedfeedfeedfeed', unresolved: 'unsafe' }])
  assert.deepEqual(restored.rows.map((row) => row.unresolved).sort(), [
    'submission',
    'upload',
    undefined,
  ])
  await restored.configure(0, true)
  assert.deepEqual(restored.rows, [])
})

test('the row cap evicts oldest tasks and retention cannot resurrect cleared events', async (t) => {
  const { log } = fixture(t)
  for (let i = 0; i < defaults.historyRows + 3; i++) {
    const entry = task('Group ' + i)
    log.record(entry, 'open')
    log.finish(entry)
  }
  await setImmediate()
  assert.equal(log.rows.length, defaults.historyRows)
  assert.equal(log.rows.at(-1).name, 'Group 3')
  const current = task()
  log.record(current, 'fill')
  const reset = log.configure(30, true)
  log.finish(current)
  await reset
  await setImmediate()
  assert.deepEqual(log.rows, [])
  log.record(current, 'down')
  await log.configure(0, false)
  log.record(current, 'click')
  assert.equal(log.current(current), undefined)
  await log.configure(365, false)
  log.finish(current)
  await setImmediate()
  assert.deepEqual(log.rows, [])
  for (const days of [-1, 0.5, 366, '30', null, NaN]) await assert.rejects(log.configure(days, false))
})

test('history sanitizes untrusted saved rows and prunes by end time even after a sleeping worker', async (t) => {
  const { log, writes } = fixture(t)
  const now = Date.now(),
    day = 86400000
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now })
  const row = {
    key: 'ffeeddccbbaa1234',
    domain: 'shop.test',
    agent: 'Assistant',
    ended: now - day,
    count: 1,
    steps: [[now - day - 100, 'open']],
  }
  log.restore(7, [
    { ...row, title: 'do not keep', values: ['private'] },
    row,
    { ...row, domain: 'https://shop.test/path', key: '0000000000000001' },
    { ...row, ended: now - 7 * day, key: '0000000000000002' },
    { ...row, steps: [[now - 2 * day, 'store raw content']], key: '0000000000000003' },
    { ...row, steps: [[now - 2 * day, 'click', 'raw input']], key: '0000000000000004' },
    { ...row, ended: now + 100, key: '0000000000000005' },
  ])
  await setImmediate()
  assert.equal(log.rows.length, 1)
  assert.doesNotMatch(JSON.stringify(writes), /private|raw|title|input|path/)
  await log.configure(3, false)
  t.mock.timers.setTime(now + 2 * day)
  assert.deepEqual(log.rows, [])
  assert.equal(log.lookup(row.key), undefined)
  await log.configure(7, false)
  assert.deepEqual(log.rows, [])
  assert.equal(writes.at(-1).activityHistory.length, 0)
})
test('a failed history write is isolated, reported and recoverable', async (t) => {
  let fail = true
  const history = new ActivityHistory(
    async () => {
      if (fail) throw Error('quota')
    },
    () => {},
  )
  t.after(() => history.configure(0, true))
  const item = task()
  history.record(item, 'open')
  history.finish(item)
  await setImmediate()
  assert.equal(history.problem, true)
  assert.deepEqual(history.rows, [])
  fail = false
  await history.configure(0, true)
  assert.equal(history.problem, false)
  assert.equal(history.days, 0)
})

test('expired history retries transient storage cleanup at bounded intervals without exposing the rows', async (t) => {
  const now = Date.now()
  const day = 86_400_000
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now })
  const row = {
    key: 'ffeeddccbbaa1234',
    domain: 'shop.test',
    ended: now - day + 10,
    count: 1,
    steps: [[now - day + 9, 'open']],
  }
  let disk = [row]
  let writes = 0
  let fail = true
  const log = new ActivityHistory(
    async (data) => {
      writes++
      if (fail) throw Error('storage busy')
      disk = structuredClone(data.activityHistory)
    },
    () => {},
  )
  const tick = async (ms) => {
    t.mock.timers.tick(ms)
    await setImmediate()
  }
  log.restore(1, disk)
  await tick(10)
  assert.equal(log.problem, true)
  assert.deepEqual(log.rows, [])
  assert.equal(log.lookup(row.key), undefined)
  assert.equal(disk.length, 1)
  assert.equal(writes, 1)
  // Do not spin on an already expired oldest entry. Even repeated failures
  // retain the error and never expose or save an expired row.
  for (const n of [2, 3]) {
    await tick(29_999)
    assert.equal(writes, n - 1)
    await tick(1)
    assert.equal(writes, n)
    assert.equal(log.problem, true)
    assert.deepEqual(log.rows, [])
    assert.equal(disk.length, 1)
  }
  fail = false
  await tick(30_000)
  assert.equal(writes, 4)
  assert.deepEqual(disk, [])
  assert.equal(log.problem, false)
  await tick(day)
  assert.equal(writes, 4)
})

test('startup history cleanup retries even if all expired rows are absent from memory', async (t) => {
  const now = Date.now()
  const day = 86_400_000
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now })
  let disk = [
    {
      key: 'ffeeddccbbaa1234',
      domain: 'shop.test',
      ended: now - day,
      count: 1,
      steps: [[now - day - 1, 'open']],
    },
  ]
  let writes = 0
  let fail = true
  const log = new ActivityHistory(
    async (data) => {
      writes++
      if (fail) throw Error('storage busy')
      disk = structuredClone(data.activityHistory)
    },
    () => {},
  )
  log.restore(1, disk)
  await setImmediate()
  assert.deepEqual(log.rows, [])
  assert.equal(disk.length, 1)
  assert.equal(log.problem, true)
  fail = false
  t.mock.timers.tick(30_000)
  await setImmediate()
  assert.equal(writes, 2)
  assert.deepEqual(disk, [])
  assert.equal(log.problem, false)
  t.mock.timers.tick(day)
  await setImmediate()
  assert.equal(writes, 2)
})

test('successful clear or retention change cancels a queued history cleanup retry without reviving records', async (t) => {
  const now = Date.now()
  const day = 86_400_000
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now })
  for (const clear of [true, false]) {
    let disk = [
      {
        key: 'ffeeddccbbaa1234',
        domain: 'shop.test',
        ended: now - day,
        count: 1,
        steps: [[now - day - 1, 'open']],
      },
    ]
    let writes = 0
    let fail = true
    let finishSave
    let held = false
    const log = new ActivityHistory(
      async (data) => {
        writes++
        if (fail) throw Error('storage busy')
        if (held)
          await new Promise((resolve) => {
            finishSave = resolve
          })
        disk = structuredClone(data.activityHistory)
      },
      () => {},
    )
    log.restore(1, disk)
    await setImmediate()
    assert.equal(log.problem, true)
    assert.equal(writes, 1)
    fail = false
    // The retry may already be queued behind a slow privacy edit. That
    // edit must take precedence, including its retention setting.
    held = true
    const changed = log.configure(clear ? 1 : 7, clear)
    await setImmediate()
    assert.equal(writes, 2)
    t.mock.timers.tick(30_000)
    await setImmediate()
    held = false
    finishSave()
    await changed
    await setImmediate()
    assert.equal(writes, 2)
    assert.equal(log.days, clear ? 1 : 7)
    assert.deepEqual(log.rows, [])
    assert.deepEqual(disk, [])
    assert.equal(log.problem, false)
  }
})

test('hidden dashboards have no timer, a burst sends one update, ownership bypasses the delay', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let reads = 0,
    count = 0
  const seen = []
  const feed = new DashboardFeed(
    (expanded) => {
      reads++
      return [{ id: 'one', count, expanded }]
    },
    (port, m) => seen.push([port, m]),
  )
  for (let i = 0; i < 1000; i++) feed.activity()
  t.mock.timers.tick(500)
  assert.equal(reads, 0)
  feed.observe('panel')
  for (let i = 0; i < 1000; i++) {
    count++
    feed.activity()
  }
  assert.equal(seen.length, 1)
  t.mock.timers.tick(120)
  assert.equal(reads, 2)
  assert.equal(seen.at(-1)[1].rows[0].count, 1000)
  feed.flush()
  assert.equal(seen.length, 2)
  count++
  feed.activity()
  feed.flush()
  assert.equal(seen.length, 3)
  feed.activity()
  feed.forget('panel')
  t.mock.timers.tick(300)
  assert.equal(reads, 4)
})

test('dashboard primary actions cannot turn watching into a takeover or an approval', () => {
  const action = (phase, reason, hasPage = true) => primaryAction({ phase, hasPage, reason })
  for (const phase of ['running', 'verify', 'returned']) assert.equal(action(phase), 'watch')
  assert.equal(action('manual', 'login'), 'take')
  assert.equal(action('paused', 'offline'), 'take')
  assert.equal(action('human'), 'give')
  assert.equal(action('approval', undefined, false), 'review')
  assert.equal(action('paused', 'permission'), undefined)
  assert.equal(action('paused', 'moved'), undefined)
  assert.equal(action('running', undefined, false), undefined)
})

test('profile limits restore valid fields and strictly validate every saved field', () => {
  assert.deepEqual(readLimits({ taskMinutes: 0, maxTasks: 1, historyRows: Infinity }), {
    ...defaults,
    taskMinutes: 0,
    maxTasks: 1,
  })
  for (const [k, { min, max, initial }] of Object.entries(limits)) {
    for (const n of [min, max, initial]) assert.equal(validLimit(k, n), true)
    for (const n of [min - 1, max + 1, NaN, Infinity, 0.2, null, '1', true, undefined]) {
      assert.throws(() => readLimits({ ...defaults, [k]: n }, true))
      assert.equal(readLimits({ [k]: n })[k], initial)
    }
  }
  assert.throws(() => readLimits({ ...defaults, extra: 0 }, true))
  assert.throws(() => readLimits({ taskMinutes: 0 }, true))
})

test('reducing history caps trims disk, in-flight and queued steps and cannot revive them', async (t) => {
  const { log, writes } = fixture(t)
  const active = task(),
    queued = task()
  for (const current of [task(), task(), queued, active]) {
    for (let i = 0; i < 5; i++) log.record(current, 'read')
    if (current !== queued && current !== active) log.finish(current)
  }
  const limits = { ...defaults, historyRows: 1, historySteps: 2 }
  const saving = log.configure(7, false, limits, () => [active])
  log.finish(queued)
  await saving
  await setImmediate()
  assert.deepEqual(writes.at(-2).limits, limits)
  assert.equal(log.rows.length, 1)
  assert.equal(log.lookup(log.rows[0].key).length, 2)
  assert.equal(log.current(active).steps.length, 2)
  await log.configure(7, false, defaults, () => [active])
  assert.equal(log.current(active).steps.length, 2)
  assert.equal(log.rows.length, 1)
  assert.equal(log.lookup(log.rows[0].key).length, 2)
})
