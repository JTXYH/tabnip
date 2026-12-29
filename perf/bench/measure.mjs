import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cp, mkdir, readFile, writeFile, readdir, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { environment, timed } from '../../tests/native.mjs'
import { popup } from '../../tests/popup.mjs'
import { muteNotifications } from '../../tests/settings.mjs'

// Desktop adapter for the default huashu-flash protocol. A throwaway
// persistent context is required for MV3, the popup and Native Messaging.
assert.equal(process.env.TABNIP_ISOLATED_TEST, '1', 'Requires TABNIP_ISOLATED_TEST=1')
assert.equal(process.platform, 'darwin')
const [saveAs, root = 'dist'] = process.argv.slice(2)
assert.match(saveAs ?? '', /^[A-Za-z0-9_-]{1,32}$/)
const out = resolve('dist/bench', saveAs)
const samples = 10
const plan = [
  ['fill', 'Search', 'Alpha'],
  ['select', 'Filter', 'Popular'],
  ['click', 'Query'],
  ['expect', 'New results'],
  ['read', 'text', 'New results'],
]
const fixture = `<!doctype html><meta charset="utf-8"><title>Catalog</title>
<style>p{margin:0}body{font:16px/24px system-ui}</style>
<h1>Catalog</h1><input type="search" aria-label="Search">
<select aria-label="Filter"><option>Recent</option><option>Popular</option></select>
<button id="query">Query</button><p id="result">Old results</p>
<input type="password" value="test-only-value">
<script>window.count=0
document.getElementById('query').onclick=()=>{window.count++; document.getElementById('result').textContent='New results'}
</script>`
const probe = `const meter=window.meter={longtask:0}
new PerformanceObserver(l=>{for(const e of l.getEntries()) meter.longtask+=e.duration}).observe({type:'longtask',buffered:true})
const observer=new MutationObserver(()=>{
  const el=document.querySelector('#connect:not(:disabled)')
  if(el && el.offsetWidth && !meter.dom) {
    meter.dom=performance.now()
    observer.disconnect()
    requestAnimationFrame(function tick(){
      if(el.offsetWidth && !el.disabled) meter.ready=performance.now()
      else requestAnimationFrame(tick)
    })
  }
})
observer.observe(document,{subtree:true,childList:true,attributes:true})`

