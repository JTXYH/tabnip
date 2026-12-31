import assert from 'node:assert/strict'
import { defaults } from '../dist/extension/limits.js'
import { expectGlow, watchChecks } from './watch.mjs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

async function preferences(page, sites = false) {
  await page.bringToFront()
  await page.locator('#settings').click()
  await page.locator('#preferences').waitFor()
  if (sites) await page.locator('#sitesTab').click()
}
async function commitSettings(page, confirm = false) {
  await page.locator('#save').click()
  if (confirm) await page.locator('#continue').click()
  await page.locator('#preferences').waitFor({ state: 'hidden' })
}

// Only the isolated approval scenarios opt out. This also guards the real
// first-run switch, keyboard focus and explicit per-task preference.
export async function usePerTaskApproval(page, keepWindow = false) {
  await page.locator('#preferences').waitFor()
  assert.ok(await page.locator('#automatic').isChecked())
  assert.equal(await page.locator('#automaticScope').inputValue(), 'both')
  assert.equal(await page.locator('#title').evaluate((el) => el === document.activeElement), true)
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  const tab = page.locator('#generalTab')
  assert.ok(await tab.evaluate((el) => el === document.activeElement))
  assert.equal(await tab.evaluate((el) => getComputedStyle(el).outlineStyle), 'none')
  if (keepWindow) await page.locator('#autoCloseWindow').uncheck()
  await page.locator('#automatic').uncheck()
  await commitSettings(page, true)
}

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

export async function reloadUnpacked(ctx, worker) {
  // In a disposable profile only, reproduce the operator's actual reload
  // click. Without Developer mode Chrome disables an unpacked extension.
  const manager = await ctx.newPage()
  await manager.goto('chrome://extensions/')
  const developer = manager.locator('extensions-toolbar #devMode')
  await developer.waitFor()
  if (!(await developer.evaluate((el) => el.checked))) await developer.click()
  const reload = manager
    .locator('extensions-item')
    .filter({ hasText: 'Tabnip' })
    .locator('#dev-reload-button')
  const [next] = await Promise.all([
    ctx.waitForEvent('serviceworker', { timeout: 12000 }),
    reload.click(),
  ])
  await manager.close()
  await muteNotifications(next)
  assert.equal(next.url(), worker.url())
  return next
}

export async function waitForConnection(e) {
  for (let i = 0; i < 30; i++) {
    await wait(150)
    const doctor = await e.cli(['doctor'])
    if (doctor.ok) return doctor
  }
  assert.fail('Missing native connection after reloading the unpacked extension')
}

