import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { Unsafe } from '../dist/extension/browser.js'
import { random } from '../dist/extension/protocol.js'
import { defaults, day, minute, timerMax } from '../dist/extension/limits.js'
import { Tasks } from '../dist/extension/tasks.js'
import { motionFor } from '../dist/extension/motion.js'

const client = () => ({ task: random(6), grant: random(32) })
const request = (owner, op, args = {}) => ({ v: 1, id: random(12), ...owner, op, args })
const a = client(),
  b = client(),
  c = client()

function setup(t, mode = 'auto') {
  const saved = new Map()
  const ended = new Map()
  const calls = []
  const notices = []
  let next = 10
  const pages = {
    async begin(url, guard, title) {
      guard()
      calls.push(['begin', title])
      const tab = next++
      return { win: 1, anchor: 2, url: 'chrome-extension://test/idle.html', tab, group: tab + 100 }
    },
    async execute({ tab }, input, guard, documentId) {
      guard()
      calls.push([input.mode, tab, documentId])
      return {
        ok: true,
        documentId: 'doc-' + tab,
        page: {
          view: input.view,
          text: 'tab ' + tab,
          aspect: 1,
          controls: [{ role: 'searchbox', label: 'Search', ref: 'field-' + tab }],
        },
      }
    },
    async check(page) {
      calls.push(['check', page.tab])
    },
    async watch(page, guard) {
      guard()
      calls.push(['watch', page.tab])
    },
    async show(page) {
      calls.push(['show', page.tab])
    },
    async minimize(page) {
      calls.push(['minimize', page.tab])
    },
    async close(page) {
      calls.push(['close', page.tab])
    },
  }
  const hooks = {
    access: () => mode,
    async save(id, task, page) {
      if (task) saved.set(id, structuredClone(task))
      else {
        saved.delete(id)
        ended.set(id, page)
      }
    },
    notify: (id, kind) => notices.push([id, kind]),
    changed() {},
  }
  const tasks = new Tasks(pages, hooks, '0.0.1')
  t.after(() => tasks.interrupt('expired'))
  const cmd = (...args) => tasks.dispatch(request(...args))
  const start = (owner) =>
    cmd(owner, 'start', { url: 'https://example.test', summary: 'Find results', interact: true })
  const get = (owner) => tasks.get(owner.task)
  const intent = (owner, op, round = get(owner)?.task?.round) =>
    tasks.intent({ op, task: owner.task, round })
  const read = (owner) => cmd(owner, 'read', { offset: 0 })
  const fill = (owner, ref) => cmd(owner, 'fill', { ref, value: 'Sample', action: 'search' })
  return { tasks, hooks, pages, saved, ended, calls, notices, start, cmd, get, intent, read, fill }
}

test('simultaneous starts reserve capacity before the first async save and free it per task', async (t) => {
  const f = setup(t)
  const maxTasks = 9
  f.hooks.limits = () => ({ ...defaults, maxTasks })
  const owners = Array.from({ length: maxTasks }, client)
  const starts = owners.map(f.start)
  assert.equal((await f.start(a)).code, 'busy')
  for (const result of await Promise.all(starts)) assert.equal(result.state, 'running')
  const status = await f.cmd(undefined, 'status')
  assert.equal(status.taskCount, maxTasks)
  assert.equal(status.maxTasks, maxTasks)
  assert.equal(status.handoffScope, 'task')
  assert.equal(status.state, 'running')
  assert.equal(status.task, undefined)
  assert.deepEqual(
    status.tasks.map((task) => task.task),
    owners.map((owner) => owner.task),
  )
  assert.doesNotMatch(JSON.stringify(status), /grant|summary|origin|example\.test|actions|group/)
  assert.equal(f.calls.length, maxTasks)
  await f.cmd(owners[0], 'stop')
  assert.equal((await f.start(owners[1])).code, 'busy')
  assert.equal((await f.start(a)).state, 'running')
  assert.equal(f.tasks.status().taskCount, maxTasks)
})

test('shared X sign-in reserves one interactive task across aliases, starts and handoffs', async (t) => {
  for (const mode of ['auto', 'ask']) {
    const f = setup(t, mode)
    const start = (who, url, interact = true) =>
      f.cmd(who, 'start', { url, summary: 'Check account', interact })
    const [first, other] = await Promise.all([
      start(a, 'https://x.com/first'),
      start(b, 'https://www.twitter.com/second'),
    ])
    assert.ok(first.ok)
    assert.equal(other.code, 'busy')
    assert.deepEqual(other.issues, ['shared_session'])
    assert.equal(f.get(b), undefined)
    assert.ok((await start(c, 'https://www.x.com/read', false)).ok)
    assert.ok((await f.start(b)).ok)
    await f.cmd(b, 'stop')
    if (mode === 'ask') assert.ok((await f.intent(a, 'approve')).ok)
    assert.ok((await f.intent(a, 'take')).ok)
    assert.equal((await start(b, 'https://mobile.x.com:8443/')).code, 'busy')
    await f.cmd(a, 'stop')
    assert.ok((await start(b, 'https://twitter.com:8443/')).ok)
  }
})

test('unlimited tasks survive a lower cap and can all receive an explicit duration edit', async (t) => {
  const f = setup(t, 'ask')
  const owners = Array.from({ length: 17 }, client)
  assert.equal(defaults.maxTasks, 0)
  const results = await Promise.all(owners.map(f.start))
  assert.ok(results.every((r) => r.state === 'approval'))
  assert.equal((await f.start(owners[0])).code, 'busy')
  f.hooks.limits = () => ({ ...defaults, maxTasks: 1, taskMinutes: 0 })
  assert.equal(f.tasks.canStart, false)
  assert.equal((await f.start(a)).code, 'busy')
  await f.tasks.applyDuration(owners.map((owner) => owner.task))
  assert.equal(f.tasks.status().taskCount, owners.length)
  assert.ok(f.tasks.list.every((task) => task.until === 0))
  f.hooks.limits = () => defaults
  assert.equal((await f.start(a)).state, 'approval')
})

