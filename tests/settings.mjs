import assert from 'node:assert/strict'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

// Never deliver test notifications to the desktop.
export async function muteNotifications(worker) {
  await worker.evaluate(() => {
    globalThis.notices = []
    chrome.notifications.create = async (id, info) => {
      globalThis.notices.push(info.message)
      return id
    }
    chrome.notifications.clear = async () => true
  })
}

// Reproduce a local unpacked-extension update. Do not create a replacement
// window to make a lost standby look like a successful recovery.
export async function checkReload({ ctx, worker, e, click }) {
  const [page] = await Promise.all([ctx.waitForEvent('page'), click('prefs')])
  await page.locator('main').waitFor()
  const saved = () => page.waitForFunction(() => !document.querySelector('#notify').disabled)
  await page.locator('#automatic').check()
  await saved()
  await page.locator('#notify').uncheck()
  await saved()
  assert.equal((await e.cli(['doctor'])).prepared, true)
  await page.close()
  const windows = (w) =>
    w.evaluate(async () =>
      (await chrome.windows.getAll({ populate: true })).map((v) => [
        v.id,
        v.state,
        v.tabs.map((t) => t.id),
      ]),
    )
  const original = await windows(worker)
  // In a disposable profile only, reproduce the operator's actual reload
  // click. Without Developer mode Chrome disables an unpacked extension.
  const manager = await ctx.newPage()
  await manager.goto('chrome://extensions/')
  const developer = manager.locator('extensions-toolbar #devMode')
  await developer.waitFor()
  if (!(await developer.evaluate((el) => el.checked))) await developer.click()
  const reload = manager
    .locator('extensions-item')
    .filter({ hasText: 'DriveMyTab' })
    .locator('#dev-reload-button')
  const [next] = await Promise.all([
    ctx.waitForEvent('serviceworker', { timeout: 12000 }),
    reload.click(),
  ])
  await manager.close()
  await muteNotifications(next)
  assert.equal(next.url(), worker.url())
  let doctor
  for (let i = 0; i < 30; i++) {
    await wait(150)
    doctor = await e.cli(['doctor'])
    if (doctor.ok) break
  }
  assert.equal(doctor.ok, true)
  assert.equal(doctor.automatic, true)
  assert.equal(doctor.notifications, false)
  const after = await windows(next)
  assert.deepEqual(after, original)
  if (!doctor.prepared) {
    // Chrome 153 keeps both IDs but replaces idle.html with New Tab.
    // The extension must leave this unverified document alone.
    const blank = ctx.pages().find((p) => p.url() === 'chrome://new-tab-page/')
    assert.ok(blank, 'Only a new-tab replacement may require manual restoration')
    const slot = original.find((w) => w[1] === 'minimized')
    await next.evaluate((id) => chrome.windows.update(id, { state: 'normal' }), slot[0])
    const url = worker.url().replace('worker.js', 'idle.html')
    await blank.goto(url, { waitUntil: 'commit' })
    await blank.waitForURL(url + '?slot=*')
    await blank.getByRole('button').click()
    for (let n = 0; n < 30; n++) {
      await wait(80)
      doctor = await e.cli(['doctor'])
      if (doctor.prepared) break
    }
    assert.equal(doctor.prepared, true, 'Recovery must reclaim the same window')
    assert.deepEqual(await windows(next), original)
    console.log('Chrome New Tab left untouched until user restored the same idle window')
  }
  assert.equal(
    (await e.cli(['start', 'https://internal.example/', 'Blocked after restart'])).code,
    'site_blocked',
  )
  assert.deepEqual(await next.evaluate(() => globalThis.notices), [])
  console.log(
    'Extension reload retained permission, mute and blocklist. Surviving standby:',
    doctor.prepared,
  )
}

