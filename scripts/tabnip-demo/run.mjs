// A separate development fixture. Never shipped inside the Chrome extension or Mac app.
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { once } from 'node:events'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { link, card, connection, interval } from './shared.mjs'

const random = (n) => randomBytes(n).toString('hex')
const cli = join(homedir(), '.local/bin/tabnip')
const intervalMs = interval()
const session = random(12),
  key = random(24),
  producer = random(24)
const source = (name) => readFileSync(new URL(name, import.meta.url), 'utf8')
const album = source('album.html').replace(
  '</body>',
  () =>
    '<script data-interval="' +
    intervalMs +
    '" data-token="' +
    producer +
    '">' +
    source('emit.js') +
    '</script></body>',
)
const viewer = card('local')
const albumPath = '/album/' + random(10)
const titles = ['富士山', '托斯卡纳', '罗弗敦群岛']
let profile,
  task,
  waiter,
  pending = false,
  ended = false,
  round = 0,
  phase = 'loading',
  seq = 0,
  frame = null
let terminal = false
function invoke(args, input = '') {
  const proc = spawn(cli, profile ? ['--profile', profile, ...args] : args, {
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  proc.stdin.on('error', () => {})
  proc.stdin.end(input)
  let output = ''
  proc.stdout.on('data', (b) => {
    output += b
  })
  const result = once(proc, 'close')
    .then(() => {
      try {
        return JSON.parse(output)
      } catch {
        return { ok: false, code: 'offline' }
      }
    })
    .catch(() => ({ ok: false, code: 'offline' }))
  return { proc, result }
}
const command = (...args) => invoke(args).result
function state(next, revision = round) {
  if (next !== phase || revision !== round) {
    frame = null
    console.log('Tabnip', next, 'round', revision)
  }
  phase = next
  round = revision
}
function snapshot() {
  const visible = phase === 'running' && frame?.round === round
  return {
    session,
    phase,
    round,
    intervalMs,
    seq,
    page: visible ? frame.page : null,
    image: visible ? frame.image : null,
  }
}
let checking
async function check() {
  if (!task || ended || terminal) return
  if (checking) return checking
  checking = (async () => {
    const info = await command('status', task)
    if (ended || terminal) return
    if (!info.ok || info.task !== task || !Number.isSafeInteger(info.round) || info.round < round) {
      if (['task', 'ended', 'stopped'].includes(info.code)) terminal = true
      state(terminal ? 'ended' : 'offline')
      return
    }
    if (phase === 'requesting' && info.state === 'running' && info.round === round && waiter) return
    state(info.state, info.round)
    if (['paused', 'manual', 'human', 'approval', 'returned'].includes(phase) && !waiter) listen('wait')
  })().finally(() => {
    checking = null
  })
  return checking
}
function listen(op) {
  if (waiter || ended || terminal) return
  const job = invoke(op === 'handoff' ? ['handoff', task, 'other'] : ['wait', task])
  waiter = job
  job.result.then(async (result) => {
    if (ended) return
    console.log('Tabnip', op, result.ok ? result.state : result.code)
    if (!result.ok && !['timeout', 'manual', 'approval', 'paused', 'ended'].includes(result.code))
      terminal = true
    waiter = null
    if (terminal) {
      state('offline')
      return
    }
    // Status owns all transitions, including a timeout or a user cancellation.
    await check()
  })
}
async function control(op, identity) {
  if (!['state', 'request', 'next'].includes(op)) throw Error()
  if (identity && identity.session !== session) throw Error()
  await check()
  if (op === 'state') return snapshot()
  if (
    !task ||
    identity?.round !== round ||
    !Number.isSafeInteger(identity.round) ||
    phase !== 'running' ||
    pending ||
    waiter ||
    ended ||
    terminal
  )
    throw Error()
  pending = true
  try {
    if (op === 'request') {
      state('requesting')
      listen('handoff')
    } else {
      if (!frame || frame.round !== round) throw Error()
      const current = frame.page
      const read = await command('snapshot', task, 'text')
      if (!read.ok || !read.text?.includes(titles[current])) throw Error()
      const controls = await command('snapshot', task, 'controls')
      await check()
      if (
        !controls.ok ||
        !controls.controls.some(([role, name]) => role === 'button' && name === '下一页') ||
        phase !== 'running' ||
        round !== identity.round ||
        current !== frame?.page
      )
        throw Error()
      frame = null
      const plan = [
        ['click', '下一页'],
        ['expect', titles[(current + 1) % titles.length]],
        ['read', 'text'],
      ]
      const result = await invoke(['batch', task, 'demo' + random(6)], JSON.stringify(plan)).result
      await check()
      if (!result.ok) throw Error()
      console.log('Tabnip next verified', current + 1, '->', ((current + 1) % 3) + 1)
    }
    return snapshot()
  } finally {
    pending = false
  }
}
function reply(res, code, data, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type + '; charset=utf-8' })
  res.end(typeof data === 'string' ? data : JSON.stringify(data))
}
async function payload(req, limit) {
  if (req.headers['content-type'] !== 'application/json') throw Error()
  let value = ''
  for await (const chunk of req) {
    value += chunk
    if (value.length > limit) throw Error()
  }
  return JSON.parse(value)
}
let origin, host
const server = createServer(async (req, res) => {
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  )
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Referrer-Policy', 'same-origin')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  try {
    if (
      !host ||
      req.headers.host !== host ||
      ended ||
      (req.headers.origin && req.headers.origin !== origin)
    )
      throw Error()
    if (req.method === 'GET' && req.url === '/card') return reply(res, 200, viewer, 'text/html')
    if (req.method === 'GET' && req.url === albumPath) return reply(res, 200, album, 'text/html')
    if (req.method !== 'POST') throw Error()
    if (req.url === '/api' && req.headers['x-card'] === key) {
      const { op, identity } = await payload(req, 512)
      return reply(res, 200, await control(op, identity))
    }
    if (req.headers['x-album'] !== producer || req.headers.origin !== origin) throw Error()
    if (req.url === '/permit') {
      await check()
      return reply(res, terminal ? 410 : 200, { round: phase === 'running' ? round : null })
    }
    if (req.url === '/frame') {
      if (phase !== 'running') throw Error()
      const value = await payload(req, 220000)
      await check()
      if (
        phase !== 'running' ||
        value.round !== round ||
        ![0, 1, 2].includes(value.page) ||
        typeof value.image !== 'string' ||
        !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(value.image)
      )
        throw Error()
      if (frame?.page !== value.page) console.log('Canvas page', value.page + 1)
      frame = value
      seq++
      return reply(res, 200, { ok: true })
    }
    throw Error()
  } catch {
    reply(res, 403, { error: 'unavailable' })
  }
})
function close() {
  if (ended) return
  ended = true
  frame = null
  if (waiter) waiter.proc.kill()
  server.close()
  server.closeAllConnections()
  try {
    if (connection().key === key) unlinkSync(link)
  } catch {}
}
process.on('SIGINT', close)
process.on('SIGTERM', close)
try {
  const info = await command('doctor')
  if (!info.ok || !/^[a-f0-9]{12}$/.test(info.profile)) throw Error('Check tabnip doctor')
  profile = info.profile
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  host = '127.0.0.1:' + port
  origin = 'http://' + host
  writeFileSync(link, JSON.stringify({ port, key }), { flag: 'wx', mode: 0o600 })
  const started = await command(
    'start',
    origin + albumPath,
    '本机相册预览和接管测试',
    '--interact',
    '--agent',
    'Codex',
    '--name',
    '对话相册',
  )
  if (!started.ok || !/^[0-9a-f]{12}$/.test(started.task)) throw Error('Tabnip: ' + started.code)
  task = started.task
  console.log('Demo task', task)
  await check()
  console.log('Ready', origin)
  console.log('To open this local demo use: node scripts/tabnip-demo/view.mjs')
  console.log('After the test run separately: tabnip --profile ' + profile + ' finish ' + task)
} catch (e) {
  close()
  console.error(e.code === 'EEXIST' ? 'Demo already registered' : e.message)
  process.exitCode = 1
}