// Reproduce a local unpacked-extension update. Do not create a replacement
// window to make a lost standby look like a successful recovery.
export async function checkReload({ ctx, worker, e, click }) {
  const [page] = await Promise.all([ctx.waitForEvent('page'), click('prefs')])
  await page.locator('main').waitFor()
  await page.locator('#preferences').waitFor()
  await page.locator('#automatic').check()
  await page.locator('#notify').uncheck()
  await page.locator('#taskMinutes').selectOption('0')
  const rect = await page.locator('#preferences').boundingBox()
  await page.locator('#advancedTab').click()
  assert.deepEqual(await page.locator('#preferences').boundingBox(), rect)
  await page.locator('#sampleSeconds').fill('5')
  await commitSettings(page)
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
  const next = await reloadUnpacked(ctx, worker)
  let doctor = await waitForConnection(e)
  assert.equal(doctor.automaticScope, 'both')
  assert.equal(doctor.automatic, true)
  assert.equal(doctor.notifications, false)
  assert.equal(doctor.taskMinutes, 0)
  assert.equal(
    await next.evaluate(async () => (await chrome.storage.local.get('limits')).limits.sampleSeconds),
    5,
  )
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
  const task = await e.cli(['start', 'http://catalog.test:8080/reload', 'Read after reload'])
  assert.equal(task.state, 'running')
  assert.ok((await e.cli(['finish', task.task])).ok)
  assert.deepEqual(await windows(next), original)
  assert.deepEqual(await next.evaluate(() => globalThis.notices), [])
  console.log(
    'Extension reload retained permission, mute and blocklist. Surviving standby:',
    doctor.prepared,
  )

  // In the isolated profile only, replace the old standby with a personal
  // fixture page. Recovery must not inspect or navigate it, or run an old task.
  const old = ctx
    .pages()
    .find((p) => p.url().startsWith(next.url().replace('worker.js', 'idle.html?slot=')))
  assert.ok(old)
  const personal = 'https://catalog.test/keep-me'
  await old.goto(personal)
  await old.evaluate(() => {
    document.title = 'Keep this tab'
  })
  const failed = await e.cli(['start', 'https://mirror.test/before', 'No window'])
  assert.equal(failed.state, 'approval')
  assert.ok(!ctx.pages().some((p) => p.url().endsWith('/before')))
  assert.ok((await e.cli(['stop', failed.task])).ok)
  assert.equal((await e.cli(['doctor'])).automatic, true)
  const settings = await ctx.newPage()
  await settings.goto(next.url().replace('worker.js', 'options.html'))
  const prepare = settings.locator('#window:enabled')
  await prepare.click()
  const dialog = settings.locator('#confirmation')
  await dialog.waitFor()
  assert.match(await dialog.innerText(), /保留原窗口和所有标签|all its tabs untouched/)
  await settings.locator('#reject').click()
  assert.equal((await e.cli(['doctor'])).prepared, false)
  await prepare.click()
  await dialog.waitFor()
  await settings.locator('#continue').click()
  await prepare.filter({ hasText: /^(关闭窗口|Close window)$/ }).waitFor()
  await settings.close()
  assert.equal((await e.cli(['doctor'])).prepared, true)
  const afterRecovery = await windows(next)
  assert.equal(afterRecovery.length, original.length + 1)
  assert.deepEqual(
    afterRecovery.filter(([id]) => original.some(([win]) => win === id)),
    original,
  )
  const resumed = await e.cli(['start', 'https://mirror.test/after', 'After recovery'])
  assert.equal(resumed.state, 'running')
  assert.ok((await e.cli(['finish', resumed.task])).ok)
  assert.equal(old.url(), personal)
  assert.equal(await old.title(), 'Keep this tab')
  assert.deepEqual(await windows(next), afterRecovery)
  console.log(
    'Missing standby: cancelled, safely recovered, kept the old window and auto-started without approval',
  )
}

