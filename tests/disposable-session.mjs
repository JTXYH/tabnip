import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

// Start like the full browser suite. Commit a controlled document in the
// initial window before creating a background one. This also checks that
// Playwright routing is available before the first start. No live fallback.
export async function disposableSession(ctx, worker, base) {
  assert.equal(process.env.TABNIP_ISOLATED_TEST, '1')
  const home = new URL('/session', base).href
  assert.ok(new URL(home).hostname.endsWith('.test'))
  const daily = ctx.pages()[0]
  assert.ok(daily)
  const navigation = new Map()
  const events = ['request', 'requestfinished', 'requestfailed']
  for (const kind of events)
    ctx.on(kind, (request) => {
      if (!request.isNavigationRequest()) return
      const history = navigation.get(request.url()) ?? []
      const reason = kind === 'requestfailed' ? request.failure()?.errorText : undefined
      history.push(reason?.match(/^net::[A-Z_]+$/u)?.[0] ?? kind)
      navigation.set(request.url(), history)
    })
  await ctx.route('**/*', (route) => {
    const url = route.request().url()
    if (url.startsWith('chrome-extension://')) return route.continue()
    if (url !== home) return route.abort()
    return route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><title>Unrelated tab</title><textarea></textarea>',
    })
  })
  await daily.goto(home, { waitUntil: 'load', timeout: 15000 })
  await daily.evaluate(() => {
    document.querySelector('textarea').value = 'Unsaved text'
  })
  await daily.bringToFront()
  const identity = (active = worker) =>
    active.evaluate(async (home) => {
      const open = (await chrome.tabs.query({})).filter((t) => t.url === home)
      return open.map((t) => [t.id, t.windowId, t.groupId])
    }, home)
  const tabs = await identity()
  assert.equal(tabs.length, 1)
  const group = await worker.evaluate(async (id) => {
    const groupId = await chrome.tabs.group({ tabIds: id })
    await chrome.tabGroups.update(groupId, { title: 'Unrelated group', color: 'blue' })
    return groupId
  }, tabs[0][0])
  const initial = await identity()
  assert.deepEqual(initial, [[tabs[0][0], tabs[0][1], group]])
  async function unchanged(active = worker) {
    assert.equal(daily.isClosed(), false)
    assert.deepEqual(await identity(active), initial)
    const saved = await active.evaluate((id) => chrome.tabGroups.get(id), group)
    assert.equal(saved.title, 'Unrelated group')
    assert.equal(saved.color, 'blue')
    assert.equal(await daily.locator('textarea').inputValue(), 'Unsaved text')
  }
  async function firstRead(url, read) {
    const end = Date.now() + 15000
    let result = await read()
    // Retry only the first read. Never re-navigate, start a second task,
    // or mask other failures while waiting for the original document.
    while (result.code === 'loading' && Date.now() < end) {
      await delay(100)
      result = await read()
    }
    if (!result.ok) {
      const tabs = await worker.evaluate(
        async (target) =>
          (await chrome.tabs.query({}))
            .filter((t) => t.url === target || t.pendingUrl === target || t.url === 'about:blank')
            .map((t) => ({
              committed: t.url === target,
              pending: t.pendingUrl === target,
              blank: t.url === 'about:blank',
              active: t.active,
              grouped: t.groupId >= 0,
              discarded: t.discarded,
              frozen: t.frozen,
              status: t.status,
            })),
        url,
      )
      assert.fail(JSON.stringify({ code: result.code, navigation: navigation.get(url) ?? [], tabs }))
    }
    return result
  }
  return { daily, group, unchanged, firstRead }
}

// Use the disposable browser's existing automation pipe. Do not reload the
// extension: a reload clears the very session storage under test.
export async function restartTestWorker(ctx, worker) {
  assert.equal(process.env.TABNIP_ISOLATED_TEST, '1')
  const script = worker.url()
  assert.match(script, /^chrome-extension:\/\/[a-p]{32}\/worker\.js$/)
  const session = await ctx.browser().newBrowserCDPSession()
  try {
    const own = async () =>
      (await session.send('Target.getTargets')).targetInfos.filter(
        (t) => t.type === 'service_worker' && t.url === script,
      )
    const first = await own()
    assert.equal(first.length, 1)
    const { targetId } = first[0]
    const started = await worker.evaluate(() => performance.timeOrigin)
    assert.ok((await session.send('Target.closeTarget', { targetId })).success)
    // A worker target can retain its ID while Chrome replaces the execution
    // context. Require an actual new start time and a recovered CLI task.
    // Opening its settings page is a normal wake event, with no edits.
    const wake = await ctx.newPage()
    try {
      await wake.goto(new URL('options.html', script).href)
      for (let n = 0; n < 100; n++) {
        for (const next of ctx.serviceWorkers().filter((w) => w.url() === script)) {
          const stamp = await next.evaluate(() => performance.timeOrigin).catch(() => undefined)
          if (stamp !== undefined && stamp > started) return next
        }
        if (n === 30) await wake.reload()
        await delay(50)
      }
      assert.fail('Extension worker did not restart')
    } finally {
      await wake.close()
    }
  } finally {
    await session.detach()
  }
}