test('grants, references, action IDs and stop apply only to their own task', async (t) => {
  const f = setup(t)
  await Promise.all([f.start(a), f.start(b)])
  const [left, right] = await Promise.all([f.read(a), f.read(b)])
  const refA = left.page.controls[0].ref
  const refB = right.page.controls[0].ref
  const pageA = f.get(a).task.page
  const pageB = f.get(b).task.page
  assert.deepEqual(f.calls.slice(0, 2), [
    ['begin', 'example.test'],
    ['begin', 'example.test'],
  ])
  const wrong = { ...a, grant: b.grant }
  assert.equal((await f.cmd(wrong, 'stop')).code, 'task')
  assert.equal((await f.read(wrong)).code, 'task')
  assert.equal((await f.fill(a, refB)).code, 'stale')
  assert.equal((await f.fill(a, refA)).ok, true)
  assert.equal((await f.fill(b, refB)).ok, true)
  assert.deepEqual(f.calls.slice(-2), [
    ['fill', pageA.tab, 'doc-' + pageA.tab],
    ['fill', pageB.tab, 'doc-' + pageB.tab],
  ])
  assert.equal((await f.fill(a, refA)).code, 'duplicate')
  assert.equal((await f.cmd(a, 'stop')).kept, true)
  assert.equal(f.ended.get(a.task), pageA)
  assert.equal(f.saved.has(a.task), false)
  assert.deepEqual(f.saved.get(b.task).actions, ['search'])
  assert.equal((await f.read(a)).code, 'ended')
  assert.equal(f.tasks.status().task, b.task)
  assert.equal((await f.cmd(b, 'finish')).kept, false)
  assert.deepEqual(
    f.calls.filter(([op]) => op === 'close'),
    [['close', pageB.tab]],
  )
  assert.equal(f.tasks.status().state, 'idle')
  assert.equal(f.tasks.busy, false)
})

test('motion, loading, delayed completion and finish notifications are isolated by task', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const f = setup(t)
  const finished = []
  f.hooks.finished = (task) => finished.push([task.id, task.round])
  await Promise.all([f.start(a), f.start(b)])
  const left = f.get(a)
  const right = f.get(b)
  left.loading(right.task.page.tab)
  assert.equal(motionFor(left.task), 'open')
  right.loading(right.task.page.tab)
  assert.equal((await f.cmd(b, 'activity', { kind: 'think' })).code, 'loading')
  assert.equal(motionFor(right.task), 'loading')
  right.loaded(right.task.page.tab)
  assert.equal(motionFor(right.task), 'idle')
  await f.cmd(b, 'activity', { kind: 'think' })
  const result = await f.cmd(a, 'batch', {
    batch: 'edit',
    steps: [['fill', 'Search', 'value'], ['read']],
  })
  assert.equal(result.done, 2)
  await f.intent(a, 'take')
  t.mock.timers.tick(2500)
  assert.equal(motionFor(left.task), 'human')
  assert.equal(motionFor(right.task), 'think')
  assert.ok((await f.cmd(a, 'stop')).ok)
  assert.deepEqual(finished, [])
  const round = right.task.round
  assert.ok((await f.cmd(b, 'finish')).ok)
  assert.deepEqual(finished, [[b.task, round]])
})

test('watch leaves the selected task running, preserves its preview and references, and isolates siblings', async (t) => {
  const f = setup(t)
  await Promise.all([f.start(a), f.start(b)])
  const result = await f.read(b)
  await f.intent(a, 'take')
  const { task, preview } = f.get(b)
  const before = f.tasks.status()
  const saved = f.saved.get(b.task)
  f.calls.length = 0
  assert.ok((await f.tasks.watch(b.task, task.round, () => true)).ok)
  assert.deepEqual(f.calls, [['watch', task.page.tab]])
  assert.deepEqual(f.tasks.status(), before)
  assert.equal(f.saved.get(b.task), saved)
  assert.ok(preview)
  assert.equal(f.get(b).preview, preview)
  assert.equal(f.get(a).task.phase, 'human')
  assert.equal(f.get(b).task.phase, 'running')
  assert.ok((await f.fill(b, result.page.controls[0].ref)).ok)
})

test('watch rejects unapproved, expired, moved or permission-revoked tasks before opening a tab', async (t) => {
  const f = setup(t, 'ask')
  await f.start(a)
  const watch = () => f.tasks.watch(a.task, f.get(a).task.round, () => true)
  assert.equal((await watch()).code, 'stale')
  await f.intent(a, 'approve')
  for (const reason of ['moved', 'permission']) {
    await f.tasks.interrupt(reason)
    assert.equal(f.get(a).task.reason, reason)
    assert.equal((await watch()).code, 'stale')
  }
  await f.start(b)
  await f.intent(b, 'approve')
  const task = f.get(b).task
  task.until = Date.now() - 1
  assert.equal((await f.tasks.watch(b.task, task.round, () => true)).code, 'stale')
  assert.ok(!f.calls.some(([op]) => op === 'watch'))
})

test('watch rechecks selection before focus and rejects requests racing a takeover', async (t) => {
  const f = setup(t)
  await f.start(a)
  const { round } = f.get(a).task
  let selected = true
  const watch = () => f.tasks.watch(a.task, round, () => selected)
  const focus = f.pages.watch
  f.pages.watch = async (...args) => {
    f.calls.push(['requested', args[0].tab])
    await setImmediate()
    return focus(...args)
  }
  const pending = watch()
  selected = false
  assert.equal((await pending).code, 'stale')
  assert.equal((await watch()).code, 'stale')
  selected = true
  const stale = watch()
  const take = f.intent(a, 'take')
  assert.equal(f.tasks.isTaking(a.task), true)
  assert.equal((await watch()).code, 'stale')
  assert.equal((await take).state, 'human')
  assert.equal((await stale).code, 'stale')
  assert.equal((await watch()).code, 'stale')
  // Only the two initially valid requests may have reached the browser bridge.
  assert.equal(f.calls.filter(([op]) => op === 'requested').length, 2)
  assert.ok(!f.calls.some(([op]) => op === 'watch'))
})

