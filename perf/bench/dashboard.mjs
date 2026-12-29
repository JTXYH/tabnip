// Synthetic worker cost only. No browser, sockets, network or user storage.
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { performance } from 'node:perf_hooks'
import { defaults, limits } from '../../dist/extension/limits.js'
import { ActivityHistory } from '../../dist/extension/history.js'
import { DashboardFeed } from '../../dist/extension/dashboard-feed.js'
import { Sites } from '../../dist/extension/sites.js'

const config = process.argv.includes('--max')
  ? { ...defaults, historyRows: limits.historyRows.max, historySteps: limits.historySteps.max }
  : defaults
const { historyRows: maxRows, historySteps: maxSteps } = config
// Keep the sample comparable with previous measurements regardless of user limits.
const maxTasks = 8
const results = {}
function measure(name, iterations, operation) {
  const times = []
  for (let i = 0; i < iterations + 20; i++) {
    const start = performance.now()
    operation(i)
    if (i >= 20) times.push(performance.now() - start)
  }
  times.sort((a, b) => a - b)
  const at = (q) => Number(times[Math.ceil(q * iterations) - 1].toFixed(4))
  results[name] = { iterations, p50Ms: at(0.5), p95Ms: at(0.95) }
}

const tasks = Array.from({ length: maxTasks }, (_, id) => ({
  id: String(id),
  round: 2,
  phase: 'running',
  name: 'Example ' + id,
  origin: 'https://test.example',
  page: {},
}))
const domains = Array.from({ length: 10000 }, (_, n) => 'shop-' + n + '.test')
let writes = 0,
  reads = 0,
  replies = 0,
  dbSize = 0
const log = new ActivityHistory(
  async (data) => {
    writes++
    dbSize = Buffer.byteLength(JSON.stringify(data))
  },
  () => {},
)
log.restore(undefined, undefined, config)
const feed = new DashboardFeed(
  () => {
    reads++
    return tasks.map(({ id, round, name, phase }) => ({
      id,
      round,
      name,
      phase,
      domain: 'test.example',
      hasPage: true,
      progress: { step: (reads % 16) + 1, total: 16, op: 'read' },
    }))
  },
  () => {
    replies++
  },
)
globalThis.chrome = { declarativeNetRequest: { updateSessionRules: async () => {} } }
const sites = new Sites()
await sites.restore(domains)
try {
  measure('1000 checks against 10000 domains', 200, () => {
    for (let i = 0; i < 1000; i++)
      assert.equal(sites.denies('sub.shop-' + i * 11 + '.test'), i * 11 < domains.length)
  })
  measure('1000 read events with dashboard closed', 200, () => {
    for (let i = 0; i < 1000; i++) {
      log.record(tasks[i % maxTasks], 'read')
      feed.activity()
    }
  })
  assert.equal(reads, 0)
  assert.equal(writes, 0)
  feed.observe('dashboard')
  measure('1000 read events plus one visible flush', 200, () => {
    for (let i = 0; i < 1000; i++) {
      log.record(tasks[i % maxTasks], 'read')
      feed.activity()
    }
    feed.flush()
  })
  assert.equal(replies, 221)
  assert.equal(writes, 0)
  for (const t of tasks) assert.equal(log.current(t).steps.length, maxSteps)
  feed.forget('dashboard')
  for (let n = 0; n < maxRows; n++) {
    const task = { ...tasks[n % maxTasks] }
    for (let i = 0; i < maxSteps; i++) log.record(task, 'select')
    log.finish(task)
  }
  await setImmediate()
  assert.equal(log.rows.length, maxRows)
  assert.equal(writes, maxRows)
  const summary = Buffer.byteLength(JSON.stringify(log.rows))
  measure('serialize ' + maxRows + ' history summaries', 300, () => JSON.stringify(log.rows))
  console.log(
    JSON.stringify(
      { results, records: maxRows, maxSteps, serializedBytes: dbSize, summaryBytes: summary },
      null,
      2,
    ),
  )
} finally {
  await log.configure(0, true)
  delete globalThis.chrome
}
