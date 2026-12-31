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
      if (args[2] === 'card-watch') return fixture.watch?.(body)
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
  ['resources/read', { uri: 'ui://tabnip/progress-v8.html' }],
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
  assert.deepEqual(resource.result.contents[0]._meta['openai/ui'], {
    availableDisplayModes: ['inline'],
    preferredDisplayMode: 'inline',
  })
  assert.doesNotMatch(resource.result.contents[0].text, /request-display-mode|requestDisplayMode/)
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

test('restored progress cards can still load, other resource paths stay closed', () => {
  const legacy = [2, 3, 4, 5, 6, 7].map((version) => `ui://tabnip/progress-v${version}.html`)
  const results = rpc([
    ...legacy.map((uri) => ['resources/read', { uri }]),
    ['resources/read', { uri: 'file:///bad' }],
  ])
  for (const [i, uri] of legacy.entries()) {
    const card = results[i].result.contents[0]
    assert.equal(card.uri, uri)
    assert.deepEqual(card._meta['openai/ui'].availableDisplayModes, ['inline'])
    assert.match(card.text, /tn-cat/)
  }
  assert.equal(results.at(-1).error.code, -32602)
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
test('recent activity only accepts bounded ordered action runs matching the latest counted step', async () => {
  const f = mock()
  const valid = [
    [1, 'open'],
    [2, 'read'],
  ]
  f.info.card.recent = valid
  const state = await f.call('show', { task })
  assert.deepEqual(state.recent, valid)
  assert.notEqual(state.recent, valid)
  for (const recent of [
    undefined,
    null,
    {},
    [],
    [null],
    [[0, 'read']],
    [[4, 'read']],
    [[1.5, 'read']],
    [[1, 'read', 'private']],
    [
      [1, 'private'],
      [2, 'read'],
    ],
    [[1, 'fill']],
    [
      [2, 'fill'],
      [1, 'read'],
    ],
    [
      [1, 'fill'],
      [1, 'read'],
    ],
    [
      [1, 'read'],
      [3, 'read'],
    ],
    [
      [1, 'read'],
      [2, 'click'],
      [3, 'fill'],
      [4, 'expect'],
      [5, 'click'],
      [6, 'read'],
    ],
  ]) {
    f.info.card.recent = recent
    f.info.card.count = recent?.length === 6 ? 6 : 3
    const next = await f.call('state', bound(state))
    assert.equal(next.recent, undefined)
    assert.doesNotMatch(JSON.stringify(next), /private/)
  }
})
test('only app refreshes issue a one-use preview for the bound task, round and native grant', async () => {
  const f = mock({ ...base, card: { preview: secret, handoff: secret } })
  const first = await f.call('show', { task, profile })
  assert.equal(first.preview, undefined)
  assert.ok(!JSON.stringify(first).includes(secret))
  const binding = bound(first)
  const refresh = () => f.call('state', binding)
  const click = (button, round = first.round) => f.call('request', { ...binding, button, round })
  const canWatch = await refresh()
  assert.match(canWatch.preview, /^[a-f0-9]{24}$/)
  assert.equal(canWatch.button, undefined)
  assert.ok(!JSON.stringify(canWatch).includes(secret))
  assert.equal((await refresh()).preview, canWatch.preview)
  await assert.rejects(f.call('request', { ...binding, button: canWatch.preview, preview: true }))
  await click(canWatch.preview, first.round - 1)
  f.watch = () => ({ ok: true, text: 'private' })
  const watched = await click(canWatch.preview)
  assert.equal(watched.phase, 'running')
  assert.equal(watched.previewFailed, undefined)
  assert.ok(!JSON.stringify(watched).includes('private'))
  assert.notEqual(watched.preview, canWatch.preview)
  await click(canWatch.preview)
  f.info.card.preview = '4'.repeat(32)
  f.info.state = 'verify'
  const next = await refresh()
  assert.match(next.preview, /^[a-f0-9]{24}$/)
  assert.notEqual(next.preview, watched.preview)
  await click(watched.preview)
  f.watch = () => ({ ok: false, code: 'window', text: 'private' })
  const failed = await click(next.preview)
  assert.equal(failed.previewFailed, true)
  assert.ok(!JSON.stringify(failed).includes('private'))
  assert.equal((await refresh()).previewFailed, undefined)
  // A status transition must retire the old action even if the raw proof matches.
  f.info.state = 'manual'
  f.info.card.handoff = f.info.card.preview
  const handoff = await refresh()
  assert.equal(handoff.preview, undefined)
  assert.notEqual(handoff.button, failed.preview)
  await click(failed.preview)
  assert.deepEqual(
    f.calls.filter(([args]) => args[2] !== 'status'),
    [
      [['--profile', profile, 'card-watch', task], { round: 2, preview: secret }],
      [['--profile', profile, 'card-watch', task], { round: 2, preview: '4'.repeat(32) }],
    ],
  )
})
test('a preview is unavailable without a valid proof or outside running and verify', async () => {
  const f = mock()
  const first = await f.call('show', { task, profile })
  const refresh = () => f.call('state', bound(first))
  for (const preview of [undefined, null, 7, 'A'.repeat(32), 'a'.repeat(31), 'a'.repeat(33)]) {
    f.info.card.preview = preview
    assert.equal((await refresh()).preview, undefined)
  }
  f.info.card.preview = secret
  for (const phase of ['approval', 'paused', 'manual', 'human', 'returned']) {
    f.info.state = phase
    const next = await refresh()
    assert.equal(next.preview, undefined)
    assert.equal(next.button, undefined)
  }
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

test('legacy cards distinguish unavailable profile checks from an empty profile list', async () => {
  for (const [info, phase] of [
    [{ ok: false, code: 'access_denied' }, 'error'],
    [{ ok: true }, 'error'],
    [{ ok: true, profiles: [] }, 'offline'],
  ]) {
    const show = progressCards(async (args) => {
      assert.deepEqual(args, ['profiles'])
      return info
    })
    assert.deepEqual(await show('show', { task }), { phase })
  }
})

test('a group polls once, preserves short tasks and binds each button to one wait', async () => {
  const group = 'a'.repeat(32)
  const other = '4'.repeat(12)
  const row = (index, task, grant) => [
    index,
    profile,
    task,
    { ok: true, task, round: 3, state: 'manual', card: { handoff: grant } },
  ]
  const list = { ok: true, total: 3, members: [row(1, task, secret), row(3, other, '5'.repeat(32))] }
  const calls = []
  const call = progressCards(async (args, body) => {
    calls.push([args, body])
    if (args[0] === 'card-list') return list
    return { ok: false, code: 'timeout' }
  })
  for (const args of [
    { task, group },
    { task, profile, group: 'all' },
    { task, profile, group, extra: 1 },
  ])
    await assert.rejects(call('show', args))
  assert.equal(calls.length, 0)
  const first = await call('show', { task, profile, group })
  assert.equal(first.tasks[0].button, undefined)
  assert.deepEqual(first.tasks[1], { index: 2, phase: 'ended' })
  const binding = bound(first)
  const next = await call('state', binding)
  assert.deepEqual(
    calls.map(([args]) => args),
    [
      ['card-list', group, String(first.intervalMs), profile, task],
      ['card-list', group, String(first.intervalMs)],
    ],
  )
  const [a, , b] = next.tasks
  assert.ok(a.button && b.button && a.button !== b.button)
  const request = ({ button }) => call('request', { ...binding, button })
  list.members[0] = row(1, task, '6'.repeat(32))
  const renewed = await call('state', binding)
  assert.notEqual(renewed.tasks[0].button, a.button)
  await request(a)
  await request(b)
  await request(b)
  assert.deepEqual(
    calls.filter(([args]) => args.includes('card-take')),
    [[['--profile', profile, 'card-take', other], { round: 3, handoff: '5'.repeat(32) }]],
  )
  list.members = []
  assert.ok((await call('state', binding)).tasks.every((v) => v.phase === 'ended'))
  list.total = 301
  list.members = [row(301, other, secret)]
  const added = await call('state', binding)
  assert.equal(added.total, 301)
  assert.equal(added.tasks.at(-1).index, 301)
  assert.equal(added.tasks.length, 256)
  list.members = [row(301, task, secret)]
  assert.equal((await call('state', binding)).phase, 'stale')
  assert.equal((await request(added.tasks.at(-1))).phase, 'stale')
})

test('group preview failures only affect the clicked running task in its original round', async () => {
  const group = 'a'.repeat(32)
  const other = '4'.repeat(12)
  const members = [task, other].map((id, i) => [
    i + 1,
    profile,
    id,
    { ...base, task: id, card: { preview: secret } },
  ])
  let watches = 0
  const call = progressCards(async (args, body) => {
    if (args[0] === 'card-list') return { ok: true, total: 2, members }
    assert.deepEqual(args, ['--profile', profile, 'card-watch', other])
    assert.deepEqual(body, { round: 2, preview: secret })
    if (++watches === 2) members[1][3].round++
    return { ok: false, code: 'stale' }
  })
  const binding = bound(await call('show', { task, profile, group }))
  const [a, b] = (await call('state', binding)).tasks
  const click = (button) => call('request', { ...binding, button })
  const failed = await click(b.preview)
  assert.deepEqual(failed.tasks[0], a)
  assert.equal(failed.tasks[1].previewFailed, true)
  await click(b.preview)
  const renewed = await click(failed.tasks[1].preview)
  assert.equal(watches, 2)
  assert.equal(renewed.tasks[1].round, 3)
  assert.equal(renewed.tasks[1].previewFailed, undefined)
})

test('a slow or disconnected member cannot donate a takeover to a sibling', async () => {
  const other = '6'.repeat(12),
    group = '7'.repeat(32)
  const calls = []
  const list = {
    ok: true,
    total: 2,
    members: [
      [1, profile, task, { ...base, state: 'manual', card: { handoff: secret } }],
      [2, profile, other, { ...base, task: other }],
    ],
  }
  const call = progressCards(async (args) => {
    calls.push(args)
    return list
  })
  const initial = await call('show', { task, profile, group })
  const binding = bound(initial)
  const state = await call('state', binding)
  const button = state.tasks[0].button
  list.members[0][3] = { ok: false, code: 'offline' }
  const lost = await call('state', binding)
  assert.deepEqual(
    lost.tasks.map((v) => v.phase),
    ['reconnecting', 'running'],
  )
  assert.equal(lost.tasks[0].button, undefined)
  await call('request', { ...binding, button })
  assert.ok(calls.every((a) => a[0] === 'card-list'))
  list.members[0][3] = base
  assert.equal((await call('state', binding)).tasks[0].phase, 'running')
})