test('a disconnected waiter frees only its request and cannot cancel a later wait', async (t) => {
  const f = setup(t, 'ask')
  await Promise.all([f.start(a), f.start(b)])
  const req = request(a, 'wait', { seconds: 3 })
  const first = f.tasks.dispatch(req)
  const other = f.cmd(b, 'wait', { seconds: 3 })
  await setImmediate()
  assert.equal((await f.cmd(a, 'wait', { seconds: 3 })).code, 'wait_busy')
  await f.tasks.cancel(req.id)
  assert.equal((await first).code, 'disconnected')
  assert.equal(f.get(a).waiting, false)
  assert.equal(f.get(b).waiting, true)
  const again = f.cmd(a, 'wait', { seconds: 3 })
  await f.tasks.cancel(req.id)
  await f.intent(b, 'approve')
  assert.equal((await other).task, b.task)
  assert.equal(f.tasks.first.id, a.task)
  assert.equal(f.get(a).waiting, true)
  await f.intent(a, 'approve')
  assert.equal((await again).state, 'running')
})

test('a cancelled batch cannot block another task or finish the interrupted write', async (t) => {
  const f = setup(t)
  await Promise.all([f.start(a), f.start(b)])
  const entered = Promise.withResolvers()
  const release = Promise.withResolvers()
  const execute = f.pages.execute
  f.pages.execute = async (...args) => {
    if (args[0].tab === f.get(a).task.page.tab) {
      entered.resolve()
      await release.promise
    }
    return execute(...args)
  }
  const req = request(a, 'batch', { batch: 'query', steps: [['fill', 'Search', 'Sample']] })
  const result = f.tasks.dispatch(req)
  await entered.promise
  try {
    assert.equal((await f.read(b)).ok, true)
  } finally {
    const cancel = f.tasks.cancel(req.id)
    release.resolve()
    await cancel
  }
  assert.equal((await result).ok, false)
  assert.equal(f.get(a).task.phase, 'paused')
  assert.equal(f.get(b).task.phase, 'running')
  assert.ok(!f.calls.some(([op]) => op === 'fill'))
})

test('takeover leaves sibling previews, controls, progress and new starts intact', async (t) => {
  const f = setup(t)
  await Promise.all([f.start(a), f.start(b)])
  await f.read(a)
  const prior = await f.read(b)
  const preview = f.get(b).preview
  const before = structuredClone(f.saved.get(b.task))
  const pending = f.cmd(a, 'handoff', { reason: 'login', seconds: 3 })
  await setImmediate()
  assert.equal(f.tasks.first.id, a.task)
  const [take, duplicate] = await Promise.all([f.intent(a, 'take'), f.intent(a, 'take')])
  assert.equal(take.state, 'human')
  assert.equal(duplicate.ok, false)
  assert.equal(f.get(a).preview, undefined)
  assert.equal((await f.read(a)).code, 'manual')
  assert.equal((await f.cmd(a, 'finish')).code, 'manual')
  assert.equal(f.get(b).preview, preview)
  assert.deepEqual(f.saved.get(b.task), before)
  assert.equal((await f.fill(b, prior.page.controls[0].ref)).ok, true)
  assert.equal((await f.start(c)).state, 'running')
  assert.equal((await f.read(c)).ok, true)
  assert.equal((await f.cmd(c, 'finish')).kept, false)
  assert.deepEqual(f.notices, [[a.task, 'manual']])
  const minimize = f.pages.minimize
  f.pages.minimize = async () => {
    throw new Unsafe('scope')
  }
  assert.equal((await f.intent(a, 'give')).ok, false)
  assert.equal(f.get(a).task.phase, 'human')
  assert.equal((await f.read(b)).ok, true)
  f.pages.minimize = minimize
  assert.equal((await f.intent(a, 'give')).state, 'returned')
  const { ticket } = await pending
  assert.equal((await f.cmd(b, 'ack', { ticket })).ok, false)
  assert.equal((await f.cmd(a, 'ack', { ticket })).state, 'running')
  assert.equal(f.get(b).task.round, before.round)
  assert.deepEqual(f.get(b).task.actions, ['search'])
})

test('host acknowledges spontaneous returns per task, never while a CLI is waiting', async (t) => {
  const f = setup(t)
  const receipts = []
  f.hooks.returnReceipt = ({ id, grant }, ticket) => receipts.push({ id, grant, ticket })
  await Promise.all([f.start(a), f.start(b)])
  await f.read(a)
  await Promise.all([f.intent(a, 'take'), f.intent(b, 'take')])
  await Promise.all([f.intent(b, 'give'), f.intent(a, 'give')])
  const ra = receipts.find((r) => r.id === a.task),
    rb = receipts.find((r) => r.id === b.task)
  assert.equal(ra.grant, a.grant)
  assert.equal(rb.grant, b.grant)
  assert.equal((await f.read(a)).code, 'manual')
  const ack = (o, r) => f.cmd(o, 'ack', { ticket: r.ticket })
  assert.equal((await ack(a, rb)).code, 'stale')
  assert.equal((await ack(a, ra)).state, 'running')
  assert.equal((await ack(a, ra)).code, 'stale')
  assert.equal((await f.fill(a, 'field-10')).code, 'stale')
  await f.intent(b, 'take')
  assert.equal((await ack(b, rb)).code, 'manual')
  const cli = f.cmd(b, 'wait', { seconds: 2 })
  await setImmediate()
  await f.intent(b, 'give')
  assert.equal(receipts.length, 2)
  assert.equal((await ack(b, rb)).code, 'stale')
  assert.equal((await ack(b, await cli)).state, 'running')
  await f.intent(a, 'take')
  await f.intent(a, 'give')
  const late = await f.cmd(a, 'wait', { seconds: 2 })
  assert.equal((await ack(a, receipts.at(-1))).code, 'stale')
  assert.equal((await ack(a, late)).state, 'running')
  assert.ok((await f.read(a)).ok)
})