// The popup stays the same whether the standby is absent, minimized or open.
// Preparing and minimizing it are explicit actions outside the popup.
export async function checkStandby({
  ctx,
  worker,
  daily,
  e,
  popupOpen,
  click,
  read,
  until,
  buttons,
  shot,
}) {
  const idle = async (filename) => {
    await until('document.body.dataset.phase==="idle"')
    const zh = (await read('document.documentElement.lang')) === 'zh'
    assert.equal(
      await read('document.querySelector("#empty").innerText'),
      zh ? '暂无后台任务' : 'No background tasks',
    )
    assert.equal(
      await read('document.querySelector("#connection").innerText'),
      zh ? '已连接' : 'Connected',
    )
    const actions = (await buttons()).map((b) => b.id).sort()
    assert.deepEqual(actions, ['manage', 'prefs'])
    assert.ok(await read('!document.querySelector("#prepare, #panel details")'))
    if (filename) await shot(filename)
  }
  const getWindows = () =>
    worker.evaluate(async () =>
      (await chrome.windows.getAll({ populate: true })).map((w) => ({
        id: w.id,
        state: w.state,
        ids: w.tabs.map((t) => t.id),
      })),
    )
  await idle('ready')
  const before = await getWindows()
  assert.equal(before.length, 1)
  const [normal] = before
  assert.equal(normal.state, 'normal')
  const manageWindow = async (entry, label) => {
    const [page] = await Promise.all([ctx.waitForEvent('page'), click(entry)])
    await page.waitForURL(worker.url().replace('worker.js', 'options.html'))
    await page.locator('main').waitFor()
    assert.equal(await page.evaluate(async () => (await chrome.windows.getCurrent()).id), normal.id)
    const control = page.locator('#window:enabled')
    // The handoff timing suite deliberately measures reuse of the same
    // window. window-lifecycle.mjs exercises the default auto-close path.
    if (entry === 'prefs') {
      await page.locator('#preferences').waitFor()
      assert.ok(await page.locator('#autoCloseWindow').isChecked())
      await usePerTaskApproval(page, true)
      assert.equal((await e.cli(['doctor'])).automatic, false)
    }
    await control.filter({ hasText: label }).click()
    await control.filter({ hasText: /^(关闭窗口|Close window)$/ }).waitFor()
    await page.close()
    await daily.bringToFront()
    assert.equal((await e.cli(['doctor'])).prepared, true)
  }
  await manageWindow('prefs', /^(提前准备窗口|Prepare window now)$/)
  const original = await getWindows()
  const task = original.find((w) => w.state === 'minimized')
  assert.ok(task)
  assert.equal(original.length, 2)
  assert.deepEqual(
    original.find((w) => w.id === normal.id),
    normal,
  )
  await popupOpen(normal.id, true)
  await idle('standby')
  const setWindow = (state) =>
    worker.evaluate(({ id, state }) => chrome.windows.update(id, { state }), { id: task.id, state })
  const checkWindow = async (visible) => {
    let status = await e.cli(['status'])
    for (let n = 0; n < 30 && status.windowVisible !== visible; n++) {
      await wait(80)
      status = await e.cli(['status'])
    }
    assert.equal(status.prepared, true)
    assert.equal(status.windowVisible, visible)
  }
  await setWindow('normal')
  await checkWindow(true)
  await popupOpen(normal.id, true)
  await idle('restored')
  assert.deepEqual((await getWindows()).find((w) => w.id === task.id).ids, task.ids)
  await manageWindow('manage', /^(收起|Minimize)$/)
  assert.deepEqual(await getWindows(), original)
  await setWindow('normal')
  await checkWindow(true)
  const standby = ctx
    .pages()
    .find((p) => p.url().startsWith(worker.url().replace('worker.js', 'idle.html?slot=')))
  assert.ok(standby)
  await standby.getByRole('button', { name: /^(收起|Minimize)$/ }).click()
  await checkWindow(false)
  assert.equal(await standby.locator('#feedback').textContent(), '')
  assert.deepEqual(await getWindows(), original)
  await setWindow('normal')
  await checkWindow(true)
  await setWindow('minimized')
  await checkWindow(false)
  assert.deepEqual(await getWindows(), original)
  await popupOpen(normal.id, true)
  await idle()
  console.log(
    'Unified idle popup, settings preparation and standby window reuse and minimization passed',
  )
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
  until,
  read,
  shot: popupShot,
}) {
  const [page] = await Promise.all([ctx.waitForEvent('page'), click('manage')])
  await page.waitForURL(worker.url().replace('worker.js', 'options.html'))
  await page.locator('main').waitFor()
  assert.equal(
    await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches),
    !!process.env.TABNIP_DARK,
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
  const name = (process.env.TABNIP_DARK ? 'dark-' : '') + locale + '-settings'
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
  await page.locator('#preferences').waitFor()
  assert.equal(page.url(), worker.url().replace('worker.js', 'options.html'))
  assert.equal(ctx.pages().filter((p) => p.url() === page.url()).length, 1)
  await page.locator('#advancedTab').click()
  for (const id of ['maxActions', 'waitSeconds', 'expectSeconds']) {
    const input = page.locator('#' + id)
    assert.equal(await input.inputValue(), String(defaults[id]))
    assert.equal(await input.getAttribute('min'), '1')
    assert.equal(await input.getAttribute('max'), '1000')
  }
  await page.locator('#maxActions').hover()
  await page.locator('#preferences').screenshot({ path: join(out, name + '-advanced.png') })
  await page.locator('#generalTab').click()
  await notify.uncheck()
  await commitSettings(page)
  assert.equal((await e.cli(['doctor'])).notifications, false)
  await page.reload()
  await page.locator('main').waitFor()
  assert.equal(await notify.isChecked(), false)
  await preferences(page)
  await notify.check()
  await commitSettings(page)
  if (automatic)
    await autoChecks({
      ctx,
      page,
      out,
      worker,
      e,
      daily,
      shot,
      saved,
      toggle,
      popupOpen,
      click,
      until,
      read,
      popupShot,
    })
  assert.deepEqual(((await worker.evaluate(() => chrome.permissions.getAll())).origins ?? []).sort(), [
    'http://*/*',
    'https://*/*',
  ])
  await windowButton.click()
  await saved()
  await wait(200)
  assert.equal((await e.cli(['doctor'])).prepared, false)
  await page.close()
  await daily.bringToFront()
  console.log('Settings, notifications and live metrics passed')
}

