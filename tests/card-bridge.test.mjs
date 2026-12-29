import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildCard } from '../scripts/macos.mjs'
import { interval, progressCards, refresh } from '../scripts/tabnip-card/progress.mjs'

const task = '1'.repeat(12),
  profile = '2'.repeat(12)
const secret = '3'.repeat(32)
const base = {
  ok: true,
  task,
  state: 'running',
  round: 2,
  card: { count: 3, latest: 'read', activity: 'find' },
}
const mock = (info = base) => {
  const calls = []
  const fixture = {
    info: structuredClone(info),
    calls,
    call: progressCards(async (args, body) => {
      calls.push([args, body])
      if (args[0] === 'profiles') return { ok: true, profiles: [profile] }
      if (args[2] === 'card-take') return fixture.take?.(body)
      return fixture.info
    }),
  }
  return fixture
}
const bound = ({ session, round }) => ({ session, round })
const accept = ({ session, round, button }) => ({ session, round, button })
const tasks = [
  ['tools/list', {}],
  ['resources/list', {}],
  ['resources/read', { uri: 'ui://tabnip/progress-v3.html' }],
]
const rpc = (calls, server = 'scripts/tabnip-card/mcp.mjs') =>
  execFileSync(process.execPath, [server], {
    input:
      calls
        .map(([method, params], id) => JSON.stringify({ id, jsonrpc: '2.0', method, params }))
        .join('\n') + '\n',
    encoding: 'utf8',
    timeout: 5000,
  })
    .trim()
    .split('\n')
    .map(JSON.parse)
test('the MCP client discovers the default card binding at initialization', () => {
  const [init, list] = rpc([
    ['initialize', { protocolVersion: '2025-06-18' }],
    ['tools/list', {}],
  ])
  assert.equal(init.result.protocolVersion, '2025-06-18')
  const [show] = list.result.tools
  assert.ok(init.result.instructions.includes(show.name))
  assert.ok(show.description.includes('progressCard.arguments'))
  assert.equal(show.annotations.readOnlyHint, true)
})

test('only progress is model visible, with no browser command or network access', () => {
  const [list, resources, resource, ...errors] = rpc([
    ...tasks,
    ...['tabnip_card_input', 'tabnip_card_show', 'tabnip_card_request', 'tabnip_card_state'].map(
      (name) => ['tools/call', { name, arguments: { url: 'https://wrong.invalid/' } }],
    ),
  ])
  assert.equal(list.result.tools.length, 3)
  const [show, read, take] = list.result.tools
  assert.deepEqual(
    list.result.tools.filter((t) => t._meta.ui.visibility.includes('model')).map((t) => t.name),
    ['tabnip_card_show'],
  )
  assert.deepEqual(show.inputSchema.required, ['task'])
  assert.ok(
    show.annotations.readOnlyHint && read.annotations.readOnlyHint && !take.annotations.readOnlyHint,
  )
  assert.equal(resources.result.resources[0].uri, show._meta.ui.resourceUri)
  assert.equal(resource.result.contents[0].uri, show._meta.ui.resourceUri)
  assert.match(resource.result.contents[0].text, /tn-bookpaws/)
  assert.match(resource.result.contents[0].text, /prefers-reduced-motion/)
  assert.deepEqual(resource.result.contents[0]._meta.ui.csp, { connectDomains: [], resourceDomains: [] })
  assert.doesNotMatch(
    resource.result.contents[0].text,
    /tabnip_card_input|fetch\(|WebSocket|<canvas|<input|<img|window\.open|\.clipboard|\.getUserMedia|captureVisibleTab|127\.0\.0\.1/,
  )
  for (const err of errors) assert.equal(err.error.code, -32602)
})
test('an already running v2 server can render the packaged cat without an extension directory', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'tabnip-card-upgrade-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const card = join(root, 'card')
  await buildCard(card)
  const read = (name) => readFileSync(join(card, name), 'utf8')
  const legacy = read('direct.html').replace(
    '<!--bridge-->',
    () =>
      '<script>\nconst refresh = ' + JSON.stringify(refresh) + '\n' + read('bridge.js') + '\n</script>',
  )
  const request = [tasks[2]]
  const current = rpc(request, join(card, 'mcp.mjs'))[0].result.contents[0].text
  assert.equal(legacy, current)
  assert.equal(current, rpc(request)[0].result.contents[0].text)
  assert.doesNotMatch(current, /<!--mascot-->|<!--bridge-->/)
  const data = current.match(/<script type="application\/json" id="mascot-art">([^<]+)<\/script>/)
  const art = JSON.parse(data[1])
  assert.equal(art.face[0], 'svg')
  assert.ok(art.props.read && art.props.confirm && art.props.human)
  assert.match(current, /\.tn-cat\b/)
})