// Restore the actual standby window in the disposable profile. The user
// must be able to see settings, then reuse the same window and anchor.
export async function checkStandby({ ctx, worker, daily, e, popupOpen, click, read, until, shot }) {
  const getWindows = () =>
    worker.evaluate(async () =>
      (await chrome.windows.getAll({ populate: true })).map((w) => ({
        id: w.id,
        state: w.state,
        ids: w.tabs.map((t) => t.id),
      })),
    )
  const original = await getWindows()
  const task = original.find((w) => w.state === 'minimized')
  const normal = original.find((w) => w.state === 'normal')
  assert.ok(task && normal)
  assert.equal(original.length, 2)
  await read('setTimeout(() => window.close(), 0)')
  await wait(150)
  const setWindow = (state) =>
    worker.evaluate(({ id, state }) => chrome.windows.update(id, { state }), { id: task.id, state })
  await setWindow('normal')
  await wait(240)
  const visible = await e.cli(['status'])
  assert.equal(visible.prepared, false)
  assert.equal(visible.windowVisible, true)
  await popupOpen(normal.id)
  await until('!!document.getElementById("prepare")')
  await shot('restored')
  const [page] = await Promise.all([ctx.waitForEvent('page'), click('prefs')])
  await page.waitForURL(worker.url().replace('worker.js', 'options.html'))
  await page.locator('main').waitFor()
  assert.equal(await page.evaluate(async () => (await chrome.windows.getCurrent()).id), normal.id)
  assert.deepEqual((await getWindows()).find((w) => w.id === task.id).ids, task.ids)
  await page.locator('#window').click()
  await page.waitForFunction(() => !document.querySelector('#notify').disabled)
  assert.ok((await e.cli(['doctor'])).prepared)
  await page.close()
  await daily.bringToFront()
  assert.deepEqual(await getWindows(), original)
  await setWindow('normal')
  await wait(200)
  assert.equal((await e.cli(['status'])).windowVisible, true)
  await setWindow('minimized')
  await wait(200)
  assert.equal((await e.cli(['doctor'])).prepared, true)
  assert.deepEqual(await getWindows(), original)
  await popupOpen(normal.id)
  await until('document.body.dataset.phase==="idle"&&!document.getElementById("prepare")')
  console.log('Restored standby, settings entry, reuse and manual minimization passed')
}

export async function inspectSettings({
  ctx,
  worker,
  popupOpen,
  click,
  out,
  daily,
  e,
  automatic,
  smoke,
}) {
  const [page] = await Promise.all([ctx.waitForEvent('page'), click(smoke ? 'setupAutomatic' : 'prefs')])
  await page.waitForURL(worker.url().replace('worker.js', 'options.html'))
  await page.locator('main').waitFor()
  assert.equal(
    await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches),
    !!process.env.DMT_DARK,
  )
  assert.equal((await e.cli(['doctor'])).prepared, true)
  assert.equal(await page.evaluate(async () => (await chrome.windows.getCurrent()).state), 'normal')
  const toggle = page.locator('#automatic')
  const notify = page.locator('#notify')
  const windowButton = page.locator('#window')
  const saved = () => page.waitForFunction(() => !document.querySelector('#notify').disabled)
  assert.equal(await notify.isChecked(), true)
  assert.equal(await toggle.isChecked(), false)
  assert.equal(await page.locator('#blocked li').count(), 0)
  const locale = await page.locator('html').getAttribute('lang')
  const name = (process.env.DMT_DARK ? 'dark-' : '') + locale + '-settings'
  const shot = async (width, suffix = '') => {
    await page.setViewportSize({ width, height: 820 })
    await wait(100)
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
    await page.screenshot({ path: join(out, name + suffix + '.png'), fullPage: true })
  }
  await page.waitForFunction(
    () => document.querySelector('#rss').textContent.includes('MiB'),
    {},
    { timeout: 8000 },
  )
  await page.waitForFunction(
    () => document.querySelector('#cpu').textContent.includes('%'),
    {},
    { timeout: 8000 },
  )
  await shot(1280)
  assert.match(await page.locator('#storage').textContent(), /KiB/)
  assert.equal(Number(await page.locator('#commands').textContent()) > 0, !smoke)
  const optionsWindow = await page.evaluate(async () => (await chrome.windows.getCurrent()).id)
  await daily.bringToFront()
  // A hidden tab may have no animation frames. Poll from the harness.
  assert.equal(await page.evaluate(async () => (await chrome.tabs.getCurrent()).active), false)
  for (let n = 0; n < 30 && (await page.locator('#cpu').textContent()) !== '—'; n++) await wait(40)
  assert.equal(await page.locator('#cpu').textContent(), '—')
  await popupOpen(optionsWindow)
  await click('prefs')
  await page.waitForFunction(async () => (await chrome.tabs.getCurrent()).active)
  assert.equal(ctx.pages().filter((p) => p.url() === page.url()).length, 1)
  await notify.uncheck()
  await saved()
  assert.equal((await e.cli(['doctor'])).notifications, false)
  await page.reload()
  await page.locator('main').waitFor()
  assert.equal(await notify.isChecked(), false)
  await notify.check()
  await saved()
  if (automatic) await autoChecks({ ctx, page, worker, e, daily, shot, saved, toggle })
  if (smoke)
    assert.deepEqual((await worker.evaluate(() => chrome.permissions.getAll())).origins ?? [], [])
  await windowButton.click()
  await saved()
  await wait(200)
  assert.equal((await e.cli(['doctor'])).prepared, false)
  await page.close()
  await daily.bringToFront()
  console.log('Settings, notifications and live metrics passed')
}

