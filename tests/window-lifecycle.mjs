// Uses only the isolated profile and the loopback page in card.e2e.mjs.
import assert from 'node:assert/strict'

export async function windowLifecycle({ ctx, worker, e, address, client, untilTrue, ui }) {
  const options = await ctx.newPage()
  await options.goto(worker.url().replace('worker.js', 'options.html'))
  await options.bringToFront()
  const item = (id) => options.locator('#' + id)
  const preferences = async () => {
    await options.bringToFront()
    await item('settings').click()
    await item('preferences').waitFor()
  }
  const save = async () => {
    await item('save').click()
    await item('preferences').waitFor({ state: 'hidden' })
  }
  const windows = () => worker.evaluate(async () => (await chrome.windows.getAll()).map((w) => w.id))
  const original = await windows()
  const status = () => e.cli(['doctor'])
  const connect = async () => {
    await ui.open(original[0], true)
    await ui.until('!!document.getElementById("connect")')
    await ui.click('connect')
    await untilTrue(async () => (await status()).ok, 'Host did not reconnect')
  }
  const requestDisconnect = async () => {
    await item('disconnect').click()
    await item('confirmation').waitFor()
  }
  const confirmDisconnect = async () => {
    await item('continue').click()
    await item('preferences').waitFor({ state: 'hidden' })
    await untilTrue(
      async () => (await e.cli(['installation'])).connectedProfiles === 0,
      'Host still connected',
    )
  }
  const start = async (name) => {
    const r = await e.cli(['start', address, name])
    assert.equal(r.state, 'running')
    return r.task
  }
  const startCard = () => start('对话网页')
  const finish = async (id) => assert.equal((await e.cli(['finish', id])).ok, true)
  // An empty tabGroups.query alone cannot distinguish a saved, closed group
  // from an ungrouped tab. Record the events delivered by the real browser.
  const trackGroups = () =>
    worker.evaluate(async () => {
      const tabs = (await chrome.tabs.query({})).filter((tab) => tab.groupId >= 0)
      const events = new Map(tabs.map((tab) => [tab.id, []]))
      const update = (id, change) => {
        if (change.groupId === -1) events.get(id)?.push('ungrouped')
      }
      const remove = (id) => events.get(id)?.push('closed')
      chrome.tabs.onUpdated.addListener(update)
      chrome.tabs.onRemoved.addListener(remove)
      globalThis.finishGroupTrace = () => {
        chrome.tabs.onUpdated.removeListener(update)
        chrome.tabs.onRemoved.removeListener(remove)
        delete globalThis.finishGroupTrace
        return [...events.values()]
      }
      return tabs.length
    })
  const groupTrace = () => worker.evaluate(() => globalThis.finishGroupTrace())
  await preferences()
  assert.ok(await item('autoCloseWindow').isChecked())
  assert.ok(await item('minimizeOnReturn').isChecked())
  await item('automatic').check()
  await item('notify').uncheck()
  await save()
  const a = await start('First sample')
  const b = await start('Second sample')
  const taskWindow = (await windows()).find((id) => !original.includes(id))
  const windowState = () =>
    worker.evaluate(async (id) => (await chrome.windows.get(id)).state, taskWindow)
  assert.equal(await windowState(), 'minimized')
  const waiting = e.cli(['handoff', a, 'confirm', '30'])
  await ui.open(original[0], true)
  await ui.until(
    `!!document.querySelector('.tile[data-task="${a}"] .controls > [data-op=take]:not(:disabled)')`,
  )
  await ui.click('take', a)
  await untilTrue(async () => (await e.cli(['status', a])).state === 'human', 'Takeover failed')
  await untilTrue(async () => (await windowState()) === 'normal', 'Task window not restored')
  await preferences()
  await item('minimizeOnReturn').uncheck()
  await save()
  await options.reload()
  await preferences()
  assert.equal(await item('minimizeOnReturn').isChecked(), false)
  assert.ok(await item('autoCloseWindow').isChecked())
  const locale = process.env.TABNIP_LANGUAGE === 'zh' ? 'zh' : 'en'
  await item('preferences').screenshot({
    path: `dist/test-results/${locale}-return-settings.png`,
    animations: 'disabled',
  })
  await options.keyboard.press('Escape')
  await ui.open(taskWindow, true)
  await ui.until(`!!document.querySelector('.tile[data-task="${a}"] [data-op=give]:not(:disabled)')`)
  await ui.click('give', a)
  assert.equal((await waiting).state, 'running')
  assert.ok((await e.cli(['find', a, 'Local fixture heading'])).ok)
  assert.equal(await windowState(), 'normal')
  console.log('Changing the return preference during takeover kept the window open and resumed reads')
  await finish(a)
  assert.equal((await status()).taskCount, 1)
  assert.equal((await windows()).length, original.length + 1)
  // A user can also take over a running task from More without an outstanding
  // handoff. The paired host acknowledges Return, even with no CLI waiter.
  await ui.open(taskWindow, true)
  const row = '.tile[data-task="' + b + '"]'
  await ui.until(`!!document.querySelector('${row} [data-op=more]:enabled')`)
  await ui.click('more', b)
  await ui.until(`!!document.querySelector('${row} .task-menu:popover-open [data-op=take]')`)
  await ui.click('take', b)
  await untilTrue(async () => (await e.cli(['status', b])).state === 'human', 'More takeover failed')
  await ui.open(taskWindow, true)
  await ui.until(`!!document.querySelector('${row} [data-op=give]:enabled')`)
  await ui.click('give', b)
  await untilTrue(async () => (await e.cli(['status', b])).state === 'running', 'Menu return failed')
  assert.ok((await e.cli(['find', b, 'Local fixture heading'])).ok)
  console.log('More took over a running task and the paired host acknowledged Return')
  await finish(b)
  assert.equal((await status()).prepared, false)
  assert.deepEqual(await windows(), original)
  console.log('Only the last finish closed the task window')

  const [left, right] = await Promise.all([start('Concurrent one'), start('Concurrent two')])
  assert.equal((await windows()).length, original.length + 1)
  assert.equal(await trackGroups(), 2)
  await Promise.all([finish(left), finish(right)])
  assert.equal((await status()).taskCount, 0)
  assert.deepEqual(await windows(), original)
  assert.deepEqual(await groupTrace(), [
    ['ungrouped', 'closed'],
    ['ungrouped', 'closed'],
  ])
  await preferences()
  await requestDisconnect()
  assert.equal(await item('closeChoice').isVisible(), false)
  await options.keyboard.press('Escape')
  assert.equal((await status()).ok, true)
  console.log('Concurrent finishes left no window to close. Escape kept the connection')

  await item('autoCloseWindow').uncheck()
  await save()
  await finish(await start('Keep the standby'))
  assert.equal((await status()).prepared, true)
  await options.reload()
  await preferences()
  assert.equal(await item('autoCloseWindow').isChecked(), false)
  await requestDisconnect()
  assert.ok(await item('closeWindows').isChecked())
  await item('reject').click()
  assert.equal((await status()).prepared, true)
  await item('autoCloseWindow').check()
  await save()
  console.log('Saved preference and cancel preserved the standby')

  await preferences()
  await requestDisconnect()
  await item('closeWindows').uncheck()
  await confirmDisconnect()
  assert.equal((await windows()).length, original.length + 1)
  await connect()
  await untilTrue(async () => (await status()).prepared, 'Preserved standby did not reconnect')
  console.log('Unchecking the option kept the original window across disconnect')

  await start('One more sample')
  await preferences()
  await requestDisconnect()
  await startCard()
  await item('continue').click()
  await item('feedback').waitFor()
  assert.equal((await status()).taskCount, 2)
  assert.equal(await item('preferences').isVisible(), true)
  console.log('A newly started task invalidated the previous confirmation')
  // Also include a restored standby. Never close the ordinary window.
  {
    const extra = await worker.evaluate(async () => {
      const url = chrome.runtime.getURL('idle.html?slot=' + 'bc'.repeat(12))
      return (await chrome.windows.create({ type: 'normal', url, state: 'minimized', focused: false }))
        .id
    })
    await untilTrue(
      () =>
        worker.evaluate(
          async (id) =>
            (await chrome.runtime.getContexts({ windowIds: [id] })).some((c) =>
              c.documentUrl?.includes('idle.html?slot='),
            ),
          extra,
        ),
      'Second standby not ready',
    )
  }
  await requestDisconnect()
  assert.ok(await item('closeWindows').isChecked())
  assert.match(await item('consequences').textContent(), /2 tasks|2 个任务/)
  assert.match(await item('closeLabel').textContent(), /2 Tabnip windows|2 个/)
  assert.ok(await item('closeChoice').isVisible())
  assert.equal(await trackGroups(), 2)
  await confirmDisconnect()
  await untilTrue(async () => (await windows()).length === original.length, 'Task window still open')
  assert.deepEqual(await groupTrace(), [
    ['ungrouped', 'closed'],
    ['ungrouped', 'closed'],
  ])
  assert.deepEqual(await windows(), original)
  assert.ok(!client.isClosed() && !options.isClosed())
  assert.equal(
    await worker.evaluate(async () => (await chrome.storage.local.get('enabled')).enabled),
    false,
  )
  assert.deepEqual(
    await worker.evaluate(async () =>
      Object.keys(await chrome.storage.session.get(null)).filter(
        (k) => k.startsWith('task:') || k === 'slot',
      ),
    ),
    [],
  )
  console.log(
    'Confirmed disconnect ended both tasks, closed two managed windows and preserved the unrelated window',
  )

  await connect()
  await preferences()
  await item('autoCloseWindow').uncheck()
  await save()
  const ordinary = await start('Original workspace')
  const main = await windows()
  assert.equal(main.length, original.length + 1)
  const side = await startCard()
  assert.deepEqual(await windows(), main)
  await finish(side)
  assert.deepEqual(await windows(), main)
  const next = await startCard()
  assert.deepEqual(await windows(), main)
  await preferences()
  await item('autoCloseWindow').check()
  await save()
  await finish(next)
  assert.deepEqual(await windows(), main)
  assert.equal((await e.cli(['status', ordinary])).state, 'running')
  await finish(ordinary)
  assert.deepEqual(await windows(), original)
  console.log('The same group window respected the updated preference')

  const tabs = () => worker.evaluate(async () => (await chrome.tabs.query({})).map((t) => t.id))
  const keep = await start('Keep this page')
  const before = await windows()
  assert.equal(before.length, original.length + 1)
  const windowId = before.find((id) => !original.includes(id))
  assert.ok(windowId)
  const groupedTabs = () =>
    worker.evaluate(
      async (windowId) =>
        (await chrome.tabs.query({ windowId })).filter((t) => t.groupId !== -1).map((t) => t.id),
      windowId,
    )
  const [keptTab] = await groupedTabs()
  assert.ok(keptTab)
  const peer = await start('Finish this one')
  assert.equal((await e.cli(['stop', keep])).kept, true)
  assert.ok((await tabs()).includes(keptTab))
  assert.equal((await groupedTabs()).length, 1)
  assert.ok(!(await groupedTabs()).includes(keptTab))
  await finish(peer)
  assert.equal((await status()).taskCount, 0)
  assert.deepEqual(await windows(), before)
  assert.deepEqual(await groupedTabs(), [])
  assert.ok((await tabs()).includes(keptTab))
  const reuse = await start('Reuse the original window')
  assert.deepEqual(await windows(), before)
  assert.equal((await e.cli(['find', keep, 'Local fixture heading'])).code, 'task')
  assert.ok((await e.cli(['find', reuse, 'Local fixture heading'])).ok)
  const grouped = await groupedTabs()
  assert.equal(grouped.length, 1)
  assert.ok(!grouped.includes(keptTab))
  assert.ok((await tabs()).includes(keptTab))
  console.log('Stop removed the group, kept the page and allowed independent window reuse')

  // The fixture owner moves the retained page out so the remaining window
  // qualifies for closure when the disconnect dialog is first opened.
  await worker.evaluate(async ({ tab, win }) => chrome.tabs.move(tab, { windowId: win, index: -1 }), {
    tab: keptTab,
    win: original[0],
  })
  await preferences()
  await requestDisconnect()
  assert.ok(await item('closeWindows').isChecked())
  // An unrelated tab added while the dialog is open must never be closed.
  const foreign = await worker.evaluate(async (props) => (await chrome.tabs.create(props)).id, {
    windowId,
    url: address + '?extra',
    active: false,
  })
  await item('continue').click()
  await item('feedback').waitFor()
  assert.equal((await status()).ok, true)
  assert.ok((await tabs()).includes(foreign))
  assert.equal((await e.cli(['stop', reuse])).kept, true)
  assert.equal((await status()).taskCount, 0)
  const mixed = await tabs()
  const blocked = await e.cli(['start', address, 'Mixed window'])
  assert.equal(blocked.state, 'approval')
  assert.deepEqual(await windows(), before)
  assert.deepEqual(await tabs(), mixed)
  assert.equal((await e.cli(['stop', blocked.task])).kept, false)
  await requestDisconnect()
  assert.equal(await item('closeChoice').isVisible(), false)
  await confirmDisconnect()
  const preserved = await tabs()
  assert.ok(preserved.includes(keptTab) && preserved.includes(foreign))
  console.log('Stopped pages and mixed windows survived the next confirmed disconnect')
}