async function autoChecks({
  ctx,
  out,
  page,
  worker,
  e,
  daily,
  shot,
  saved,
  toggle,
  popupOpen,
  click,
  until,
  read,
  popupShot,
}) {
  await preferences(page, true)
  const add = async (site) => {
    await page.locator('#site').fill(site)
    await page.locator('#add').click()
  }
  await add('https://BLOCKED.test:8443/other?q=private')
  assert.equal(await page.locator('#blocked bdi').textContent(), 'blocked.test')
  await add('*.blocked.test')
  assert.ok(await page.locator('#feedback').textContent())
  assert.equal(await page.locator('#blocked li').count(), 1)
  await add('internal.example')
  await commitSettings(page)
  await page.locator('#window').click()
  await saved()
  assert.equal((await e.cli(['doctor'])).prepared, false)
  await preferences(page)
  await toggle.check()
  assert.equal(await page.locator('#automaticScope').inputValue(), 'both')
  await commitSettings(page)
  const ready = await e.cli(['doctor'])
  assert.equal(ready.automatic, true)
  assert.equal(ready.automaticScope, 'both')
  assert.equal(ready.prepared, true)
  await page.reload()
  await page.locator('main').waitFor()
  await preferences(page, true)
  assert.equal(await toggle.isChecked(), true)
  assert.equal(await page.locator('#blocked li').count(), 2)
  await page.locator('#cancel').click()
  await page.locator('#window').click()
  await saved()
  assert.equal((await e.cli(['doctor'])).prepared, false)
  const initial = await worker.evaluate(() => globalThis.notices.length)
  for (const site of [
    'https://blocked.test',
    'https://nested.blocked.test',
    'https://blocked.test:8443',
    'http://nested.blocked.test:8000',
  ]) {
    const denied = await e.cli(['start', site + '/', 'Blocked fixture'])
    assert.equal(denied.code, 'site_blocked')
    assert.equal((await e.cli(['status'])).state, 'idle')
  }
  assert.equal((await e.cli(['doctor'])).prepared, false)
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
  for (const site of [
    'http://catalog.test:8080',
    'http://catalog.test:8080',
    'https://catalog.test',
    'https://mirror.test:8443',
    'https://catalog.test',
  ]) {
    const r = await e.cli(['start', site + '/auto', 'Read sample'])
    assert.equal(r.state, 'running')
    assert.equal((await e.cli(['wait', r.task, '2'])).state, 'running')
    assert.equal((await e.cli(['snapshot', r.task, 'text', 'Sample catalog'])).text, 'Sample catalog')
    const taskPage = ctx.pages().find((p) => p.url() === site + '/auto')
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
    await preferences(page)
    await page.locator('#notify').setChecked(enabled)
    await commitSettings(page)
    const login = await e.cli(['start', 'https://catalog.test/login', 'Sign in'])
    assert.equal(login.state, 'running')
    assert.ok((await e.cli(['snapshot', login.task, 'text'])).text.includes('Sample catalog'))
    const messages = await worker.evaluate(() => globalThis.notices)
    assert.equal(messages.length, initial)
    assert.ok((await e.cli(['finish', login.task])).ok)
    assert.equal((await e.cli(['doctor'])).prepared, true)
  }
  await page.waitForFunction(
    () => document.querySelector('#cpu').textContent.includes('%'),
    {},
    { timeout: 9500 },
  )
  await shot(1280, '-auto')
  await shot(390, '-narrow')
  await page.locator('#window').click()
  await saved()
  assert.equal((await e.cli(['doctor'])).prepared, false)
  await groupChecks({
    ctx,
    worker,
    e,
    popupOpen,
    click,
    until,
    read,
    popupShot,
    rules,
    daily,
    out,
    page,
  })
  await preferences(page, true)
  await page.locator('#blocked button').first().click()
  assert.equal(await page.locator('#blocked li').count(), 1)
  await page.locator('#generalTab').click()
  await toggle.uncheck()
  await commitSettings(page, true)
  assert.equal((await e.cli(['doctor'])).automatic, false)
  console.log('Automatic starts, domain restrictions and personal-tab isolation passed')
}

