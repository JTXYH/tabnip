import { execFile, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { once } from 'node:events'
import { performance } from 'node:perf_hooks'
import assert from 'node:assert/strict'
import { endianness } from 'node:os'
import { archives } from '../scripts/archives.mjs'

// Use the app from the build under test, even if dist contains an older build.
export function cardServer() {
  if (process.env.TABNIP_PACKAGE !== '1') return resolve('scripts/tabnip-card/mcp.mjs')
  const { version } = JSON.parse(readFileSync('package.json'))
  const checks = readFileSync('dist/SHA256SUMS', 'utf8')
  const arch = checks.includes('-macos-universal.zip') ? 'universal' : process.arch
  const { folder } = archives(resolve('dist'), version, arch)
  return join(folder, 'Tabnip.app/Contents/Resources/card/mcp.mjs')
}

export const hex = (n) => randomBytes(n).toString('hex')
export const binary =
  process.env.TABNIP_PACKAGE === '1'
    ? resolve('dist/tabnip')
    : resolve(
        process.env.CARGO_TARGET_DIR || 'target',
        process.env.BENCH ? 'release' : 'debug',
        'tabnip',
      )
export const extensionId = 'abcdefghijklmnopabcdefghijklmnop'
export function message(obj) {
  const b = Buffer.from(JSON.stringify(obj))
  const header = Buffer.alloc(4)
  header['writeUInt32' + endianness()](b.length)
  return Buffer.concat([header, b])
}
export async function environment({ maxClients, lowFiles = false, cdpClick = true } = {}) {
  // Keep the socket under Darwin's 104-byte sun_path limit, even on CI.
  const dir = await mkdtemp('/tmp/tabnip-')
  const env = { ...process.env, HOME: dir, TABNIP_LANG: 'en' }
  // Simulate a plain shell unless a fixture opts into a specific chat.
  delete env.CODEX_THREAD_ID
  delete env.TABNIP_CARD_CHAT
  const root = join(dir, 'Library/Application Support/Tabnip')
  const manifest = join(
    dir,
    'Library/Application Support/Google/Chrome/NativeMessagingHosts/com.tabnip.host.json',
  )
  const installed = join(root, 'tabnip')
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
  async function start(profile = hex(6), proof = hex(32), id = extensionId, confirmPair = true) {
    const origin = 'chrome-extension://' + id + '/'
    // Only the disposable host gets a small descriptor table. Do not change
    // the runner's limits or those of the CLI processes used for the test.
    const host = lowFiles
      ? spawn('/bin/sh', ['-c', 'ulimit -n 25 && exec "$@"', 'test', installed, origin], { env })
      : spawn(installed, [origin], { env })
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
    let pairRequest
    const receive = () =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error('Timed out waiting for native frame ' + error)),
          5000,
        )
        const done = (obj) => {
          if (obj.event === 'ready') pairRequest = obj.pairRequest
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
    const confirm = (request = pairRequest) => send({ v: 1, op: 'confirmPair', request })
    send({ v: 1, op: 'hello', profile, proof, confirmPair, maxClients, cdpClick })
    async function stop() {
      host.stdin.end()
      await exited
      hosts.delete(host)
    }
    return { profile, proof, confirm, receive, send, reply, host, stop, exited }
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

export async function paired(t, options) {
  const env = await environment(options)
  t.after(() => env.close())
  assert.equal((await env.cli(['install', extensionId])).ok, true)
  const server = await env.start()
  assert.equal((await server.receive()).paired, false)
  server.confirm()
  assert.equal((await server.receive()).event, 'paired')
  return { ...env, ...server }
}

export async function timed(fn) {
  const start = performance.now()
  const value = await fn()
  return { ms: performance.now() - start, value }
}