async function autoChecks({ ctx, page, worker, e, daily, shot, saved, toggle }) {
  const add = async (site) => {
    await page.locator('#site').fill(site)
    await page.locator('#add').click()
    await saved()
  }
  await add('https://BLOCKED.test:8443/other?q=private')
  assert.equal(await page.locator('#blocked bdi').textContent(), 'blocked.test')
  await add('*.blocked.test')
  assert.ok(await page.locator('#feedback').textContent())
  assert.equal(await page.locator('#blocked li').count(), 1)
  await add('internal.example')
  await page.locator('#window').click()
  await saved()
  assert.equal((await e.cli(['doctor'])).prepared, false)
  await toggle.check()
  await saved()
  const ready = await e.cli(['doctor'])
  assert.equal(ready.automatic, true)
  assert.equal(ready.prepared, true)
  await page.reload()
  await page.locator('main').waitFor()
  assert.equal(await toggle.isChecked(), true)
  assert.equal(await page.locator('#blocked li').count(), 2)
  const initial = await worker.evaluate(() => globalThis.notices.length)
  for (const host of ['blocked.test', 'nested.blocked.test', 'blocked.test:8443']) {
    const denied = await e.cli(['start', 'https://' + host + '/', 'Blocked fixture'])
    assert.equal(denied.code, 'site_blocked')
    assert.equal((await e.cli(['status'])).state, 'idle')
  }
  const rules = () => worker.evaluate(() => chrome.declarativeNetRequest.getSessionRules())
  const fetchSample = (p) =>
    p.evaluate(async () => {
      try {
        await fetch('https://blocked.test/resource', { mode: 'no-cors', cache: 'no-store' })
        return true
      } catch {
        return false
      }
    })
  for (const host of ['catalog.test', 'mirror.test', 'catalog.test']) {
    const r = await e.cli(['start', 'https://' + host + '/auto', 'Read sample'])
    assert.equal(r.state, 'running')
    assert.equal((await e.cli(['wait', r.task, '2'])).state, 'running')
    assert.equal((await e.cli(['snapshot', r.task, 'text', 'Sample catalog'])).text, 'Sample catalog')
    const taskPage = ctx.pages().find((p) => p.url() === 'https://' + host + '/auto')
    const active = await rules()
    assert.equal(active.length, 1)
    assert.equal(active[0].condition.tabIds.length, 1)
    assert.ok(active[0].condition.requestDomains.includes('blocked.test'))
    assert.equal(await fetchSample(taskPage), false)
    assert.equal(await fetchSample(daily), true)
    assert.equal((await e.cli(['finish', r.task])).ok, true)
    assert.deepEqual(await rules(), [])
  }
  assert.equal(await worker.evaluate(() => globalThis.notices.length), initial)
  for (const enabled of [false, true]) {
    await page.locator('#notify').setChecked(enabled)
    await saved()
    const sensitive = await e.cli(['start', 'https://catalog.test/login', 'Sign in'])
    assert.equal(sensitive.state, 'approval')
    assert.ok(!ctx.pages().some((tab) => tab.url().endsWith('/login')))
    const messages = await worker.evaluate(() => globalThis.notices)
    assert.equal(messages.length, initial + Number(enabled))
    if (enabled) assert.doesNotMatch(messages.at(-1), /catalog|https:|Sign in/i)
    assert.ok((await e.cli(['stop', sensitive.task])).ok)
    assert.equal((await e.cli(['doctor'])).prepared, true)
  }
  await page.waitForFunction(
    () => document.querySelector('#cpu').textContent.includes('%'),
    {},
    { timeout: 9500 },
  )
  await shot(1280, '-auto')
  await shot(390, '-narrow')
  await page.locator('#blocked button').first().click()
  await saved()
  assert.equal(await page.locator('#blocked li').count(), 1)
  await toggle.uncheck()
  await saved()
  assert.equal((await e.cli(['doctor'])).automatic, false)
  console.log('Automatic starts, domain restrictions and personal-tab isolation passed')
}
