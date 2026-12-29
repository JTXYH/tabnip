import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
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
