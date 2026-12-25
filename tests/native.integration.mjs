import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, writeFile, stat, readdir, symlink, chmod } from 'node:fs/promises'
import { join } from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import { createConnection } from 'node:net'
import { once } from 'node:events'
import { environment, paired, message, binary, extensionId, hex } from './native.mjs'

test('automatic fallback and both CLI locales', () => {
  for (const [lang, expected] of [
    ['zh', '用法'],
    ['en', 'Usage'],
  ]) {
    const output = execFileSync(binary, ['--help'], {
      env: { ...process.env, DRIVEMYTAB_LANG: lang },
      encoding: 'utf8',
    })
    assert.ok(output.includes(expected))
  }
})

test('settings receives current-host resource samples only after pairing', async (t) => {
  const e = await environment()
  t.after(e.close)
  assert.ok((await e.cli(['install', extensionId])).ok)
  const host = await e.start()
  assert.equal((await host.receive()).metrics, true)
  host.send({ op: 'metrics', v: 1 })
  assert.ok((await e.cli(['pair'], host.code)).ok)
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
  const bad = await e.start(hex(6), hex(32), '12345678', 'a'.repeat(32))
  assert.equal((await bad.exited)[0], 1)
  assert.equal((await e.cli(['install', 'a'.repeat(32)])).code, 'registration')
  await writeFile(e.manifest, '{}')
  assert.equal((await e.cli(['uninstall'])).ok, false)
  assert.equal(String(await readFile(e.manifest)), '{}')
})

test('one-time pairing, file modes, restricted client and conservative uninstall', async (t) => {
  const e = await paired(t)
  for (const name of ['.key', '.sock', '.lock'])
    assert.equal((await stat(join(e.root, e.profile + name))).mode & 0o777, 0o600)
  const socket = createConnection(join(e.root, e.profile + '.sock'))
  await once(socket, 'connect')
  socket.write(message({ v: 1, op: 'status', auth: hex(32) }))
  const [data] = await once(socket, 'data')
  assert.equal(JSON.parse(data.subarray(4)).code, 'unpaired')
  socket.destroy()
  assert.equal((await e.cli(['pair'], e.code)).code, 'pair_expired')
  assert.equal((await e.cli(['uninstall'])).code, 'busy')
  assert.equal((await e.cli(['forget', e.profile])).code, 'busy')
  const doctor = e.cli(['doctor'])
  const ping = await e.receive()
  assert.equal(ping.op, 'status')
  assert.equal(ping.auth, undefined)
  e.reply(ping, { ok: true, state: 'idle', extensionVersion: '0.0.1' })
  const info = await doctor
  assert.equal(info.code, 'connected')
  assert.equal(info.hostLanguage, undefined)
  assert.ok(info.message.length)
  e.env.DRIVEMYTAB_LANG = 'zh'
  const translated = e.cli(['doctor'])
  e.reply(await e.receive(), { ok: true, state: 'idle', extensionVersion: info.extensionVersion })
  const alternate = await translated
  assert.notEqual(alternate.message, info.message)
  assert.equal(alternate.hostLanguage, undefined)
  delete e.env.DRIVEMYTAB_LANG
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

test('simultaneous profiles, rate-limited code and invalid frame', async (t) => {
  const e = await paired(t)
  const other = await e.start()
  assert.equal((await other.receive()).paired, false)
  assert.equal((await e.cli(['doctor'])).code, 'multiple')
  for (let i = 0; i < 5; i++)
    assert.equal((await e.cli(['--profile', other.profile, 'pair'], '12345678')).code, 'pair_code')
  assert.equal((await e.cli(['--profile', other.profile, 'pair'], other.code)).code, 'pair_expired')
  other.host.stdin.write(Buffer.alloc(4, 255))
  await other.exited
  assert.deepEqual((await e.cli(['profiles'])).profiles, [e.profile])
})

test('task credentials stay local, return receipt is acknowledged once, concurrent status works', async (t) => {
  const e = await paired(t)
  const started = e.cli(['start', 'https://example.org/', 'View product', '--interact'])
  const req = await e.receive()
  assert.equal(req.op, 'start')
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
  const input = e.cli(['fill', task, 'field', 'step-1'], '汉字\n')
  const filling = await e.receive()
  assert.equal(filling.args.value, '汉字')
  e.reply(filling, { ok: true })
  assert.equal((await input).ok, true)
  const finish = e.cli(['finish', task])
  e.reply(await e.receive(), { ok: true })
  await finish
  await assert.rejects(stat(key))
  assert.equal((await e.cli(['wait', task])).code, 'task')
})

test('a closed terminal cancels its long request and a fresh CLI can wait again', async (t) => {
  const e = await paired(t)
  const request = e.cli(['start', 'https://example.org/', 'Local fixture'])
  const first = await e.receive()
  e.reply(first, { ok: true, task: first.task, state: 'approval' })
  const { task } = await request
  const cancelled = new Set()
  for (const args of [
    ['wait', task, '600'],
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
  await chmod(key, 0o644)
  assert.equal((await e.cli(['doctor'])).code, 'unpaired')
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
  assert.ok(!(await readdir(e.root)).some((path) => path.endsWith('.task')))
})

test('macOS pairing suppresses terminal echo', { skip: process.platform !== 'darwin' }, async (t) => {
  const e = await environment()
  t.after(e.close)
  assert.ok((await e.cli(['install', extensionId])).ok)
  const server = await e.start()
  assert.equal((await server.receive()).paired, false)
  // Darwin script(1) requires a real pipe, not a Node socketpair. Pass the
  // executable as a positional argument, with no input in the shell program.
  const tty = spawn(
    '/bin/sh',
    ['-c', '/bin/cat | /usr/bin/script -q /dev/null "$1" pair', 'dmt-test', binary],
    { env: e.env, timeout: 8000 },
  )
  const exit = once(tty, 'exit')
  let output = '',
    sent = false
  tty.stderr.on('data', (chunk) => {
    output += chunk
  })
  tty.stdout.on('data', (chunk) => {
    output += chunk
    if (!sent && output.includes('> ')) {
      sent = true
      tty.stdin.end(server.code + '\n')
    }
  })
  tty.stdin.on('error', () => {})
  assert.equal((await exit)[0], 0, output.replaceAll(server.code, '[redacted]'))
  assert.ok(sent)
  assert.ok(!output.includes(server.code))
  assert.equal((await server.receive()).event, 'paired')
})
