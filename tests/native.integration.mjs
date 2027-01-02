import test from 'node:test'
import assert from 'node:assert/strict'
import {
  readFile,
  writeFile,
  stat,
  readdir,
  symlink,
  chmod,
  readlink,
  rename,
  mkdir,
  lstat,
  utimes,
  unlink,
} from 'node:fs/promises'
import { join } from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import { createConnection, createServer } from 'node:net'
import { once } from 'node:events'
import { environment, paired, message, binary, extensionId, hex } from './native.mjs'

test('automatic fallback and both CLI locales', () => {
  for (const [lang, expected] of [
    ['zh', '用法'],
    ['en', 'Usage'],
  ]) {
    const output = execFileSync(binary, ['--help'], {
      env: { ...process.env, TABNIP_LANG: lang },
      encoding: 'utf8',
    })
    assert.ok(output.includes(expected))
    assert.ok(output.includes('[--name NAME]'))
    assert.ok(output.includes('switch-extension OLD_ID NEW_ID'))
    assert.ok(output.includes('click TASK REF ID [--cdp]'))
    assert.match(output, /\["click","[^"]+","cdp"\]/)
  }
})

test('only an explicit terminal read receives original output and a raw frame never reaches the CLI', async (t) => {
  const e = await paired(t)
  const start = e.cli(['start', 'https://example.test/', 'Inspect widget', '--interact'])
  const initial = await e.receive()
  e.reply(initial, { ok: true, task: initial.task, state: 'running' })
  const { task } = await start
  const ready = { ok: true, task, state: 'running', outcome: 'ready' }
  const frame = { source: 'rows', text: 'HELLO WORLD\npassword=synthetic\nDONE 42', truncated: false }
  const text = { source: 'rows', text: 'unsolicited', truncated: false }
  const ask = async (op, reply, ...args) => {
    const response = e.cli(['--brief', op, task, ...args])
    const sent = await e.receive()
    assert.equal(sent.op, op)
    e.reply(sent, { ...ready, ...reply })
    const result = await response
    assert.doesNotMatch(JSON.stringify(result), /unsolicited|terminalFrame|privateBits/)
    if (op !== 'terminal' || !result.ok) assert.doesNotMatch(JSON.stringify(result), /synthetic/)
    return result
  }
  const read = await ask('read', {
    page: { view: 'v', text: 'ready', controls: [] },
    terminalFrame: frame,
    terminal: text,
  })
  assert.equal(read.terminal, undefined)
  const value = await ask('terminal', { terminalFrame: frame }, 'r')
  assert.deepEqual(value.terminal, frame)
  for (const invalid of [
    { terminalFrame: { source: 'canvas', width: 2, height: 1, bits: 'privateBits', truncated: false } },
    { terminalFrame: frame, state: 'human' },
    { terminalFrame: frame, outcome: 'unknown' },
    { ok: false, code: 'stale', terminalFrame: frame, terminal: text },
  ]) {
    const rejected = await ask('terminal', invalid, 'r')
    assert.equal(rejected.ok, false)
    assert.equal(rejected.terminal, undefined)
  }
  const key = await ask('enter', { outcome: 'committed', code: 'committed' }, 'r', 'k')
  assert.equal(key.ok, false)
  assert.equal(key.outcome, 'unknown')
})

test('CDP cannot fall back to an ordinary click on legacy workers or run a batch prefix', async (t) => {
  const e = await paired(t, { cdpClick: false })
  const start = e.cli(['start', 'https://example.org/', 'Read menu', '--interact'])
  const first = await e.receive()
  e.reply(first, { ok: true, task: first.task, state: 'running' })
  const { task, inputHint } = await start
  assert.equal(inputHint, undefined)
  const forced = await e.cli(['click', task, 'ref', 'force', '--cdp'])
  assert.equal(forced.code, 'version')
  const batch = await e.cli(
    ['batch', task, 'menu'],
    '[["click","First"],["click","Menu","cdp"],["expect","Item"]]',
  )
  assert.equal(batch.code, 'version')
  const plain = e.cli(['click', task, 'ref', 'regular'])
  const action = await e.receive()
  assert.equal(action.op, 'click')
  assert.deepEqual(action.args, { ref: 'ref', action: 'regular' })
  e.reply(action, { ok: false, code: 'dispatched' })
  assert.equal((await plain).outcome, 'unknown')
})

test('only a successful interactive start advertises CDP, once, using the CLI hint', async (t) => {
  const e = await paired(t)
  for (const interact of [false, true]) {
    const start = e.cli([
      'start',
      'https://example.org/',
      'Check menu',
      ...(interact ? ['--interact'] : []),
    ])
    const first = await e.receive()
    e.reply(first, {
      ok: true,
      task: first.task,
      state: 'approval',
      cdpClick: true,
      inputHint: 'forged',
    })
    const result = await start
    assert.equal(result.cdpClick, undefined)
    if (interact) {
      assert.match(result.inputHint, /CDP.*auto.*--cdp.*hover.*click.*expect.*Never replay/)
      assert.doesNotMatch(result.inputHint, /\["(?:hover|click)"/)
    } else assert.equal(result.inputHint, undefined)
    const read = e.cli(['read', result.task])
    e.reply(await e.receive(), {
      ok: true,
      page: { text: 'Menu', controls: [] },
      cdpClick: true,
      inputHint: 'forged',
    })
    const next = await read
    assert.equal(next.ok, true)
    assert.equal(next.cdpClick, undefined)
    assert.equal(next.inputHint, undefined)
  }
  const failed = e.cli(['start', 'https://example.org/', 'Check menu', '--interact'])
  e.reply(await e.receive(), { ok: false, code: 'busy', cdpClick: true })
  const result = await failed
  assert.equal(result.cdpClick, undefined)
  assert.equal(result.inputHint, undefined)
})

test('explicit CDP and automatic fallback preserve input evidence and offer safe next steps', async (t) => {
  const e = await paired(t)
  const start = e.cli(['start', 'https://example.org/', 'Read menu', '--interact'])
  const first = await e.receive()
  e.reply(first, { ok: true, task: first.task, state: 'running', cdpClick: true })
  const { task, inputHint } = await start
  assert.match(inputHint, /CDP.*auto/)
  const forced = e.cli(['click', task, 'ref', 'force', '--cdp'])
  const action = await e.receive()
  assert.equal(action.op, 'cdpClick')
  assert.deepEqual(action.args, { ref: 'ref', action: 'force', inputMode: 'cdp' })
  e.reply(action, { ok: false, code: 'dispatched', inputMode: 'cdp' })
  const sent = await forced
  assert.equal(sent.inputMode, 'cdp')
  assert.equal(sent.outcome, 'unknown')
  assert.doesNotMatch(sent.message, /--cdp/)
  const plan = JSON.stringify([
    ['click', 'Menu', 'cdp'],
    ['expect', 'Item'],
  ])
  const batch = e.cli(['batch', task, 'manual'], plan)
  const request = await e.receive()
  assert.deepEqual(request.args.steps, JSON.parse(plan))
  e.reply(request, {
    ok: true,
    done: 2,
    code: 'ready',
    outcome: 'ready',
    steps: [
      { op: 'click', phase: 'dispatched', inputMode: 'cdp' },
      { op: 'expect', phase: 'ready' },
    ],
  })
  assert.ok((await batch).ok)
  for (const lang of ['zh', 'en']) {
    e.env.TABNIP_LANG = lang
    const blocked = e.cli(['--profile', e.profile, 'click', task, 'ref', lang, '--cdp'])
    e.reply(await e.receive(), { ok: false, code: 'blocked' })
    const failed = await blocked
    assert.match(failed.message, /CDP/)
    assert.doesNotMatch(failed.message, /--cdp/)
    for (const pointerPhase of [undefined, 'move', 'press', 'release']) {
      const unknown = e.cli(['batch', task, lang + (pointerPhase ?? 'legacy')], plan)
      e.reply(await e.receive(), {
        ok: false,
        code: 'unknown',
        state: 'running',
        outcome: 'unknown',
        at: 1,
        done: 0,
        steps: [{ op: 'click', phase: 'unknown', inputMode: 'cdp', pointerPhase }],
      })
      const result = await unknown
      assert.equal(result.code, 'unknown')
      assert.match(result.message, /CDP/)
      assert.doesNotMatch(result.message, /连接中断|connection lost/i)
      assert.equal(/尚未发送按下|before the button press/.test(result.message), pointerPhase === 'move')
    }
    for (const inputMode of ['dom', 'cdp']) {
      const timed = e.cli(['batch', task, lang + inputMode], '[["click","Menu"],["expect","Item",1]]')
      const click = { op: 'click', phase: 'dispatched', inputMode }
      if (inputMode === 'cdp') click.fallback = true
      e.reply(await e.receive(), {
        ok: false,
        code: 'timeout',
        state: 'running',
        unmatched: 'Item',
        at: 2,
        done: 1,
        steps: [click, { op: 'expect', phase: 'timeout' }],
      })
      const result = await timed
      assert.deepEqual(result.steps[0], click)
      assert.match(result.message, /勿重复提交|Do not submit again/)
      if (inputMode === 'dom') assert.match(result.message, /expect TASK --resume/)
      assert.doesNotMatch(result.message, /--cdp/)
    }
  }
})

test('settings receives current-host resource samples only after pairing', async (t) => {
  const e = await environment()
  t.after(e.close)
  assert.ok((await e.cli(['install', extensionId])).ok)
  const host = await e.start()
  assert.equal((await host.receive()).metrics, true)
  host.send({ op: 'metrics', v: 1 })
  host.confirm()
  assert.equal((await host.receive()).event, 'paired')
  const sample = () => {
    host.send({ op: 'metrics', v: 1 })
    return host.receive()
  }
  const a = await sample()
  const b = await sample()
  assert.equal(a.event, 'metrics')
  assert.ok(b.elapsedMs >= a.elapsedMs && b.cpuUs >= a.cpuUs)
  if (process.platform === 'darwin') assert.ok(b.rss > 0 && b.cpuUs > 0)
  assert.deepEqual(Object.keys(b).sort(), ['clients', 'cpuUs', 'elapsedMs', 'event', 'rss', 'v'])
  assert.equal((await e.cli(['metrics'])).ok, false)
  await host.stop()
})

// Metrics is processed on the same input stream as settings, so it provides
// a barrier before a new CLI connects on the independent Unix socket.
async function updateClients(host, maxClients) {
  host.send({ v: 1, op: 'limits', maxClients })
  host.send({ v: 1, op: 'metrics' })
  const sample = await host.receive()
  assert.equal(sample.event, 'metrics')
  return sample.clients
}

// The length prefix and JSON payload can arrive in separate socket reads.
async function socketReply(socket) {
  const chunks = []
  for await (const chunk of socket) chunks.push(chunk)
  const data = Buffer.concat(chunks)
  assert.equal(data.readUInt32LE(), data.length - 4)
  return JSON.parse(data.subarray(4))
}

test('only paired extension updates can change the client limit from hello', async (t) => {
  const env = await environment({ maxClients: 1 })
  t.after(env.close)
  assert.ok((await env.cli(['install', extensionId])).ok)
  const host = await env.start()
  const ready = await host.receive()
  assert.equal(ready.clientLimits, true)
  assert.equal(ready.paired, false)
  host.send({ v: 1, op: 'limits', maxClients: 0 })
  host.confirm()
  assert.equal((await host.receive()).event, 'paired')

  const socket = createConnection(join(env.root, host.profile + '.sock'))
  await once(socket, 'connect')
  socket.write(message({ v: 1, op: 'limits', auth: host.proof, maxClients: 0 }))
  assert.equal((await socketReply(socket)).code, 'request')

  const args = ['start', 'https://example.org/', 'Test capacity']
  const first = env.cli(args)
  const req = await host.receive()
  assert.equal(req.op, 'start')
  assert.equal((await env.cli(args)).code, 'client_limit')
  for (const value of [-1, 1.5, '0', null, Number.MAX_SAFE_INTEGER + 1]) {
    await updateClients(host, value)
    assert.equal((await env.cli(args)).code, 'client_limit')
  }
  const grants = (await readdir(env.root)).filter((name) => name.endsWith('.task'))
  assert.deepEqual(grants, [host.profile + '.' + req.task + '.task'])
  host.reply(req, { ok: true, task: req.task, state: 'running' })
  assert.equal((await first).task, req.task)
})

async function fillWaits(e, count) {
  const tasks = []
  for (let i = 0; i < count; i++) {
    const start = e.cli(['start', 'https://example.org/', 'Wait for user'])
    const req = await e.receive()
    e.reply(req, { ok: true, task: req.task, state: 'approval' })
    tasks.push((await start).task)
  }
  const waiting = Promise.all(tasks.map((id) => e.cli(['wait', id])))
  const requests = await Promise.all(tasks.map(() => e.receive()))
  assert.ok(requests.every((req) => req.op === 'wait'))
  assert.deepEqual(new Set(requests.map((req) => req.task)), new Set(tasks))
  return { tasks, requests, waiting }
}

test('unlimited work still leaves control capacity under a tight OS file limit', async (t) => {
  const e = await paired(t, { maxClients: 0, lowFiles: true })
  const { tasks, requests, waiting } = await fillWaits(e, 6)
  assert.equal((await e.cli(['read', tasks[0]])).code, 'client_limit')
  const queries = [e.cli(['doctor']), e.cli(['status']), e.cli(['status', tasks[1]])]
  const pending = await Promise.all(queries.map(() => e.receive()))
  assert.ok(pending.every((req) => req.op === 'status'))
  const stop = e.cli(['stop', tasks[0]])
  const stopping = await e.receive()
  assert.equal(stopping.op, 'stop')
  e.reply(stopping, { ok: true, code: 'stopped', kept: false })
  assert.ok((await stop).ok)
  for (const req of pending) e.reply(req, { ok: true, state: 'approval' })
  assert.ok((await Promise.all(queries)).every((result) => result.ok))
  for (const req of requests) e.reply(req, { ok: false, code: 'ended' })
  assert.ok((await waiting).every((result) => result.code === 'ended'))
})

test('over twelve CLIs can wait and controls still work after lowering the limit', async (t) => {
  const e = await paired(t)
  const count = 13
  await updateClients(e, count)
  const { tasks, requests, waiting } = await fillWaits(e, count)
  const read = ['read', tasks[0]]
  assert.equal((await e.cli(read)).code, 'client_limit')
  assert.equal(await updateClients(e, 0), count)
  const extra = e.cli(read)
  const request = await e.receive()
  assert.equal(request.op, 'read')
  assert.equal(await updateClients(e, 1), count + 1)
  assert.equal((await e.cli(read)).code, 'client_limit')

  const doctor = e.cli(['doctor'])
  const status = await e.receive()
  assert.equal(status.op, 'status')
  const stop = e.cli(['stop', tasks[1]])
  const stopping = await e.receive()
  assert.equal(stopping.op, 'stop')
  e.reply(stopping, { ok: true, code: 'stopped', kept: false })
  assert.ok((await stop).ok)
  e.reply(status, { ok: true, state: 'approval', taskCount: count, maxTasks: 0, maxClients: 1 })
  const info = await doctor
  assert.equal(info.taskCount, count)
  assert.equal(info.maxTasks, 0)
  assert.equal(info.maxClients, 1)
  const finish = e.cli(['finish', tasks[2]])
  const finishing = await e.receive()
  assert.equal(finishing.op, 'finish')
  e.reply(finishing, { ok: true, kept: false })
  assert.ok((await finish).ok)

  const returning = requests.find((req) => req.task === tasks[0])
  e.reply(returning, { ok: true, ticket: hex(16), state: 'returned' })
  const ack = await e.receive()
  assert.equal(ack.op, 'ack')
  e.reply(ack, { ok: true, state: 'running' })
  for (const req of requests) if (req !== returning) e.reply(req, { ok: true })
  assert.ok((await waiting).every((result) => result.ok))
  assert.equal((await e.cli(read)).code, 'client_limit')
  e.reply(request, { ok: true, page: { text: 'Ready', controls: [] } })
  assert.ok((await extra).ok)
  const again = e.cli(read)
  e.reply(await e.receive(), { ok: true, page: { text: 'Ready', controls: [] } })
  assert.ok((await again).ok)
})

test('install is origin-pinned and refuses conflicting registrations', async (t) => {
  const e = await environment()
  t.after(e.close)
  assert.equal((await e.cli(['install', '*'])).code, 'extension_id')
  assert.ok((await e.cli(['install', extensionId])).ok)
  const manifest = JSON.parse(await readFile(e.manifest))
  assert.deepEqual(manifest.allowed_origins, ['chrome-extension://' + extensionId + '/'])
  assert.equal(manifest.path, e.installed)
  assert.equal((await stat(e.root)).mode & 0o777, 0o700)
  assert.equal((await stat(e.manifest)).mode & 0o777, 0o600)
  const bad = await e.start(hex(6), hex(32), 'a'.repeat(32))
  assert.equal((await bad.exited)[0], 1)
  assert.equal((await e.cli(['install', 'a'.repeat(32)])).code, 'registration')
  await writeFile(e.manifest, '{}')
  assert.equal((await e.cli(['uninstall'])).ok, false)
  assert.equal(String(await readFile(e.manifest)), '{}')
})

test('switching extensions requires an exact idle registration and preserves prior pairings', async (t) => {
  const e = await paired(t)
  const next = 'b'.repeat(32)
  const change = ['switch-extension', extensionId, next]
  const original = await readFile(e.manifest, 'utf8')
  const key = join(e.root, e.profile + '.key')
  const keyBefore = await stat(key)
  assert.equal((await e.cli(change)).code, 'busy')
  assert.equal(await readFile(e.manifest, 'utf8'), original)
  await e.stop()

  assert.ok((await e.cli(['install', extensionId, '--link'])).ok)
  const conflict = await e.cli(['install', next])
  assert.equal(conflict.code, 'registration')
  assert.match(conflict.message, /Change Extension/)
  e.env.TABNIP_LANG = 'zh'
  assert.match((await e.cli(['install', next])).message, /更换扩展/)
  const result = await e.cli(change)
  assert.equal(result.code, 'installed')
  assert.equal(result.extensionId, next)
  assert.equal(result.binary, e.installed)
  assert.equal(result.linked, true)
  assert.equal(await readlink(join(e.dir, '.local/bin/tabnip')), e.installed)
  assert.equal((await stat(key)).ino, keyBefore.ino)
  assert.deepEqual(JSON.parse(await readFile(e.manifest)).allowed_origins, [
    'chrome-extension://' + next + '/',
  ])
  assert.equal((await e.cli(change)).code, 'registration')
  assert.equal((await e.cli(['installation'])).extensionId, next)
  const old = await e.start()
  assert.equal((await old.exited)[0], 1)
  const host = await e.start(hex(6), hex(32), next)
  assert.equal((await host.receive()).paired, false)
  host.confirm()
  assert.equal((await host.receive()).event, 'paired')
  await host.stop()
  assert.ok((await e.cli(['switch-extension', next, extensionId])).ok)
  const restored = await e.start(e.profile, e.proof)
  assert.equal((await restored.receive()).paired, true)
})

test('switching never creates a first installation or replaces a foreign registration', async (t) => {
  const e = await environment()
  t.after(e.close)
  const next = 'a'.repeat(32)
  const change = ['switch-extension', extensionId, next]
  assert.equal((await e.cli(change)).code, 'registration')
  await assert.rejects(lstat(e.manifest), { code: 'ENOENT' })
  assert.ok((await e.cli(['install', extensionId])).ok)
  const original = await readFile(e.manifest, 'utf8')
  for (const ids of [
    [extensionId, extensionId],
    [extensionId, '*'],
    ['*', next],
  ])
    assert.equal((await e.cli(['switch-extension', ...ids])).code, 'extension_id')
  assert.equal((await e.cli(['switch-extension', next, extensionId])).code, 'registration')
  await chmod(e.installed, 0o600)
  assert.equal((await e.cli(change)).code, 'unsafe_file')
  await chmod(e.installed, 0o700)
  await rename(e.installed, e.installed + '.old')
  assert.equal((await e.cli(change)).code, 'registration')
  await symlink(e.installed + '.old', e.installed)
  assert.equal((await e.cli(change)).code, 'unsafe_file')
  assert.equal(await readFile(e.manifest, 'utf8'), original)
  await rename(e.installed + '.old', e.installed)
  const foreign = JSON.stringify({ ...JSON.parse(original), path: '/some/other/program' })
  await writeFile(e.manifest, foreign)
  assert.equal((await e.cli(change)).code, 'registration')
  assert.equal(await readFile(e.manifest, 'utf8'), foreign)
})

test('one-time pairing, file modes, restricted client and conservative uninstall', async (t) => {
  const e = await paired(t)
  for (const name of ['.key', '.sock', '.lock'])
    assert.equal((await stat(join(e.root, e.profile + name))).mode & 0o777, 0o600)
  const socket = createConnection(join(e.root, e.profile + '.sock'))
  await once(socket, 'connect')
  socket.write(message({ v: 1, op: 'status', auth: hex(32) }))
  assert.equal((await socketReply(socket)).code, 'unpaired')
  assert.equal((await e.cli(['pair'])).ok, false)
  e.confirm() // replay must be ignored, without disrupting the existing profile
  assert.equal((await e.cli(['uninstall'])).code, 'busy')
  assert.equal((await e.cli(['forget', e.profile])).code, 'busy')
  const doctor = e.cli(['doctor'])
  const ping = await e.receive()
  assert.equal(ping.op, 'status')
  assert.equal(ping.auth, undefined)
  e.reply(ping, { ok: true, state: 'idle', extensionVersion: '0.0.1', taskMinutes: 0 })
  const info = await doctor
  assert.equal(info.code, 'connected')
  assert.equal(info.taskMinutes, 0)
  assert.equal(info.hostLanguage, undefined)
  assert.ok(info.message.length)
  e.env.TABNIP_LANG = 'zh'
  const translated = e.cli(['doctor'])
  e.reply(await e.receive(), { ok: true, state: 'idle', extensionVersion: info.extensionVersion })
  const alternate = await translated
  assert.notEqual(alternate.message, info.message)
  assert.equal(alternate.hostLanguage, undefined)
  delete e.env.TABNIP_LANG
  const follow = e.cli(['doctor'])
  e.reply(await e.receive(), { ok: true, state: 'idle', extensionVersion: info.extensionVersion })
  assert.equal((await follow).message, info.message)
  await e.stop()
  const next = await e.start(e.profile, e.proof)
  assert.equal((await next.receive()).paired, true)
  await next.stop()
  const other = await e.start(e.profile)
  assert.equal((await other.receive()).event, 'blocked')
  await other.stop()
  const user = join(e.root, 'unrelated.txt')
  await writeFile(user, 'keep me')
  assert.ok((await e.cli(['uninstall'])).ok)
  assert.equal(String(await readFile(user)), 'keep me')
  assert.deepEqual(await readdir(e.root), ['unrelated.txt'])
  await assert.rejects(stat(e.manifest))
})

test('a failed uninstall preserves every pairing when an active host loses its socket', async (t) => {
  const e = await paired(t)
  await e.stop()
  const active = await e.start()
  assert.equal((await active.receive()).paired, false)
  active.confirm()
  assert.equal((await active.receive()).event, 'paired')
  const before = await readFile(e.manifest)
  const credentials = []
  for (const p of [e.profile, active.profile]) {
    const key = join(e.root, p + '.key')
    const grant = join(e.root, p + '.' + hex(6) + '.task')
    await writeFile(grant, hex(32), { mode: 0o600, flag: 'wx' })
    for (const file of [key, grant]) credentials.push([file, await readFile(file)])
  }
  // The native process is running but discovery can no longer see its socket.
  await unlink(join(e.root, active.profile + '.sock'))
  assert.deepEqual((await e.cli(['profiles'])).profiles, [])
  assert.equal((await e.cli(['uninstall'])).code, 'busy')
  assert.deepEqual(await readFile(e.manifest), before)
  for (const [file, contents] of credentials) assert.deepEqual(await readFile(file), contents)
  assert.equal((await e.cli(['installation'])).installed, true)
  await active.stop()
  assert.ok((await e.cli(['uninstall'])).ok)
  for (const [file] of credentials) await assert.rejects(lstat(file), { code: 'ENOENT' })
})

test('the app can install, inspect, update and remove only its own CLI link', async (t) => {
  const e = await environment()
  t.after(e.close)
  const link = join(e.dir, '.local/bin/tabnip')
  assert.equal((await e.cli(['installation'])).installed, false)
  await assert.rejects(lstat(e.root), { code: 'ENOENT' })
  for (let i = 0; i < 2; i++) {
    assert.equal((await e.cli(['install', extensionId, '--link'])).linked, true)
    assert.equal(await readlink(link), e.installed)
    const status = await e.cli(['installation'])
    assert.equal(status.installed, true)
    assert.equal(status.extensionId, extensionId)
    assert.equal(status.connectedProfiles, 0)
    assert.equal(status.linked, true)
  }
  const host = await e.start()
  await host.receive()
  assert.equal((await e.cli(['installation'])).connectedProfiles, 1)
  assert.equal((await e.cli(['uninstall'])).code, 'busy')
  await host.stop()
  assert.equal((await e.cli(['uninstall'])).ok, true)
  for (const path of [link, e.installed, e.manifest])
    await assert.rejects(lstat(path), { code: 'ENOENT' })
  assert.equal((await e.cli(['installation'])).installed, false)
})

test('installer never replaces a foreign command or follows a linked bin folder', async (t) => {
  for (const redirect of [false, true]) {
    const e = await environment()
    t.after(e.close)
    const bin = join(e.dir, '.local/bin')
    if (redirect) {
      await mkdir(join(e.dir, '.local'))
      await symlink(e.dir, bin)
    } else await mkdir(bin, { recursive: true })
    const path = join(bin, 'tabnip')
    if (!redirect) await writeFile(path, 'my own command')
    assert.equal((await e.cli(['install', extensionId, '--link'])).linked, false)
    assert.equal((await e.cli(['uninstall'])).ok, true)
    if (redirect) await assert.rejects(lstat(path), { code: 'ENOENT' })
    else assert.equal(await readFile(path, 'utf8'), 'my own command')
  }
})

test('old live grants outlast two hours and cleanup requires a full authenticated list', async (t) => {
  const e = await paired(t)
  const path = (id) => join(e.root, e.profile + '.' + id + '.task')
  const active = []
  const begin = async (list) => {
    const call = e.cli(['start', 'https://example.org/', 'Long task'])
    const req = await e.receive()
    active.push(req.task)
    e.reply(req, { ok: true, task: req.task, state: 'running', activeTaskIds: list })
    const reply = await call
    assert.equal(reply.activeTaskIds, undefined)
    assert.equal(reply.task, req.task)
    return req
  }
  const first = await begin(active)
  const stale = hex(6),
    recent = hex(6)
  await writeFile(path(stale), hex(32), { mode: 0o600 })
  await writeFile(path(recent), hex(32), { mode: 0o600 })
  const then = new Date(Date.now() - 90 * 86400000)
  for (const id of [first.task, stale]) await utimes(path(id), then, then)
  for (const list of [undefined, [], ['invalid']]) {
    await begin(list)
    await stat(path(stale))
  }
  await begin(active)
  await assert.rejects(stat(path(stale)), { code: 'ENOENT' })
  await stat(path(recent))
  assert.equal(await readFile(path(first.task), 'utf8'), first.grant)
  for (const [args, defaulted, seconds] of [
    [['wait', first.task], true, 600],
    [['handoff', first.task, 'login'], true, 600],
    [['expect', first.task, 'OK'], true, 8],
    [['wait', first.task, '1000'], false, 1000],
    [['handoff', first.task, 'login', '1000'], false, 1000],
    [['expect', first.task, 'OK', '1000'], false, 1000],
    [['expect', first.task, 'OK', '2'], false, 2],
  ]) {
    const request = e.cli(args)
    const req = await e.receive()
    assert.equal(req.args.useDefault, defaulted)
    assert.equal(req.args.seconds, seconds)
    e.reply(req, { ok: true })
    await request
  }
})

test('a live profile remains discoverable with a read-only lock until the host exits', async (t) => {
  const e = await paired(t)
  const lock = join(e.root, e.profile + '.lock')
  await chmod(lock, 0o400)
  assert.deepEqual((await e.cli(['profiles'])).profiles, [e.profile])
  assert.equal((await e.cli(['installation'])).connectedProfiles, 1)
  const doctor = e.cli(['doctor'])
  const status = await e.receive()
  assert.equal(status.op, 'status')
  e.reply(status, { ok: true, state: 'idle' })
  assert.equal((await doctor).code, 'connected')
  assert.equal((await stat(lock)).mode & 0o777, 0o400)
  await e.stop()
  assert.equal((await e.cli(['doctor'])).code, 'offline')
  assert.equal((await e.cli(['--profile', e.profile, 'doctor'])).code, 'offline')
})

test('profile discovery never creates missing locks or hides unsafe ones', async (t) => {
  const e = await paired(t)
  const other = join(e.root, hex(6))
  const server = createServer().listen(other + '.sock')
  try {
    await once(server, 'listening')
    assert.deepEqual((await e.cli(['profiles'])).profiles, [e.profile])
    await assert.rejects(lstat(other + '.lock'), { code: 'ENOENT' })
    await writeFile(other + '.lock', 'unexpected data', { mode: 0o600 })
    for (const command of ['profiles', 'installation', 'doctor']) {
      assert.equal((await e.cli([command])).code, 'unsafe_file')
    }
  } finally {
    server.close()
  }
})

test('simultaneous profiles reject stale pairing confirmations and invalid frames', async (t) => {
  const e = await paired(t)
  const other = await e.start()
  assert.equal((await other.receive()).paired, false)
  assert.equal((await e.cli(['doctor'])).code, 'multiple')
  assert.equal((await e.cli(['--profile', other.profile, 'pair'], '12345678')).code, 'unpaired')
  other.confirm(hex(16))
  assert.equal((await other.receive()).event, 'pair_failed')
  assert.equal((await e.cli(['--profile', other.profile, 'doctor'])).code, 'unpaired')
  other.host.stdin.write(Buffer.alloc(4, 255))
  await other.exited
  assert.deepEqual((await e.cli(['profiles'])).profiles, [e.profile])
})

test('return between CLI calls requires pairing and the exact private profile grant', async (t) => {
  const env = await environment()
  t.after(() => env.close())
  await env.cli(['install', extensionId])
  const e = await env.start()
  const hello = await e.receive()
  assert.equal(hello.returnReceipt, true)
  assert.equal(hello.paired, false)
  const task = hex(6),
    grant = hex(32),
    ticket = hex(16)
  const message = { v: 1, op: 'return', task, grant, ticket }
  const path = join(env.root, e.profile + '.' + task + '.task')
  await writeFile(path, grant, { mode: 0o600 })
  e.send(message)
  e.confirm()
  assert.equal((await e.receive()).event, 'paired')
  for (const override of [{ task: hex(6) }, { task: '../bad' }, { grant: hex(32) }, { ticket: 'bad' }])
    e.send({ ...message, ...override })
  await chmod(path, 0o644)
  e.send(message)
  e.send({ v: 1, op: 'metrics' })
  assert.equal((await e.receive()).event, 'metrics')
  await chmod(path, 0o600)
  e.send(message)
  const receipt = await e.receive()
  assert.match(receipt.id, /^[a-f0-9]{24}$/)
  assert.deepEqual(receipt, { v: 1, id: receipt.id, task, grant, op: 'ack', args: { ticket } })
  e.reply(receipt, { ok: true })
  e.send({ v: 1, op: 'metrics' })
  assert.equal((await e.receive()).event, 'metrics')
})

test('task credentials stay local, return receipt is acknowledged once, concurrent status works', async (t) => {
  const e = await paired(t)
  const started = e.cli([
    'start',
    'https://example.org/',
    'View product',
    '--name',
    '商品调研 2',
    '--interact',
    '--agent',
    '调研助手',
  ])
  const req = await e.receive()
  assert.equal(req.op, 'start')
  assert.equal(req.args.name, '商品调研 2')
  assert.equal(req.args.summary, 'View product')
  assert.equal(req.args.agent, '调研助手')
  assert.equal(req.args.interact, true)
  assert.match(req.grant, /^[a-f0-9]{64}$/)
  assert.equal(req.auth, undefined)
  e.reply(req, { ok: true, task: req.task, state: 'approval', grant: req.grant })
  const initial = await started
  assert.equal(initial.grant, undefined)
  const { task } = initial
  const key = join(e.root, e.profile + '.' + task + '.task')
  assert.equal((await stat(key)).mode & 0o777, 0o600)
  const wait = e.cli(['handoff', task, 'login', '8'])
  const handoff = await e.receive()
  assert.equal(handoff.grant, req.grant)
  const status = e.cli(['status'])
  const s = await e.receive()
  assert.equal(s.op, 'status')
  e.reply(s, {
    ok: true,
    state: 'human',
    auth: hex(32),
    grant: req.grant,
    proof: hex(32),
    ticket: hex(16),
    id: s.id,
  })
  assert.deepEqual(await status, { ok: true, state: 'human' })
  const ticket = hex(16)
  e.reply(handoff, { ok: true, ticket, state: 'returned' })
  const ack = await e.receive()
  assert.equal(ack.op, 'ack')
  assert.equal(ack.args.ticket, ticket)
  e.reply(handoff, { ok: true, ticket })
  e.reply(ack, { ok: true, state: 'running' })
  assert.deepEqual(await wait, { ok: true, state: 'running' })
  assert.equal((await e.cli(['activity', task, 'done'])).code, 'usage')
  for (const kind of ['find', 'think', 'idle']) {
    const request = e.cli(['activity', task, kind])
    const hint = await e.receive()
    assert.equal(hint.op, 'activity')
    assert.equal(hint.task, task)
    assert.equal(hint.grant, req.grant)
    assert.deepEqual(hint.args, { kind })
    e.reply(hint, { ok: true, state: 'running' })
    assert.deepEqual(await request, { ok: true, state: 'running' })
  }
  const input = e.cli(['fill', task, 'field', 'step-1'], '汉字\n')
  const filling = await e.receive()
  assert.equal(filling.args.value, '汉字')
  e.reply(filling, { ok: true, outcome: 'committed' })
  assert.deepEqual(await input, { ok: true, outcome: 'committed' })
  const finish = e.cli(['finish', task])
  e.reply(await e.receive(), { ok: true, kept: false })
  assert.equal((await finish).kept, false)
  await assert.rejects(stat(key))
  assert.equal((await e.cli(['wait', task])).code, 'task')
})

test('batch forwards control expectations and reports the verified outcome in both locales', async (t) => {
  const e = await paired(t)
  const start = e.cli(['start', 'https://example.org/', 'Create a draft', '--interact'])
  const first = await e.receive()
  e.reply(first, { ok: true, task: first.task, state: 'running' })
  const { task } = await start
  const steps = [['click', 'Create'], ['expect', { control: 'Title', role: 'textbox' }, 15], ['read']]
  for (const [lang, message] of [
    ['en', 'Expected target appeared.'],
    ['zh', '指定目标已出现。'],
  ]) {
    e.env.TABNIP_LANG = lang
    const call = e.cli(['batch', task, lang], JSON.stringify(steps))
    const request = await e.receive()
    assert.equal(request.op, 'batch')
    assert.deepEqual(request.args, { batch: lang, steps })
    const result = { ok: true, code: 'ready', done: 3, controls: [['textbox', 'Title']] }
    e.reply(request, result)
    assert.deepEqual(await call, { ...result, message })
  }
})

test('one active wait leaves status and the card handoff available with a single ordinary connection', async (t) => {
  const e = await paired(t, { maxClients: 1 })
  const start = e.cli(['start', 'https://example.org/', 'Check progress'])
  const req = await e.receive()
  const { task, grant } = req
  e.reply(req, { ok: true, task, state: 'running', round: 1 })
  assert.equal((await start).task, task)
  const waiting = e.cli(['handoff', task, 'confirm', '20'])
  const wait = await e.receive()
  assert.equal(wait.op, 'handoff')
  assert.equal(wait.grant, grant)
  assert.equal((await e.cli(['read', task])).code, 'client_limit')
  const handoff = hex(16)
  const pending = { ok: true, task, state: 'manual', round: 2, reason: 'confirm' }
  for (const flag of [[], ['--card']]) {
    const status = e.cli(['status', task, ...flag])
    const poll = await e.receive()
    assert.equal(poll.op, 'status')
    assert.equal(poll.task, task)
    assert.equal(poll.grant, grant)
    assert.deepEqual(poll.args, flag.length ? { card: true } : {})
    const reply = flag.length ? { ...pending, card: { handoff } } : pending
    e.reply(poll, reply)
    assert.deepEqual(await status, reply)
  }
  const body = { round: 2, handoff }
  for (const input of [
    '{}',
    JSON.stringify({ ...body, op: 'give' }),
    JSON.stringify({ ...body, round: 0 }),
  ]) {
    assert.equal((await e.cli(['card-take', task], input)).code, 'request')
  }
  const take = e.cli(['card-take', task], JSON.stringify(body))
  const request = await e.receive()
  assert.equal(request.op, 'cardTake')
  assert.equal(request.task, task)
  assert.equal(request.grant, grant)
  assert.deepEqual(request.args, body)
  e.reply(request, { ok: true, task, state: 'human', round: 3 })
  assert.equal((await take).state, 'human')
  const ticket = hex(16)
  e.reply(wait, { ok: true, ticket, state: 'returned' })
  const ack = await e.receive()
  assert.equal(ack.op, 'ack')
  assert.equal(ack.args.ticket, ticket)
  e.reply(ack, { ok: true, task, state: 'running', round: 5 })
  assert.equal((await waiting).state, 'running')
})

test('a full bridge allows card preview, one same-task check and cancel or finish during expect', async (t) => {
  const e = await paired(t, { maxClients: 1 })
  const start = async () => {
    const call = e.cli(['start', 'https://example.org/', 'Create a draft', '--interact'])
    const req = await e.receive()
    e.reply(req, { ok: true, task: req.task, state: 'running' })
    assert.equal((await call).task, req.task)
    return req
  }
  const { task, grant } = await start()
  const other = await start()
  const batch = e.cli(
    ['batch', task, 'create'],
    '[["click","Pin 图"],["expect","上传文件"],["read","both"]]',
  )
  const waiting = await e.receive()
  assert.equal(waiting.op, 'batch')
  const proof = { round: 3, preview: hex(16) }
  assert.equal((await e.cli(['card-take', task], JSON.stringify(proof))).code, 'request')
  for (const invalid of [
    { round: 3, handoff: proof.preview },
    { ...proof, tab: 10 },
  ])
    assert.equal((await e.cli(['card-watch', task], JSON.stringify(invalid))).code, 'request')
  const preview = e.cli(['card-watch', task], JSON.stringify(proof))
  const watch = await e.receive()
  assert.equal(watch.op, 'cardWatch')
  assert.equal(watch.task, task)
  assert.equal(watch.grant, grant)
  assert.deepEqual(watch.args, proof)
  e.reply(watch, { ok: true })
  assert.deepEqual(await preview, { ok: true })
  assert.equal((await e.cli(['read', other.task])).code, 'client_limit')
  assert.equal((await e.cli(['click', task, 'ref', 'retry'])).code, 'client_limit')
  assert.equal(
    (await e.cli(['batch', task, 'retry'], '[["read"],["click","Publish"]]')).code,
    'client_limit',
  )
  const key = join(e.root, e.profile + '.' + task + '.task')
  await writeFile(key, other.grant)
  assert.equal((await e.cli(['read', task])).code, 'client_limit')
  await writeFile(key, grant)
  for (const [cmd, op] of [
    ['read', 'read'],
    ['snapshot', 'batch'],
    ['links', 'receipt'],
    ['media', 'receipt'],
  ]) {
    const call = e.cli([cmd, task])
    const read = await e.receive()
    assert.equal(read.op, op)
    assert.equal(read.task, task)
    assert.equal(read.grant, grant)
    if (op === 'receipt') assert.deepEqual(read.args, { detail: cmd })
    if (op === 'read') assert.equal((await e.cli(['read', task])).code, 'client_limit')
    e.reply(read, {
      ok: true,
      ...(op === 'read'
        ? { page: { text: 'Inspecting', controls: [] } }
        : op === 'batch'
          ? { text: 'Inspecting', controls: [] }
          : {}),
      urls: ['https://x.com/test/status/12345'],
      media: [
        {
          kind: 'video',
          currentTime: 2,
          duration: 9,
          width: 640,
          height: 360,
          paused: false,
          ended: false,
        },
      ],
    })
    assert.ok((await call).ok)
  }
  const cancel = e.cli(['cancel', task])
  const cancelling = await e.receive()
  assert.equal(cancelling.op, 'cancel')
  assert.deepEqual(cancelling.args, {})
  e.reply(cancelling, { ok: true, state: 'running' })
  e.reply(waiting, { ok: false, code: 'cancelled', done: 1, at: 2 })
  assert.equal((await cancel).state, 'running')
  assert.equal((await batch).code, 'cancelled')
  assert.equal(await readFile(key, 'utf8'), grant)

  const expect = e.cli(['expect', task, 'Uploaded', '10'])
  const standalone = await e.receive()
  const read = e.cli(['read', task])
  const inspecting = await e.receive()
  const finish = e.cli(['finish', task])
  const closing = await e.receive()
  assert.equal(closing.op, 'finish')
  e.reply(closing, { ok: true, kept: false })
  e.reply(inspecting, { ok: false, code: 'stale' })
  e.reply(standalone, { ok: false, code: 'cancelled' })
  assert.equal((await finish).kept, false)
  assert.equal((await read).code, 'stale')
  assert.equal((await expect).code, 'cancelled')
  await assert.rejects(stat(key), { code: 'ENOENT' })
  assert.equal(await readFile(join(e.root, e.profile + '.' + other.task + '.task'), 'utf8'), other.grant)
})

test('task busy and timeout messages preserve evidence without advising maintenance or replay', async (t) => {
  const e = await paired(t)
  const start = e.cli(['start', 'https://example.org/', 'Draft', '--interact'])
  const first = await e.receive()
  e.reply(first, { ok: true, task: first.task, state: 'running' })
  const { task } = await start
  for (const lang of ['zh', 'en']) {
    e.env.TABNIP_LANG = lang
    const read = e.cli(['read', task])
    e.reply(await e.receive(), { ok: false, code: 'busy' })
    const busy = await read
    assert.equal(busy.code, 'busy')
    assert.match(busy.message, /read.*cancel.*finish/)
    assert.doesNotMatch(busy.message, /安装|卸载|维护|maintenance|disconnect/i)
    assert.match((await e.cli(['uninstall'])).message, /维护|maintenance/)
    const timed = e.cli(
      ['batch', task, lang],
      '[["click","Pin 图"],["expect","上传文件",1],["read","both"]]',
    )
    const evidence = {
      ok: false,
      code: 'timeout',
      state: 'running',
      done: 1,
      at: 2,
      unmatched: '上传文件',
      seconds: 1,
      dispatched: [1],
      text: 'Create Pin',
    }
    e.reply(await e.receive(), { ...evidence, grant: first.grant })
    const { message, ...reply } = await timed
    assert.deepEqual(reply, { ...evidence, outcome: 'timeout' })
    assert.match(message, /勿重复提交|Do not submit again/)
  }
})

test('explicit tag and receipt requests require actual values from the extension', async (t) => {
  const e = await paired(t)
  const start = e.cli(['start', 'https://example.org/', 'Draft', '--interact'])
  const first = await e.receive()
  e.reply(first, { ok: true, task: first.task, state: 'running' })
  const { task } = await start
  const committed = ['mirror soles', 'snackturn', 'puzzlegame']
  const value = committed.join(',') + ','
  for (const commit of ['comma', 'enter']) {
    const call = e.cli(['fill', task, 'tags', commit, commit], value)
    const request = await e.receive()
    assert.equal(request.op, 'fill')
    assert.deepEqual(request.args, { ref: 'tags', action: commit, value, commit })
    e.reply(request, { ok: true, committed })
    assert.deepEqual(await call, { ok: true, committed })
  }
  for (const [args, code] of [
    [['fill', task, 'tags', 'legacy', 'comma'], 'unconfirmed'],
    [['links', task], 'no_public_link'],
    [['media', task], 'media_unavailable'],
    [['pin', task], 'pin_unavailable'],
  ]) {
    const call = e.cli(args, value)
    e.reply(await e.receive(), { ok: true })
    assert.equal((await call).code, code)
  }
  for (const args of [
    ['fill', task, 'tags', 'bad', 'tab'],
    ['select', task, 'tags', 'bad', 'enter'],
    ['links', task, 'https://example.org/'],
    ['media', task, 'other'],
    ['pin', task, 'https://www.pinterest.com/pin/42/'],
    ['cancel', task, 'extra'],
  ])
    assert.equal((await e.cli(args)).code, 'usage')
})

test('pin inspects only the authorized task and rejects incomplete or unsafe receipts', async (t) => {
  const e = await paired(t)
  const currentUrl = 'https://www.pinterest.com/pin/42/'
  const start = e.cli(['start', currentUrl, 'Inspect Pin'])
  const first = await e.receive()
  assert.equal(first.args.interact, false)
  e.reply(first, { ok: true, task: first.task, state: 'running' })
  const { task } = await start
  const inspect = async (reply) => {
    const call = e.cli(['pin', task])
    const req = await e.receive()
    assert.equal(req.op, 'receipt')
    assert.equal(req.task, task)
    assert.equal(req.grant, first.grant)
    assert.deepEqual(req.args, { detail: 'pin' })
    e.reply(req, reply)
    return call
  }
  const pin = {
    view: 'edit',
    title: { status: 'value', value: 'Sample' },
    description: { status: 'empty' },
    altText: { status: 'unavailable', reason: 'collapsed' },
    board: { status: 'value', value: 'Ideas' },
    destination: { status: 'present' },
    aiDisclosure: { status: 'value', value: false },
    syntheticPerformer: { status: 'value', value: false, disabled: true },
    renderedLater: ['title'],
  }
  // An older worker used to claim success even with a folded field.
  // Preserve the whole receipt, including the explicit reason, but do
  // not tell a script it has verified all of the editable fields.
  const folded = await inspect({ ok: true, currentUrl, pin })
  assert.equal(folded.ok, false)
  assert.equal(folded.outcome, 'unknown')
  assert.equal(folded.currentUrl, currentUrl)
  assert.deepEqual(folded.pin, pin)
  const receipt = { ok: true, currentUrl, pin: { ...pin, altText: { status: 'empty' } } }
  assert.deepEqual(await inspect(receipt), receipt)
  const destination = { status: 'value', value: 'https://demo.test/x?q=123456&user=tab@example.org#pin' }
  const current = { ...receipt, pin: { ...receipt.pin, destination } }
  assert.deepEqual(await inspect(current), current)
  for (const invalid of [
    { view: 'profile' },
    { description: undefined },
    { description: { status: 'saved' } },
    { title: { status: 'value' } },
    { altText: { status: 'unavailable' } },
    { aiDisclosure: { status: 'value', value: 'false' } },
    { destination: { status: 'present', value: 'token=private' } },
  ]) {
    const result = await inspect({ ok: true, pin: { ...pin, ...invalid } })
    assert.equal(result.code, 'pin_unavailable')
    assert.equal(result.pin, undefined)
    assert.doesNotMatch(JSON.stringify(result), /private/)
  }
  for (const [lang, hint] of [
    ['zh', /[\u4e00-\u9fff]/],
    ['en', /Pin/],
  ]) {
    e.env.TABNIP_LANG = lang
    for (const code of ['not_pin', 'pin_unavailable', 'pin_ambiguous', 'pin_changed']) {
      const result = await inspect({ ok: false, code })
      assert.equal(result.code, code)
      assert.match(result.message, hint)
    }
  }
})

test('CLI rejects partial tag success and preserves extension evidence without replay or echo', async (t) => {
  const e = await paired(t)
  const start = e.cli(['start', 'https://example.org/', 'Tags', '--interact'])
  const first = await e.receive()
  e.reply(first, { ok: true, task: first.task, state: 'running' })
  const { task } = await start
  for (const commit of [[], ['comma']]) {
    const action = commit[0] ?? 'auto'
    const call = e.cli(['fill', task, 'tags', action, ...commit], 'first,second,token=private,')
    const request = await e.receive()
    assert.equal(request.args.action, action)
    e.reply(request, { ok: true, committed: ['first'] })
    const result = await call
    assert.equal(result.ok, false)
    assert.equal(result.code, 'unconfirmed')
    assert.deepEqual(result.committed, ['first'])
    assert.doesNotMatch(JSON.stringify(result), /second|private/)
  }
  const batch = e.cli(
    ['batch', task, 'partial'],
    '[["fill","Tags","one,two,three,","enter"],["click","Publish"]]',
  )
  const request = await e.receive()
  assert.equal(request.op, 'batch')
  const receipt = {
    ok: false,
    code: 'unconfirmed',
    at: 1,
    done: 0,
    committed: ['one'],
    unconfirmed: ['two'],
    uncommitted: ['three'],
  }
  e.reply(request, receipt)
  const { message, ...actual } = await batch
  assert.ok(message)
  assert.deepEqual(actual, { ...receipt, outcome: 'unknown' })
  const ordinary = e.cli(['fill', task, 'title', 'title'], 'A title, with commas')
  const last = await e.receive()
  assert.equal(last.args.action, 'title')
  e.reply(last, { ok: true, outcome: 'committed' })
  assert.deepEqual(await ordinary, { ok: true, outcome: 'committed' })
})

test('a closed terminal cancels its long request and a fresh CLI can wait again', async (t) => {
  const e = await paired(t)
  await updateClients(e, 1)
  const request = e.cli(['start', 'https://example.org/', 'Local fixture'])
  const first = await e.receive()
  e.reply(first, { ok: true, task: first.task, state: 'approval' })
  const { task } = await request
  const cancelled = new Set()
  for (const args of [
    ['wait', task, '1000'],
    ['handoff', task, 'login'],
    ['expect', task, 'Next'],
    ['batch', task, 'query'],
  ]) {
    const waiting = spawn(binary, args, { env: e.env, stdio: ['pipe', 'ignore', 'ignore'] })
    const exit = once(waiting, 'exit')
    waiting.stdin.end(args[0] === 'batch' ? '[["read"]]' : '')
    const pending = await e.receive()
    assert.equal(pending.op, args[0])
    waiting.kill()
    await exit
    assert.deepEqual(await e.receive(), { v: 1, event: 'cancel_wait', id: pending.id })
    e.reply(pending, { ok: false, code: 'disconnected' })
    cancelled.add(pending.id)
  }
  const again = e.cli(['wait', task, '3'])
  const current = await e.receive()
  assert.ok(!cancelled.has(current.id))
  e.reply(current, { ok: true, state: 'running' })
  assert.equal((await again).state, 'running')
})

test('fail closed on unsafe paths and mismatched state', async (t) => {
  const e = await paired(t)
  const key = join(e.root, e.profile + '.key')
  await rename(key, key + '.saved')
  assert.equal((await e.cli(['doctor'])).code, 'unpaired')
  await rename(key + '.saved', key)
  await chmod(key, 0o644)
  assert.equal((await e.cli(['doctor'])).code, 'unsafe_file')
  if (process.geteuid() !== 0) {
    await chmod(key, 0)
    assert.equal((await e.cli(['--profile', e.profile, 'doctor'])).code, 'access_denied')
  }
  await chmod(key, 0o600)
  const id = hex(6)
  await symlink(key, join(e.root, e.profile + '.' + id + '.task'))
  assert.equal((await e.cli(['read', id])).code, 'task')
  assert.equal((await e.cli(['--profile', '../../bad', 'status'])).code, 'profile')
  assert.equal((await e.cli(['eval', 'window'])).code, 'usage')
  await chmod(e.root, 0o755)
  assert.equal((await e.cli(['profiles'])).code, 'unsafe_dir')
})

test('forget preserves unrelated private files even with a credential-like name', async (t) => {
  const e = await paired(t)
  await e.stop()
  const file = join(e.root, e.profile + '.' + hex(6) + '.task')
  await writeFile(file, 'unrelated', { mode: 0o600 })
  assert.ok((await e.cli(['forget', e.profile])).ok)
  assert.equal(await readFile(file, 'utf8'), 'unrelated')
  await assert.rejects(stat(join(e.root, e.profile + '.key')))
})

test('a rejected oversized start cannot leave a task credential', async (t) => {
  const e = await paired(t)
  const result = await e.cli(['start', 'https://example.org/', 'x'.repeat(18000)])
  assert.equal(result.ok, false)
  const badName = await e.cli(['start', 'https://example.org/', 'Test', '--name', '𠮷'.repeat(17)])
  assert.equal(badName.code, 'request')
  assert.ok(!(await readdir(e.root)).some((path) => path.endsWith('.task')))
})

test('only the current extension port can confirm a new profile, without any terminal input', async (t) => {
  const e = await environment()
  t.after(e.close)
  assert.ok((await e.cli(['install', extensionId])).ok)
  const profile = hex(6),
    proof = hex(32)
  const legacy = await e.start(profile, proof, extensionId, false)
  assert.equal((await legacy.receive()).code, 'version')
  await legacy.stop()
  const first = await e.start(profile, proof)
  const stale = (await first.receive()).pairRequest
  assert.match(stale, /^[a-f0-9]{32}$/)
  await first.stop()
  const fresh = await e.start(profile, proof)
  const { pairRequest } = await fresh.receive()
  assert.notEqual(stale, pairRequest)
  fresh.confirm(stale)
  assert.equal((await fresh.receive()).code, 'pair_expired')
  for (const op of ['pair', 'confirmPair']) {
    const sock = createConnection(join(e.root, profile + '.sock'))
    await once(sock, 'connect')
    sock.end(message({ v: 1, op, request: pairRequest, auth: proof }))
    assert.equal((await socketReply(sock)).code, 'unpaired')
  }
  assert.equal((await e.cli(['pair'])).code, 'unpaired')
  await assert.rejects(stat(join(e.root, profile + '.key')), { code: 'ENOENT' })
  fresh.confirm()
  assert.equal((await fresh.receive()).event, 'paired')
  await fresh.stop()
  const previous = await e.start(profile, proof, extensionId, false)
  const hello = await previous.receive()
  assert.equal(hello.paired, true)
  assert.equal(hello.pairRequest, null)
})

test('find and refs use one ordinary read and limit output even with legacy workers', async (t) => {
  const e = await paired(t)
  const start = e.cli(['start', 'https://example.org/', 'Inspect catalog'])
  const first = await e.receive()
  e.reply(first, { ok: true, task: first.task, state: 'running' })
  const { task } = await start
  const page = {
    view: 'internal',
    text: 'Private body\n今日 Summary\nFooter',
    controls: [
      { label: 'View', role: 'button', ref: 'a', box: { x: 0 } },
      { label: 'View', role: 'button', ref: 'b' },
      { label: '附件', role: 'file', ref: 'picker' },
      { label: '加急', role: 'checkbox', ref: 'c', checked: false, options: ['checked', 'unchecked'] },
      { label: 'City', role: 'select', ref: 's', options: ['Other data'] },
      {
        label: '标记为 AI 修改',
        role: 'checkbox',
        ref: 'd',
        pinField: 'aiDisclosure',
        checked: false,
        options: ['checked', 'unchecked'],
      },
    ],
    next: 40,
    truncated: true,
  }
  for (const [args, expected, fields, state = 'running'] of [
    [['find', 'summary'], { focus: 'find', filter: 'summary', offset: 0 }, { text: '今日 Summary' }],
    [
      ['refs', 'FILE'],
      { focus: 'refs', filter: 'FILE', offset: 0 },
      { controls: [{ role: 'file', label: '附件', ref: 'picker' }], next: 40 },
    ],
    [
      ['refs', 'view', '--offset', '40'],
      { focus: 'refs', filter: 'view', offset: 40 },
      {
        controls: [
          { role: 'button', label: 'View', ref: 'a' },
          { role: 'button', label: 'View', ref: 'b' },
        ],
        next: 40,
      },
    ],
    [
      ['refs', '加急'],
      { focus: 'refs', filter: '加急', offset: 0 },
      { controls: [{ role: 'checkbox', label: '加急', checked: false, ref: 'c' }], next: 40 },
    ],
    [
      ['refs', 'aiDisclosure'],
      { focus: 'refs', filter: 'aiDisclosure', offset: 0 },
      {
        controls: [
          {
            role: 'checkbox',
            label: '标记为 AI 修改',
            checked: false,
            pinField: 'aiDisclosure',
            ref: 'd',
          },
        ],
        next: 40,
      },
    ],
    [
      ['refs', 'City'],
      { focus: 'refs', filter: 'City', offset: 0 },
      { controls: [{ role: 'select', label: 'City' }], next: 40 },
      'verify',
    ],
    [['refs', 'missing'], { focus: 'refs', filter: 'missing', offset: 0 }, { controls: [], next: 40 }],
  ]) {
    const result = e.cli([args[0], task, ...args.slice(1)])
    const req = await e.receive()
    assert.equal(req.op, 'read')
    assert.equal(req.grant, first.grant)
    assert.deepEqual(req.args, expected)
    e.reply(req, { ok: true, state, page, auth: 'never', proof: 'never' })
    assert.deepEqual(await result, { ok: true, state, more: true, ...fields })
  }
  const all = e.cli(['refs', task, '--offset', '40'])
  const read = await e.receive()
  assert.deepEqual(read.args, { focus: 'refs', offset: 40 })
  e.reply(read, { ok: true, state: 'running', page: { controls: [], truncated: false } })
  assert.deepEqual(await all, { ok: true, state: 'running', controls: [] })
  const blocked = e.cli(['find', task, 'sample'])
  e.reply(await e.receive(), { ok: false, code: 'manual' })
  assert.equal((await blocked).code, 'manual')
  const paused = e.cli(['refs', task, 'file'])
  e.reply(await e.receive(), { ok: false, code: 'manual', state: 'paused', reason: 'scope' })
  const problem = await paused
  assert.equal(problem.code, 'manual')
  assert.match(problem.message, /finish TASK/)
  for (const [cmd, ...args] of [
    ['find'],
    ['find', ' '],
    ['find', '😃'.repeat(49)],
    ['refs', '--offset'],
    ['refs', 'file', '--offset', '-1'],
    ['refs', 'a', 'b'],
  ]) {
    assert.equal((await e.cli([cmd, task, ...args])).code, 'usage')
  }
})

test('CLI treats missing field evidence, unchecked dispatch and old-worker upload notices as unknown', async (t) => {
  const e = await paired(t)
  const start = e.cli(['start', 'https://example.org/', 'Test receipts', '--interact'])
  const req = await e.receive()
  e.reply(req, { ok: true, task: req.task, state: 'running' })
  const { task } = await start
  const file = join(e.dir, 'synthetic.txt')
  await writeFile(file, 'synthetic')
  for (const [args, response] of [
    [['field', task, 'ref'], { ok: true }],
    [['field', task, 'ref'], { ok: true, field: { status: 'empty', value: 'private' } }],
    [['field', task, 'ref'], { ok: true, field: { status: 'value', value: '' } }],
    [['field', task, 'ref'], { ok: true, field: { status: 'unavailable', reason: 'not_exposed' } }],
    [['click', task, 'ref', 'submit'], { ok: true, code: 'dispatched' }],
    [['upload', task, 'ref', 'upload', '--expect', 'Uploaded', file], { ok: true, selected: 1 }],
    [['expect', task, '--resume', '2'], { ok: true }],
  ]) {
    const call = e.cli(args)
    const request = await e.receive()
    if (args[0] === 'field') assert.deepEqual(request.args, { detail: 'field', ref: 'ref' })
    if (args[0] === 'upload') {
      assert.equal(request.args.expected.uploaded, 'Uploaded')
      assert.equal(request.args.chunk.file.name, 'synthetic.txt')
    }
    if (args[0] === 'expect') assert.equal(request.args.resume, true)
    e.reply(request, response)
    const result = await call
    assert.equal(result.ok, false, args[0])
    assert.equal(result.outcome, 'unknown')
    assert.doesNotMatch(JSON.stringify(result), /private/)
  }
})

test('CLI preserves incomplete Pin states without promoting missing fields or accepting malformed values', async (t) => {
  const e = await paired(t)
  const start = e.cli(['start', 'https://www.pinterest.com/pin-creation-tool/', 'Read mock Pin'])
  const req = await e.receive()
  e.reply(req, { ok: true, task: req.task, state: 'running' })
  const { task } = await start
  const base = {
    view: 'create',
    title: { status: 'value', value: 'Title' },
    description: { status: 'value', value: 'Text' },
    altText: { status: 'value', value: 'Alt' },
    destination: { status: 'empty' },
    board: { status: 'unavailable', reason: 'not_exposed' },
    aiDisclosure: { status: 'value', value: false },
    syntheticPerformer: { status: 'value', value: false, disabled: true },
  }
  const inspect = async (pin) => {
    const call = e.cli(['pin', task])
    e.reply(await e.receive(), { ok: true, pin })
    return call
  }
  for (const [key, reason] of [
    ['title', 'not_exposed'],
    ['description', 'loading'],
    ['altText', 'collapsed'],
    ['destination', 'not_visible'],
  ]) {
    const pin = { ...base, [key]: { status: 'unavailable', reason } }
    const reply = await inspect(pin)
    assert.equal(reply.ok, false)
    assert.equal(reply.outcome, reason === 'loading' ? 'loading' : 'unknown')
    assert.deepEqual(reply.pin, pin)
  }
  for (const invalid of [
    { title: { status: 'value', value: '' } },
    { description: { status: 'present' } },
    { altText: { status: 'unavailable', reason: 'private' } },
    { aiDisclosure: { status: 'empty' } },
    { syntheticPerformer: { status: 'value', value: true, disabled: 'false' } },
    { destination: { status: 'empty', raw: 'private' } },
    { renderedLater: ['private'] },
    { unexpected: 'private' },
  ]) {
    const reply = await inspect({ ...base, ...invalid })
    assert.equal(reply.code, 'pin_unavailable')
    assert.doesNotMatch(JSON.stringify(reply), /private/)
  }
})

test('CLI checks positive proofs at the native boundary and refuses inconsistent or bare acknowledgements', async (t) => {
  const e = await paired(t)
  const start = e.cli(['start', 'https://example.org/', 'Test result guard', '--interact'])
  const req = await e.receive()
  e.reply(req, { ok: true, task: req.task, state: 'running' })
  const { task } = await start
  const path = join(e.dir, 'note.txt')
  await writeFile(path, 'hello')
  const steps = [
    ['click', 'Share'],
    ['expect', { submitted: 'Success' }, 1],
  ]
  for (const [args, response, data] of [
    [['expect', task, 'Ready', '2'], { ok: true }],
    [['expect', task, '--resume', '2'], { ok: true, code: 'ready', outcome: 'submitted' }],
    [['expect', task, '--resume', '2'], { ok: true, code: 'ready', outcome: 'uploaded' }],
    [
      ['expect', task, '--resume', '2'],
      { ok: false, code: 'upload_failed', outcome: 'uploaded', selected: 1 },
    ],
    [
      ['expect', task, '--resume', '2'],
      { ok: false, code: 'timeout', outcome: 'attached', selected: 1 },
    ],
    [
      ['expect', task, '--resume', '2'],
      { ok: true, code: 'ready', outcome: 'ready', submission: 'submitted', sameDraft: true },
    ],
    [
      ['expect', task, '--resume', '2'],
      { ok: true, code: 'ready', outcome: 'ready', videoId: 'AbCdEf12345', visibility: 'public' },
    ],
    [
      ['expect', task, '--resume', '2'],
      {
        ok: true,
        code: 'ready',
        outcome: 'attached',
        selected: 1,
        urls: ['https://example.org/private?token=private'],
      },
    ],
    [
      ['expect', task, '--resume', '2'],
      { ok: false, code: 'submission_failed', outcome: 'failed', submission: 'unknown' },
    ],
    [
      ['upload', task, 'r', 'contradiction', path],
      { ok: true, code: 'upload_failed', selected: 1, outcome: 'selected' },
    ],
    [
      ['upload', task, 'r', 'conflict', path],
      { ok: true, code: 'timeout', selected: 1, outcome: 'selected' },
    ],
    [['expect', task, '--resume', '2'], { ok: false, code: 'submission_failed', outcome: 'timeout' }],
    [
      ['expect', task, '--resume', '2'],
      {
        ok: true,
        code: 'ready',
        outcome: 'submitted',
        submission: 'submitted',
        videoId: 'AbCdEf12345',
        visibility: 'public',
        currentUrl: 'https://example.org/private',
      },
    ],
    [
      ['expect', task, '--resume', '2'],
      { ok: true, code: 'ready', outcome: 'ready', upload: 'unknown' },
    ],
    [
      ['expect', task, '--resume', '2'],
      {
        ok: true,
        code: 'ready',
        outcome: 'submitted',
        submission: 'submitted',
        sameDraft: true,
        urls: ['https://x.com/demo/status/7'],
      },
    ],
    [
      ['expect', task, '--resume', '2'],
      {
        ok: true,
        code: 'ready',
        outcome: 'submitted',
        submission: 'submitted',
        urls: ['https://example.org/private?token=private'],
      },
    ],
    [
      ['expect', task, '--resume', '2'],
      { ok: true, code: 'ready', outcome: 'uploaded', selected: 1, upload: 'unknown' },
    ],
    [
      ['expect', task, '--resume', '2'],
      { ok: true, code: 'ready', outcome: 'attached', selected: 1, visibility: 'public' },
    ],
    [
      ['expect', task, '--resume', '2'],
      {
        ok: true,
        code: 'ready',
        outcome: 'submitted',
        submission: 'submitted',
        upload: 'unknown',
        videoId: 'AbCdEf12345',
        visibility: 'public',
      },
    ],
    [['upload', task, 'r', 'choose', path], { ok: true }],
    [
      ['upload', task, 'r', 'choose2', '--expect', 'Ready', path],
      { ok: true, selected: 2, outcome: 'uploaded' },
    ],
    [['field', task, 'r'], { ok: true, outcome: 'timeout', field: { status: 'empty' } }],
    [
      ['batch', task, 'publish'],
      {
        ok: true,
        code: 'ready',
        outcome: 'submitted',
        steps: [
          { op: 'click', phase: 'dispatched' },
          { op: 'expect', phase: 'submitted' },
        ],
        urls: [''],
      },
      JSON.stringify(steps),
    ],
    [['batch', task, 'legacy'], { ok: true }, JSON.stringify([['click', 'Share']])],
    [
      ['batch', task, 'wrong'],
      {
        ok: true,
        code: 'ready',
        outcome: 'ready',
        steps: [
          { op: 'click', phase: 'dispatched' },
          { op: 'expect', phase: 'saved' },
        ],
      },
      JSON.stringify(steps),
    ],
    [['fill', task, 'field', 'edit'], { ok: true }, 'value'],
    [['select', task, 'r', 'select'], { ok: true }, 'checked'],
  ]) {
    const call = e.cli(args, data)
    e.reply(await e.receive(), response)
    const result = await call
    assert.equal(result.ok, false, args[0])
    assert.equal(result.outcome, 'unknown', args[0])
    assert.doesNotMatch(JSON.stringify(result), /private|AbCdEf12345|sameDraft|visibility/)
  }
  for (const [args, data] of [
    [['expect', task, '--resume', '2']],
    [['batch', task, 'verified'], JSON.stringify(steps)],
  ]) {
    const call = e.cli(args, data)
    e.reply(await e.receive(), {
      ok: true,
      outcome: 'submitted',
      code: 'ready',
      submission: 'submitted',
      sameDraft: true,
      ...(data
        ? {
            done: 2,
            steps: [
              { op: 'click', phase: 'dispatched' },
              { op: 'expect', phase: 'submitted' },
            ],
          }
        : {}),
    })
    const result = await call
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.equal(result.sameDraft, true)
    assert.equal(result.urls, undefined)
  }
})

test('a repeated CLI finish verifies an exact closed-task receipt without a grant or another removal', async (t) => {
  const e = await paired(t)
  const launch = e.cli(['start', 'https://example.org/', 'Slow load'])
  const req = await e.receive()
  e.reply(req, { ok: true, task: req.task, state: 'running' })
  const { task } = await launch
  const first = e.cli(['finish', task])
  const closing = await e.receive()
  assert.equal(closing.grant, req.grant)
  e.reply(closing, { ok: true, kept: false })
  assert.equal((await first).kept, false)
  const closed = { ok: true, kept: false, alreadyFinished: true, task }
  for (const response of [
    closed,
    { ...closed, submission: 'unknown' },
    { ...closed, state: 'running' },
    { ...closed, code: 'timeout' },
    { ...closed, outcome: 'attached', selected: 1 },
    { ok: true, state: 'idle' },
    { ...closed, task: 'ffffffffffff' },
  ]) {
    const again = e.cli(['finish', task])
    const check = await Promise.race([e.receive(), again])
    assert.equal(check.op, 'status')
    assert.deepEqual(check.args, { finished: task })
    assert.equal(check.grant, undefined)
    assert.equal(check.task, undefined)
    e.reply(check, response)
    const result = await again
    assert.equal(result.ok, response === closed)
    if (result.ok) assert.deepEqual(result, { ok: true, kept: false, alreadyFinished: true })
  }
})

test('CLI keeps genuine page and region scroll evidence', async (t) => {
  const e = await paired(t)
  const launch = e.cli(['start', 'https://example.org/', 'Scroll', '--interact'])
  const req = await e.receive()
  e.reply(req, { ok: true, task: req.task, state: 'running' })
  const { task } = await launch
  for (const kind of ['page', 'region', 'frame']) {
    const call = e.cli(['scroll', task, 'view', kind, 'down'])
    e.reply(await e.receive(), { ok: true, scroll: kind, outcome: 'ready' })
    assert.equal((await call).ok, true)
  }
})

test('finish requires an explicit close receipt before removing the task grant', async (t) => {
  const e = await paired(t)
  const launch = e.cli(['start', 'https://example.org/', 'Check finish'])
  const req = await e.receive()
  e.reply(req, { ok: true, task: req.task, state: 'running' })
  const { task } = await launch
  for (const reply of [
    { ok: true },
    { ok: true, kept: true },
    { ok: true, kept: false, state: 'running' },
    { ok: true, kept: false, task: 'ffffffffffff' },
    { ok: true, kept: false, code: 'timeout' },
    { ok: true, kept: false, code: 'unknown', alreadyFinished: true },
    { ok: true, kept: false, alreadyFinished: 'false' },
    { ok: true, kept: false, upload: 'uploaded' },
    { ok: false, code: 'ended', state: 'running' },
    { ok: false, code: 'ended', kept: false, upload: 'unknown' },
    { ok: true, kept: false, submission: 'unknown' },
    { ok: true, kept: false, outcome: 'attached', selected: 1 },
    { ok: true, kept: false, submission: 'submitted', outcome: 'submitted', sameDraft: true },
    { ok: true, kept: false },
  ]) {
    const pending = e.cli(['finish', task])
    const closing = await Promise.race([e.receive(), pending])
    assert.equal(closing.grant, req.grant)
    e.reply(closing, reply)
    const got = await pending
    if (reply.kept === false && Object.keys(reply).length === 2) assert.equal(got.ok, true)
    else assert.deepEqual([got.ok, got.code, got.outcome], [false, 'unknown', 'unknown'])
  }
})

test(
  'a real host disconnect after start preserves the original task for recheck on reconnect',
  { timeout: 20000 },
  async (t) => {
    const e = await paired(t)
    const starting = e.cli(['start', 'https://example.org/', 'Interrupted launch'])
    const req = await e.receive()
    await e.stop()
    const lost = await starting
    assert.deepEqual([lost.ok, lost.outcome, lost.task], [false, 'unknown', req.task])
    assert.equal(lost.progressCard, undefined)
    assert.equal(lost.profile, e.profile)
    const next = await e.start(e.profile, e.proof)
    assert.equal((await next.receive()).paired, true)
    const checking = e.cli(['status', lost.task])
    const status = await Promise.race([next.receive(), checking])
    assert.equal(status.op, 'status')
    assert.equal(status.grant, req.grant)
    next.reply(status, { ok: true, state: 'running', task: req.task })
    assert.equal((await checking).state, 'running')
    const done = e.cli(['finish', req.task])
    const closing = await next.receive()
    assert.equal(closing.op, 'finish')
    next.reply(closing, { ok: true, kept: false })
    assert.equal((await done).ok, true)
  },
)

test('an ambiguous start response never authorizes a new task, loses its grant or trusts another ID', async (t) => {
  const e = await paired(t)
  for (const [raw, phase] of [
    [{ ok: true }, 'unknown'],
    [{ ok: true, task: 'ffffffffffff', state: 'running' }, 'unknown'],
    [{ ok: true, state: 'ended' }, 'unknown'],
    [{ ok: false, code: 'disconnected' }, 'unknown'],
    [{ ok: false, code: 'timeout' }, 'timeout'],
  ]) {
    const start = e.cli(['start', 'https://example.org/', 'Check launch'])
    const req = await e.receive()
    e.reply(req, { task: req.task, ...raw })
    const result = await start
    assert.deepEqual([result.ok, result.outcome, result.task], [false, phase, req.task])
    assert.equal(result.progressCard, undefined)
    assert.equal(await readFile(join(e.root, e.profile + '.' + req.task + '.task'), 'utf8'), req.grant)
  }
})
test('bare read, snapshot and stop acknowledgements cannot complete a task or consume its grant', async (t) => {
  const e = await paired(t)
  const start = e.cli(['start', 'https://example.org/', 'Read and stop'])
  const req = await e.receive()
  e.reply(req, { ok: true, state: 'running', task: req.task })
  const { task } = await start
  for (const args of [
    ['read', task],
    ['snapshot', task],
    ['stop', task],
  ]) {
    const pending = e.cli(args)
    e.reply(await e.receive(), { ok: true })
    const result = await pending
    assert.deepEqual([result.ok, result.outcome], [false, 'unknown'], args[0])
    assert.equal(await readFile(join(e.root, e.profile + '.' + task + '.task'), 'utf8'), req.grant)
  }
})
