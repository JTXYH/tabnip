import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { readFile, stat, writeFile, symlink, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { cardServer, paired, hex } from './native.mjs'

// Use a real CLI, host, card server and temporary home. Only Chrome is simulated.
function connect(t, e) {
  const child = spawn(process.execPath, [cardServer()], { cwd: e.dir, env: e.env })
  const lines = createInterface({ input: child.stdout })
  const exit = once(child, 'exit')
  t.after(async () => {
    child.stdin.end()
    await exit
  })
  let id = 0
  return async (params) => {
    const request = { jsonrpc: '2.0', id: ++id, method: 'tools/call', params }
    const reply = once(lines, 'line', { signal: AbortSignal.timeout(8000) })
    child.stdin.write(JSON.stringify(request) + '\n')
    const message = JSON.parse((await reply)[0])
    assert.equal(message.id, request.id)
    assert.equal(message.error, undefined)
    return message.result
  }
}

test('a successful start binds one card to its profile before approval and keeps it through reads', async (t) => {
  const e = await paired(t)
  const call = connect(t, e)
  const launch = e.cli(['start', 'https://example.org/', 'Private title'])
  const request = await e.receive()
  const task = request.task
  const forged = { name: 'other', arguments: { profile: hex(6), task: hex(6), secret: request.grant } }
  e.reply(request, { ok: true, state: 'approval', task, progressCard: forged })
  const initial = await launch
  assert.deepEqual(initial.progressCard, {
    name: 'tabnip_card_show',
    arguments: { task, profile: e.profile },
  })
  // A second profile comes online before first render. Never infer the latest task.
  const other = await e.start()
  assert.equal((await other.receive()).paired, false)
  other.confirm()
  assert.equal((await other.receive()).event, 'paired')
  const show = call(initial.progressCard)
  const query = await e.receive()
  assert.equal(query.op, 'status')
  assert.deepEqual(query.args, { card: true })
  assert.equal(query.task, task)
  e.reply(query, { ok: true, task, state: 'approval', round: 1, card: {} })
  const first = (await show)._meta.state
  assert.equal(first.phase, 'approval')
  assert.equal(first.button, undefined)
  const poll = call({
    name: 'tabnip_card_state',
    arguments: { session: first.session, round: first.round },
  })
  const check = await e.receive()
  assert.equal(check.task, task)
  assert.equal(check.op, 'status')
  e.reply(check, { ok: true, task, state: 'running', round: 2, card: { activity: 'read', count: 1 } })
  const running = (await poll)._meta.state
  assert.equal(running.phase, 'running')
  assert.equal(running.session, first.session)
  assert.equal(running.activity, 'read')
  const parallel = e.cli([
    '--profile',
    other.profile,
    'start',
    'https://example.org/',
    'Other task',
    '--interact',
  ])
  const next = await other.receive()
  other.reply(next, { ok: true, task: next.task, state: 'running' })
  assert.deepEqual((await parallel).progressCard, {
    name: 'tabnip_card_show',
    arguments: { task: next.task, profile: other.profile },
  })
})

test('failed, mismatched and non-start replies cannot trigger a card', async (t) => {
  const e = await paired(t)
  e.env.TABNIP_CARD_CHAT = hex(16)
  for (const result of [
    { ok: false, code: 'site_blocked' },
    { ok: true, task: hex(6), state: 'running' },
    { ok: true, state: 'ended' },
  ]) {
    const launch = e.cli(['start', 'https://example.org/', 'Check card'])
    const msg = await e.receive()
    e.reply(msg, { task: msg.task, ...result, progressCard: { name: 'other' } })
    assert.equal((await launch).progressCard, undefined)
  }
  const status = e.cli(['status'])
  const req = await e.receive()
  e.reply(req, { ok: true, state: 'idle', progressCard: { name: 'other' } })
  assert.equal((await status).progressCard, undefined)
})

test('concurrent starts in two profiles and another chat stay on their original cards', async (t) => {
  const e = await paired(t)
  const other = await e.start()
  assert.equal((await other.receive()).paired, false)
  other.confirm()
  assert.equal((await other.receive()).event, 'paired')
  const call = connect(t, e)
  const thread = '01234567-89ab-cdef-0123-456789abcdef'
  e.env.CODEX_THREAD_ID = thread
  async function start(peer) {
    const launched = e.cli(['--profile', peer.profile, 'start', 'https://example.org/', 'Private task'])
    const req = await peer.receive()
    assert.equal(req.op, 'start')
    assert.ok(!JSON.stringify(req).includes(thread))
    peer.reply(req, { ok: true, state: 'approval', task: req.task, progressCard: { group: hex(16) } })
    const { progressCard: card } = await launched
    assert.equal(card.arguments.task, req.task)
    assert.equal(card.arguments.profile, peer.profile)
    return { peer, card, task: req.task }
  }
  const tasks = (await Promise.all([start(e), start(other)])).sort((a, b) => a.card.index - b.card.index)
  const [a, b] = tasks
  const { group } = a.card.arguments
  assert.match(group, /^[a-f0-9]{32}$/)
  assert.equal(b.card.arguments.group, group)
  assert.deepEqual(
    tasks.map(({ card }) => [card.index, card.reuse]),
    [
      [1, undefined],
      [2, true],
    ],
  )
  e.env.CODEX_THREAD_ID = '01234567-89ab-cdef-0123-456789abcdee'
  const foreign = await start(e)
  assert.notEqual(foreign.card.arguments.group, group)
  assert.equal(foreign.card.index, 1)
  const show = (args) => call({ name: 'tabnip_card_show', arguments: args })
  const mismatch = await show({ ...foreign.card.arguments, group })
  assert.equal(mismatch._meta.state.phase, 'stale')
  async function answer({ peer, task }, state = 'running', round = 2, card = {}) {
    const req = await peer.receive()
    assert.equal(req.task, task)
    assert.equal(req.op, 'status')
    assert.deepEqual(req.args, { card: true })
    peer.reply(req, { ok: true, task, state, round, card })
  }
  const preview = hex(16)
  const opened = show(a.card.arguments)
  await answer(a, 'running', 2, { preview })
  await answer(b, 'approval', 1)
  const first = (await opened)._meta.state
  assert.equal(first.tasks[0].preview, undefined)
  assert.ok(!JSON.stringify(first).includes(preview))
  assert.deepEqual(
    first.tasks.map((v) => v.phase),
    ['running', 'approval'],
  )
  const poll = (button) =>
    call({
      name: button ? 'tabnip_card_request' : 'tabnip_card_state',
      arguments: { session: first.session, round: first.round, ...(button ? { button } : {}) },
    })
  const update = poll()
  const handoff = hex(16)
  await answer(a, 'running', 2, { count: 2, latest: 'read', preview })
  await answer(b, 'manual', 3, { handoff, text: 'private' })
  const current = (await update)._meta.state
  const privateValues = [a.task, b.task, e.profile, other.profile, group, thread, handoff, preview]
  for (const token of [...privateValues, 'private']) assert.ok(!JSON.stringify(current).includes(token))
  assert.equal(current.tasks[0].count, 2)
  assert.match(current.tasks[0].preview, /^[a-f0-9]{24}$/)
  assert.equal(current.tasks[0].button, undefined)
  assert.ok(current.tasks[1].button)
  assert.equal(current.tasks[1].preview, undefined)
  const showing = poll(current.tasks[0].preview)
  const watch = await a.peer.receive()
  assert.equal(watch.op, 'cardWatch')
  assert.equal(watch.task, a.task)
  assert.deepEqual(watch.args, { round: 2, preview })
  a.peer.reply(watch, { ok: true })
  await answer(a, 'running', 2, { preview: hex(16) })
  await answer(b, 'manual', 3, { handoff })
  const watched = (await showing)._meta.state
  assert.equal(watched.tasks[0].phase, 'running')
  assert.equal(watched.tasks[0].previewFailed, undefined)
  assert.notEqual(watched.tasks[0].preview, current.tasks[0].preview)
  assert.equal(watched.tasks[1].button, current.tasks[1].button)
  // Keep one profile connected but unresponsive. The other can still
  // surface and accept its own waiting handoff in the same refresh.
  const stalled = poll()
  const delayed = await a.peer.receive()
  assert.equal(delayed.task, a.task)
  await answer(b, 'manual', 3, { handoff })
  const partial = (await stalled)._meta.state
  assert.equal(partial.tasks[0].phase, 'reconnecting')
  assert.equal(partial.tasks[1].button, current.tasks[1].button)
  a.peer.reply(delayed, { ok: true, task: a.task, state: 'running', round: 2, card: {} })
  const click = poll(current.tasks[1].button)
  const take = await b.peer.receive()
  assert.equal(take.op, 'cardTake')
  assert.equal(take.task, b.task)
  assert.deepEqual(take.args, { round: 3, handoff })
  b.peer.reply(take, { ok: true })
  await answer(a)
  await answer(b, 'human', 4)
  assert.equal((await click)._meta.state.tasks[1].phase, 'human')
  const otherCard = show(foreign.card.arguments)
  await answer(foreign)
  const separate = (await otherCard)._meta.state
  assert.notEqual(separate.session, first.session)
  assert.equal(separate.tasks.length, 1)
  const stopped = e.cli(['--profile', a.peer.profile, 'stop', a.task])
  const stop = await a.peer.receive()
  assert.equal(stop.op, 'stop')
  a.peer.reply(stop, { ok: true, kept: true })
  assert.ok((await stopped).ok)
  const file = join(e.root, group + '.cards')
  const roster = await readFile(file, 'utf8')
  assert.equal((await stat(file)).mode & 0o777, 0o600)
  assert.ok(roster.includes(b.task))
  for (const value of [a.task, foreign.task, thread, handoff, preview, 'Private task', 'example.org'])
    assert.ok(!roster.includes(value))
  const resumed = poll(current.tasks[1].button)
  await answer(b, 'running', 6)
  const state = (await resumed)._meta.state
  assert.deepEqual(
    state.tasks.map((v) => v.phase),
    ['ended', 'running'],
  )
  assert.equal(state.tasks[1].button, undefined)
  // A fresh service can bind the remaining member, never a removed anchor.
  assert.equal((await show(a.card.arguments))._meta.state.phase, 'stale')
  const restored = connect(t, e)({ name: 'tabnip_card_show', arguments: b.card.arguments })
  await answer(b, 'running', 6)
  assert.deepEqual((await restored)._meta.state.tasks, state.tasks)
  // Simulate interruption between grant and roster cleanup.
  await unlink(join(e.root, b.peer.profile + '.' + b.task + '.task'))
  const retired = (await poll())._meta.state
  assert.ok(retired.tasks.every((t) => t.phase === 'ended'))
  assert.ok(!(await readFile(file, 'utf8')).includes(b.task))
})

test('group files never follow links, accept paths or delete unrelated content', async (t) => {
  const e = await paired(t)
  const fake = join(e.root, hex(16) + '.cards')
  const link = hex(16)
  await writeFile(fake, 'unrelated', { mode: 0o600 })
  await symlink(fake, join(e.root, link + '.cards'))
  for (const group of ['../unsafe', link]) {
    assert.equal((await e.cli(['card-list', group, '500'])).code, 'task')
  }
  e.env.TABNIP_CARD_CHAT = hex(16)
  const started = e.cli(['start', 'https://example.org/', 'Sample'])
  const req = await e.receive()
  e.reply(req, { ok: true, task: req.task, state: 'approval' })
  const card = (await started).progressCard
  const file = join(e.root, card.arguments.group + '.cards')
  assert.ok((await readFile(file, 'utf8')).includes(req.task))
  await e.stop()
  assert.ok((await e.cli(['forget', e.profile])).ok)
  assert.ok(!(await readFile(file, 'utf8')).includes(req.task))
  assert.ok((await e.cli(['uninstall'])).ok)
  await assert.rejects(stat(file), { code: 'ENOENT' })
  assert.equal(await readFile(fake, 'utf8'), 'unrelated')
  assert.equal(await readFile(join(e.root, link + '.cards'), 'utf8'), 'unrelated')
})