test('a restored v2 progress card can still load, other resource paths stay closed', () => {
  const uri = 'ui://tabnip/progress-v2.html'
  const [old, other] = rpc([
    ['resources/read', { uri }],
    ['resources/read', { uri: 'file:///bad' }],
  ])
  assert.equal(old.result.contents[0].uri, uri)
  assert.match(old.result.contents[0].text, /tn-cat/)
  assert.equal(other.error.code, -32602)
})
test('MCP refresh interval has one bounded source', () => {
  for (const n of ['500', '1500', '999']) assert.equal(interval(n), Number(n))
  for (const n of ['499', '1501', 'x', '', 'Infinity', '501.2']) assert.equal(interval(n), 1000)
})
test('only allowlisted activity and real batch progress are returned', async () => {
  const f = mock()
  f.info.card.progress = { step: 2, total: 5, op: 'fill', value: 'private' }
  Object.assign(f.info, { page: 'secret', title: 'private', origin: 'https://hidden.invalid/' })
  Object.assign(f.info.card, { text: 'secret', image: 'private', handoff: secret })
  const state = await f.call('show', { task })
  assert.deepEqual(
    f.calls.map(([a]) => a),
    [['profiles'], ['--profile', profile, 'status', task, '--card']],
  )
  assert.equal(state.activity, 'find')
  assert.equal(state.latest, 'read')
  assert.equal(state.count, 3)
  assert.deepEqual(state.progress, { step: 2, total: 5, op: 'fill' })
  assert.doesNotMatch(JSON.stringify(state), /private|secret|hidden|33333333333333333333333333333333/)
  Object.assign(f.info.card, {
    activity: 'private',
    latest: 'text',
    count: Infinity,
    progress: { step: 8, total: 5, op: 'click' },
  })
  const next = await f.call('state', bound(state))
  assert.deepEqual(Object.keys(next).sort(), ['intervalMs', 'phase', 'round', 'session'])
})
test('ordinary status, stale buttons, late handoff and duplicate clicks cannot take control', async () => {
  const f = mock()
  const running = await f.call('show', { task, profile })
  const fake = { ...bound(running), button: '4'.repeat(24) }
  await f.call('request', fake)
  f.info = { ...base, round: 3, state: 'manual', reason: 'login', card: { handoff: secret } }
  const manual = await f.call('state', bound(running))
  assert.equal(manual.reason, 'login')
  assert.match(manual.button, /^[0-9a-f]{24}$/)
  assert.equal(manual.latest, undefined)
  assert.ok(!JSON.stringify(manual).includes(secret))
  assert.equal((await f.call('show', { task, profile })).button, undefined)
  await f.call('request', { ...fake, round: 3 })
  await f.call('request', { ...accept(manual), round: 2 })
  const takes = () => f.calls.filter(([a]) => a[2] === 'card-take')
  assert.equal(takes().length, 0)
  f.take = () => {
    f.info = { ...base, state: 'human', round: 4 }
    return { ok: false, code: 'timeout' }
  }
  const human = await f.call('request', accept(manual))
  assert.equal(human.phase, 'human')
  assert.deepEqual(Object.keys(human).sort(), ['intervalMs', 'phase', 'round', 'session'])
  await f.call('request', accept(manual))
  assert.deepEqual(takes(), [[['--profile', profile, 'card-take', task], { round: 3, handoff: secret }]])
  f.info = { ...base, round: 6 }
  assert.equal((await f.call('state', bound(human))).phase, 'running')
  f.info = { ...base, state: 'manual', round: 7, card: { handoff: 'a'.repeat(32) } }
  await f.call('request', accept(manual))
  assert.equal(takes().length, 1)
  assert.ok(!f.calls.some(([args]) => args.includes('handoff') || args.includes('wait')))
})
test('a changed native wait invalidates the former button even at the same round', async () => {
  const f = mock({ ...base, round: 3, state: 'manual', card: { handoff: secret } })
  const first = await f.call('show', { task })
  const old = await f.call('state', bound(first))
  f.info.card.handoff = '4'.repeat(32)
  const next = await f.call('state', bound(old))
  assert.notEqual(old.button, next.button)
  await f.call('request', accept(old))
  assert.ok(f.calls.every(([args]) => !args.includes('card-take')))
})
test('temporary status failures reconnect only to the bound task, never to a second profile', async () => {
  const f = mock()
  const first = await f.call('show', { task })
  f.info = { ok: false, code: 'offline' }
  const lost = await f.call('state', bound(first))
  assert.equal(lost.phase, 'reconnecting')
  f.info = base
  assert.equal((await f.call('state', bound(lost))).phase, 'running')
  assert.equal(f.calls.filter(([a]) => a.includes('profiles')).length, 1)
  f.info = { ...base, task: profile }
  assert.equal((await f.call('state', bound(first))).phase, 'stale')
  f.info = base
  assert.equal((await f.call('state', bound(first))).phase, 'stale')
  const next = await f.call('show', { task })
  f.info = { ok: false, code: 'task' }
  assert.equal((await f.call('state', bound(next))).phase, 'ended')
  assert.equal((await f.call('show', { task })).phase, 'missing')
})
test('a remounted result refreshes the original handoff and keeps its final state after finish', async () => {
  const f = mock()
  const first = await f.call('show', { task })
  f.info = { ...base, state: 'manual', round: 3, card: { handoff: secret } }
  const waiting = await f.call('state', bound(first))
  assert.ok(waiting.button)
  f.info = { ...base, state: 'human', round: 4, card: {} }
  const scrolled = await f.call('state', bound(first))
  assert.equal(scrolled.phase, 'human')
  assert.equal(scrolled.button, undefined)
  f.info = { ok: false, code: 'ended' }
  assert.equal((await f.call('state', bound(first))).phase, 'ended')
  const before = f.calls.length
  f.info = base
  assert.equal((await f.call('state', bound(first))).phase, 'ended')
  assert.equal((await f.call('request', accept(waiting))).phase, 'ended')
  assert.equal(f.calls.length, before)
})
test('older extensions and invalid task or profile choices fail closed', async () => {
  const f = mock({ ...base, card: undefined })
  for (const arg of [null, {}, [], { task: 'not a task' }, { task, profile: 'X' }, { task, extra: 1 }])
    await assert.rejects(f.call('show', arg))
  assert.equal(f.calls.length, 0)
  assert.equal((await f.call('show', { task })).phase, 'upgrade')
  const multiple = progressCards(async () => ({ ok: true, profiles: [profile, task] }))
  assert.equal((await multiple('show', { task })).phase, 'profile')
  await assert.rejects(f.call('input', { session: task + profile, round: 4 }))
})