test('approvals and independent return tickets work while another group stays in human hands', async (t) => {
  const f = setup(t, 'ask')
  await Promise.all([f.start(a), f.start(b), f.start(c)])
  await f.intent(a, 'approve')
  await f.intent(b, 'approve')
  const taken = await Promise.all([f.intent(a, 'take'), f.intent(b, 'take')])
  assert.ok(taken.every((v) => v.state === 'human'))
  assert.equal((await f.intent(c, 'approve')).state, 'running')
  assert.equal((await f.read(c)).ok, true)
  await f.intent(a, 'give')
  const { ticket } = await f.cmd(a, 'wait', { seconds: 3 })
  assert.ok(ticket)
  assert.equal((await f.cmd(b, 'ack', { ticket })).ok, false)
  assert.equal((await f.cmd(a, 'ack', { ticket })).state, 'running')
  assert.equal((await f.read(a)).ok, true)
  assert.equal((await f.read(b)).code, 'manual')
  assert.equal(f.get(b).task.phase, 'human')
  assert.equal((await f.cmd(c, 'finish')).kept, false)
})

test('takeover does not wait for or cancel an in-flight sibling batch', async (t) => {
  const f = setup(t)
  await Promise.all([f.start(a), f.start(b)])
  const entered = Promise.withResolvers()
  const release = Promise.withResolvers()
  const execute = f.pages.execute
  f.pages.execute = async (...args) => {
    entered.resolve()
    await release.promise
    return execute(...args)
  }
  const batch = f.cmd(b, 'batch', { batch: 'query', steps: [['fill', 'Search', 'Sample']] })
  await entered.promise
  const take = f.intent(a, 'take')
  try {
    await setImmediate()
    assert.deepEqual(f.calls.at(-1), ['show', f.get(a).task.page.tab])
    assert.equal(f.get(b).task.phase, 'running')
  } finally {
    release.resolve()
  }
  assert.equal((await batch).ok, true)
  assert.equal((await take).state, 'human')
  assert.equal(f.calls.filter(([op]) => op === 'fill').length, 1)
  await f.intent(a, 'give')
  assert.equal(f.get(b).task.phase, 'running')
})

test('a failed takeover save must leave the target paused and other tasks available', async (t) => {
  const f = setup(t)
  await Promise.all([f.start(a), f.start(b)])
  const save = f.hooks.save
  f.hooks.save = async (id, task, page) => {
    if (task?.phase === 'human') throw Error('storage unavailable')
    await save(id, task, page)
  }
  assert.equal((await f.intent(a, 'take')).ok, false)
  assert.ok(!f.calls.some(([op]) => op === 'show'))
  assert.equal(f.get(a).task.phase, 'paused')
  assert.equal((await f.read(b)).ok, true)
})

test('returning one task never revives an independently interrupted sibling', async (t) => {
  const f = setup(t)
  await Promise.all([f.start(a), f.start(b), f.start(c)])
  await f.intent(a, 'take')
  await f.tasks.interrupt('interrupted', false, (task) => task.id === b.task)
  await f.intent(a, 'give')
  assert.equal(f.get(b).task.phase, 'paused')
  assert.equal(f.get(c).task.phase, 'running')
  await f.tasks.interrupt('permission', true, (task) => task.id === c.task)
  assert.equal(f.get(c), undefined)
  assert.equal(f.tasks.status().taskCount, 2)
  assert.equal(f.saved.has(c.task), false)
})

test('stopping a human-owned task never interrupts its neighbors', async (t) => {
  const f = setup(t)
  await Promise.all([f.start(a), f.start(b), f.start(c)])
  await f.intent(a, 'take')
  const round = f.get(b).task.round
  assert.equal((await f.cmd(a, 'stop')).kept, true)
  assert.equal(f.get(a), undefined)
  assert.equal((await f.read(b)).ok, true)
  assert.equal((await f.intent(c, 'take')).state, 'human')
  assert.equal((await f.read(b)).ok, true)
  await f.intent(c, 'give')
  assert.equal(f.get(b).task.round, round)
  assert.equal(f.get(b).task.phase, 'running')
})

test('restart preserves human ownership and pauses other live tasks without replaying actions', async (t) => {
  const before = setup(t)
  await Promise.all([before.start(a), before.start(b), before.start(c)])
  const prior = await before.read(b)
  await before.fill(b, prior.page.controls[0].ref)
  await before.intent(a, 'take')
  const saved = structuredClone([...before.saved.values()])
  saved.find((task) => task.id === c.task).until = Date.now() - 1
  const after = setup(t)
  await after.tasks.recover(saved)
  assert.equal(after.tasks.status().taskCount, 2)
  assert.equal(after.get(a).task.phase, 'human')
  assert.equal(after.get(c), undefined)
  assert.equal(after.get(b).task.reason, 'interrupted')
  assert.deepEqual(after.saved.get(b.task).actions, ['search'])
  assert.equal((await after.read(b)).ok, false)
  assert.deepEqual(after.calls, [])
  await after.intent(a, 'give')
  assert.equal(after.get(b).task.phase, 'paused')
})

test('a failed start does not reserve a slot or remove another session record', async (t) => {
  const f = setup(t)
  await f.start(a)
  const save = f.hooks.save
  f.hooks.save = async (id, ...args) => {
    if (id === b.task) throw Error('storage unavailable')
    return save(id, ...args)
  }
  assert.equal((await f.start(b)).ok, false)
  assert.equal(f.get(b), undefined)
  assert.equal(f.tasks.status().task, a.task)
  assert.equal((await f.read(a)).ok, true)
  f.hooks.save = save
  assert.equal((await f.start(b)).state, 'running')
})

test('unlimited tasks stay live without a timer and still obey takeover, restart and stop', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
  const f = setup(t)
  f.hooks.limits = () => ({ ...defaults, taskMinutes: 0 })
  assert.equal((await f.start(a)).expiresAt, null)
  assert.equal(f.tasks.status().taskMinutes, 0)
  t.mock.timers.tick(400 * day)
  await setImmediate()
  assert.equal((await f.read(a)).ok, true)
  await f.intent(a, 'take')
  const restored = setup(t)
  await restored.tasks.recover([f.saved.get(a.task)])
  assert.equal(restored.get(a).task.phase, 'human')
  assert.equal(restored.get(a).task.until, 0)
  assert.equal((await restored.read(a)).ok, false)
  assert.equal((await restored.cmd(a, 'stop')).kept, true)
})

