import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { environment } from './native.mjs'
import { popup } from './popup.mjs'
import { inspectSettings, muteNotifications, checkStandby, checkReload } from './settings.mjs'
import { cp, mkdir, writeFile, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

// Opt-in, disposable, headless macOS integration test. The product never
// imports Playwright. All pages and user credentials here are synthetic.
assert.equal(process.env.DMT_ISOLATED_TEST, '1', 'Requires DMT_ISOLATED_TEST=1')
assert.equal(process.platform, 'darwin')
const count = Number(process.env.DMT_LOOPS || 1)
assert.ok(Number.isInteger(count) && count >= 1 && count <= 100)
const idleSeconds = Number(process.env.DMT_BACKGROUND_SECONDS || 0)
assert.ok(Number.isInteger(idleSeconds) && idleSeconds >= 0 && idleSeconds <= 600)
const smoke = process.env.DMT_MANIFEST_ONLY === '1'
const automatic = process.env.DMT_AUTO_TEST === '1'
assert.ok(!smoke || !automatic)
assert.ok(!smoke || !idleSeconds, 'The idle check needs an approved fixture task')
const e = await environment()
let ctx
try {
  const chromeDir = join(e.dir, 'Library/Application Support/Google/Chrome')
  // Use the exact unpacked distribution for registration in the smoke test.
  const extensionPath = smoke ? resolve('dist/extension') : join(e.dir, 'extension')
  if (!smoke) await cp(resolve('dist/extension'), extensionPath, { recursive: true })
  const out = resolve('dist/test-results')
  await mkdir(out, { recursive: true })
  const manifest = JSON.parse(await readFile(join(extensionPath, 'manifest.json')))
  assert.equal(manifest.host_permissions, undefined)
  assert.deepEqual(manifest.optional_host_permissions, ['https://*/*'])
  // Only the temporary copy gets test grants. Native permission sheets
  // remain a manual check. The fixture profile never reaches the network.
  if (!smoke) {
    manifest.host_permissions = [automatic ? 'https://*/*' : 'https://catalog.test/*']
    await writeFile(join(extensionPath, 'manifest.json'), JSON.stringify(manifest))
  }
  const env = { ...e.env }
  delete env.DRIVEMYTAB_LANG
  if (['en', 'zh'].includes(process.env.DMT_LANGUAGE)) env.DRIVEMYTAB_LANG = process.env.DMT_LANGUAGE
  const cft = chromium.executablePath()
  ctx = await chromium.launchPersistentContext(chromeDir, {
    env,
    headless: true,
    executablePath: cft,
    colorScheme: process.env.DMT_DARK ? 'dark' : 'light',
    viewport: null,
    timeout: 20000,
    args: [
      ...(process.env.DMT_DARK ? ['--force-dark-mode'] : []),
      '--disable-extensions-except=' + extensionPath,
      '--load-extension=' + extensionPath,
      '--no-first-run',
      '--disable-background-networking',
      '--disable-sync',
      '--disable-component-update',
      '--host-resolver-rules=MAP * ~NOTFOUND',
      '--no-default-browser-check',
      '--window-size=1024,740',
    ],
  })
  ctx.setDefaultTimeout(4000)
  const errors = []
  ctx.on('weberror', (err) => errors.push(err.error().message))
  const daily = ctx.pages()[0]
  const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker', { timeout: 8000 }))
  const id = new URL(worker.url()).host
  await muteNotifications(worker)
  assert.match(id, /^[a-p]{32}$/)
  if (smoke) await writeFile(join(out, 'unpacked-id.txt'), id + '\n')
  console.log('chrome', ctx.browser()?.version(), 'worker loaded', !!id)
  const installed = await e.cli(['install', id])
  assert.equal(installed.code, 'installed')
  const fixture = `<!doctype html><html><head><meta charset="utf-8"><title>Catalog · 7</title>
    <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E%3C/svg%3E"></head>
    <style>body {margin:7vh 8vw;font:16px system-ui} h1{margin-bottom:6vh} input,select,button {padding:10px 14px;height:7vh;margin:0 1vw 2vh 0;border-radius:6px;box-sizing:border-box;} input{width:34vw} select{width:15vw} #find{width:15vw} #lock{position:absolute;top:52vh;left:55vw;width:20vw}p{margin:3vh 0}</style>
    <body><h1>Sample catalog</h1><input id="search" type="search" placeholder="Search">
    <select id="filter" aria-label="Filter"><option>Recent</option><option>Popular</option></select>
    <button id="find">Query</button><button id="lock">Search details</button>
    <p id="result">Old results</p><p id="account"></p><input type="password" value="sample-only">
    <div style="height:1800px"></div>
    <script>
    window.attempts=0
    account.innerText=localStorage.getItem('login')||'Guest'
    findButton=document.getElementById('find')
    findButton.onclick=()=>{window.attempts++; result.innerText='New results'}
    lock.onclick=event=>{window.attempts++;if(event.isTrusted) result.innerText='Manual result'}
    </script></body></html>`
  await ctx.route('**/*', (route) => {
    if (route.request().url().startsWith('chrome-extension://')) return route.continue()
    if (route.request().url().startsWith('https://blocked.test/'))
      return route.fulfill({ contentType: 'text/plain', body: 'fixture' })
    if (['catalog.test', 'mirror.test'].includes(new URL(route.request().url()).hostname))
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: fixture })
    return route.abort()
  })
  await daily.goto('https://catalog.test/daily')
  await daily.evaluate(() => localStorage.setItem('login', 'Signed in sample'))
  await daily.bringToFront()

  const grants = await worker.evaluate(() => chrome.permissions.getAll())
  assert.deepEqual(grants.origins ?? [], smoke ? [] : manifest.host_permissions)
  const { open: popupOpen, read, click, until, buttons, shot } = await popup(ctx, worker, out)
  await popupOpen()
  await until('!!document.getElementById("connect")')
  await shot('welcome')
  await click('connect')
  const pin = await until('document.querySelector(".pin")?.textContent')
  assert.equal((await e.cli(['pair'], pin)).code, 'paired')
  await until('!!document.querySelector("#prepare:not(:disabled)")')
  const doctor = await e.cli(['doctor'])
  assert.equal(doctor.code, 'connected')
  for (const key of ['cliVersion', 'hostVersion', 'extensionVersion'])
    assert.equal(doctor[key], manifest.version)
  await shot('ready')
  await click('prepare')
  await until('document.body.dataset.phase==="idle"&&!document.getElementById("prepare")')
  await shot('standby')
  await checkStandby({ ctx, worker, daily, e, popupOpen, click, read, until, shot })
  const initial = await daily.evaluate(() => [
    document.head.innerHTML,
    location.href,
    document.scrollingElement.scrollTop,
  ])
  const start = await e.cli([
    'start',
    'https://catalog.test/query',
    env.DRIVEMYTAB_LANG === 'en' ? 'Browse the catalog' : '查看商品目录',
    '--interact',
  ])
  const notices = () => worker.evaluate(() => globalThis.notices)
  assert.deepEqual(await notices(), [])
  await until('!!document.getElementById("approve")')
  await worker.evaluate(() => {
    globalThis.windowsLog = []
    chrome.windows.onFocusChanged.addListener((id) => globalThis.windowsLog.push(['focus', id]))
    chrome.windows.onBoundsChanged.addListener((w) =>
      globalThis.windowsLog.push(['bounds', w.id, w.state, w.focused]),
    )
    chrome.windows.onCreated.addListener((w) =>
      globalThis.windowsLog.push(['created', w.id, w.state, w.focused]),
    )
  })
  const brief = async () =>
    worker.evaluate(async () => {
      const current = await chrome.windows.getLastFocused()
      return {
        last: current.id,
        list: (await chrome.windows.getAll({ populate: true })).map((w) => [
          w.id,
          w.state,
          w.focused,
          w.tabs.length,
        ]),
      }
    })
  await shot('approve')
  assert.equal(await read('document.querySelector("#site bdi").textContent'), 'catalog.test/query')
  if (smoke) {
    assert.equal(start.state, 'approval')
    await click('stop')
    await sleep(150)
    assert.equal((await e.cli(['status'])).state, 'idle')
    assert.ok(!ctx.pages().some((p) => p.url().includes('/query')))
    await inspectSettings({ ctx, worker, popupOpen, click, out, daily, e, automatic, smoke })
    assert.equal(ctx.pages().length, 1)
    console.log('Unmodified extension smoke test passed')
  } else {
    await click('approve')
    const cli = (op, ...args) => e.cli([op, start.task, ...args])
    assert.equal((await cli('wait', '5')).state, 'running')
    const active = ctx.pages().find((p) => p !== daily && !p.url().startsWith('chrome-extension:'))
    assert.ok(active)
    await active.waitForURL('https://catalog.test/query')
    const topBefore = await active.evaluate(() => document.head.innerHTML)
    const first = await cli('read')
    assert.ok(first.ok)
    assert.ok(first.page.text.includes('Signed in sample'))
    assert.ok(!JSON.stringify(first).includes('sample-only'))
    const field = first.page.controls.find((c) => c.role === 'searchbox')
    const filled = await e.cli(['fill', start.task, field.ref, 'field1'], 'Alpha')
    assert.ok(filled.ok)
    assert.equal(await active.locator('#search').inputValue(), 'Alpha')
    const response = await cli('read')
    const selection = response.page.controls.find((c) => c.role === 'select')
    const selected = await e.cli(['select', start.task, selection.ref, 'selection1'], 'Popular')
    assert.ok(selected.ok)
    const third = await cli('read')
    const query = third.page.controls.find((c) => c.label === 'Query')
    await popupOpen()
    await sleep(150)
    const clicked = await cli('click', query.ref, 'query1')
    assert.equal(clicked.code, 'dispatched')
    await until('!!document.querySelector(".viewport.click")')
    await sleep(280)
    await shot('preview')
    assert.ok(await read('document.body.scrollWidth<=innerWidth && document.body.offsetHeight<=580'))
    assert.equal(
      await read('getComputedStyle(document.getElementById("preview")).pointerEvents'),
      'none',
    )
    assert.equal(await read('document.getElementById("preview").innerText.includes("Alpha")'), false)
    const verified = await cli('expect', 'New results')
    assert.ok(verified.ok)
    assert.equal(await active.evaluate(() => window.attempts), 1)
    assert.equal(await active.evaluate(() => document.head.innerHTML), topBefore)
    const finalRead = await cli('read')
    const ignored = finalRead.page.controls.find((c) => c.label === 'Search details')
    assert.equal((await cli('click', ignored.ref, 'query2')).code, 'dispatched')
    const required = await cli('expect', 'Manual result', '1')
    assert.equal(required.code, 'manual')
    assert.equal((await notices()).length, 1)
    assert.doesNotMatch((await notices())[0], /catalog|https:|Alpha|Manual result|\.test/i)
    assert.equal(await active.evaluate(() => window.attempts), 2)
    const waiting = cli('wait', '15')
    await until('!!document.querySelector("#waiting i")')
    await shot('takeover')
    assert.equal(await read('document.getElementById("preview").childElementCount'), 0)
    await click('take')
    await sleep(800)
    assert.equal((await cli('read')).code, 'manual')
    await active.getByRole('button', { name: 'Search details' }).click()
    await popupOpen()
    await until('!!document.getElementById("give")')
    await shot('return')
    await click('give')
    const returned = await waiting
    assert.equal(returned.state, 'running')
    assert.ok((await cli('read')).page.text.includes('Manual result'))
    assert.deepEqual(
      await daily.evaluate(() => [
        document.head.innerHTML,
        location.href,
        document.scrollingElement.scrollTop,
      ]),
      initial,
    )
    assert.equal(await active.evaluate(() => window.attempts), 3)
    assert.ok((await cli('finish')).ok)
    await sleep(350)
    assert.equal(ctx.pages().length, 2)
    assert.ok(ctx.pages().includes(daily))
    assert.equal((await brief()).list[1][1], 'minimized')
    assert.equal((await brief()).list[1][3], 1)
    await popupOpen()
    const times = [],
      batchTimes = []
    const slotInfo = await brief()
    for (let i = 0; i < count; i++) {
      const state = await brief()
      await worker.evaluate(() => {
        globalThis.windowsLog = []
      })
      const before = await e.cli([
        'start',
        'https://catalog.test/query',
        'Test local catalog',
        '--interact',
      ])
      const task = before.task
      assert.equal(before.state, 'approval')
      await until('!!document.getElementById("approve")')
      await click('approve')
      const startWait = await e.cli(['wait', task, '4'])
      assert.equal(startWait.state, 'running')
      const idleCheck = i === 0 && idleSeconds > 0
      const popupCount = () =>
        worker.evaluate(
          async () => (await chrome.runtime.getContexts({ contextTypes: ['POPUP'] })).length,
        )
      if (idleCheck) {
        await read('setTimeout(() => window.close(), 0)')
        for (let k = 0; k < 40 && (await popupCount()); k++) await sleep(30)
        assert.equal(await popupCount(), 0)
        assert.equal((await brief()).list[1][1], 'minimized')
        console.log('background idle seconds', idleSeconds)
        await sleep(idleSeconds * 1000)
      }
      const steps = [
        ['fill', 'Search', 'Alpha'],
        ['select', 'Filter', 'Popular'],
        ['click', 'Query'],
        ['expect', 'New results'],
        ['read', 'text', 'New results'],
      ]
      const beginTime = performance.now()
      const batched = await e.cli(['batch', task, 'find'], JSON.stringify(steps))
      batchTimes.push(performance.now() - beginTime)
      assert.equal(batched.text, 'New results')
      assert.equal(batched.done, 5)
      assert.equal((await e.cli(['batch', task, 'find'], JSON.stringify(steps))).code, 'duplicate')
      const tab = ctx.pages().find((tab) => tab.url().startsWith('https://catalog.test/query'))
      assert.equal(await tab.evaluate(() => window.attempts), 1)
      const snapshot = await e.cli(['snapshot', task, 'controls'])
      assert.equal(snapshot.controls.length, 4)
      if (idleCheck) {
        assert.equal(await popupCount(), 0)
        assert.equal((await brief()).list[1][1], 'minimized')
        console.log('background batch and snapshot passed')
      }
      if (!i) {
        await writeFile(
          join(out, 'token-test.json'),
          JSON.stringify({
            single: [first, filled, response, selected, third, clicked, verified, finalRead],
            batched,
            steps,
            snapshot,
          }),
        )
      }
      const events = await worker.evaluate(() => globalThis.windowsLog)
      assert.equal(
        events.filter((x) => x[0] === 'created' || (x[0] === 'focus' && x[1] === slotInfo.list[1][0]))
          .length,
        0,
      )
      if (idleCheck) {
        // A human would open the toolbar in the ordinary (synthetic) window
        // after returning. The task window must remain minimized.
        await popupOpen(slotInfo.list[0][0])
      }
      const handoff = e.cli(['handoff', task, 'confirm', '10'])
      await until('!!document.querySelector("#waiting i")&&!!document.getElementById("take")')
      assert.equal((await e.cli(['status', task])).state, 'manual')
      assert.equal((await notices()).length, i + 2)
      assert.equal((await brief()).list[1][1], 'minimized')
      await click('take')
      for (let k = 0; k < 40 && (await brief()).list[1][1] !== 'normal'; k++) await sleep(30)
      assert.equal((await e.cli(['status', task])).state, 'human')
      await popupOpen()
      await until('!!document.getElementById("give")')
      const startAt = performance.now()
      await click('give')
      const receipt = await handoff
      const elapsed = performance.now() - startAt
      assert.equal(receipt.state, 'running')
      times.push(elapsed)
      assert.ok((await e.cli(['finish', task])).ok)
      await sleep(100)
      await popupOpen()
      assert.equal((await brief()).list[1][1], 'minimized')
      assert.equal((await brief()).list[1][3], 1)
      assert.equal((await brief()).list[1][0], slotInfo.list[1][0])
      assert.equal((await brief()).list.length, state.list.length)
      assert.deepEqual(
        await daily.evaluate(() => [
          document.head.innerHTML,
          location.href,
          document.scrollingElement.scrollTop,
        ]),
        initial,
      )
      if ((i + 1) % 5 === 0) console.log('rounds', i + 1)
    }
    const stats = (values) => {
      const sorted = values.slice().sort((a, b) => a - b)
      return {
        median: sorted[Math.ceil(count / 2) - 1],
        p95: sorted[Math.ceil(count * 0.95) - 1],
        max: sorted.at(-1),
      }
    }
    console.log('handoff ms', stats(times), 'batch ms', stats(batchTimes))
    await writeFile(join(out, 'bench-' + count + '.json'), JSON.stringify({ times, batchTimes }))
    await popupOpen()
    await until('document.body.dataset.phase==="idle"')
    // Follow the README flow against the reserved local site. Previous
    // interactive grants must not carry over into a fresh read-only task.
    const url = 'https://catalog.test/readonly'
    const example = await e.cli(['start', url, 'Read a public page'])
    assert.equal(example.state, 'approval')
    const pending = e.cli(['wait', example.task, '10'])
    await until('!!document.getElementById("approve")')
    assert.equal((await e.cli(['snapshot', example.task, 'text'])).code, 'approval')
    assert.ok(!ctx.pages().some((page) => page.url() === url))
    await click('approve')
    assert.equal((await pending).state, 'running')
    const title = await e.cli(['snapshot', example.task, 'text', 'Sample catalog'])
    assert.equal(title.text, 'Sample catalog')
    const denied = await e.cli(['batch', example.task, 'readonly'], '[["fill","Search","Alpha"]]')
    assert.equal(denied.code, 'scope')
    const sample = ctx.pages().find((page) => page.url() === url)
    assert.equal(await sample.locator('#search').inputValue(), '')
    assert.equal((await e.cli(['finish', example.task])).kept, false)
    await until('document.body.dataset.phase==="idle"')
    console.log('Read-only quick start passed')
    assert.equal((await notices()).length, count + 1)
    await inspectSettings({ ctx, worker, popupOpen, click, out, daily, e, automatic, smoke })
    assert.equal((await brief()).list.length, 1)
    assert.equal(ctx.pages().length, 1)
    await popupOpen(slotInfo.list[0][0])
    const declined = await e.cli(['start', 'https://catalog.test/query', 'Only a request'])
    assert.equal(declined.state, 'approval')
    await until('!!document.getElementById("prepare")')
    assert.equal((await brief()).list.length, 1)
    assert.ok((await buttons()).find((item) => item.id === 'prepare'))
    assert.ok(!(await buttons()).find((item) => item.id === 'approve'))
    await click('stop')
    await sleep(120)
    assert.equal((await e.cli(['status'])).state, 'idle')
    if (automatic) await checkReload({ ctx, worker, e, click })
  }
  assert.deepEqual(errors, [])
  console.log('ALL PASSED')
} finally {
  try {
    if (ctx) await ctx.close()
  } finally {
    await e.close()
  }
}
