import assert from 'node:assert/strict'
import { environment } from './native.mjs'
import { popup } from './popup.mjs'
import { pointerChecks } from './pointer.mjs'
import { frameDialogChecks } from './frame-dialog.mjs'
import { widgetChecks } from './widgets.mjs'
import { stabilityChecks } from './stability.mjs'
import { publishingChecks } from './publishing.mjs'
import { xAccountChecks } from './x-accounts.mjs'
import {
  inspectSettings,
  muteNotifications,
  checkStandby,
  checkReload,
  reloadUnpacked,
  waitForConnection,
} from './settings.mjs'
import { cp, mkdir, writeFile, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

// Opt-in, disposable, headless macOS integration test. The product never
// imports Playwright. All pages and user credentials here are synthetic.
assert.equal(process.env.TABNIP_ISOLATED_TEST, '1', 'Requires TABNIP_ISOLATED_TEST=1')
assert.equal(process.platform, 'darwin')
const count = Number(process.env.TABNIP_LOOPS || 1)
assert.ok(Number.isInteger(count) && count >= 1 && count <= 100)
const idleSeconds = Number(process.env.TABNIP_BACKGROUND_SECONDS || 0)
assert.ok(Number.isInteger(idleSeconds) && idleSeconds >= 0 && idleSeconds <= 600)
const smoke = process.env.TABNIP_MANIFEST_ONLY === '1'
const automatic = process.env.TABNIP_AUTO_TEST === '1'
assert.ok(!smoke || !automatic)
assert.ok(!smoke || !idleSeconds, 'The idle check needs an approved fixture task')
const e = await environment()
let ctx
try {
  // Use the exact unpacked distribution for registration in the smoke test.
  const extensionPath = smoke ? resolve('dist/extension') : join(e.dir, 'extension')
  if (!smoke) await cp(resolve('dist/extension'), extensionPath, { recursive: true })
  const out = resolve('dist/test-results')
  await mkdir(out, { recursive: true })
  const manifest = JSON.parse(await readFile(join(extensionPath, 'manifest.json')))
  assert.equal(manifest.optional_host_permissions, undefined)
  assert.deepEqual(manifest.host_permissions, ['https://*/*', 'http://*/*'])
  // All fixtures use the packaged manifest. Network access stays isolated.
  const env = { ...e.env }
  delete env.TABNIP_LANG
  if (['en', 'zh'].includes(process.env.TABNIP_LANGUAGE)) env.TABNIP_LANG = process.env.TABNIP_LANGUAGE
  ctx = await e.browser(extensionPath, {
    env,
    colorScheme: process.env.TABNIP_DARK ? 'dark' : 'light',
    forceDark: !!process.env.TABNIP_DARK,
  })
  ctx.setDefaultTimeout(4000)
  const errors = []
  ctx.on('weberror', (err) => errors.push(err.error().message))
  const daily = ctx.pages()[0]
  let worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker', { timeout: 8000 }))
  const id = new URL(worker.url()).host
  await muteNotifications(worker)
  assert.match(id, /^[a-p]{32}$/)
  if (smoke) {
    await writeFile(join(out, 'unpacked-id.txt'), id + '\n')
    // First run may span multiple service worker lifetimes before the user pairs.
    const grants = () =>
      worker.evaluate(() =>
        chrome.storage.local.get(['profile', 'automaticFor', 'automaticScope', 'firstPairing']),
      )
    let before = await grants()
    for (let retry = 0; !before.profile && retry < 20; retry++) {
      await sleep(50)
      before = await grants()
    }
    assert.ok(before.profile && before.firstPairing)
    assert.equal(before.automaticFor, before.profile)
    assert.equal(before.automaticScope, 'both')
    worker = await reloadUnpacked(ctx, worker)
    assert.deepEqual(await grants(), before)
  }
  console.log('chrome', ctx.browser()?.version(), 'worker loaded', !!id)
  const installed = await e.cli(['install', id])
  assert.equal(installed.code, 'installed')
  // Give the fixture sites distinct local icons, like two real task tabs.
  const logo = (color, path) =>
    '<link rel="icon" href="data:image/svg+xml,' +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32"><rect width="32" height="32" rx="8" fill="${color}"/><path d="${path}" fill="none" stroke="white" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    ) +
    '">'
  const fixture = `<!doctype html><html><head><meta charset="utf-8"><title>Catalog · 7</title>
    ${logo('#3662e5', 'M9 9h14M9 16h14M9 23h8')}</head>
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
    if (route.request().url() === 'https://mirror.test/editor')
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><body><script>
          function mount() {
            if (document.visibilityState !== 'visible' || document.querySelector('button')) return
            const picker = document.createElement('input')
            picker.type = 'file'
            picker.hidden = true
            picker.setAttribute('aria-label', 'Media')
            const button = document.createElement('button')
            button.textContent = 'Preview'
            const result = document.createElement('p')
            let clicks = 0
            button.onclick = () => {
              result.textContent = 'Preview ' + ++clicks + ' ' + document.visibilityState
            }
            document.body.append(picker, button, result)
          }
          document.addEventListener('visibilitychange', mount)
          mount()
        </script></body>`,
      })
    if (route.request().url() === 'https://mirror.test/lookup')
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><form method="get" action="/results">
          <input type="search" aria-label="Keywords" name="q"><button>Search</button>
        </form>`,
      })
    if (route.request().url() === 'https://mirror.test/results?q=Books')
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><h1>Book matches</h1>
          <a href="/next?page=2#list">Next</a><a href="/next?q=item&code=unsafe">Hidden link</a>`,
      })
    if (route.request().url().startsWith('https://mirror.test/fields?'))
      return route.fulfill({
        contentType: 'text/html',
        body: `<!DOCTYPE html>${logo('#12875c', 'm8 16 5 5 11-11')}<p>Field sample</p>
        <input aria-label="Category"><textarea aria-label="Notes"></textarea>
        <label><input type="checkbox">In stock</label>
        <label><input name="size" type="radio">Large</label>`,
      })
    if (['catalog.test', 'mirror.test'].includes(new URL(route.request().url()).hostname))
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: fixture })
    return route.abort()
  })
  await daily.goto('https://catalog.test/daily')
  await daily.evaluate(() => localStorage.setItem('login', 'Signed in sample'))
  await daily.bringToFront()

  const grants = await worker.evaluate(() => chrome.permissions.getAll())
  assert.ok(grants.permissions.includes('debugger'))
  assert.deepEqual([...(grants.origins ?? [])].sort(), [...manifest.host_permissions].sort())
  const { open: popupOpen, read, click, until, buttons, shot } = await popup(ctx, worker, out)
  await popupOpen()
  await until('!!document.getElementById("connect")')
  await shot('welcome')
  await click('connect')
  await until('!!document.getElementById("confirmPair")')
  await click('confirmPair')
  await until('document.body.dataset.phase==="idle"')
  const doctor = await e.cli(['doctor'])
  assert.equal(doctor.code, 'connected')
  assert.equal(doctor.prepared, false)
  for (const key of ['cliVersion', 'hostVersion', 'extensionVersion'])
    assert.equal(doctor[key], manifest.version)
  assert.equal(doctor.automatic, true)
  assert.equal(doctor.automaticScope, 'both')
  for (const url of ['https://catalog.test/first', 'http://mirror.test:8080/first']) {
    const fresh = await e.cli(['start', url, 'First task'])
    assert.equal(fresh.state, 'running')
    assert.ok((await e.cli(['finish', fresh.task])).ok)
  }
  assert.equal((await e.cli(['doctor'])).prepared, false)
  console.log('Fresh HTTP and HTTPS tasks ran without per-task approval')
  await popupOpen(undefined, true)
  await checkStandby({ ctx, worker, daily, e, popupOpen, click, read, until, buttons, shot })
  // Close just the fixture's standby. Status must leave it closed until start.
  const closeStandby = async () => {
    const standby = ctx
      .pages()
      .find((p) => p.url().startsWith(worker.url().replace('worker.js', 'idle.html?slot=')))
    assert.ok(standby)
    await standby.close()
  }
  await closeStandby()
  assert.equal((await e.cli(['status'])).prepared, false)
  assert.equal(await worker.evaluate(async () => (await chrome.windows.getAll()).length), 1)
  const initial = await daily.evaluate(() => [
    document.head.innerHTML,
    location.href,
    document.scrollingElement.scrollTop,
  ])
  const start = await e.cli([
    'start',
    'https://catalog.test/query',
    env.TABNIP_LANG === 'en' ? 'Browse the catalog' : '查看商品目录',
    '--interact',
  ])
  const notices = () => worker.evaluate(() => globalThis.notices)
  assert.deepEqual(await notices(), [])
  await until('!!document.querySelector("[data-op=approve]")')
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
  const rebuilt = await brief()
  assert.equal(start.state, 'approval')
  assert.equal(rebuilt.list.length, 2)
  assert.deepEqual(rebuilt.list[1].slice(1), ['minimized', false, 1])
  assert.ok(!ctx.pages().some((p) => p.url().includes('/query')))
  await shot('approve')
  assert.equal(await read('document.querySelector(".site bdi").textContent'), 'catalog.test/query')
  if (smoke) {
    await click('stop')
    assert.equal((await e.cli(['status', start.task])).state, 'approval')
    await click('cancel')
    await click('stop')
    await click('confirm')
    await sleep(150)
    assert.equal((await e.cli(['status'])).state, 'idle')
    assert.ok(!ctx.pages().some((p) => p.url().includes('/query')))
    await inspectSettings({ ctx, worker, popupOpen, click, out, daily, e, automatic, smoke })
    assert.equal(ctx.pages().length, 1)
    await reloadUnpacked(ctx, worker)
    const optedOut = await waitForConnection(e)
    assert.equal(optedOut.profile, doctor.profile)
    assert.equal(optedOut.automatic, false)
    console.log('Unmodified extension, first-pairing defaults and explicit opt-out after reload passed')
  } else {
    // Closing the local window during review must not add a second click.
    await closeStandby()
    assert.equal((await e.cli(['status'])).prepared, false)
    await until('!!document.querySelector("[data-op=approve]:not(:disabled)")')
    await click('approve')
    const cli = (op, ...args) => e.cli([op, start.task, ...args])
    assert.equal((await cli('wait', '1000')).state, 'running')
    assert.equal((await cli('status')).maxActions, 1000)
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
    await until(
      '!!document.querySelector(".list-view .tile:is([data-motion=click],[data-motion=verify])")',
    )
    const english = (await read('document.documentElement.lang')) === 'en'
    assert.equal(
      await read('document.querySelector("#taskCount").innerText'),
      english ? '1 task' : '1 个任务',
    )
    async function checkTaskStatus(label) {
      assert.equal(
        await read('document.querySelector("#counts").title'),
        (english ? '1 task · ' : '1 个任务 · ') + label,
      )
    }
    await checkTaskStatus(english ? '1 running' : '1 个运行中')
    await sleep(280)
    await shot('preview')
    await click('more')
    await until('!!document.querySelector(".task-menu:popover-open [data-op=take]")')
    await until('document.querySelector(".task-menu").getAnimations().length === 0')
    await shot('more')
    await click('stop')
    await until('!!document.querySelector("[data-op=cancel]")')
    await click('cancel')
    await until('document.activeElement.dataset.op === "more"')
    assert.equal((await cli('status')).state, 'running')
    assert.ok(await read('document.body.scrollWidth<=innerWidth && document.body.offsetHeight<=580'))
    assert.ok(await read('!!document.querySelector(".tile [data-op=watch]")'))
    assert.equal(await read('document.querySelector(".tile").innerText.includes("Alpha")'), false)
    const verified = await cli('expect', 'New results')
    assert.ok(verified.ok)
    assert.equal(await active.evaluate(() => window.attempts), 1)
    assert.equal(await active.evaluate(() => document.head.innerHTML), topBefore)
    const finalRead = await cli('read')
    const ignored = finalRead.page.controls.find((c) => c.label === 'Search details')
    assert.equal((await cli('click', ignored.ref, 'query2')).code, 'dispatched')
    const required = await cli('expect', 'Manual result', '1')
    assert.equal(required.code, 'timeout')
    assert.equal((await cli('status')).state, 'running')
    assert.equal((await notices()).length, 0)
    const waiting = cli('handoff', 'confirm', '15')
    await until('!!document.querySelector(".waiting i")')
    assert.equal((await notices()).length, 1)
    assert.doesNotMatch((await notices())[0], /catalog|https:|Alpha|Manual result|\.test/i)
    assert.equal(await active.evaluate(() => window.attempts), 2)
    await checkTaskStatus(english ? '1 needs help' : '1 个待接管')
    await shot('takeover')
    assert.equal(await read('document.querySelector(".controls > [data-op=watch]") === null'), true)
    await click('take')
    await sleep(800)
    assert.equal((await cli('read')).code, 'manual')
    await active.getByRole('button', { name: 'Search details' }).click()
    await popupOpen()
    await until('!!document.querySelector("[data-op=give]")')
    await checkTaskStatus(english ? '1 with you' : '1 个已接管')
    assert.equal(
      await read('document.querySelector("[data-op=give]").innerText'),
      english ? 'Return' : '交还',
    )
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
    // Only synthetic local files and the routed in-memory catalog are involved.
    const clip = join(e.dir, 'test clip.mp4')
    const notes = join(e.dir, '备注.txt')
    await writeFile(clip, Buffer.alloc(525000, 203))
    await writeFile(notes, '样本')
    await active.evaluate(() => {
      const picker = document.createElement('input')
      picker.type = 'file'
      picker.hidden = picker.multiple = true
      picker.id = 'media'
      picker.onchange = () => {
        picker.dataset.changes = String(Number(picker.dataset.changes || 0) + 1)
      }
      const post = document.createElement('button')
      post.textContent = 'Publish'
      post.onclick = () => {
        post.textContent = 'Posted'
      }
      document.body.prepend(picker, post)
    })
    const picker = (await cli('read')).page.controls.find((c) => c.role === 'file')
    assert.ok((await cli('upload', picker.ref, 'files1', clip, notes)).ok)
    assert.deepEqual(
      await active.evaluate(async () => {
        const el = document.getElementById('media')
        const [video, text] = el.files
        return [
          el.dataset.changes,
          video.name,
          video.type,
          video.size,
          new Uint8Array(await video.arrayBuffer()).every((byte) => byte === 203),
          text.name,
          await text.text(),
        ]
      }),
      ['1', 'test clip.mp4', 'video/mp4', 525000, true, '备注.txt', '样本'],
    )
    const publish = (await cli('read')).page.controls.find((c) => c.label === 'Publish')
    const post = await cli('click', publish.ref, 'post1')
    assert.deepEqual([post.state, post.ok, post.submission], ['running', false, 'unknown'])
    assert.ok((await cli('read')).page.text.includes('Posted'))

    // A second group may have an empty document until it is first shown. Leave
    // all task-tab selection to Tabnip and keep the ordinary window in front.
    await daily.bringToFront()
    await popupOpen()
    const prior = await brief()
    const logIndex = await worker.evaluate(() => globalThis.windowsLog.length)
    // Headless automation can report document.visibilityState === 'visible'
    // for an inactive tab. Verify the actual Chrome selection as well.
    const selectedTab = () =>
      worker.evaluate(
        async (win) => (await chrome.tabs.query({ windowId: win, active: true }))[0].id,
        prior.list[1][0],
      )
    const catalogTab = await selectedTab()
    const draft = await e.cli(['start', 'https://mirror.test/editor', 'Preview media', '--interact'])
    assert.equal(draft.state, 'approval')
    await until(`!!document.querySelector('.tile[data-task="${draft.task}"] [data-op=approve]:enabled')`)
    await click('approve', draft.task)
    const editor = (op, ...args) => e.cli([op, draft.task, ...args])
    assert.equal((await editor('wait', '10')).state, 'running')
    const editorTab = await selectedTab()
    assert.notEqual(editorTab, catalogTab)
    const rendered = await editor('read')
    assert.ok(rendered.ok, JSON.stringify(rendered))
    assert.ok(rendered.page.controls.some((c) => c.role === 'file'))
    const preview = rendered.page.controls.find((c) => c.label === 'Preview')
    assert.ok(preview)
    // Interleave a background read between observation and dispatch. It must
    // not select the catalog, steal the editor's reference or repeat input.
    assert.ok((await cli('read')).page.text.includes('Posted'))
    assert.equal(await selectedTab(), editorTab)
    assert.equal((await editor('click', preview.ref, 'preview1')).code, 'dispatched')
    assert.equal(await selectedTab(), editorTab)
    assert.match((await editor('read')).page.text, /Preview 1 visible/)
    assert.equal((await editor('finish')).kept, false)
    await pointerChecks({ ctx, worker, e, click, until, popupOpen })
    await frameDialogChecks({ ctx, e, click, until, popupOpen })
    await widgetChecks({ ctx, e, click, until, popupOpen })
    await publishingChecks({ ctx, e, click, until, popupOpen })
    await xAccountChecks({ ctx, e, click, until, popupOpen })
    await stabilityChecks({ ctx, e, click, until, popupOpen, out })
    assert.equal((await cli('status')).state, 'running')
    assert.equal(await active.evaluate(() => window.attempts), 3)
    const afterEditor = await brief()
    assert.equal(afterEditor.last, prior.last)
    assert.deepEqual(afterEditor.list, prior.list)
    const editorEvents = await worker.evaluate((i) => globalThis.windowsLog.slice(i), logIndex)
    assert.ok(!editorEvents.some(([op, win]) => op === 'focus' && win === prior.list[1][0]))
    // The page changed its button text, but supplied no posting receipt.
    // Even after other tasks finish, do not discard a potential submission.
    const held = await cli('finish')
    assert.deepEqual(
      [held.ok, held.kept, held.submission],
      [false, true, 'unknown'],
      JSON.stringify(held),
    )
    assert.equal((await cli('status')).state, 'running')
    assert.equal((await cli('stop')).kept, true)
    assert.equal(active.isClosed(), false)
    await active.close() // The fixture owner cleans up its own retained mock page.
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
      await until('!!document.querySelector("[data-op=approve]")')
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
      await until('!!document.querySelector(".waiting i")&&!!document.querySelector("[data-op=take]")')
      assert.equal((await e.cli(['status', task])).state, 'manual')
      assert.equal((await notices()).length, i + 2)
      assert.equal((await brief()).list[1][1], 'minimized')
      await click('take')
      for (let k = 0; k < 40 && (await brief()).list[1][1] !== 'normal'; k++) await sleep(30)
      assert.equal((await e.cli(['status', task])).state, 'human')
      await popupOpen()
      await until('!!document.querySelector("[data-op=give]")')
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
    await until('!!document.querySelector("[data-op=approve]")')
    assert.equal((await e.cli(['snapshot', example.task, 'text'])).code, 'approval')
    assert.ok(!ctx.pages().some((page) => page.url() === url))
    await click('approve')
    assert.equal((await pending).state, 'running')
    const title = await e.cli(['snapshot', example.task, 'text', 'Sample catalog'])
    assert.equal(title.text, 'Sample catalog')
    const denied = await e.cli(['batch', example.task, 'readonly'], '[["fill","Search","Alpha"]]')
    assert.equal(denied.code, 'scope')
    const hover = await e.cli(['batch', example.task, 'readonlyhover'], '[["hover","Query"]]')
    assert.equal(hover.code, 'scope')
    const sample = ctx.pages().find((page) => page.url() === url)
    assert.equal(await sample.locator('#search').inputValue(), '')
    assert.equal((await e.cli(['finish', example.task])).kept, false)
    await until('document.body.dataset.phase==="idle"')
    console.log('Read-only quick start passed')
    assert.equal((await notices()).length, count + 1)
    await inspectSettings({
      ctx,
      worker,
      popupOpen,
      click,
      out,
      daily,
      e,
      automatic,
      smoke,
      until,
      read,
      shot,
    })
    assert.equal((await brief()).list.length, 1)
    assert.equal(ctx.pages().length, 1)
    await popupOpen(slotInfo.list[0][0])
    const declined = await e.cli(['start', 'https://catalog.test/query', 'Only a request'])
    assert.equal(declined.state, 'approval')
    await until('!!document.querySelector(".tile [data-op=approve]")')
    assert.equal((await brief()).list.length, 2)
    assert.deepEqual((await brief()).list[1].slice(1), ['minimized', false, 1])
    assert.ok(!(await buttons()).find((item) => item.id === 'prepare'))
    assert.ok((await buttons()).find((item) => item.id === 'approve'))
    await click('stop')
    await click('confirm')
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
