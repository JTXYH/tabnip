import test from 'node:test'
import assert from 'node:assert/strict'
import {
  browser,
  prepareSlot,
  prepared,
  standby,
  restoreSlot,
  releaseSlot,
  invalidateSlot,
} from '../dist/extension/browser.js'

const origin = 'https://catalog.test'
const url = origin + '/search'
const guard = () => {}
function fakeBrowser(t) {
  const calls = []
  const live = { state: 'minimized', id: 7, focused: false, incognito: false, type: 'normal', tabs: [] }
  const slot = { win: 7, anchor: 12, url: 'chrome-extension://fixture/idle.html?slot=test' }
  const tab = (id, address) => ({
    id,
    windowId: 7,
    groupId: -1,
    active: true,
    pinned: false,
    status: 'complete',
    url: address,
  })
  const anchor = tab(slot.anchor, slot.url)
  live.tabs.push(anchor)
  const context = { documentUrl: slot.url, frameId: 0 }
  let allowed = true,
    latest = 1
  const storage = {}
  globalThis.chrome = {
    windows: {
      getLastFocused: async () => ({ id: latest, focused: true }),
      get: async (id) => {
        assert.equal(id, 7)
        return structuredClone(live)
      },
      create: async (options) => {
        calls.push(['create', options])
        context.documentUrl = anchor.url = options.url
        return structuredClone(live)
      },
      update: async (id, opts) => {
        assert.equal(id, 7)
        live.focused = !!opts.focused
        live.state = opts.state
        calls.push(['window', opts])
      },
    },
    tabs: {
      create: async (opts) => {
        calls.push(['tab', opts])
        assert.equal(opts.windowId, 7)
        anchor.active = false
        const next = tab(13, opts.url)
        live.tabs.push(next)
        return structuredClone(next)
      },
      update: async (id, opts) => {
        calls.push(['navigate', id, opts])
        assert.equal(id, 13)
        live.tabs.at(-1).url = opts.url
      },
      remove: async (id) => {
        calls.push(['remove', id])
        live.tabs = live.tabs.filter((x) => x.id !== id)
        anchor.active = true
      },
    },
    runtime: {
      getURL: (name) => 'chrome-extension://fixture/' + name,
      getContexts: async (opts) => {
        if (opts.contextTypes) return [{ ...context, tabId: slot.anchor, windowId: slot.win }]
        assert.deepEqual(opts, { tabIds: [slot.anchor], windowIds: [slot.win] })
        return [context]
      },
    },
    permissions: {
      contains: async (req) => {
        assert.deepEqual(req.origins, [origin + '/*'])
        return allowed
      },
    },
    storage: {
      session: {
        set: async (data) => Object.assign(storage, data),
        remove: async (key) => {
          delete storage[key]
        },
      },
    },
    scripting: {
      executeScript: async (opts) => {
        calls.push(['script', opts.target])
        assert.equal(opts.world, 'ISOLATED')
        return [{ documentId: 'doc', frameId: 0, result: { ok: true } }]
      },
    },
  }
  t.after(async () => {
    await invalidateSlot(7)
    delete globalThis.chrome
  })
  return {
    live,
    slot,
    calls,
    context,
    storage,
    revoke: () => {
      allowed = false
    },
    focus: () => {
      latest++
    },
  }
}
test('a CLI request without a prepared window cannot create or focus one', async (t) => {
  const f = fakeBrowser(t)
  await assert.rejects(browser.begin(url, guard), { reason: 'window' })
  assert.deepEqual(f.calls, [])
})
test('preparation only creates a minimized, unfocused extension page', async (t) => {
  const f = fakeBrowser(t)
  f.live.state = 'normal'
  await prepareSlot()
  assert.equal(prepared().win, 7)
  assert.deepEqual(f.storage.slot, prepared())
  assert.deepEqual(f.calls, [
    ['create', { type: 'normal', focused: false, state: 'minimized', url: prepared().url }],
    ['window', { state: 'minimized' }],
  ])
  await prepareSlot()
  assert.equal(f.calls.filter(([op]) => op === 'create').length, 1)
  await releaseSlot()
  assert.equal(prepared(), undefined)
  assert.deepEqual(f.calls.at(-1), ['remove', 12])
})
test('session reuse cannot navigate a substituted or foreground window', async (t) => {
  const f = fakeBrowser(t)
  await restoreSlot(f.slot)
  f.live.focused = true
  await assert.rejects(browser.begin(url, guard), { reason: 'window' })
  f.live.focused = false
  f.context.documentUrl += '-changed'
  await assert.rejects(browser.begin(url, guard), { reason: 'moved' })
  await assert.rejects(releaseSlot(), { reason: 'moved' })
  assert.deepEqual(f.calls, [])
})
test('restoring and minimizing an idle window preserves its identity, without another window', async (t) => {
  const f = fakeBrowser(t)
  await restoreSlot(f.slot)
  f.live.state = 'normal'
  f.live.focused = true
  await restoreSlot()
  assert.deepEqual(standby(), f.slot)
  assert.equal(prepared(), undefined)
  await assert.rejects(browser.begin(url, guard), { reason: 'window' })
  assert.deepEqual(f.calls, [])
  f.live.state = 'minimized'
  f.live.focused = false
  await restoreSlot()
  assert.deepEqual(prepared(), f.slot)
  assert.deepEqual(f.calls, [])
  f.live.state = 'normal'
  await prepareSlot()
  assert.deepEqual(f.calls, [['window', { state: 'minimized' }]])
  assert.deepEqual(prepared(), f.slot)
})
test('a surviving extension standby page is rediscovered after a lost session', async (t) => {
  const f = fakeBrowser(t)
  const address = 'chrome-extension://fixture/idle.html?slot=' + 'ab'.repeat(12)
  f.context.documentUrl = address
  await restoreSlot(undefined, true)
  assert.deepEqual(prepared(), { ...f.slot, url: address })
  await invalidateSlot(f.slot.win)
  f.live.state = 'normal'
  await prepareSlot()
  assert.deepEqual(f.calls, [['window', { state: 'minimized' }]])
  assert.equal(prepared().url, address)
})
test('a recovery click never replaces a different window or hides a shared window', async (t) => {
  const f = fakeBrowser(t)
  const s = { ...f.slot, url: 'chrome-extension://fixture/idle.html?slot=' + 'cd'.repeat(12) }
  f.context.documentUrl = s.url
  f.live.state = 'normal'
  f.live.tabs.push({ ...f.live.tabs[0], id: 14, active: false })
  await assert.rejects(prepareSlot(s), { reason: 'moved' })
  assert.equal(standby(), undefined)
  f.live.tabs.pop()
  await assert.rejects(prepareSlot({ ...s, url: 'chrome://new-tab-page/' }), { reason: 'moved' })
  await restoreSlot(s)
  await assert.rejects(prepareSlot({ ...s, win: 8 }), { reason: 'moved' })
  assert.deepEqual(f.calls, [])
  await prepareSlot(s)
  assert.deepEqual(prepared(), s)
  assert.deepEqual(f.calls, [['window', { state: 'minimized' }]])
})
test('a late browser reply cannot restore a closed standby window', async (t) => {
  const f = fakeBrowser(t)
  await restoreSlot(f.slot)
  const delayed = Promise.withResolvers()
  chrome.windows.get = () => delayed.promise
  const refreshing = restoreSlot()
  await invalidateSlot(f.slot.win)
  delayed.resolve(f.live)
  await refreshing
  assert.equal(prepared(), undefined)
  assert.equal(standby(), undefined)
  assert.equal(f.storage.slot, undefined)
  assert.deepEqual(f.calls, [])
})
test('a personal tab, invalid standby marker or incognito window is never adopted', async (t) => {
  const f = fakeBrowser(t)
  const token = 'ab'.repeat(12)
  for (const candidate of [
    'chrome-extension://other/idle.html?slot=' + token,
    'chrome-extension://fixture/idle.html?slot=' + token + '&x',
    'chrome-extension://fixture/idle.html?slot=x',
    'https://catalog.test/idle.html?slot=' + token,
  ]) {
    f.context.documentUrl = candidate
    await restoreSlot(undefined, true)
    assert.equal(standby(), undefined)
  }
  f.context.documentUrl = 'chrome-extension://fixture/idle.html?slot=' + token
  f.live.incognito = true
  await restoreSlot(undefined, true)
  assert.equal(standby(), undefined)
  f.live.incognito = false
  f.live.tabs.push({ ...f.live.tabs[0], id: 15, active: false })
  await restoreSlot(undefined, true)
  assert.equal(standby(), undefined)
  assert.deepEqual(f.calls, [])
})
test('a focus change stops a task before an external URL opens', async (t) => {
  const f = fakeBrowser(t)
  await restoreSlot(f.slot)
  const create = chrome.tabs.create
  chrome.tabs.create = async (opts) => {
    f.focus()
    return create(opts)
  }
  await assert.rejects(browser.begin(url, guard), { reason: 'window' })
  assert.deepEqual(f.calls, [['tab', { windowId: 7, url: 'about:blank', active: true }]])
})
test('operate only on the approved document and keep the same anchor on finish', async (t) => {
  const f = fakeBrowser(t)
  await restoreSlot(f.slot)
  const page = await browser.begin(url, guard)
  assert.equal(prepared(), undefined)
  const read = await browser.execute(page, { mode: 'read', origin, view: 'v1' }, guard)
  assert.equal(read.documentId, 'doc')
  assert.equal(f.calls.filter(([op]) => op === 'script').length, 1)
  await assert.rejects(browser.execute(page, { mode: 'click', origin, view: 'v1' }, guard), {
    reason: 'scope',
  })
  await browser.execute(page, { mode: 'click', origin, view: 'v1' }, guard, read.documentId)
  assert.deepEqual(f.calls.slice(-2), [
    ['script', { tabId: 13, frameIds: [0] }],
    ['script', { tabId: 13, documentIds: ['doc'] }],
  ])
  await assert.rejects(
    browser.execute(page, { mode: 'click', origin, view: 'v1' }, guard, 'other-doc'),
    { reason: 'scope' },
  )
  await browser.show(page, guard)
  await assert.rejects(browser.check(page, origin), { reason: 'window' })
  await browser.minimize(page, origin, guard)
  await browser.close(page, origin, guard)
  assert.deepEqual(prepared(), f.slot)
  assert.deepEqual(f.calls.slice(-3), [
    ['window', { state: 'normal', focused: true }],
    ['window', { state: 'minimized' }],
    ['remove', 13],
  ])
})
test('foreign tabs, revocation, pending navigation and frozen pages prevent writes and cleanup', async (t) => {
  const f = fakeBrowser(t)
  await restoreSlot(f.slot)
  const page = await browser.begin(url, guard)
  const active = f.live.tabs[1]
  f.calls.length = 0
  for (const mutation of [
    { url: origin + ':8443/' },
    { url: origin + '.invalid/' },
    { pendingUrl: origin + '/other' },
    { discarded: true },
    { frozen: true },
    { pinned: true },
    { groupId: 2 },
    { active: false },
  ]) {
    const previous = structuredClone(active)
    Object.assign(active, mutation)
    await assert.rejects(browser.close(page, origin, guard))
    await assert.rejects(browser.execute(page, { mode: 'click', origin, view: 'v1' }, guard, 'doc'))
    for (const k of Object.keys(mutation)) active[k] = previous[k]
  }
  f.live.tabs.push({ ...active, id: 100 })
  await assert.rejects(browser.minimize(page, origin, guard), { reason: 'moved' })
  await assert.rejects(browser.close(page, origin, guard), { reason: 'moved' })
  f.live.tabs.pop()
  f.revoke()
  await assert.rejects(browser.close(page, origin, guard), { reason: 'permission' })
  assert.deepEqual(f.calls, [])
})

test('an unbound, foreign-frame or rejected result is never released', async (t) => {
  const f = fakeBrowser(t)
  await restoreSlot(f.slot)
  const page = await browser.begin(url, guard)
  for (const response of [
    { documentId: 'doc', frameId: 1, result: { ok: true } },
    { documentId: '', frameId: 0, result: { ok: true } },
    { documentId: 'doc', frameId: 0, result: { ok: false, code: 'scope' } },
    undefined,
  ]) {
    chrome.scripting.executeScript = async () => [response]
    await assert.rejects(browser.execute(page, { mode: 'read', origin, view: 'v' }, guard), {
      reason: 'scope',
    })
  }
})