test('finite durations rearm after the browser timer ceiling and stop without closing tabs', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
  const f = setup(t)
  f.hooks.limits = () => ({ ...defaults, taskMinutes: 60 * 24 * 45 })
  const start = Date.now()
  assert.equal((await f.start(a)).expiresAt, start + 45 * day)
  t.mock.timers.tick(timerMax)
  await setImmediate()
  assert.equal((await f.read(a)).ok, true)
  t.mock.timers.tick(45 * day - timerMax)
  await setImmediate()
  assert.equal(f.tasks.busy, false)
  assert.equal(
    f.calls.some((c) => c[0] === 'close'),
    false,
  )
})

test('only selected live grants get the new deadline and shortening uses original start', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
  const f = setup(t)
  const before = Date.now()
  await Promise.all([f.start(a), f.start(b)])
  const settings = { ...defaults, taskMinutes: 0 }
  f.hooks.limits = () => settings
  await f.tasks.applyDuration([a.task])
  assert.equal(f.saved.get(a.task).until, 0)
  assert.equal(f.saved.get(b.task).until, before + defaults.taskMinutes * minute)
  t.mock.timers.tick(3 * 60 * minute)
  await setImmediate()
  assert.equal(f.get(b), undefined)
  assert.equal((await f.read(a)).ok, true)
  settings.taskMinutes = 60
  await f.tasks.applyDuration([a.task, b.task])
  assert.equal(f.tasks.busy, false)
  assert.equal(
    f.calls.some((c) => c[0] === 'close'),
    false,
  )
})

test('expiry cannot be disabled by request, stale sessions, or a late preferences change', async (t) => {
  const f = setup(t)
  f.hooks.limits = () => ({ ...defaults, taskMinutes: 1 })
  const start = await f.cmd(a, 'start', {
    url: 'https://example.test',
    summary: 'Test',
    interact: false,
    taskMinutes: 0,
    until: 0,
  })
  assert.ok(start.expiresAt > Date.now() && start.expiresAt <= Date.now() + minute)
  const old = f.get(a).task
  old.until = Date.now() - 1
  await f.get(a).setDuration(0)
  assert.equal(f.tasks.busy, false)
  const invalid = { ...old, until: 0, started: undefined }
  await f.tasks.recover([invalid])
  assert.equal(f.tasks.busy, false)
})

test('concurrency is dynamic, action budgets apply per grant to batches and individual writes', async (t) => {
  const f = setup(t)
  const options = { ...defaults, maxTasks: 1, maxActions: 1 }
  f.hooks.limits = () => options
  await f.start(a)
  assert.equal((await f.start(b)).code, 'busy')
  options.maxTasks = 2
  options.maxActions = 2
  await f.start(b)
  assert.equal(f.get(a).task.maxActions, 1)
  assert.equal(f.get(b).task.maxActions, 2)
  const ref = (await f.read(a)).page.controls[0].ref
  assert.equal((await f.fill(a, ref)).ok, true)
  const next = (await f.read(a)).page.controls[0].ref
  assert.equal((await f.cmd(a, 'fill', { ref: next, value: 'more', action: 'extra' })).code, 'limit')
  await setImmediate()
  assert.equal((await f.cmd(a, 'batch', { batch: 'run', steps: [['scroll', 'down']] })).code, 'limit')
})

test('wait uses the saved preference only when no seconds were supplied', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
  const f = setup(t, 'ask')
  f.hooks.limits = () => ({ ...defaults, waitSeconds: 2 })
  await f.start(a)
  assert.equal(f.get(a).task.maxActions, 1000)
  assert.equal((await f.cmd(a, 'wait', { seconds: 1001 })).code, 'request')
  for (const [args, ms] of [
    [{ useDefault: true, seconds: 600 }, 2000],
    [{ seconds: 1 }, 1000],
    [{ seconds: 1000 }, 1_000_000],
  ]) {
    let done = false
    const waiting = f.cmd(a, 'wait', args).then((r) => {
      done = true
      return r
    })
    await setImmediate()
    t.mock.timers.tick(ms - 1)
    await setImmediate()
    assert.equal(done, false)
    t.mock.timers.tick(1)
    assert.equal((await waiting).code, 'timeout')
  }
})

test('a scope pause permits only authenticated disposal of that task, never a human-owned page', async (t) => {
  const f = setup(t)
  await f.start(a)
  await f.start(b)
  const page = f.get(a).task.page
  const other = f.get(b).task.page
  await f.get(a).interrupt('scope')
  assert.equal((await f.cmd(a, 'status')).reason, 'scope')
  for (const [op, args] of [
    ['read', { offset: 0 }],
    ['receipt', { detail: 'links' }],
    ['receipt', { detail: 'media' }],
    ['click', { ref: 'a', action: 'one' }],
  ]) {
    assert.equal((await f.cmd(a, op, args)).code, 'manual')
  }
  assert.equal((await f.cmd({ ...a, grant: b.grant }, 'finish')).code, 'task')
  const closed = []
  f.pages.close = async (p, origin, guard, discard) => {
    guard()
    closed.push([p, origin, discard])
  }
  assert.equal((await f.cmd(a, 'finish')).kept, false)
  assert.deepEqual(closed, [[page, 'https://example.test', true]])
  assert.equal((await f.cmd(a, 'finish')).code, 'ended')
  assert.equal((await f.read(b)).page.text, 'tab ' + other.tab)
  await f.get(b).interrupt('scope')
  await f.intent(b, 'take')
  assert.equal((await f.cmd(b, 'finish')).code, 'manual')
  assert.equal(closed.length, 1)
})

test('a worker restart preserves scope cleanup without restoring page access or closing a handoff', async (t) => {
  const f = setup(t)
  await f.start(a)
  await f.start(b)
  await f.get(a).interrupt('scope')
  await f.intent(b, 'take')
  const after = setup(t)
  await after.tasks.recover([...f.saved.values()])
  for (const [op, args] of [
    ['read', { offset: 0 }],
    ['batch', { batch: 'snapshot', steps: [['read']] }],
  ]) {
    const denied = await after.cmd(a, op, args)
    assert.equal(denied.state, 'paused')
    assert.equal(denied.reason, 'scope')
    assert.equal(denied.code, 'manual')
  }
  assert.equal((await after.cmd(b, 'finish')).code, 'manual')
  assert.equal((await after.cmd(a, 'finish')).kept, false)
  assert.deepEqual(after.calls, [['close', f.get(a).task.page.tab]])
  assert.equal(after.get(b).task.phase, 'human')
})

