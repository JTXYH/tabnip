// Summarize only the synthetic evidence written by tests/stability.mjs.
// No site, clipboard, files outside the supplied report or browser is accessed.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const timings = ['cliMs', 'usableMs', 'fieldReadMs', 'probeMs', 'saveMs', 'saveObservedMs']
function distribution(values) {
  assert.ok(values.length && values.every((v) => Number.isFinite(v) && v >= 0))
  const sorted = values.toSorted((a, b) => a - b)
  const nearest = (p) => Number(sorted[Math.ceil(p * sorted.length) - 1].toFixed(2))
  return { p50: nearest(0.5), p95: nearest(0.95), max: nearest(1) }
}

export function summarize({ format, rounds, events, samples }) {
  assert.ok(format === 1 || format === 2)
  const transfer = format === 2 ? 'uploaded' : 'attached'
  assert.ok(Number.isInteger(rounds) && rounds > 0)
  assert.equal(samples.length, rounds)
  const closed = [],
    replay = []
  const errors = {},
    transitions = {}
  const count = (map, key) => {
    map[key] = (map[key] ?? 0) + 1
  }
  let starts = 0,
    finished = 0,
    verifying = 0,
    late = 0,
    recoveredUploads = 0,
    automaticAttachments = 0
  for (const e of events) {
    assert.equal(typeof e.ok, 'boolean')
    assert.ok(Number.isFinite(e.ms) && e.ms >= 0)
    if (e.op === 'start' && e.state === 'approval' && e.ok) starts++
    if (e.op === 'finish' && e.ok) {
      if (!e.alreadyFinished) finished++
      if (e.scenario === 'loading') (e.alreadyFinished ? replay : closed).push(e.ms)
    }
    if (e.op === 'read' && e.ok && e.state === 'verify') verifying++
    if (e.op === 'expect' && e.ok && e.outcome === 'submitted') late++
    if (e.op === 'expect' && e.ok && e.outcome === 'uploaded') recoveredUploads++
    if (e.scenario === 'confirmed' && e.op === 'upload' && e.ok && e.outcome === transfer)
      automaticAttachments++
    if (e.scenario === 'confirmed' && e.op === 'expect')
      assert.deepEqual([e.ok, e.code], [false, 'stale'])
    if (e.scenario === 'post-link-timeout' || e.scenario === 'post-empty')
      assert.equal(e.submission, undefined)
    if (!e.ok) count(errors, e.code)
    if (e.steps?.length) count(transitions, e.steps.join(' → '))
    if (['unknown', 'failed', 'timeout', 'cancelled', 'dispatched', 'loading'].includes(e.outcome))
      assert.equal(e.ok, false, 'An uncertain or failed operation was counted as a success')
  }
  // The 10-second missing composer is exercised once per run.
  assert.equal(starts, 7 * rounds + 1)
  assert.equal(closed.length, rounds)
  assert.equal(replay.length, rounds)
  assert.equal(finished, starts)
  assert.equal(verifying, rounds)
  assert.equal(late, rounds)
  assert.equal(recoveredUploads, rounds)
  assert.equal(automaticAttachments, rounds)
  assert.deepEqual(errors, {
    unknown: 6 * rounds,
    // The successful upload needs no recovery.
    stale: rounds,
    upload_failed: rounds,
    unconfirmed: rounds,
    duplicate: 2 * rounds,
    timeout: rounds + 1,
  })
  assert.deepEqual(transitions, {
    'selected → uploaded': format === 2 ? 2 * rounds : rounds,
    ...(format === 1 ? { 'selected → attached': rounds } : {}),
    'dispatched → ready': 4 * rounds + 1,
    committed: rounds,
    'committed → committed → committed → saved': rounds,
    // One rolled-back input and one blocked repeat with a new ID.
    unknown: 2 * rounds,
    'dispatched → submitted': rounds,
    'dispatched → timeout': rounds + 1,
  })
  return {
    rounds,
    tasks: finished,
    calls: events.length,
    timings: Object.fromEntries(timings.map((k) => [k, distribution(samples.map((s) => s[k]))])),
    loadingFinishMs: distribution(closed),
    repeatedFinishMs: distribution(replay),
    errors,
    transitions,
    inspectedWhileWaiting: verifying,
    resumedWithoutReplay: late,
    recoveredUploads,
    ...(format === 2 ? { automaticUploads: automaticAttachments } : { automaticAttachments }),
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const report = JSON.parse(
    await readFile(process.argv[2] ?? 'dist/test-results/stability.json', 'utf8'),
  )
  console.log(JSON.stringify(summarize(report), null, 2))
}
