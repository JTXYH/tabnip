// Isolate local IPC cost from model, Chrome and desktop rendering time.
import { execFileSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { performance } from 'node:perf_hooks'
import assert from 'node:assert/strict'

process.env.BENCH = '1'
const { environment, extensionId, hex } = await import('./native.mjs')
const e = await environment()
const samples = 100
const seconds = Number(process.env.IDLE_SECONDS || 3)
if (!Number.isInteger(seconds) || seconds < 1 || seconds > 3600) throw new Error('Invalid IDLE_SECONDS')

function measure(pid) {
  const [time, rss] = execFileSync('/bin/ps', ['-p', String(pid), '-o', 'time=,rss='], {
    encoding: 'utf8',
  })
    .trim()
    .split(/\s+/)
  const cpu = time.split(':').reduce((a, c) => a * 60 + Number(c), 0)
  return { cpuSeconds: cpu, rssKiB: Number(rss) }
}

try {
  assert.equal((await e.cli(['install', extensionId])).ok, true)
  const host = await e.start()
  const hello = await host.receive()
  host.confirm()
  assert.equal((await host.receive()).event, 'paired')
  const starting = e.cli(['start', 'https://example.test', 'Measure local response'])
  const req = await host.receive()
  host.reply(req, { ok: true, state: 'approval', task: req.task })
  const { task } = await starting
  const ms = []
  for (let i = 0; i < samples; i++) {
    const waiting = e.cli(['wait', task, '5'])
    const wait = await host.receive()
    assert.equal(wait.op, 'wait')
    const ticket = hex(16)
    const start = performance.now()
    host.reply(wait, { ok: true, state: 'returned', ticket })
    const ack = await host.receive()
    assert.equal(ack.args.ticket, ticket)
    host.reply(ack, { ok: true, state: 'running' })
    assert.equal((await waiting).state, 'running')
    ms.push(performance.now() - start)
  }
  ms.sort((a, b) => a - b)
  console.log(
    JSON.stringify({ samples, acknowledgementMs: { p50: ms[49], p95: ms[94], max: ms.at(-1) } }),
  )
  // Same transport as an unsolicited return from the task bar, including
  // the host's local grant lookup. This excludes extension/UI scheduling.
  if (hello.returnReceipt) {
    const receipts = []
    for (let i = 0; i < samples; i++) {
      const ticket = hex(16)
      const start = performance.now()
      host.send({ v: 1, op: 'return', task, grant: req.grant, ticket })
      const ack = await host.receive()
      receipts.push(performance.now() - start)
      assert.equal(ack.op, 'ack')
      assert.equal(ack.task, task)
      assert.equal(ack.args.ticket, ticket)
      host.reply(ack, { ok: true, state: 'running' })
    }
    receipts.sort((a, b) => a - b)
    console.log(
      JSON.stringify({
        samples,
        hostReceiptMs: { p50: receipts[49], p95: receipts[94], max: receipts.at(-1) },
      }),
    )
  }
  const end = e.cli(['finish', task])
  host.reply(await host.receive(), { ok: true })
  await end
  await delay(200)
  const before = measure(host.host.pid)
  await delay(seconds * 1000)
  const after = measure(host.host.pid)
  console.log(JSON.stringify({ idleSeconds: seconds, before, after }))
  await host.stop()
  assert.equal((await e.cli(['uninstall'])).ok, true)
} finally {
  await e.close()
}