const cardStatus = (f, owner = a) => f.cmd(owner, 'status', { card: true })
test('card status is opt-in and cannot leak page or input data even when history is disabled', async (t) => {
  const f = setup(t)
  await f.start(a)
  assert.equal((await f.cmd(a, 'status')).card, undefined)
  assert.equal((await cardStatus(f)).card.count, 1)
  const ctl = (await f.read(a)).page.controls[0]
  assert.equal((await f.fill(a, ctl.ref)).ok, true)
  const before = f.calls.length
  const c = await cardStatus(f)
  assert.equal(c.card.latest, 'fill')
  assert.equal(c.card.count, 3)
  assert.deepEqual(c.card.recent, [
    [1, 'open'],
    [2, 'read'],
    [3, 'fill'],
  ])
  assert.equal(c.card.handoff, undefined)
  assert.doesNotMatch(
    JSON.stringify(c.card),
    /example|Find results|Search|field-|Sample|chrome-extension|grant|frame|proof|https?:/,
  )
  assert.equal(f.calls.length, before)
  assert.equal((await f.cmd(a, 'cardTake', { round: c.round, handoff: random(16) })).code, 'stale')
  assert.equal((await f.cmd(a, 'handoff', { reason: 'other', seconds: 2, card: {} })).code, 'request')
  assert.equal(f.get(a).task.phase, 'running')
})

test('a task records its last five action runs in memory, including repeated reads between polls', async (t) => {
  const f = setup(t)
  await Promise.all([f.start(a), f.start(b)])
  for (let i = 0; i < 3; i++) {
    await f.read(a)
    const field = (await f.read(a)).page.controls[0]
    assert.equal(
      (await f.cmd(a, 'fill', { ref: field.ref, value: 'sample', action: 'entry-' + i })).ok,
      true,
    )
  }
  const before = (await cardStatus(f)).card
  assert.equal(before.count, 10)
  assert.deepEqual(before.recent, [
    [4, 'fill'],
    [5, 'read'],
    [7, 'fill'],
    [8, 'read'],
    [10, 'fill'],
  ])
  await f.read(a)
  assert.equal(before.recent.length, 5)
  assert.equal(before.recent[0][0], 4)
  assert.deepEqual((await cardStatus(f, b)).card.recent, [[1, 'open']])
  assert.ok(!JSON.stringify([...f.saved.values()]).includes('recent'))
  assert.equal((await f.cmd(a, 'status')).card, undefined)
})

test('a card can reveal only its own running page once without changing ownership or references', async (t) => {
  const f = setup(t)
  await Promise.all([f.start(a), f.start(b)])
  const ref = (await f.read(a)).page.controls[0].ref
  const { round, card } = await cardStatus(f)
  const proof = { round, preview: card.preview }
  assert.match(proof.preview, /^[a-f0-9]{32}$/)
  assert.equal((await cardStatus(f)).card.preview, proof.preview)
  assert.ok(!JSON.stringify(await f.cmd(a, 'status')).includes(proof.preview))
  assert.ok(!JSON.stringify(f.saved.get(a.task)).includes(proof.preview))
  const watch = (owner, args = proof) => f.cmd(owner, 'cardWatch', args)
  assert.equal((await watch({ ...a, grant: b.grant })).code, 'task')
  assert.equal((await watch(b)).code, 'stale')
  for (const bad of [
    {},
    { ...proof, round: round + 1 },
    { ...proof, preview: random(16) },
    { ...proof, tab: 123 },
    { round, handoff: proof.preview },
  ])
    assert.equal((await watch(a, bad)).code, 'stale')
  assert.equal((await f.cmd(a, 'cardTake', { round, handoff: proof.preview })).code, 'stale')
  const before = f.tasks.status()
  const results = await Promise.all([watch(a), watch(a)])
  assert.equal(results.filter((r) => r.ok).length, 1)
  assert.deepEqual(
    f.calls.filter(([op]) => op === 'watch'),
    [['watch', f.get(a).task.page.tab]],
  )
  assert.deepEqual(f.tasks.status(), before)
  assert.notEqual((await cardStatus(f)).card.preview, proof.preview)
  assert.equal((await watch(a)).code, 'stale')
  assert.ok((await f.fill(a, ref)).ok)
})

test('preview is unavailable before approval, after expiry and when a page or owner changes', async (t) => {
  const f = setup(t, 'ask')
  await f.start(a)
  assert.equal((await cardStatus(f)).card.preview, undefined)
  await f.intent(a, 'approve')
  const { round, card } = await cardStatus(f)
  const watch = (preview) => f.cmd(a, 'cardWatch', { round, preview })
  const task = f.get(a).task
  task.page = { ...task.page, tab: 123 }
  assert.equal((await watch(card.preview)).code, 'stale')
  const fresh = (await cardStatus(f)).card.preview
  assert.notEqual(fresh, card.preview)
  const focus = f.pages.watch
  f.pages.watch = async (...args) => {
    await setImmediate()
    return focus(...args)
  }
  const pending = watch(fresh)
  await f.tasks.interrupt('permission')
  assert.equal((await pending).code, 'stale')
  assert.equal((await cardStatus(f)).card.preview, undefined)
  await f.start(b)
  await f.intent(b, 'approve')
  const valid = await cardStatus(f, b)
  f.get(b).task.until = Date.now() - 1
  assert.equal(
    (await f.cmd(b, 'cardWatch', { round: valid.round, preview: valid.card.preview })).code,
    'stale',
  )
  assert.ok(!f.calls.some(([op]) => op === 'watch'))
})