async function groupChecks({
  ctx,
  worker,
  e,
  popupOpen,
  click,
  until,
  read,
  popupShot,
  rules,
  daily,
  out,
  page,
}) {
  const urls = [
    'https://catalog.test/items?q=blue&page=2#list',
    'https://mirror.test/fields?sort=size',
    'https://catalog.test/third',
  ]
  const names = ['Book List', 'Stock-QA_2', 'Research.v3']
  const started = await Promise.all(
    urls.map((url, i) =>
      e.cli([
        'start',
        url,
        'Multi-task sample',
        '--name',
        names[i],
        '--agent',
        '测试助手',
        '--interact',
      ]),
    ),
  )
  for (const item of started) assert.equal(item.state, 'running', JSON.stringify(started))
  const ids = started.map((item) => item.task)
  const info = await e.cli(['doctor'])
  assert.equal(info.taskCount, 3)
  assert.equal(info.maxTasks, 0)
  assert.equal(info.maxClients, 0)
  const status = await e.cli(['status'])
  assert.deepEqual(status.tasks.map((t) => t.task).sort(), [...ids].sort())
  assert.doesNotMatch(JSON.stringify(status), /grant|summary|blue|catalog|mirror/i)
  const snapshots = await Promise.all(ids.map((id) => e.cli(['snapshot', id, 'text'])))
  assert.ok(
    snapshots.every((r) => r.ok),
    JSON.stringify(snapshots),
  )
  assert.match(snapshots[0].text, /Sample catalog/)
  assert.match(snapshots[1].text, /Field sample/)
  assert.match(snapshots[2].text, /Sample catalog/)
  const observed = await worker.evaluate(async () => {
    const list = await chrome.tabGroups.query({})
    return Promise.all(
      list.map(async (g) => {
        const [tab] = await chrome.tabs.query({ groupId: g.id })
        const win = await chrome.windows.get(g.windowId)
        return { title: g.title, url: tab.url, tab: tab.id, win: g.windowId, state: win.state }
      }),
    )
  })
  // Chrome may enumerate groups in any order. Match each page before checking its custom title.
  assert.equal(observed.length, urls.length)
  const groups = urls.map((url, i) => {
    const group = observed.find((g) => g.url === url)
    assert.equal(group?.title, names[i])
    return group
  })
  assert.equal(new Set(groups.map((g) => g.win)).size, 1)
  assert.ok(groups.every((g) => g.state === 'minimized'))
  assert.deepEqual((await rules())[0].condition.tabIds.sort(), groups.map((g) => g.tab).sort())
  const results = await Promise.all(
    ids.map((id, i) =>
      e.cli(
        ['batch', id, 'sameId'],
        JSON.stringify(
          i === 1
            ? [
                ['fill', 'Category', 'Books'],
                ['fill', 'Notes', 'Short note'],
                ['select', 'In stock', 'checked'],
                ['select', 'Large', 'checked'],
              ]
            : [
                ['fill', 'Search', 'Value ' + i],
                ['click', 'Query'],
                ['expect', 'New results'],
              ],
        ),
      ),
    ),
  )
  assert.ok(
    results.every((r) => r.ok),
    JSON.stringify(results),
  )
  const pages = urls.map((url) => ctx.pages().find((p) => p.url() === url))
  assert.equal(await pages[0].locator('#search').inputValue(), 'Value 0')
  assert.equal(await pages[2].locator('#search').inputValue(), 'Value 2')
  assert.equal(await pages[1].locator('textarea').inputValue(), 'Short note')
  assert.equal(await pages[1].locator('input:checked').count(), 2)
  const regular = await watchChecks({ worker, e, pages, groups, ids, daily, out })
  const target = groups[1]
  const id = ids[1]
  const others = ids.filter((x) => x !== id)
  const previous = await e.cli(['status'])
  assert.equal(previous.handoffScope, 'task')
  const waiting = e.cli(['handoff', id, 'confirm', '24'])
  for (let n = 0; n < 40 && (await e.cli(['status', id])).state !== 'manual'; n++) await wait(30)
  await popupOpen(regular, true)
  async function act(task, op) {
    const selector = `.tile[data-task="${task}"] .controls > [data-op="${op}"]`
    await until(`!!document.querySelector('${selector}:enabled')`)
    await click(op, task)
  }
  await until(
    'document.querySelectorAll(".tile").length===3 && !!document.querySelector(".controls > [data-op=take]")',
  )
  await popupShot('groups')
  assert.equal(await read('document.querySelectorAll(".tile .favicon").length'), 3)
  assert.equal(await read('document.querySelector(".tile .agent")'), null)
  for (const other of others) {
    await act(other, 'more')
    await until('!!document.querySelector(".task-menu:popover-open")')
    assert.ok(
      await read(`(() => {
      const m = document.querySelector('.task-menu:popover-open')
      const r = m.getBoundingClientRect()
      return m.closest('.tile').dataset.task === "${other}" && r.y >= 0 && r.bottom <= innerHeight
    })()`),
    )
    await act(other, 'more')
  }
  await act(id, 'take')
  for (let n = 0; n < 50 && (await e.cli(['status', id])).state !== 'human'; n++) await wait(30)
  await wait(250)
  const selected = await worker.evaluate(
    async (win) => (await chrome.tabs.query({ windowId: win, active: true }))[0].id,
    target.win,
  )
  assert.equal(selected, target.tab)
  await expectGlow(pages[1], false)
  assert.equal((await e.cli(['read', id])).code, 'manual')
  assert.equal((await e.cli(['finish', id])).code, 'manual')
  const during = await e.cli(['status'])
  assert.ok(during.prepared && during.windowVisible, JSON.stringify(during))
  for (const other of others)
    assert.deepEqual(
      during.tasks.find((t) => t.task === other),
      previous.tasks.find((t) => t.task === other),
    )
  const work = await Promise.all(
    others.map(async (other) => {
      const i = ids.indexOf(other)
      const label = i === 1 ? 'Notes' : 'Search'
      const value = 'Background ' + i
      const edit = await e.cli(['batch', other, 'during'], JSON.stringify([['fill', label, value]]))
      assert.ok(edit.ok, JSON.stringify(edit))
      assert.equal(await pages[i].locator(i === 1 ? 'textarea' : '#search').inputValue(), value)
      return e.cli(['snapshot', other, 'text'])
    }),
  )
  assert.ok(
    work.every((r) => r.ok && r.text),
    JSON.stringify(work),
  )
  const [extra, extraPage] = await Promise.all([
    e.cli(['start', 'https://catalog.test/background', 'Background lookup', '--agent', '后台助手']),
    ctx.waitForEvent('page'),
  ])
  assert.equal(extra.state, 'running', JSON.stringify(extra))
  const titles = () =>
    worker.evaluate(async () => (await chrome.tabGroups.query({})).map((g) => g.title).sort())
  assert.deepEqual(await titles(), [...names, '后台助手'].sort())
  await extraPage.waitForURL('https://catalog.test/background')
  assert.match((await e.cli(['snapshot', extra.task, 'text'])).text, /Sample catalog/)
  assert.equal((await e.cli(['finish', extra.task])).kept, false)
  const focused = await worker.evaluate(async (win) => {
    const [active] = await chrome.tabs.query({ windowId: win, active: true })
    return [active.id, (await chrome.windows.get(win)).state]
  }, target.win)
  assert.deepEqual(focused, [target.tab, 'normal'])
  assert.equal((await e.cli(['status', id])).state, 'human')
  console.log(
    'Only the selected group paused. Two background edits and a new task completed without stealing focus.',
  )
  assert.equal(await worker.evaluate(() => chrome.action.getBadgeText({})), '2')
  // Simulate the user switching to a running group while the first one
  // is still theirs. Watching it must not pause it until an explicit takeover.
  const secondId = ids[0]
  const second = groups[0]
  await worker.evaluate((tab) => chrome.tabs.update(tab, { active: true }), second.tab)
  await expectGlow(pages[0], true)
  assert.equal((await e.cli(['status', secondId])).state, 'running')
  const watched = await e.cli(
    ['batch', secondId, 'watch'],
    JSON.stringify([['fill', 'Search', 'Watched group']]),
  )
  assert.ok(watched.ok, JSON.stringify(watched))
  assert.equal(await pages[0].locator('#search').inputValue(), 'Watched group')
  assert.equal((await e.cli(['status', id])).state, 'human')
  assert.equal((await e.cli(['snapshot', others[1], 'text'])).ok, true)
  await popupOpen(target.win, true)
  await act(secondId, 'watch')
  assert.equal((await e.cli(['status', secondId])).state, 'running')
  const secondWait = e.cli(['handoff', secondId, 'confirm', '20'])
  await popupOpen(target.win, true)
  await act(secondId, 'take')
  for (let n = 0; n < 50 && (await e.cli(['status', secondId])).state !== 'human'; n++) await wait(30)
  assert.equal((await e.cli(['status', secondId])).state, 'human')
  await expectGlow(pages[0], false)
  assert.equal((await e.cli(['read', id])).code, 'manual')
  assert.equal((await e.cli(['snapshot', others[1], 'text'])).ok, true)
  await popupOpen(target.win, true)
  await act(secondId, 'give')
  assert.equal((await secondWait).state, 'running')
  assert.equal((await e.cli(['snapshot', secondId, 'text'])).ok, true)
  assert.equal((await e.cli(['status', id])).state, 'human')
  assert.equal(
    await worker.evaluate(
      async (win) => (await chrome.tabs.query({ windowId: win, active: true }))[0].id,
      target.win,
    ),
    target.tab,
  )
  await popupOpen(target.win, true)
  await act(id, 'give')
  assert.equal((await waiting).state, 'running')
  console.log('Watching a second group, two explicit takeovers and separate return receipts passed')
  for (let n = 0; n < 50 && (await e.cli(['status'])).tasks.some((t) => t.state !== 'running'); n++)
    await wait(30)
  assert.ok((await e.cli(['status'])).tasks.every((t) => t.state === 'running'))
  assert.equal((await e.cli(['finish', id])).kept, false)
  assert.equal((await rules())[0].condition.tabIds.length, 2)
  // When the user opens the window themselves, a takeover and a return
  // must leave it open. The host acknowledges a return after the CLI times out.
  await worker.evaluate(async ({ win, tab }) => {
    await chrome.windows.update(win, { state: 'normal', focused: true })
    await chrome.tabs.update(tab, { active: true })
  }, second)
  // If the tab is already selected, Chrome may emit no activation event.
  // An ordinary read also has to notice the window being restored.
  assert.equal((await e.cli(['read', secondId])).ok, true)
  await expectGlow(pages[0], true)
  await popupOpen(second.win, true)
  assert.equal((await e.cli(['handoff', secondId, 'confirm', '1'])).code, 'timeout')
  assert.equal((await e.cli(['status', secondId])).state, 'manual')
  const userClick = async (permitted) => {
    const p = pages[0]
    const before = await p.evaluate(() => window.attempts)
    const b = await p.locator('#find').boundingBox()
    await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
    assert.equal(await p.evaluate(() => window.attempts), before + Number(permitted))
  }
  await userClick(false)
  await act(secondId, 'take')
  await expectGlow(pages[0], false)
  await pages[0].waitForFunction(() => {
    const el = document.getElementById('find'),
      r = el.getBoundingClientRect()
    return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el
  })
  await userClick(true)
  await popupOpen(second.win, true)
  await act(secondId, 'give')
  for (let n = 0; n < 50 && (await e.cli(['status', secondId])).state !== 'running'; n++) await wait(30)
  assert.equal((await e.cli(['status', secondId])).state, 'running')
  assert.equal((await e.cli(['wait', secondId, '8'])).state, 'running')
  await expectGlow(pages[0], true)
  assert.equal((await e.cli(['status'])).windowVisible, true)
  await userClick(false)
  assert.equal((await e.cli(['stop', others[0]])).kept, true)
  const kept = pages[ids.indexOf(others[0])]
  assert.ok(!kept.isClosed())
  await expectGlow(kept, false)
  await worker.evaluate(
    async ({ win, regular }) => {
      await chrome.windows.update(win, { state: 'minimized' })
      await chrome.windows.update(regular, { focused: true })
    },
    { win: second.win, regular },
  )
  console.log('Visible handoff, host acknowledgment, restored glow and cleanup on stop passed')
  assert.equal((await rules())[0].condition.tabIds.length, 1)
  assert.ok((await e.cli(['snapshot', others[1]])).ok)
  await kept.close()
  assert.equal((await e.cli(['finish', others[1]])).kept, false)
  assert.deepEqual(await rules(), [])
  assert.equal((await e.cli(['doctor'])).prepared, true)
  console.log(
    'Three simultaneous Chrome tab groups, field edits, handoff and independent cleanup passed',
  )
  const capacity = async (tasks, clients) => {
    await preferences(page)
    await page.locator('#advancedTab').click()
    await page.locator('#maxTasks').fill(String(tasks))
    await page.locator('#maxClients').fill(String(clients))
    await commitSettings(page)
    const result = await e.cli(['doctor'])
    assert.equal(result.maxTasks, tasks)
    assert.equal(result.maxClients, clients)
  }
  const slots = 9
  await capacity(slots, 16)
  const full = await Promise.all(
    Array.from({ length: slots }, (_, i) =>
      e.cli([
        'start',
        i ? 'https://catalog.test/capacity?page=' + i : 'https://mirror.test/lookup',
        'Search fixture',
        '--interact',
      ]),
    ),
  )
  assert.ok(
    full.every((t) => t.state === 'running'),
    JSON.stringify(full),
  )
  assert.equal((await e.cli(['start', 'https://mirror.test/overflow', 'Overflow'])).code, 'busy')
  assert.equal((await rules())[0].condition.tabIds.length, slots)
  assert.deepEqual(await titles(), [...Array(slots - 1).fill('catalog.test'), 'mirror.test'])
  const lookup = full[0].task
  const searches = await e.cli(
    ['batch', lookup, 'lookup'],
    JSON.stringify([
      ['fill', 'Keywords', 'Books'],
      ['click', 'Search'],
      ['expect', 'Book matches'],
    ]),
  )
  assert.ok(searches.ok, JSON.stringify(searches))
  const matches = await e.cli(['read', lookup])
  assert.deepEqual(
    matches.page.controls.map((c) => c.label),
    ['Next', 'Hidden link'],
  )
  assert.doesNotMatch(JSON.stringify(matches), /unsafe|page=2|#list/)
  const next = await e.cli(
    ['batch', lookup, 'navigate'],
    JSON.stringify([
      ['click', 'Next'],
      ['expect', 'Sample catalog'],
    ]),
  )
  assert.ok(next.ok, JSON.stringify(next))
  const allSnapshots = await Promise.all(full.map((t) => e.cli(['snapshot', t.task, 'text'])))
  assert.ok(
    allSnapshots.every((r) => r.text?.includes('Sample catalog')),
    JSON.stringify(allSnapshots),
  )
  const cleanup = await Promise.all(full.map((t) => e.cli(['finish', t.task])))
  assert.ok(
    cleanup.every((t) => t.kept === false),
    JSON.stringify(cleanup),
  )
  assert.equal((await e.cli(['doctor'])).taskCount, 0)
  assert.deepEqual(await rules(), [])
  assert.equal((await worker.evaluate(() => chrome.tabGroups.query({}))).length, 0)
  await capacity(0, 0)
  console.log('Custom group and CLI limits, GET search, same-origin paging and concurrent finish passed')
}
