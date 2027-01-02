import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

// Start like the full browser suite. Commit a controlled document in the
// initial window before creating a background one. This also checks that
// Playwright routing is available before the first start. No live fallback.
export async function disposableSession(ctx, worker) {
  assert.equal(process.env.TABNIP_ISOLATED_TEST, '1')
  const home = 'https://untouched.example.test/session'
  const daily = ctx.pages()[0]
  assert.ok(daily)
  const navigation = new Map()
  const events = ['request', 'requestfinished', 'requestfailed']
  for (const kind of events)
    ctx.on(kind, (request) => {
      if (!request.isNavigationRequest()) return
      const history = navigation.get(request.url()) ?? []
      history.push(kind)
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
  const identity = () =>
    worker.evaluate(async (home) => {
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
  async function unchanged() {
    assert.equal(daily.isClosed(), false)
    assert.deepEqual(await identity(), initial)
    const saved = await worker.evaluate((id) => chrome.tabGroups.get(id), group)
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
            .filter((t) => t.url === target || t.pendingUrl === target)
            .map((t) => ({
              committed: t.url === target,
              pending: t.pendingUrl === target,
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