test('a preview during verification leaves the check running', async (t) => {
  const f = setup(t)
  await f.start(a)
  const { view } = (await f.read(a)).page
  await f.cmd(a, 'open', { view, action: 'open1', url: 'https://example.test/next' })
  const perform = f.pages.execute
  const ready = Promise.withResolvers()
  f.pages.execute = async (...args) => {
    const result = await perform(...args)
    await ready.promise
    result.page.text = 'Arrived'
    return result
  }
  const pending = f.cmd(a, 'expect', { text: 'Arrived', seconds: 3 })
  await setImmediate()
  const { state, round, card } = await cardStatus(f)
  assert.equal(state, 'verify')
  assert.ok((await f.cmd(a, 'cardWatch', { round, preview: card.preview })).ok)
  assert.equal((await cardStatus(f)).state, 'verify')
  ready.resolve()
  assert.equal((await pending).code, 'ready')
  assert.equal(f.get(a).task.phase, 'running')
})

test('only a current wait accepts one button click for its own task, with return in Chrome', async (t) => {
  const f = setup(t)
  await Promise.all([f.start(a), f.start(b)])
  const pending = f.cmd(a, 'handoff', { reason: 'login', seconds: 3 })
  await setImmediate()
  const status = await cardStatus(f)
  const proof = { round: status.round, handoff: status.card.handoff }
  assert.equal(status.state, 'manual')
  assert.equal(status.card.preview, undefined)
  assert.equal(
    (await f.cmd(a, 'cardWatch', { round: proof.round, preview: proof.handoff })).code,
    'stale',
  )
  assert.match(proof.handoff, /^[a-f0-9]{32}$/)
  assert.ok(!JSON.stringify(await f.cmd(a, 'status')).includes(proof.handoff))
  assert.ok(!JSON.stringify(f.saved.get(a.task)).includes(proof.handoff))
  assert.ok(!(await f.cmd({ ...a, grant: b.grant }, 'cardTake', proof)).ok)
  assert.ok(!(await f.cmd(b, 'cardTake', proof)).ok)
  for (const p of [
    {},
    { ...proof, round: proof.round - 1 },
    { ...proof, handoff: random(16) },
    { ...proof, op: 'give' },
  ]) {
    assert.equal((await f.cmd(a, 'cardTake', p)).ok, false)
  }
  assert.equal(
    f.calls.some(([k]) => k === 'show'),
    false,
  )
  const results = await Promise.all([f.cmd(a, 'cardTake', proof), f.cmd(a, 'cardTake', proof)])
  assert.equal(results.filter((r) => r.ok).length, 1)
  assert.deepEqual(
    f.calls.filter(([k]) => k === 'show'),
    [['show', f.get(a).task.page.tab]],
  )
  assert.equal((await cardStatus(f)).state, 'human')
  assert.deepEqual(JSON.parse(JSON.stringify((await cardStatus(f)).card)), {})
  assert.equal((await f.read(a)).ok, false)
  assert.equal((await f.read(b)).ok, true)
  await f.intent(a, 'give')
  const { ticket } = await pending
  assert.ok(ticket)
  assert.equal((await f.cmd(a, 'ack', { ticket })).state, 'running')
  assert.equal((await f.cmd(a, 'cardTake', proof)).ok, false)
})

test('cancelled, expired, replaced and non-actionable handoffs do not offer control', async (t) => {
  const f = setup(t, 'ask')
  await f.start(a)
  assert.equal((await cardStatus(f)).card.handoff, undefined)
  await f.intent(a, 'approve')
  const req = request(a, 'handoff', { reason: 'confirm', seconds: 3 })
  const pending = f.tasks.dispatch(req)
  await setImmediate()
  const { round, card } = await cardStatus(f)
  assert.ok(card.handoff)
  const cancelling = f.tasks.cancel(req.id)
  // Both requests see the same wait when they are sent. The queued cancellation wins.
  const tooLate = f.cmd(a, 'cardTake', { round, handoff: card.handoff })
  await cancelling
  assert.equal((await tooLate).code, 'stale')
  assert.equal((await pending).code, 'disconnected')
  assert.equal((await cardStatus(f)).state, 'manual')
  assert.equal((await cardStatus(f)).card.handoff, undefined)
  const next = f.cmd(a, 'wait', { seconds: 3 })
  await setImmediate()
  assert.notEqual((await cardStatus(f)).card.handoff, card.handoff)
  assert.equal((await f.cmd(a, 'cardTake', { round, handoff: card.handoff })).code, 'stale')
  await f.tasks.interrupt('scope')
  await next
  const scoped = f.cmd(a, 'wait', { seconds: 3 })
  await setImmediate()
  assert.equal((await cardStatus(f)).card.handoff, undefined)
  await f.cmd(a, 'stop')
  await scoped
  assert.equal(
    f.calls.some(([k]) => k === 'show'),
    false,
  )
})

test('concurrent finish requests share one close, never forge a receipt for a stopped or different task', async (t) => {
  const f = setup(t)
  await f.start(a)
  await f.start(b)
  const tab = f.get(a).task.page.tab
  const pending = Promise.withResolvers()
  f.pages.close = async (page, _origin, guard) => {
    await pending.promise
    guard()
    f.calls.push(['remove', page.tab])
  }
  const first = f.cmd(a, 'finish')
  const again = f.cmd(a, 'finish')
  const wrong = f.cmd({ ...a, grant: b.grant }, 'finish')
  pending.resolve()
  const results = await Promise.all([first, again, wrong])
  assert.deepEqual(
    results.map((r) => r.ok),
    [true, true, false],
  )
  assert.equal(results[2].code, 'task')
  assert.deepEqual(
    f.calls.filter(([op]) => op === 'remove'),
    [['remove', tab]],
  )
  assert.equal((await f.cmd(undefined, 'status', { finished: a.task })).alreadyFinished, true)
  assert.equal((await f.cmd(undefined, 'status', { finished: b.task })).ok, false)
  assert.equal((await f.cmd(b, 'stop')).kept, true)
  assert.equal((await f.cmd(undefined, 'status', { finished: b.task })).ok, false)
  assert.equal((await f.cmd(b, 'finish')).ok, false)
  assert.equal(f.tasks.status().taskCount, 0)
  assert.equal(f.saved.size, 0)
})