async function measure(index) {
  const binary = resolve(root, 'tabnip')
  const e = await environment()
  const output = join(out, 'screenshots')
  const ext = join(e.dir, 'extension')
  const values = {}
  let ctx
  try {
    delete e.env.TABNIP_LANG
    await mkdir(output, { recursive: true })
    await cp(resolve(root, 'extension'), ext, { recursive: true })
    const manifest = JSON.parse(await readFile(join(ext, 'manifest.json')))
    assert.equal(manifest.optional_host_permissions, undefined)
    assert.deepEqual(manifest.host_permissions, ['https://*/*', 'http://*/*'])
    const html = join(ext, 'popup.html')
    await writeFile(
      html,
      (await readFile(html, 'utf8')).replace('<head>', '<head><script src="meter.js"></script>'),
    )
    await writeFile(join(ext, 'meter.js'), probe)
    const cli = (args, body = '') => e.cli(args, body, binary)
    async function time(key, fn) {
      const result = await timed(fn)
      values[key] = result.ms
      return result.value
    }
    const env = { ...e.env, TABNIP_LANG: 'en' }
    const [width, height] = index !== samples ? [1440, 900] : [1024, 740]
    const dimension = String(width)
    const dir = join(e.dir, 'Library/Application Support/Google/Chrome')
    ctx = await chromium.launchPersistentContext(dir, {
      env,
      headless: true,
      executablePath: chromium.executablePath(),
      viewport: null,
      timeout: 30000,
      args: [
        '--disable-extensions-except=' + ext,
        '--load-extension=' + ext,
        '--no-first-run',
        '--disable-background-networking',
        '--disable-sync',
        '--disable-component-update',
        '--host-resolver-rules=MAP * ~NOTFOUND',
        '--no-default-browser-check',
        '--window-size=' + width + ',' + height,
      ],
    })
    const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'))
    const id = new URL(worker.url()).host
    const installed = await cli(['install', id])
    assert.equal(installed.code, 'installed')
    values.http = 0
    await ctx.route('**/*', async (route) => {
      if (route.request().url().startsWith('chrome-extension://')) return route.continue()
      if (!route.request().url().startsWith('https://catalog.test/')) return route.abort()
      values.http++
      // Playwright route.fulfill bypasses native network throttling. Apply the
      // Fast 4G delay to every intercepted synthetic HTTP request explicitly.
      const upload = Buffer.byteLength(route.request().url())
      await delay(
        20 +
          1000 *
            (upload / ((3 * 1024 * 1024) / 8) + Buffer.byteLength(fixture) / ((4 * 1024 * 1024) / 8)),
      )
      await route.fulfill({ contentType: 'text/html; charset=utf-8', body: fixture })
    })
    await muteNotifications(worker)
    const ui = await popup(ctx, worker, output)
    await ui.open()
    await ui.until('window.meter?.ready')
    await delay(500)
    const metrics = await ui.read(`(()=>{
      const resources=performance.getEntriesByType('resource').filter(r=>!r.name.endsWith('meter.js'))
      return {...window.meter,
        resources:resources.map(r=>[r.name.split('/').at(-1),r.responseEnd]),
        fcp:performance.getEntriesByName('first-contentful-paint')[0]?.startTime,
        external:resources.filter(r=>!r.name.startsWith('chrome-extension://')).length}
    })()`)
    // An attached handler can predate first paint. Never report the earlier
    // timestamp as interactive. Resource Timing may omit extension assets.
    assert.ok(metrics.fcp > 0)
    Object.assign(values, metrics, { frame: metrics.ready, ready: Math.max(metrics.fcp, metrics.ready) })
    assert.equal(metrics.external, 0)
    await time('connect', async () => {
      await ui.click('connect')
      return ui.until('!!document.getElementById("confirmPair")')
    })
    await ui.click('confirmPair')
    await ui.until('!!document.querySelector("[data-phase=idle] #setupAutomatic")')
    const shot = async (name) => {
      if (index !== 0 && index !== samples) return
      await delay(80)
      await ui.shot(name + '-' + dimension)
    }
    await shot('standby')
    await time('help', async () => {
      const text = execFileSync(binary, ['--help'], { encoding: 'utf8', env: e.env })
      assert.match(text, /batch TASK ID/)
    })
    assert.equal((await time('doctor', () => cli(['doctor']))).code, 'connected')
    const start = await time('start', () =>
      cli(['start', 'https://catalog.test/query', 'Browse catalog', '--interact']),
    )
    assert.equal(start.state, 'approval')
    const task = start.task
    await ui.until('!!document.querySelector("[data-op=approve]")')
    await shot('approve')
    await worker.evaluate(() => {
      globalThis.counts = {}
      for (const [api, method] of [
        ['windows', 'get'],
        ['runtime', 'getContexts'],
        ['permissions', 'contains'],
        ['scripting', 'executeScript'],
      ]) {
        const call = chrome[api][method].bind(chrome[api])
        chrome[api][method] = (...args) => {
          globalThis.counts[method] = (globalThis.counts[method] ?? 0) + 1
          return call(...args)
        }
      }
    })
    const batch = (key) => cli(['batch', task, key], JSON.stringify(plan))
    const expected = {
      ok: true,
      done: 5,
      code: 'ready',
      outcome: 'ready',
      steps: [
        { op: 'fill', phase: 'committed' },
        { op: 'select', phase: 'committed' },
        { op: 'click', phase: 'dispatched' },
        { op: 'expect', phase: 'ready' },
        { op: 'read', phase: 'ready' },
      ],
      message: 'Expected target appeared.',
      text: 'New results',
    }
    const firstResult = await time('firstResult', async () => {
      await ui.click('approve')
      assert.equal((await cli(['wait', task, '5'])).state, 'running')
      return time('coldBatch', () => batch('cold'))
    })
    assert.deepEqual(firstResult, expected)
    const active = ctx.pages().find((p) => p.url().startsWith('https://catalog.test/query'))
    assert.ok(active)
    assert.equal(await active.evaluate(() => window.count), 1)
    const snap = () => cli(['snapshot', task, 'controls'])
    const controls = await time('snapshot', snap)
    assert.deepEqual(controls, {
      ok: true,
      done: 1,
      outcome: 'ready',
      controls: [
        ['searchbox', 'Search'],
        ['select', 'Filter', 'Recent', 'Popular'],
        ['button', 'Query'],
      ],
    })
    const reset = () =>
      active.evaluate(() => (document.getElementById('result').textContent = 'Old results'))
    await reset()
    await worker.evaluate(() => {
      globalThis.counts = {}
    })
    assert.deepEqual(await time('batch', () => batch('warm')), expected)
    const calls = await worker.evaluate(() => globalThis.counts)
    values.injections = calls.executeScript
    values.checks = Object.values(calls).reduce((sum, value) => sum + value, 0)
    assert.ok(values.injections >= 1)
    await active.evaluate(() => {
      const section = document.createElement('section')
      section.innerHTML = '<p><span>Catalog entry for browsing</span></p>'.repeat(1400)
      document.body.append(section)
    })
    assert.deepEqual(await time('largeSnapshot', snap), controls)
    await reset()
    assert.deepEqual(await time('largeBatch', () => batch('large')), expected)
    assert.equal(await active.evaluate(() => window.count), 3)
    assert.equal(values.http, 1)
    const wait = cli(['handoff', task, 'confirm', '20'])
    await ui.until(
      '!!document.querySelector("[data-op=take]") && !!document.querySelector(".waiting i")',
    )
    await ui.click('take')
    await delay(150)
    assert.equal((await cli(['read', task])).code, 'manual')
    await ui.open()
    await ui.until('!!document.querySelector("[data-op=give]")')
    await shot('human')
    const response = await time('handoff', async () => {
      await ui.click('give')
      return wait
    })
    assert.equal(response.state, 'running')
    assert.deepEqual(await snap(), controls)
    assert.deepEqual(await time('finish', () => cli(['finish', task])), { ok: true, kept: false })
    values.golden = createHash('sha256')
      .update(JSON.stringify([controls, firstResult]))
      .digest('hex')
    return values
  } finally {
    try {
      if (ctx) await ctx.close()
    } finally {
      await e.close()
    }
  }
}

