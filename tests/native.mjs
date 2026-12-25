import { execFile, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { once } from 'node:events'
import { performance } from 'node:perf_hooks'
import assert from 'node:assert/strict'
import { endianness } from 'node:os'

export const hex = (n) => randomBytes(n).toString('hex')
export const binary =
  process.env.DMT_PACKAGE === '1'
    ? resolve('dist/drivemytab')
    : resolve(
        process.env.CARGO_TARGET_DIR || 'target',
        process.env.BENCH ? 'release' : 'debug',
        'drivemytab',
      )
export const extensionId = 'abcdefghijklmnopabcdefghijklmnop'
export function message(obj) {
  const b = Buffer.from(JSON.stringify(obj))
  const header = Buffer.alloc(4)
  header['writeUInt32' + endianness()](b.length)
  return Buffer.concat([header, b])
}
export async function environment() {
  // Keep the socket under Darwin's 104-byte sun_path limit, even on CI.
  const dir = await mkdtemp('/tmp/dmt-')
  const env = { ...process.env, HOME: dir, DRIVEMYTAB_LANG: 'en' }
  const root = join(dir, 'Library/Application Support/DriveMyTab')
  const manifest = join(
    dir,
    'Library/Application Support/Google/Chrome/NativeMessagingHosts/com.drivemytab.host.json',
  )
  const installed = join(root, 'drivemytab')
  const hosts = new Set()
  function cli(args, input = '', exe = binary) {
    return new Promise((resolve, reject) => {
      const child = execFile(exe, args, { env, timeout: 30000, maxBuffer: 300000 }, (err, stdout) => {
        try {
          const value = JSON.parse(stdout)
          assert.equal(value.ok, !err)
          resolve(value)
        } catch {
          reject(new Error('CLI returned no valid status for ' + args[0]))
        }
      })
      child.stdin.on('error', () => {})
      child.stdin.end(input)
    })
  }
  async function start(profile = hex(6), proof = hex(32), code = '31415926', id = extensionId) {
    const host = spawn(installed, ['chrome-extension://' + id + '/'], { env })
    hosts.add(host)
    const exited = once(host, 'exit')
    let error = ''
    host.stderr.on('data', (buf) => {
      error += buf.toString().slice(0, 80)
    })
    host.stdin.on('error', () => {})
    const arrived = [],
      waits = []
    let all = Buffer.alloc(0)
    host.stdout.on('data', (data) => {
      all = Buffer.concat([all, data])
      while (all.length >= 4) {
        const n = all['readUInt32' + endianness()](0)
        if (all.length < 4 + n) break
        const item = JSON.parse(all.subarray(4, n + 4))
        all = all.subarray(4 + n)
        if (waits.length) waits.shift()(item)
        else arrived.push(item)
      }
    })
    const receive = () =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error('Timed out waiting for native frame ' + error)),
          5000,
        )
        const done = (obj) => {
          clearTimeout(timer)
          resolve(obj)
        }
        if (arrived.length) done(arrived.shift())
        else waits.push(done)
      })
    function send(value) {
      host.stdin.write(message(value))
    }
    function reply(req, result) {
      send({ v: 1, id: req.id, result })
    }
    send({ v: 1, op: 'hello', profile, proof, code })
    async function stop() {
      host.stdin.end()
      await exited
      hosts.delete(host)
    }
    return { profile, proof, code, receive, send, reply, host, stop, exited }
  }
  async function close() {
    for (const proc of hosts) {
      if (proc.exitCode === null && proc.signalCode === null) {
        const exit = once(proc, 'exit')
        proc.kill()
        await exit
      }
    }
    await rm(dir, { recursive: true, force: true })
  }
  return { dir, root, manifest, installed, cli, start, close, env }
}

export async function paired(t) {
  const env = await environment()
  t.after(() => env.close())
  assert.equal((await env.cli(['install', extensionId])).ok, true)
  const server = await env.start()
  assert.equal((await server.receive()).paired, false)
  assert.equal((await env.cli(['pair'], server.code)).ok, true)
  assert.equal((await server.receive()).event, 'paired')
  return { ...env, ...server }
}

export async function timed(fn) {
  const start = performance.now()
  const value = await fn()
  return { ms: performance.now() - start, value }
}