test('finish preserves uncertain submissions, active upload transfers and human-owned pages', async (t) => {
  const f = setup(t)
  await f.start(a)
  await f.start(b)
  const task = f.get(a).task
  task.pendingSubmission = true
  const result = await f.cmd(a, 'finish')
  assert.equal(result.ok, false)
  assert.equal(result.submission, 'unknown')
  assert.equal(result.kept, true)
  delete task.pendingSubmission
  await f.intent(b, 'take')
  assert.equal((await f.cmd(b, 'finish')).code, 'manual')
  f.pages.execute = async (_page, input) => ({
    ok: true,
    documentId: 'upload1',
    page: {
      text: 'Upload',
      view: input.view,
      controls: [{ role: 'file', label: 'Image', ref: 'image' }],
      aspect: 1,
    },
  })
  await f.read(a)
  const uploading = await f.cmd(a, 'upload', {
    ref: 'image',
    action: 'photo',
    chunk: {
      sequence: 0,
      last: false,
      data: '',
      file: { size: 100, modified: null, name: 'photo.jpg' },
    },
  })
  assert.equal(uploading.ok, true)
  assert.equal((await f.cmd(a, 'finish')).ok, false)
  assert.equal((await f.cmd(a, 'finish', { closeUnconfirmed: true })).code, 'busy')
  assert.equal((await f.cmd(b, 'finish', { closeUnconfirmed: true })).code, 'manual')
  assert.equal(f.get(a).task.phase, 'running')
  assert.equal(f.get(b).task.phase, 'human')
  assert.equal(
    f.calls.some(([op]) => op === 'close'),
    false,
  )
})

test('explicit close preserves uncertainty, the other task and the exact restart receipt', async (t) => {
  const f = setup(t)
  let receipts = []
  f.hooks.saveFinished = async (saved) => {
    receipts = structuredClone(saved)
  }
  await f.start(a)
  await f.start(b)
  const current = f.get(a).task
  current.pendingSubmission = true
  const options = { closeUnconfirmed: true }
  assert.equal((await f.cmd(a, 'finish', { closeUnconfirmed: 1 })).code, 'request')
  assert.equal((await f.cmd(a, 'finish', { ...options, url: 'other' })).code, 'request')
  assert.equal((await f.cmd({ ...a, grant: b.grant }, 'finish', options)).code, 'task')
  assert.equal((await f.cmd(a, 'finish')).kept, true)
  assert.equal(
    f.calls.some(([op]) => op === 'close'),
    false,
  )
  const closed = await f.cmd(a, 'finish', options)
  assert.deepEqual(closed, { ok: true, kept: false, unresolved: 'submission' })
  assert.deepEqual(receipts, [{ id: a.task, unresolved: 'submission' }])
  assert.equal(f.get(b).task.phase, 'running')
  const restarted = new Tasks(f.pages, f.hooks, '0.0.1')
  t.after(() => restarted.interrupt('expired'))
  await restarted.recover([], [...receipts, a.task, { id: b.task, unresolved: 'published' }])
  const again = await restarted.dispatch(request(undefined, 'status', { finished: a.task }))
  assert.deepEqual(again, {
    ok: true,
    task: a.task,
    kept: false,
    alreadyFinished: true,
    unresolved: 'submission',
  })
  assert.equal((await restarted.dispatch(request(b, 'finish'))).ok, false)
  assert.equal(f.calls.filter(([op]) => op === 'close').length, 1)
  f.get(b).task.pendingUpload = true
  assert.deepEqual(await f.cmd(b, 'finish', options), { ok: true, kept: false, unresolved: 'upload' })
})

test('a worker restart restores only confirmed closure IDs from this browser session', async (t) => {
  const f = setup(t)
  let receipts = []
  f.hooks.saveFinished = async (ids) => {
    receipts = structuredClone(ids)
  }
  await f.start(a)
  await f.start(b)
  assert.equal((await f.cmd(a, 'finish')).kept, false)
  assert.deepEqual(receipts, [a.task])
  const restarted = new Tasks(f.pages, f.hooks, '0.0.1')
  t.after(() => restarted.interrupt('expired'))
  await restarted.recover([...f.saved.values()], [...receipts, b.task, null, {}, 'invalid'])
  const check = (id) => restarted.dispatch(request(undefined, 'status', { finished: id }))
  assert.equal((await check(a.task)).alreadyFinished, true)
  assert.equal((await check(b.task)).ok, false)
  assert.equal((await check('invalid')).ok, false)
  assert.equal((await restarted.dispatch(request(a, 'finish'))).alreadyFinished, true)
  assert.equal(restarted.list.length, 1)
  assert.equal(f.calls.filter(([op]) => op === 'close').length, 1)
})

test('the final frame of a multi-part upload stores its actual failure and protection state', async (t) => {
  for (const code of ['upload_failed', 'unknown']) {
    const f = setup(t)
    await f.start(a)
    f.pages.execute = async (_page, input) =>
      input.mode === 'upload' && input.upload.last
        ? { ok: false, code, documentId: 'up' }
        : {
            ok: true,
            documentId: 'up',
            page: {
              text: 'Upload',
              view: input.view,
              controls: [{ role: 'file', label: 'Image', ref: 'image' }],
              aspect: 1,
            },
          }
    await f.read(a)
    const send = (chunk) => f.cmd(a, 'upload', { ref: 'image', action: 'photo', chunk })
    const first = await send({
      sequence: 0,
      last: false,
      data: 'YQ==',
      file: { size: 2, modified: null, name: 'file.png' },
    })
    assert.equal(first.outcome, 'transferring')
    const last = await send({ sequence: 1, last: true, data: 'Yg==' })
    assert.equal(last.code, code)
    const persisted = f.saved.get(a.task)
    assert.equal(persisted.lastOperation.phase, code === 'unknown' ? 'unknown' : 'failed')
    assert.equal(Boolean(persisted.pendingUpload), code === 'unknown')
    const closed = await f.cmd(a, 'finish')
    assert.equal(closed.ok, code !== 'unknown')
    assert.equal(closed.kept, code === 'unknown')
  }
})