function summary(rows) {
  const keys = Object.keys(rows[0]).filter((key) => typeof rows[0][key] === 'number')
  const result = {}
  for (const key of keys) {
    const sorted = rows.map((row) => row[key]).sort((a, b) => a - b)
    const q = (p) => {
      const n = p * (sorted.length - 1)
      const a = Math.floor(n)
      return Number((sorted[a] + (sorted[Math.ceil(n)] - sorted[a]) * (n - a)).toFixed(3))
    }
    result[key] = { p50: q(0.5), p75: q(0.75), p95: q(0.95) }
  }
  return result
}
const ext = join(root, 'extension')
const version = JSON.parse(await readFile(join(ext, 'manifest.json'))).version
assert.equal(
  execFileSync(resolve(root, 'tabnip'), ['--version'], { encoding: 'utf8' }).trim(),
  'Tabnip ' + version,
)
let bytes = 0
for (const file of await readdir(ext, { recursive: true })) {
  const meta = await stat(join(ext, file))
  if (meta.isFile()) bytes += meta.size
}
const rows = []
for (let i = 0; i <= samples; i++) {
  const row = await measure(i)
  assert.equal(row.golden, '112a08e913f58bc011577fc50291673bc10e7150297979fc6f501f591ecd29ed')
  if (i === samples) continue
  rows.push(row)
  console.log(
    i + 1,
    'ready',
    row.ready.toFixed(1),
    'first',
    row.firstResult.toFixed(1),
    'batch',
    row.batch.toFixed(1),
    'large',
    row.largeBatch.toFixed(1),
  )
}
assert.equal(rows.length, samples)
const data = {
  version,
  url: 'tabnip://local',
  rows,
  summary: summary(rows),
  extension: bytes,
  cli: (await stat(join(root, 'tabnip'))).size,
}
await writeFile(join(out, 'result.json'), JSON.stringify({ results: { A: data } }, null, 2))
console.log(data.summary)
