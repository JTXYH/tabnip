import test from 'node:test'
import assert from 'node:assert/strict'
import { setMotion } from '../dist/extension/motion.js'
import { stripState, TaskGlow } from '../dist/extension/glow.js'
import {
  browser,
  agentTab,
  windowVisible,
  preparedFor,
  minimizeStandby,
  planWindowClosure,
  planWindowRecovery,
  prepareSlot,
  prepared,
  standby,
  restoreSlot,
  releaseSlot,
  invalidateSlot,
  forgetTab,
  knownTab,
  recoverMembers,
  retirePage,
  keepPage,
  expectedGroup,
  taskTabs,
} from '../dist/extension/browser.js'

const origin = 'https://catalog.test'
const url = origin + '/search'
const blank = 'chrome-extension://fixture/start.html'
const firstTask = 'aabbccddeeff'
const secondTask = '001122334455'
const guard = () => {}
function fakeBrowser(t) {
  const calls = []
  const groups = new Map()
  // A closed group's menu entry can outlive its last open tab.
  const savedGroups = new Set()
  const live = { state: 'minimized', id: 7, focused: false, incognito: false, type: 'normal', tabs: [] }
  const slot = {
    win: 7,
    anchor: 12,
    url: 'chrome-extension://fixture/idle.html?slot=' + 'ab'.repeat(12),
  }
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
  const lookup = (id) => live.tabs.find((t) => t.id === id)
  function activate(id) {
    assert.ok(lookup(id))
    for (const t of live.tabs) t.active = t.id === id
  }
  const context = { documentUrl: slot.url, frameId: 0 }
  let allowed = true,
    latest = 1,
    nextTab = 13,
    nextGroup = 41
  const storage = {}
  const local = {}
  globalThis.chrome = {
    windows: {
      getAll: async () => [{ id: latest, focused: true }],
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
        if (opts.state) live.state = opts.state
        calls.push(['window', opts])
      },
    },
    tabs: {
      create: async (opts) => {
        calls.push(['tab', opts])
        assert.equal(opts.windowId, 7)
        const next = tab(nextTab++, opts.url)
        next.active = opts.active
        live.tabs.push(next)
        if (next.active) activate(next.id)
        return structuredClone(next)
      },
      group: async ({ tabIds, createProperties }) => {
        calls.push(['group', tabIds])
        assert.deepEqual(createProperties, { windowId: 7 })
        const target = lookup(tabIds)
        assert.equal(target.url, blank)
        assert.equal(target.groupId, -1)
        const id = nextGroup++
        groups.set(id, { id, windowId: 7, shared: false })
        savedGroups.add(id)
        target.groupId = id
        return id
      },
      ungroup: async (ids) => {
        calls.push(['ungroup', ...ids])
        for (const id of ids) {
          const target = lookup(id)
          const group = target.groupId
          assert.ok(groups.has(group))
          assert.equal(groups.get(group).shared, false)
          assert.deepEqual(
            live.tabs.filter((t) => t.groupId === group),
            [target],
          )
          target.groupId = -1
          groups.delete(group)
          savedGroups.delete(group)
        }
      },
      update: async (id, opts) => {
        calls.push(['update', id, opts])
        const target = lookup(id)
        if (opts.active) activate(id)
        if (opts.url) {
          assert.ok(groups.has(target.groupId))
          target.url = opts.url
        }
        return structuredClone(target)
      },
      remove: async (id) => {
        calls.push(['remove', id])
        const target = lookup(id)
        live.tabs = live.tabs.filter((x) => x.id !== id)
        if (!live.tabs.some((t) => t.groupId === target.groupId)) groups.delete(target.groupId)
        if (target.active && live.tabs.length) activate(live.tabs.at(-1).id)
      },
    },
    tabGroups: {
      get: async (id) => {
        assert.ok(groups.has(id))
        return structuredClone(groups.get(id))
      },
      update: async (id, opts) => {
        calls.push(['label', id, opts])
        return structuredClone(Object.assign(groups.get(id), opts))
      },
    },
    runtime: {
      getURL: (name) => 'chrome-extension://fixture/' + name,
      getContexts: async (opts) => {
        if (opts.contextTypes) return [{ ...context, tabId: slot.anchor, windowId: slot.win }]
        if (opts.tabIds[0] !== slot.anchor) {
          const current = lookup(opts.tabIds[0])
          assert.deepEqual(opts, { tabIds: [current.id], windowIds: [current.windowId] })
          if (current.url !== blank) return []
          return [
            {
              tabId: current.id,
              windowId: current.windowId,
              documentUrl: blank,
              documentId: 'local-' + current.id,
              frameId: 0,
            },
          ]
        }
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
      local: {
        get: async () => structuredClone(local),
        set: async (data) => Object.assign(local, data),
      },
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
    lookup,
    activate,
    groups,
    savedGroups,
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
test('the page driver cannot open a site without a verified window', async (t) => {
  const f = fakeBrowser(t)
  await assert.rejects(browser.begin(url, guard, firstTask), { reason: 'window' })
  assert.deepEqual(f.calls, [])
})
test('preparation only creates a minimized, unfocused extension page', async (t) => {
  const f = fakeBrowser(t)
  f.context.documentUrl = 'chrome://new-tab-page/'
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
test('automatic preparation works with no prior windows but rejects a focus change', async (t) => {
  const f = fakeBrowser(t)
  f.context.documentUrl = ''
  chrome.windows.getAll = async () => (f.calls.length ? [f.live] : [])
  await prepareSlot(true)
  assert.equal(prepared().win, f.live.id)
  await invalidateSlot(f.live.id)
  f.context.documentUrl = ''
  let focus = 1
  chrome.windows.getAll = async () => [{ id: focus++, focused: true }]
  await assert.rejects(prepareSlot(true), { reason: 'window' })
  assert.equal(prepared(), undefined)
})
test('concurrent manual and automatic preparation share one creation', async (t) => {
  const f = fakeBrowser(t)
  f.context.documentUrl = ''
  await Promise.all([prepareSlot(), prepareSlot(true), prepareSlot(), prepareSlot(true)])
  assert.equal(f.calls.filter(([op]) => op === 'create').length, 1)
  assert.equal(prepared().win, f.slot.win)
})
test('an unverified mixed standby blocks creation until the other tab leaves', async (t) => {
  const f = fakeBrowser(t)
  f.live.tabs.push({ ...f.live.tabs[0], id: 98, active: false, url: 'https://personal.test/' })
  for (const auto of [true, false]) {
    await assert.rejects(prepareSlot(auto), { reason: 'window' })
    assert.equal(prepared(), undefined)
  }
  f.live.tabs.pop()
  await prepareSlot(true)
  assert.equal(prepared().win, f.slot.win)
  assert.deepEqual(f.calls, [])
})
test('a lost anchor after reload blocks another window but never grants access', async (t) => {
  const f = fakeBrowser(t)
  await restoreSlot(f.slot)
  await invalidateSlot(f.slot.win)
  f.context.documentUrl = ''
  chrome.windows.getAll = async () => [f.live]
  const reloaded = await import('../dist/extension/browser.js?reload')
  await assert.rejects(reloaded.prepareSlot(true), { reason: 'window' })
  assert.equal(reloaded.standby(), undefined)
  await assert.rejects(reloaded.browser.begin(url, guard, 'test'), { reason: 'window' })
  assert.deepEqual(f.calls, [])
  chrome.windows.getAll = async () => []
  await reloaded.prepareSlot(true)
  assert.equal(f.calls.filter(([op]) => op === 'create').length, 1)
})
test('recovery keeps every old tab intact, rechecks the reservation and refuses a returning standby', async (t) => {
  const f = fakeBrowser(t)
  const original = { id: 99, focused: true, type: 'normal', incognito: false }
  chrome.windows.getAll = async () => [original]
  await chrome.storage.local.set({ taskWindowId: original.id })
  assert.equal(await planWindowRecovery(), undefined)
  f.context.documentUrl = 'chrome-extension://fixture/idle.html'
  assert.equal(await planWindowRecovery(), undefined)
  const contexts = chrome.runtime.getContexts
  chrome.runtime.getContexts = (query) => (query.contextTypes ? [] : contexts(query))
  const missing = await planWindowRecovery()
  await assert.rejects(
    missing(() => false),
    /stale/,
  )
  await chrome.storage.local.set({ taskWindowId: 98 })
  await assert.rejects(
    missing(() => true),
    /stale/,
  )
  await chrome.storage.local.set({ taskWindowId: original.id })
  chrome.runtime.getContexts = contexts
  await assert.rejects(
    missing(() => true),
    /stale/,
  )
  assert.deepEqual(f.calls, [])
  chrome.runtime.getContexts = (query) => (query.contextTypes ? [] : contexts(query))
  const replace = await planWindowRecovery()
  await replace(() => true)
  assert.equal(prepared().win, f.live.id)
  assert.deepEqual(
    f.calls.map(([op]) => op),
    ['create'],
  )
  assert.deepEqual(await chrome.storage.local.get('taskWindowId'), { taskWindowId: f.live.id })
  await assert.rejects(
    replace(() => true),
    /stale/,
  )
})
test('a moved standby cannot replace the reservation of a still-open task window', async (t) => {
  const f = fakeBrowser(t)
  await chrome.storage.local.set({ taskWindowId: 8 })
  chrome.windows.getAll = async () => [{ id: 8 }, f.live]
  await restoreSlot(undefined, true)
  assert.equal(standby(), undefined)
  await assert.rejects(minimizeStandby(f.slot), { reason: 'window' })
  assert.deepEqual(f.calls, [])
  chrome.windows.getAll = async () => [f.live]
  await prepareSlot(true)
  assert.equal(prepared().win, f.live.id)
  assert.deepEqual(f.calls, [])
})
test('an unverified creation still occupies the only window during retries', async (t) => {
  const f = fakeBrowser(t)
  f.context.documentUrl = ''
  const create = chrome.windows.create
  chrome.windows.create = async (options) => {
    const win = await create(options)
    f.context.documentUrl = ''
    chrome.windows.getAll = async () => [f.live]
    return { ...win, focused: true }
  }
  await assert.rejects(prepareSlot(true), { reason: 'window' })
  await assert.rejects(prepareSlot(), { reason: 'window' })
  assert.equal(prepared(), undefined)
  assert.equal(f.calls.filter(([op]) => op === 'create').length, 1)
})
test('watching does not allow a substituted standby page', async (t) => {
  const f = fakeBrowser(t)
  await restoreSlot(f.slot)
  f.live.focused = true
  f.context.documentUrl += '-changed'
  await assert.rejects(browser.begin(url, guard, firstTask), { reason: 'moved' })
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
  assert.equal(prepared(), f.slot)
  assert.equal(windowVisible(), true)
  await prepareSlot(true)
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
  await assert.rejects(minimizeStandby(s), { reason: 'moved' })
  assert.equal(standby(), undefined)
  f.live.tabs.pop()
  await assert.rejects(minimizeStandby({ ...s, url: 'chrome://new-tab-page/' }), { reason: 'moved' })
  assert.deepEqual(f.calls, [])
  await minimizeStandby(s)
  await assert.rejects(minimizeStandby({ ...s, win: 8 }), { reason: 'moved' })
  assert.deepEqual(prepared(), s)
  assert.deepEqual(f.calls, [['window', { state: 'minimized' }]])
})
test('finish may remove a visible empty anchor only while the task queue stays idle', async (t) => {
  const f = fakeBrowser(t)
  f.live.state = 'normal'
  await restoreSlot(f.slot)
  await assert.rejects(releaseSlot())
  await assert.rejects(releaseSlot(() => false))
  assert.deepEqual(f.calls, [])
  assert.equal(standby(), f.slot)
  await releaseSlot(() => true)
  assert.deepEqual(f.calls, [['remove', 12]])
  assert.equal(standby(), undefined)
})

test('failed anchor removal preserves the current slot for later recovery', async (t) => {
  const f = fakeBrowser(t)
  await restoreSlot(f.slot)
  chrome.tabs.remove = async () => {
    throw Error('Moved')
  }
  await assert.rejects(releaseSlot(() => true))
  assert.equal(standby(), f.slot)
  assert.deepEqual(f.storage.slot, f.slot)
})

test('disconnect closes only the exact verified tabs and extra singleton standbys', async (t) => {
  const f = fakeBrowser(t)
  await restoreSlot(f.slot)
  const a = await browser.begin(url, guard, 'a')
  const b = await browser.begin(url, guard, 'b')
  const current = chrome.runtime.getContexts
  const originalGet = chrome.windows.get
  const extra = {
    documentUrl: 'chrome-extension://fixture/idle.html?slot=' + 'cd'.repeat(12),
    frameId: 0,
    tabId: 87,
    windowId: 8,
  }
  chrome.runtime.getContexts = async (opts) =>
    opts.contextTypes
      ? [...(await current(opts)), extra]
      : opts.tabIds[0] === 87
        ? [extra]
        : current(opts)
  chrome.windows.get = async (id) =>
    id === 8 ? { id, type: 'normal', tabs: [{ id: 87, groupId: -1, windowId: 8 }] } : originalGet(id)
  const remove = t.mock.fn(async () => {})
  chrome.tabs.remove = remove
  const plan = await planWindowClosure([b, a])
  assert.equal(plan.count, 2)
  assert.equal(plan.tabs, 2)
  assert.equal(remove.mock.callCount(), 0)
  const begin = t.mock.fn()
  await plan.close(begin)
  assert.equal(begin.mock.callCount(), 1)
  assert.deepEqual(f.calls.at(-1), ['ungroup', b.tab, a.tab])
  assert.equal(f.savedGroups.size, 0)
  assert.deepEqual(remove.mock.calls[0].arguments, [[a.tab, b.tab, f.slot.anchor, 87]])
  assert.equal(standby(), undefined)
})

for (const [name, mutate] of Object.entries({
  'a foreign tab is added': (f) => f.live.tabs.push({ id: 99, windowId: f.slot.win, groupId: -1 }),
  'a task was stopped': (_, p) => retirePage(p),
  'a tab was pinned': (f, p) => {
    f.lookup(p.tab).pinned = true
  },
  'a group became shared': (f, p) => {
    f.groups.get(p.group).shared = true
  },
  'a group changed': (f, p) => {
    f.lookup(p.tab).groupId++
  },
  'the anchor navigated': (f) => {
    f.context.documentUrl = 'https://catalog.test'
  },
  'the window is private': (f) => {
    f.live.incognito = true
  },
})) {
  test('disconnect refuses stale confirmation after ' + name, async (t) => {
    const f = fakeBrowser(t)
    await restoreSlot(f.slot)
    const page = await browser.begin(url, guard, 'work')
    const plan = await planWindowClosure([page])
    assert.equal(plan.count, 1)
    mutate(f, page)
    const begin = t.mock.fn()
    await assert.rejects(plan.close(begin), /stale/)
    assert.equal(begin.mock.callCount(), 0)
    assert.equal((await planWindowClosure([page])).count, 0)
    assert.equal(
      f.calls.some(([op]) => op === 'remove'),
      false,
    )
  })
}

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
test('switching focus while starting leaves a verified task running', async (t) => {
  const f = fakeBrowser(t)
  await restoreSlot(f.slot)
  const create = chrome.tabs.create
  chrome.tabs.create = async (opts) => {
    f.focus()
    return create(opts)
  }
  const page = await browser.begin(url, guard, firstTask)
  assert.equal(f.lookup(page.tab).url, url)
  assert.equal(f.calls.filter(([op]) => op === 'window').length, 0)
})
test('HTTP tab checks bind the port and scheme even if Chrome grants the host', async (t) => {
  const f = fakeBrowser(t)
  const scope = 'http://localhost:3000'
  chrome.permissions.contains = async ({ origins }) => {
    assert.deepEqual(origins, [scope + '/*'])
    return true
  }
  await restoreSlot(f.slot)
  const page = await browser.begin(scope + '/start', guard, firstTask)
  const read = () => browser.execute(page, { mode: 'read', origin: scope, view: 'v1' }, guard)
  assert.equal((await read()).ok, true)
  for (const next of ['http://localhost:3001/', 'https://localhost:3000/', 'blob:' + scope + '/id']) {
    f.lookup(page.tab).url = next
    await assert.rejects(read(), { reason: 'scope' })
  }
  assert.equal(f.calls.filter(([op]) => op === 'script').length, 1)
  f.lookup(page.tab).url = scope + '/end'
  await browser.close(page, scope, guard)
})

test('operate only on the approved document and keep the same anchor on finish', async (t) => {
  const f = fakeBrowser(t)
  await restoreSlot(f.slot)
  const page = await browser.begin(url, guard, firstTask)
  assert.equal(prepared(), f.slot)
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
  assert.deepEqual(f.calls.slice(-4), [
    ['window', { state: 'normal', focused: true }],
    ['window', { state: 'minimized' }],
    ['ungroup', 13],
    ['remove', 13],
  ])
})

async function startPair(t) {
  const f = fakeBrowser(t)
  await restoreSlot(f.slot)
  const [a, b] = await Promise.all([
    browser.begin(url, guard, '价格对比'),
    browser.begin(url + '?page=2', guard, 'API 文档'),
  ])
  return { ...f, a, b }
}

test('the standby button minimizes four running groups without reconfiguring the window', async (t) => {
  const f = await startPair(t)
  const c = await browser.begin(url, guard, 'Third')
  const d = await browser.begin(url, guard, 'Fourth')
  await browser.watch(d, guard)
  f.activate(f.slot.anchor)
  const tabs = structuredClone(f.live.tabs)
  f.calls.length = 0
  await minimizeStandby({ ...f.slot })
  assert.deepEqual(f.calls, [['window', { state: 'minimized' }]])
  assert.deepEqual(f.live.tabs, tabs)
  assert.equal(windowVisible(), false)
  assert.equal(prepared(), f.slot)
  assert.equal(taskTabs(), 4)
  for (const page of [f.a, f.b, c, d]) await browser.check(page, origin)
  await minimizeStandby({ ...f.slot })
  assert.equal(f.calls.length, 1)
})

test('minimizing the standby page cannot give back a human-controlled group', async (t) => {
  const f = await startPair(t)
  await browser.show(f.a, guard)
  f.activate(f.slot.anchor)
  f.calls.length = 0
  await minimizeStandby({ ...f.slot })
  assert.deepEqual(f.calls, [['window', { state: 'minimized' }]])
  await assert.rejects(browser.check(f.a, origin), { reason: 'window' })
  await browser.check(f.b, origin)
})

test('a stale or moved standby click cannot hide another tab or change the active slot', async (t) => {
  const f = await startPair(t)
  await browser.watch(f.a, guard)
  f.calls.length = 0
  await assert.rejects(minimizeStandby(f.slot), { reason: 'moved' })
  f.activate(f.slot.anchor)
  for (const altered of [{ win: 8 }, { anchor: 13 }, { url: f.slot.url.replace(/ab$/, 'cd') }])
    await assert.rejects(minimizeStandby({ ...f.slot, ...altered }), { reason: 'moved' })
  f.context.documentUrl += 'x'
  await assert.rejects(minimizeStandby(f.slot), { reason: 'moved' })
  f.context.documentUrl = f.slot.url
  f.live.tabs.push({ ...f.live.tabs[0], id: 91, active: false })
  await assert.rejects(minimizeStandby(f.slot), { reason: 'moved' })
  assert.equal(prepared(), f.slot)
  assert.equal(windowVisible(), true)
  assert.deepEqual(f.calls, [])
})

test('concurrent starts group each blank tab before navigation in the same standby window', async (t) => {
  const f = await startPair(t)
  const { a, b } = f
  assert.equal(prepared(), f.slot)
  assert.equal(taskTabs(), 2)
  assert.equal(f.live.tabs.length, 3)
  assert.equal(f.lookup(f.slot.anchor).groupId, -1)
  assert.notEqual(a.tab, b.tab)
  assert.deepEqual(
    f.calls.filter(([op]) => op === 'tab').map(([, opts]) => opts.active),
    [true, true],
  )
  assert.equal(f.lookup(b.tab).active, true)
  assert.equal(f.live.state, 'minimized')
  assert.equal(f.live.focused, false)
  assert.notEqual(a.group, b.group)
  assert.notEqual(f.groups.get(a.group).color, f.groups.get(b.group).color)
  for (const [page, title, address] of [
    [a, '价格对比', url],
    [b, 'API 文档', url + '?page=2'],
  ]) {
    assert.deepEqual(page, { ...f.slot, tab: page.tab, group: page.group })
    assert.ok(knownTab(page.tab))
    assert.equal(f.lookup(page.tab).url, address)
    assert.equal(f.lookup(page.tab).groupId, page.group)
    assert.equal(f.groups.get(page.group).title, title)
  }
  assert.deepEqual(
    f.calls.map(([op]) => op),
    ['tab', 'group', 'label', 'update', 'tab', 'group', 'label', 'update'],
  )
  await assert.rejects(releaseSlot(), { reason: 'moved' })
  await assert.rejects(prepareSlot(), { reason: 'moved' })
  await restoreSlot()
  assert.equal(prepared(), f.slot)
})

test('a provisional complete state cannot authorize the first navigation', async (t) => {
  const f = fakeBrowser(t)
  await restoreSlot(f.slot)
  const frame = chrome.runtime.getContexts
  let checks = 0
  chrome.runtime.getContexts = async (opts) => {
    if (opts.tabIds?.[0] === f.slot.anchor) return frame(opts)
    assert.equal(
      f.calls.some(([op]) => op === 'update'),
      false,
    )
    if (++checks === 1) return []
    const rows = await frame(opts)
    if (checks === 2) rows[0].documentUrl = ''
    if (checks === 3) rows[0].documentUrl = 'about:blank'
    if (checks === 4) delete rows[0].documentId
    return rows
  }
  const task = await browser.begin(url, guard, firstTask)
  assert.ok(checks >= 6)
  assert.equal(f.calls.filter(([op]) => op === 'update').length, 1)
  assert.equal(f.lookup(task.tab).url, url)
})
test('a changed starting document or an intervening navigation cancels the start without retrying', async (t) => {
  for (const kind of [
    'replacement',
    'missing',
    'destination',
    'ambiguous',
    'other-tab',
    'other-window',
  ]) {
    await t.test(kind, async (t) => {
      const f = fakeBrowser(t)
      await restoreSlot(f.slot)
      const frame = chrome.runtime.getContexts
      let checks = 0
      chrome.runtime.getContexts = async (opts) => {
        const rows = await frame(opts)
        if (opts.tabIds?.[0] === f.slot.anchor || ++checks === 1) return rows
        if (kind === 'missing') return []
        if (kind === 'ambiguous') return [...rows, ...rows]
        if (kind === 'replacement') rows[0].documentId = 'replaced'
        if (kind === 'destination') rows[0].documentUrl = url
        if (kind === 'other-tab') rows[0].tabId++
        if (kind === 'other-window') rows[0].windowId++
        return rows
      }
      await assert.rejects(browser.begin(url, guard, firstTask), { reason: 'moved' })
      assert.equal(
        f.calls.some(([op]) => op === 'update' || op === 'remove'),
        false,
      )
      assert.equal(f.savedGroups.size, 0)
      assert.equal(f.lookup(13).url, blank)
    })
  }
})

test('a reused group ID cannot relabel another task or navigate a new tab', async (t) => {
  const f = fakeBrowser(t)
  await restoreSlot(f.slot)
  const page = await browser.begin(url, guard, firstTask)
  chrome.tabs.group = async () => page.group
  f.calls.length = 0
  await assert.rejects(browser.begin(url, guard, secondTask), { reason: 'moved' })
  assert.deepEqual(f.calls, [['tab', { windowId: 7, url: blank, active: true }]])
  assert.equal(f.groups.get(page.group).title, firstTask)
  assert.equal(knownTab(page.tab), true)
  assert.equal(knownTab(f.live.tabs.at(-1).id), false)
  await assert.rejects(browser.check(page, origin), { reason: 'moved' })
})

test('a slow background script cannot stall or redirect another task', async (t) => {
  const { a, b, lookup, calls, activate } = await startPair(t)
  activate(b.tab)
  assert.equal(lookup(a.tab).active, false)
  assert.equal(lookup(b.tab).active, true)
  const started = Promise.withResolvers()
  const finish = Promise.withResolvers()
  const execute = chrome.scripting.executeScript
  chrome.scripting.executeScript = async (opts) => {
    const result = await execute(opts)
    if (opts.target.tabId === a.tab) {
      started.resolve()
      await finish.promise
    }
    return result
  }
  calls.length = 0
  const read = (page) => browser.execute(page, { mode: 'read', origin, view: 'v' }, guard)
  const slow = read(a)
  await started.promise
  try {
    assert.ok((await read(b)).ok)
  } finally {
    finish.resolve()
  }
  const result = await slow
  await browser.execute(a, { mode: 'click', origin, view: 'v' }, guard, result.documentId)
  assert.deepEqual(calls, [
    ['script', { tabId: a.tab, frameIds: [0] }],
    ['script', { tabId: b.tab, frameIds: [0] }],
    ['script', { tabId: a.tab, documentIds: ['doc'] }],
  ])
  assert.equal(lookup(b.tab).active, true)
})

test('ordinary observations and document-bound writes never select another group', async (t) => {
  const { a, b, lookup, calls, live } = await startPair(t)
  const inject = chrome.scripting.executeScript
  chrome.scripting.executeScript = async (opts) => {
    assert.equal(opts.target.tabId, a.tab)
    assert.equal(lookup(a.tab).active, false)
    return inject(opts)
  }
  calls.length = 0
  for (const mode of [
    'read',
    'check',
    'receipt',
    'fill',
    'select',
    'click',
    'scroll',
    'upload',
    'open',
  ]) {
    const input = { mode, origin, view: 'v' }
    await browser.execute(
      a,
      input,
      guard,
      mode === 'read' || mode === 'check' ? undefined : 'doc',
      mode === 'open' ? url + '?next=1' : undefined,
    )
    assert.equal(lookup(b.tab).active, true)
  }
  assert.deepEqual(
    calls.filter(([op]) => op !== 'script'),
    [['update', a.tab, { url: url + '?next=1' }]],
  )
  assert.equal(lookup(a.tab).url, url + '?next=1')
  assert.equal(live.state, 'minimized')
  assert.equal(live.focused, false)
})

test('only an empty background page can borrow selection and it restores the original tab', async (t) => {
  const { a, b, lookup, calls, live } = await startPair(t)
  calls.length = 0
  const started = Promise.withResolvers()
  const end = Promise.withResolvers()
  const warm = browser.render(a, origin, guard, async () => {
    assert.equal(lookup(a.tab).active, true)
    started.resolve()
    await end.promise
  })
  await started.promise
  try {
    assert.equal(await browser.render(b, origin, guard, assert.fail), 'foreground_busy')
    const other = await browser.execute(b, { mode: 'read', origin, view: 'v' }, guard)
    assert.equal(other.ok, true)
    assert.equal(lookup(a.tab).active, true)
  } finally {
    end.resolve()
  }
  assert.equal(await warm, 'needs_preview')
  assert.equal(lookup(b.tab).active, true)
  assert.equal(live.state, 'minimized')
  assert.deepEqual(calls, [
    ['update', a.tab, { active: true }],
    ['script', { tabId: b.tab, frameIds: [0] }],
    ['update', b.tab, { active: true }],
  ])
  calls.length = 0
  assert.equal(await browser.render(b, origin, guard, assert.fail), 'needs_preview')
  live.state = 'normal'
  assert.equal(await browser.render(a, origin, guard, assert.fail), 'preview_in_use')
  assert.deepEqual(calls, [])
  await browser.show(b, guard)
  live.state = 'minimized'
  live.focused = false
  calls.length = 0
  assert.equal(await browser.render(a, origin, guard, assert.fail), 'handoff_in_use')
  assert.deepEqual(calls, [])
})

test('human selection and handoff win over a pending restore', async (t) => {
  const { a, b, lookup, activate, slot, live, calls } = await startPair(t)
  lookup(b.tab).pendingUrl = url + '?next=1'
  assert.equal(await browser.render(a, origin, guard, assert.fail), 'foreground_busy')
  delete lookup(b.tab).pendingUrl
  await browser.render(a, origin, guard, async () => {
    lookup(b.tab).url = url + '?redirected=1'
  })
  assert.equal(lookup(a.tab).active, true)
  activate(b.tab)
  await browser.render(a, origin, guard, async () => activate(slot.anchor))
  assert.equal(lookup(slot.anchor).active, true)
  activate(b.tab)
  await browser.render(a, origin, guard, async () => {
    live.state = 'normal'
  })
  assert.equal(lookup(a.tab).active, true)
  live.state = 'minimized'
  activate(b.tab)
  await browser.render(a, origin, guard, async () => browser.show(a, guard))
  assert.equal(lookup(a.tab).active, true)
  assert.equal(calls.at(-1)[0], 'window')
  await assert.rejects(browser.check(a, origin), { reason: 'window' })
  await browser.check(b, origin)
})

test('a redirect or stop during temporary activation cancels dispatch and restores selection', async (t) => {
  const { a, b, lookup, calls } = await startPair(t)
  const update = chrome.tabs.update
  let stopped = false
  chrome.tabs.update = async (id, opts) => {
    const result = await update(id, opts)
    if (!stopped && id === a.tab) lookup(id).url = 'https://elsewhere.test/'
    return result
  }
  const render = (guard) => browser.render(a, origin, guard, assert.fail)
  await assert.rejects(render(guard), { reason: 'scope' })
  assert.equal(lookup(b.tab).active, true)
  lookup(a.tab).url = url
  stopped = true
  await assert.rejects(
    render(() => {
      if (lookup(a.tab).active) throw Error('stopped')
    }),
    /stopped/,
  )
  assert.equal(lookup(b.tab).active, true)
  assert.equal(calls.filter(([op]) => op === 'script').length, 0)
})

test('mouse movement never becomes a second click after a user switches tabs', async (t) => {
  const { a, b, lookup, activate, live, calls, slot } = await startPair(t)
  const mouse = []
  chrome.debugger = {
    onDetach: { addListener() {}, removeListener() {} },
    async attach({ tabId }) {
      assert.equal(tabId, a.tab)
      assert.ok(lookup(a.tab).active)
      mouse.push('attach')
    },
    async sendCommand({ tabId }, method, event) {
      assert.equal(tabId, a.tab)
      mouse.push(event.type)
      if (event.type === 'mouseMoved') activate(slot.anchor)
    },
    async detach() {
      mouse.push('detach')
    },
  }
  chrome.scripting.executeScript = async ({ target, args }) => {
    assert.deepEqual(target, { tabId: a.tab, documentIds: ['doc'] })
    return [
      {
        frameId: 0,
        documentId: 'doc',
        result: args[0].pointerPhase
          ? { ok: true, point: { x: 100, y: 150 } }
          : { ok: true, pointer: true },
      },
    ]
  }
  const click = () =>
    browser.execute(a, { mode: 'click', origin, view: 'v', ref: 'button' }, guard, 'doc')
  calls.length = 0
  live.state = 'normal'
  const preview = await click()
  assert.equal(preview.code, 'blocked')
  assert.deepEqual(preview.issues, ['preview_in_use'])
  assert.deepEqual(mouse, [])
  assert.deepEqual(calls, [])
  live.state = 'minimized'
  const result = await click()
  assert.equal(result.code, 'unknown')
  assert.equal(result.pointerPhase, 'move')
  assert.deepEqual(mouse, ['attach', 'mouseMoved', 'detach'])
  assert.deepEqual(calls, [['update', a.tab, { active: true }]])
  assert.equal(lookup(slot.anchor).active, true)
  await browser.show(b, guard)
  assert.deepEqual((await click()).issues, ['handoff_in_use'])
  assert.deepEqual(mouse, ['attach', 'mouseMoved', 'detach'])
})

test('a visible standby can show a new task but an existing preview keeps its tab', async (t) => {
  const f = await startPair(t)
  f.live.state = 'normal'
  f.activate(f.slot.anchor)
  const c = await browser.begin(url, guard, 'Third')
  assert.equal(f.lookup(c.tab).active, true)
  await browser.watch(f.b, guard)
  f.calls.length = 0
  await browser.execute(c, { mode: 'read', origin, view: 'v' }, guard)
  assert.equal(f.lookup(f.b.tab).active, true)
  assert.deepEqual(f.calls, [['script', { tabId: c.tab, frameIds: [0] }]])
})

test('closing a group leaves the other group available and the standby page reusable', async (t) => {
  const { a, b, slot, live, groups, savedGroups, calls } = await startPair(t)
  calls.length = 0
  await browser.close(a, origin, guard)
  assert.equal(knownTab(a.tab), false)
  assert.equal(knownTab(b.tab), true)
  assert.equal(taskTabs(), 1)
  assert.deepEqual([...groups.keys()], [b.group])
  assert.deepEqual([...savedGroups], [b.group])
  assert.deepEqual(
    live.tabs.map((t) => t.id),
    [slot.anchor, b.tab],
  )
  await assert.rejects(browser.check(a, origin), { reason: 'moved' })
  await browser.check(b, origin)
  await browser.close(b, origin, guard)
  assert.deepEqual(calls, [
    ['ungroup', a.tab],
    ['remove', a.tab],
    ['ungroup', b.tab],
    ['remove', b.tab],
  ])
  assert.equal(savedGroups.size, 0)
  assert.equal(taskTabs(), 0)
  assert.equal(prepared(), slot)
  assert.deepEqual(
    live.tabs.map((t) => t.id),
    [slot.anchor],
  )
})

test('only the expected ungroup event belongs to the task being closed', async (t) => {
  const { a, b, calls } = await startPair(t)
  const ungroup = chrome.tabs.ungroup
  assert.equal(expectedGroup(a, -1), false)
  chrome.tabs.ungroup = async (ids) => {
    assert.deepEqual(ids, [a.tab])
    assert.equal(expectedGroup(a, -1), true)
    assert.equal(expectedGroup(a, b.group), false)
    assert.equal(expectedGroup(b, -1), false)
    await ungroup(ids)
  }
  calls.length = 0
  await browser.close(a, origin, guard)
  assert.deepEqual(calls, [
    ['ungroup', a.tab],
    ['remove', a.tab],
  ])
  assert.equal(expectedGroup(b, b.group), true)
  await browser.check(b, origin)
})

test('a refused ungroup never closes the tab or grants access to a manually ungrouped tab', async (t) => {
  const { a, b, calls, lookup, savedGroups } = await startPair(t)
  calls.length = 0
  chrome.tabs.ungroup = async () => {
    throw Error('not editable')
  }
  await assert.rejects(browser.close(a, origin, guard), /not editable/)
  assert.deepEqual(calls, [])
  assert.ok(savedGroups.has(a.group))
  assert.equal(expectedGroup(a, -1), false)
  lookup(a.tab).groupId = -1
  await assert.rejects(browser.close(a, origin, guard), { reason: 'moved' })
  assert.equal(agentTab(a, lookup(a.tab)), false)
  assert.ok(lookup(b.tab))
  assert.deepEqual(calls, [])
})

test('a failed startup releases only its newly created group and keeps the tab', async (t) => {
  const f = fakeBrowser(t)
  await restoreSlot(f.slot)
  chrome.tabGroups.update = async () => {
    throw Error('label failed')
  }
  await assert.rejects(browser.begin(url, guard, firstTask), /label failed/)
  assert.equal(f.savedGroups.size, 0)
  assert.deepEqual(f.calls.at(-1), ['ungroup', 13])
  assert.equal(f.lookup(13).url, blank)
  assert.equal(knownTab(13), false)
})

for (const [reason, change] of Object.entries({
  'a new group': (f) => {
    f.lookup(f.a.tab).groupId = f.b.group
  },
  'a move': (f) => {
    f.lookup(f.a.tab).windowId = 85
  },
  'a foreign origin': (f) => {
    f.lookup(f.a.tab).url = 'https://another.test/'
  },
  'revoked access': (f) => f.revoke(),
  'a replaced anchor': (f) => {
    f.context.documentUrl = 'about:blank'
  },
  'a new personal tab': (f) => f.live.tabs.push({ id: 90, windowId: f.slot.win, groupId: -1 }),
})) {
  test('close rechecks after ungroup and leaves the page intact after ' + reason, async (t) => {
    const f = await startPair(t)
    const ungroup = chrome.tabs.ungroup
    chrome.tabs.ungroup = async (ids) => {
      await ungroup(ids)
      change(f)
    }
    f.calls.length = 0
    await assert.rejects(browser.close(f.a, origin, guard))
    assert.deepEqual(f.calls, [['ungroup', f.a.tab]])
    assert.ok(f.lookup(f.a.tab))
    assert.ok(f.lookup(f.b.tab))
    assert.deepEqual([...f.savedGroups], [f.b.group])
  })
}

test('disconnect checks the window again after ungroup, before any tab removal', async (t) => {
  const f = await startPair(t)
  const plan = await planWindowClosure([f.a, f.b])
  const ungroup = chrome.tabs.ungroup
  chrome.tabs.ungroup = async (ids) => {
    await ungroup(ids)
    f.live.tabs.push({ id: 99, windowId: f.slot.win, groupId: -1 })
  }
  const begin = t.mock.fn()
  f.calls.length = 0
  await assert.rejects(plan.close(begin), /stale/)
  assert.equal(begin.mock.callCount(), 0)
  assert.deepEqual(f.calls, [['ungroup', f.a.tab, f.b.tab]])
  assert.ok(f.lookup(99))
})

test('committed same-origin HTML can be inspected before slow resources complete, never a pending navigation', async (t) => {
  const { b, lookup } = await startPair(t)
  const tab = lookup(b.tab)
  tab.status = 'loading'
  const probes = []
  chrome.scripting.executeScript = async (opts) => {
    probes.push(opts)
    return [{ frameId: 0, documentId: 'new', result: { ok: true } }]
  }
  const run = (mode) =>
    browser.execute(b, { mode, origin, view: 'v' }, guard, mode === 'click' ? 'new' : undefined)
  assert.ok((await run('check')).ok)
  assert.ok((await run('read')).ok)
  assert.ok(probes.every((p) => p.injectImmediately && p.args[0].checkOwnership))
  assert.ok((await browser.execute(b, { mode: 'read', origin, view: 'v', forAction: true }, guard)).ok)
  assert.ok((await run('click')).ok)
  assert.deepEqual(probes.at(-1).target.documentIds, ['new'])
  await browser.check(b, origin)
  tab.pendingUrl = origin + '/redirect'
  await assert.rejects(run('check'), { reason: 'loading' })
  delete tab.pendingUrl
  tab.url = 'https://other.test/'
  await assert.rejects(run('check'), { reason: 'scope' })
  assert.equal(probes.length, 4)
  tab.url = url
  chrome.scripting.executeScript = async () => [
    { frameId: 0, documentId: 'new', result: { ok: false, code: 'loading' } },
  ]
  await assert.rejects(run('read'), { reason: 'loading' })
  chrome.scripting.executeScript = async () => {
    throw Error('Cannot access a Chrome error document')
  }
  for (const mode of ['read', 'receipt', 'check'])
    await assert.rejects(run(mode), { reason: 'page_unavailable' })
  await assert.rejects(run('click'), /Cannot access/)
})

test('a new inactive tab waits for its document without relaxing the origin check', async (t) => {
  const { a, b, lookup, calls, activate } = await startPair(t)
  activate(a.tab)
  const pending = lookup(b.tab)
  assert.equal(pending.active, false)
  calls.length = 0
  pending.url = undefined
  for (const status of ['loading', 'unloaded', 'loading']) {
    pending.status = status
    await assert.rejects(browser.execute(b, { mode: 'read', origin, view: 'v' }, guard), {
      reason: 'loading',
    })
  }
  pending.discarded = true
  await assert.rejects(browser.check(b, origin), { reason: 'blocked' })
  pending.discarded = false
  pending.status = 'complete'
  await assert.rejects(browser.check(b, origin), { reason: 'scope' })
  pending.url = 'https://other.test/'
  await assert.rejects(browser.check(b, origin), { reason: 'scope' })
  pending.url = url
  await browser.check(b, origin)
  assert.deepEqual(calls, [])
})

function stripFixture(f, tasks) {
  const scripts = [],
    events = [],
    actions = []
  const tick = () => new Promise((resolve) => setImmediate(resolve))
  let queries = 0
  chrome.runtime.id = 'fixture'
  chrome.tabs.query = async () => {
    queries++
    return f.live.tabs.filter((t) => t.active)
  }
  chrome.scripting.executeScript = async (opts) => {
    scripts.push(opts)
    return [{ frameId: 0, documentId: 'doc' + scripts.length }]
  }
  const driver = {}
  const light = new TaskGlow({
    state: (task) => stripState(task, 'zh', driver),
    intent: async (msg) => {
      actions.push(msg)
      return { ok: true }
    },
  })
  function connect(index, tab, sender = {}) {
    let listener
    const port = {
      name: scripts[index].args[1],
      sender: {
        id: 'fixture',
        frameId: 0,
        documentId: 'doc' + (index + 1),
        origin,
        tab: f.lookup(tab),
        ...sender,
      },
      disconnect: () => events.push('off'),
      postMessage: (msg) => events.push(msg),
      onDisconnect: { addListener() {} },
      onMessage: {
        addListener(fn) {
          listener = fn
        },
      },
    }
    light.connect(port)
    return (msg) => listener?.(msg)
  }
  const update = async (force = false) => {
    light.update(f.slot, tasks, force)
    await tick()
  }
  return { scripts, events, driver, light, connect, actions, update, tick, queries: () => queries }
}
function visibleTasks(f) {
  f.live.state = 'normal'
  f.activate(f.a.tab)
  return [f.a, f.b].map((page, i) => ({
    page,
    origin,
    id: i ? secondTask : firstTask,
    phase: i ? 'verify' : 'running',
    round: 2,
    until: Date.now() + 60000,
    agent: '研发助手',
    summary: 'private task',
    grant: 'secret grant',
  }))
}
test('only the active document receives controls and the light follows the tab', async (t) => {
  const f = await startPair(t)
  const tasks = visibleTasks(f)
  const { scripts, events, light, connect, update, queries, driver, actions, tick } = stripFixture(
    f,
    tasks,
  )
  await update()
  assert.equal(scripts.length, 1)
  assert.equal(scripts[0].world, 'ISOLATED')
  assert.deepEqual(scripts[0].target, { tabId: f.a.tab, frameIds: [0] })
  assert.equal(scripts[0].args[0], origin)
  assert.doesNotMatch(JSON.stringify(scripts[0].args), /aabbccddeeff|001122334455/)
  connect(0, f.b.tab)
  for (const override of [
    { id: 'other' },
    { frameId: 2 },
    { origin: 'https://other.test' },
    { documentId: 'other' },
  ])
    connect(0, f.a.tab, override)
  assert.deepEqual(events, Array(5).fill('off'))
  events.length = 0
  const send = connect(0, f.a.tab)
  const first = {
    round: 2,
    phase: 'running',
    language: 'zh',
    agent: '研发助手',
    activity: '等待下一步',
    motion: 'idle',
  }
  assert.deepEqual(events, [first])
  // Reading repeatedly from a visible tab does not trigger repeated injection,
  // Chrome queries or identical label updates.
  for (let i = 0; i < 1000; i++) {
    setMotion(tasks[0], 'read')
    light.publish()
  }
  setMotion(tasks[0], 'verify')
  driver.progress = { step: 3, total: 5, op: 'expect' }
  light.publish()
  await update()
  assert.equal(events.length, 3)
  assert.equal(events[1].activity, '正在读取页面')
  assert.equal(events[1].motion, 'read')
  assert.equal(events[2].motion, 'verify')
  assert.equal(events[2].activity, '正在核对结果 · 3/5')
  assert.doesNotMatch(JSON.stringify(events), /grant|private|boxes|sequence|catalog|aabbccddeeff/)
  assert.equal(queries(), 1)
  assert.equal(scripts.length, 1)
  f.activate(f.b.tab)
  send({ op: 'take', round: 2 })
  await tick()
  assert.deepEqual(actions, [])
  await update(true)
  assert.equal(events.at(-1), 'off')
  assert.equal(scripts[1].target.tabId, f.b.tab)
  connect(0, f.b.tab)
  assert.equal(events.at(-1), 'off')
  connect(1, f.b.tab)
  assert.equal(events.at(-1).phase, 'verify')
  send({ op: 'take', round: 2 })
  await tick()
  assert.deepEqual(actions, [])
  f.live.state = 'minimized'
  await restoreSlot()
  light.update(undefined, tasks)
  assert.equal(events.at(-1), 'off')
  assert.equal(light.attached, false)
  light.publish()
  assert.equal(scripts.length, 2)
})

test('handoff actions are restricted to the displayed task, current round, state and approved origin', async (t) => {
  const f = await startPair(t)
  const tasks = visibleTasks(f)
  const { events, actions, connect, update, tick, scripts } = stripFixture(f, tasks)
  await update()
  const send = connect(0, f.a.tab)
  for (const op of ['give', 'approve', 'start', 'set', 'watch']) send({ op, round: 2 })
  send({ op: 'take', task: secondTask, round: 2 })
  send({ op: 'stop', round: 1 })
  send({ op: 'take', round: 3 })
  await tick()
  assert.deepEqual(actions, [])
  Object.assign(tasks[0], { phase: 'manual', reason: 'login', round: 3 })
  await update()
  assert.equal(events.at(-1).activity, '等你登录')
  send({ op: 'take', round: 3 })
  send({ op: 'take', round: 3 })
  await tick()
  assert.deepEqual(actions, [{ op: 'take', round: 3, task: firstTask }])
  await browser.show(f.a, guard)
  Object.assign(tasks[0], { phase: 'human', round: 4 })
  await update()
  assert.equal(events.at(-1).activity, '研发助手已暂停')
  assert.equal(scripts.length, 1)
  assert.equal(agentTab(f.a, f.lookup(f.a.tab)), false)
  await assert.rejects(browser.check(f.a, origin), { reason: 'window' })
  send({ op: 'take', round: 4 })
  send({ op: 'give', round: 3 })
  await tick()
  assert.equal(actions.length, 1)
  send({ op: 'give', round: 4 })
  await tick()
  assert.deepEqual(actions.at(-1), { op: 'give', round: 4, task: firstTask })
  await browser.minimize(f.a, origin, guard)
  Object.assign(tasks[0], { phase: 'returned', round: 5 })
  await update()
  assert.equal(events.at(-1).activity, '正在确认交还')
  send({ op: 'give', round: 5 })
  await tick()
  assert.equal(actions.length, 2)
  send({ op: 'stop', round: 5 })
  await tick()
  assert.deepEqual(actions.at(-1), { op: 'stop', round: 5, task: firstTask })
  f.lookup(f.a.tab).url = 'https://other.test'
  send({ op: 'stop', round: 5 })
  await tick()
  assert.equal(actions.length, 3)
  assert.ok(events.at(-1).error)
  f.lookup(f.a.tab).url = url
  f.revoke()
  send({ op: 'stop', round: 5 })
  await tick()
  assert.equal(actions.length, 3)
})

test('a late script reply cannot attach to a closed, hidden, or replaced document', async (t) => {
  const f = await startPair(t)
  const tasks = visibleTasks(f)
  const { scripts, connect, events, light, tick, update } = stripFixture(f, tasks)
  const complete = Promise.withResolvers()
  chrome.scripting.executeScript = (opts) => {
    scripts.push(opts)
    return complete.promise
  }
  await update()
  connect(0, f.a.tab)
  assert.deepEqual(events, [])
  light.forget(f.a.tab)
  complete.resolve([{ frameId: 0, documentId: 'doc1' }])
  await tick()
  assert.deepEqual(events, ['off'])
  assert.equal(light.attached, false)
  await browser.show(f.a, guard)
  tasks[0].phase = 'human'
  chrome.scripting.executeScript = async (opts) => {
    scripts.push(opts)
    return [{ frameId: 0, documentId: 'doc2' }]
  }
  await update(true)
  connect(1, f.a.tab)
  assert.equal(events.at(-1).phase, 'human')
  light.update(undefined, tasks)
  assert.equal(events.at(-1), 'off')
  f.lookup(f.a.tab).url = 'https://other.test/'
  await update(true)
  assert.equal(scripts.length, 2)
  assert.equal(light.attached, false)
})

test('stopping dissolves the group but retains an inert page across worker recovery', async (t) => {
  const { a, b, calls, lookup, savedGroups } = await startPair(t)
  calls.length = 0
  const kept = await keepPage(a)
  assert.equal(lookup(a.tab).groupId, -1)
  assert.equal(lookup(a.tab).url, url)
  assert.deepEqual(kept, { ...a, group: -1 })
  assert.deepEqual([...savedGroups], [b.group])
  await assert.rejects(browser.watch(a, guard), { reason: 'moved' })
  await assert.rejects(browser.check(a, origin))
  await assert.rejects(browser.execute(a, { mode: 'read', origin, view: 'v' }, guard))
  await assert.rejects(browser.close(a, origin, guard))
  await browser.check(b, origin)
  assert.deepEqual(calls, [['ungroup', a.tab]])
  retirePage(kept)
  recoverMembers([kept, b])
  assert.equal(knownTab(kept.tab), true)
  await browser.check(b, origin)
  await assert.rejects(browser.watch(kept, guard), { reason: 'moved' })
  await assert.rejects(browser.close(kept, origin, guard))
  const c = await browser.begin(url, guard, 'Work')
  assert.notEqual(c.tab, kept.tab)
  await browser.close(c, origin, guard)
  await chrome.tabs.remove(a.tab)
  forgetTab(a.tab)
  await browser.check(b, origin)
})

for (const [reason, change] of Object.entries({
  'shared group': (f) => {
    f.groups.get(f.a.group).shared = true
  },
  'different group': (f) => {
    f.lookup(f.a.tab).groupId = f.b.group
  },
  'extra group member': (f) => {
    f.live.tabs.push({ ...f.lookup(f.a.tab), id: 999 })
  },
  'moved tab': (f) => {
    f.lookup(f.a.tab).windowId = 999
  },
  'pinned tab': (f) => {
    f.lookup(f.a.tab).pinned = true
  },
  'missing anchor': (f) => {
    f.context.documentUrl = 'about:blank'
  },
  'failed browser API': () => {
    chrome.tabs.ungroup = async () => {
      throw Error('busy')
    }
  },
})) {
  test('stop revokes access without removing an unverifiable group or page: ' + reason, async (t) => {
    const f = await startPair(t)
    change(f)
    f.calls.length = 0
    const kept = await keepPage(f.a)
    assert.equal(kept.group, f.a.group)
    assert.equal(agentTab(f.a, f.lookup(f.a.tab)), false)
    assert.deepEqual(f.calls, [])
    assert.equal(f.savedGroups.size, 2)
    assert.ok(f.lookup(f.a.tab))
    assert.ok(f.lookup(f.b.tab))
  })
}

test('watch selects only the requested tab and keeps both tasks runnable', async (t) => {
  const { a, b, slot, lookup, calls, activate } = await startPair(t)
  activate(a.tab)
  calls.length = 0
  await browser.watch(b, guard)
  assert.deepEqual(calls, [
    ['update', b.tab, { active: true }],
    ['window', { state: 'normal', focused: true }],
  ])
  assert.equal(windowVisible(), true)
  assert.equal(prepared(), slot)
  assert.equal(lookup(b.tab).active, true)
  assert.equal(lookup(a.tab).active, false)
  for (const page of [a, b]) {
    assert.ok(agentTab(page, lookup(page.tab)))
    await browser.check(page, origin)
  }
  await assert.rejects(browser.minimize(b, origin, guard), { reason: 'scope' })
  calls.length = 0
  await browser.watch(b, guard)
  assert.deepEqual(calls, [['window', { focused: true }]])
})

test('watching a sibling keeps an existing takeover intact and the window open on return', async (t) => {
  const { a, b, live, lookup, activate, calls } = await startPair(t)
  await browser.show(a, guard)
  await browser.watch(b, guard)
  assert.equal(lookup(b.tab).active, true)
  await assert.rejects(browser.check(a, origin), { reason: 'window' })
  await browser.check(b, origin)
  // The user can switch back to finish the manual step without losing the watched window.
  activate(a.tab)
  calls.length = 0
  await browser.minimize(a, origin, guard)
  assert.equal(live.state, 'normal')
  assert.equal(windowVisible(), true)
  assert.deepEqual(calls, [])
  await browser.check(a, origin)
  await browser.check(b, origin)
})

test('watch refuses a copied identity, substituted anchor or stale selection before focus', async (t) => {
  const { a, b, context, slot, calls, activate } = await startPair(t)
  activate(a.tab)
  calls.length = 0
  await assert.rejects(browser.watch({ ...b }, guard), { reason: 'moved' })
  context.documentUrl += '-changed'
  await assert.rejects(browser.watch(b, guard), { reason: 'moved' })
  context.documentUrl = slot.url
  const stale = () => {
    throw Error('stale')
  }
  await assert.rejects(browser.watch(b, stale), /stale/)
  assert.deepEqual(calls, [])
  await assert.rejects(
    browser.watch(b, () => {
      if (calls.length) stale()
    }),
    /stale/,
  )
  assert.deepEqual(calls, [['update', b.tab, { active: true }]])
  assert.equal(windowVisible(), false)
  await browser.check(b, origin)
})

test('a failed watch cannot cancel automatic minimization for an existing takeover', async (t) => {
  const { a, b, live } = await startPair(t)
  await browser.show(a, guard)
  await assert.rejects(browser.watch({ ...b }, guard), { reason: 'moved' })
  await browser.minimize(a, origin, guard)
  assert.equal(live.state, 'minimized')
  assert.equal(windowVisible(), false)
})

test('keeping the window open still validates and releases only the returned task', async (t) => {
  const { a, b, live, lookup, calls } = await startPair(t)
  await browser.show(a, guard)
  await browser.show(b, guard)
  calls.length = 0
  await browser.minimize(b, origin, guard, false)
  assert.equal(lookup(a.tab).active, true)
  await browser.check(b, origin)
  const tab = lookup(a.tab)
  const original = tab.url
  tab.url = 'https://other.test/'
  await assert.rejects(browser.minimize(a, origin, guard, false), { reason: 'scope' })
  assert.equal(agentTab(a, tab), false)
  tab.url = original
  await browser.minimize(a, origin, guard, false)
  assert.equal(agentTab(a, tab), true)
  assert.equal(live.state, 'normal')
  assert.equal(windowVisible(), true)
  assert.deepEqual(calls, [['update', a.tab, { active: true }]])
  await browser.check(a, origin)
})

test('a chat task shares the minimized group window until explicit handoff', async (t) => {
  const { a, b, live, calls, activate } = await startPair(t)
  activate(b.tab)
  calls.length = 0
  assert.equal(preparedFor(a), true)
  assert.equal(preparedFor(b), true)
  assert.equal(live.state, 'minimized')
  for (let n = 0; n < 2; n++) {
    await browser.show(a, guard)
    assert.equal(live.state, 'normal')
    await assert.rejects(browser.check(a, origin), { reason: 'window' })
    await browser.check(b, origin)
    await browser.minimize(a, origin, guard)
    assert.equal(live.state, 'minimized')
  }
  assert.equal(calls.filter(([k, v]) => k === 'window' && v.focused).length, 2)
  assert.equal(calls.filter(([k]) => k === 'create').length, 0)
})

test('takeover selects the requested group before showing the window and checks it on return', async (t) => {
  const { a, b, calls, slot, activate } = await startPair(t)
  activate(b.tab)
  calls.length = 0
  await browser.show(a, guard)
  assert.deepEqual(calls, [
    ['update', a.tab, { active: true }],
    ['window', { state: 'normal', focused: true }],
  ])
  assert.equal(prepared(), slot)
  await restoreSlot()
  assert.equal(windowVisible(), true)
  await browser.check(b, origin)
  await assert.rejects(browser.check(a, origin), { reason: 'window' })
  activate(b.tab)
  await browser.check(b, origin)
  await assert.rejects(browser.check(a, origin), { reason: 'window' })
  await browser.minimize(a, origin, guard)
  assert.equal(windowVisible(), true)
  assert.equal(prepared(), slot)
  await browser.check(a, origin)
  await browser.check(b, origin)
})

test('the sender check accepts a watched or background task but never a controlled or foreign tab', async (t) => {
  const { a, b, lookup } = await startPair(t)
  await browser.show(a, guard)
  const current = structuredClone(lookup(b.tab))
  assert.ok(agentTab(b, current))
  assert.ok(agentTab(b, { ...current, active: true, splitViewId: 32 }))
  assert.ok(!agentTab(a, { ...lookup(a.tab), active: false }))
  for (const change of [
    { id: a.tab },
    { windowId: 33 },
    { groupId: a.group },
    { pinned: true },
    { discarded: true },
    { frozen: true },
    { incognito: true },
  ])
    assert.ok(!agentTab(b, { ...current, ...change }))
  retirePage(b)
  assert.ok(!agentTab(b, current))
})

test('a visible takeover permits background write, start and finish without changing tabs', async (t) => {
  const { a, b, calls, slot, lookup } = await startPair(t)
  await browser.show(a, guard)
  calls.length = 0
  const read = await browser.execute(b, { mode: 'read', origin, view: 'b' }, guard)
  await browser.execute(b, { mode: 'fill', origin, view: 'b' }, guard, read.documentId)
  const c = await browser.begin(url, guard, 'cccccccccccc')
  assert.deepEqual(calls[2], ['tab', { windowId: slot.win, url: blank, active: false }])
  assert.equal(lookup(c.tab).active, false)
  assert.equal(lookup(a.tab).active, true)
  assert.equal(calls.filter(([op]) => op === 'window').length, 0)
  await browser.close(b, origin, guard)
  await browser.check(c, origin)
  assert.equal(lookup(a.tab).active, true)
  await browser.minimize(a, origin, guard)
  assert.equal(windowVisible(), false)
})

test('multiple controlled tabs stay protected until individually returned, in either order', async (t) => {
  const { a, b, live, lookup, slot } = await startPair(t)
  const c = await browser.begin(url, guard, 'cccccccccccc')
  for (const [first, last] of [
    [a, b],
    [b, a],
  ]) {
    await browser.show(a, guard)
    await browser.show(b, guard)
    await assert.rejects(browser.check(a, origin), { reason: 'window' })
    await assert.rejects(browser.close(b, origin, guard), { reason: 'window' })
    await browser.check(c, origin)
    await browser.minimize(first, origin, guard)
    assert.equal(live.state, 'normal')
    assert.equal(lookup(last.tab).active, true)
    await browser.check(first, origin)
    await browser.check(c, origin)
    await assert.rejects(browser.check(last, origin), { reason: 'window' })
    await browser.minimize(last, origin, guard)
    assert.equal(live.state, 'minimized')
    assert.equal(prepared(), slot)
  }
})

test('ending a controlled task retains only its inert page, even in a visible window', async (t) => {
  const { a, b, live, slot } = await startPair(t)
  await browser.show(a, guard)
  retirePage(a)
  await browser.check(b, origin)
  await assert.rejects(browser.check(a, origin), { reason: 'moved' })
  live.state = 'minimized'
  live.focused = false
  await restoreSlot()
  assert.equal(windowVisible(), false)
  live.state = 'normal'
  await restoreSlot()
  assert.equal(prepared(), slot)
  await browser.check(b, origin)
})

test('opening the window during a task allows reads, writes and new background groups', async (t) => {
  const { a, b, live, slot, lookup, activate, calls } = await startPair(t)
  const read = await browser.execute(a, { mode: 'read', origin, view: 'v' }, guard)
  live.state = 'normal'
  live.focused = true
  await restoreSlot()
  assert.equal(prepared(), slot)
  calls.length = 0
  activate(b.tab)
  await browser.check(b, origin)
  activate(a.tab)
  await browser.execute(a, { mode: 'fill', origin, view: 'v' }, guard, read.documentId)
  const c = await browser.begin(url, guard, 'cccccccccccc')
  assert.equal(lookup(c.tab).active, false)
  assert.equal(lookup(a.tab).active, true)
  assert.equal(calls.filter(([op]) => op === 'window').length, 0)
  await browser.show(a, guard)
  await assert.rejects(browser.check(a, origin), { reason: 'window' })
  await browser.minimize(a, origin, guard)
  assert.equal(live.state, 'normal')
  await browser.check(a, origin)
  await browser.close(a, origin, guard)
  await browser.check(b, origin)
})

test('a failed takeover does not leave a second ownership lock', async (t) => {
  const { a, b, live } = await startPair(t)
  chrome.windows.update = async () => {
    throw Error('failed')
  }
  await assert.rejects(browser.show(a, guard))
  live.state = 'normal'
  await restoreSlot()
  await browser.check(a, origin)
  await browser.check(b, origin)
})

test('an unprepared visible page is not adopted by observing another window', async (t) => {
  const f = fakeBrowser(t)
  f.live.state = 'normal'
  await restoreSlot(f.slot)
  assert.equal(prepared(), undefined)
  await assert.rejects(browser.begin(url, guard, firstTask), { reason: 'window' })
})

test('a recovered human group remains protected even when inactive', async (t) => {
  const { a, b, slot, activate } = await startPair(t)
  await browser.show(a, guard)
  const recovered = structuredClone([a, b])
  recoverMembers(recovered, [recovered[0]])
  await restoreSlot(slot)
  await browser.check(recovered[1], origin)
  activate(b.tab)
  await assert.rejects(browser.check(recovered[0], origin), { reason: 'window' })
  activate(a.tab)
  await browser.minimize(recovered[0], origin, guard)
  await browser.check(recovered[0], origin)
})

test('copied group names, switched memberships and personal tabs never grant access', async (t) => {
  const { a, b, calls, groups, live, lookup } = await startPair(t)
  const original = lookup(a.tab)
  const group = groups.get(a.group)
  calls.length = 0
  async function blocked() {
    await assert.rejects(browser.execute(a, { origin, mode: 'read', view: 'v' }, guard), {
      reason: 'moved',
    })
    await assert.rejects(browser.show(a, guard), { reason: 'moved' })
    await assert.rejects(browser.watch(a, guard), { reason: 'moved' })
    await assert.rejects(browser.close(a, origin, guard), { reason: 'moved' })
  }
  group.shared = true
  await blocked()
  group.shared = false
  group.windowId = 80
  await blocked()
  group.windowId = a.win
  groups.get(b.group).title = group.title
  original.groupId = b.group
  await blocked()
  original.groupId = a.group
  live.tabs.push({ ...original, id: 88 })
  await blocked()
  live.tabs.pop()
  original.id = 88
  await blocked()
  assert.deepEqual(calls, [])
})

test('recovery accepts only the stored tab and group pairs', async (t) => {
  const { a, b, slot, lookup } = await startPair(t)
  const recovered = structuredClone([a, b])
  recoverMembers(recovered)
  await restoreSlot(slot)
  await browser.check(recovered[0], origin)
  await browser.check(recovered[1], origin)
  lookup(a.tab).groupId = -1
  await assert.rejects(browser.check(recovered[0], origin), { reason: 'moved' })
  await restoreSlot(slot)
  assert.equal(prepared(), undefined)
})

test('foreign tabs, revocation and frozen pages prevent writes and cleanup, pending navigation prevents writes', async (t) => {
  const f = fakeBrowser(t)
  await restoreSlot(f.slot)
  const page = await browser.begin(url, guard, firstTask)
  const active = f.live.tabs[1]
  f.calls.length = 0
  for (const mutation of [
    { url: origin + ':8443/' },
    { url: origin + '.invalid/' },
    { pendingUrl: 'https://outside.test/other' },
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
  active.pendingUrl = origin + '/other'
  await assert.rejects(browser.execute(page, { mode: 'click', origin, view: 'v1' }, guard, 'doc'), {
    reason: 'loading',
  })
  delete active.pendingUrl
  f.live.tabs.push({ ...active, id: 100 })
  await assert.rejects(browser.minimize(page, origin, guard), { reason: 'moved' })
  await assert.rejects(browser.close(page, origin, guard), { reason: 'moved' })
  f.live.tabs.pop()
  f.revoke()
  await assert.rejects(browser.close(page, origin, guard), { reason: 'permission' })
  assert.deepEqual(f.calls, [])
})

test('an expect probe interrupted by navigation yields no data and waits for a fresh observation', async (t) => {
  const { b, lookup } = await startPair(t)
  let attempts = 0
  chrome.scripting.executeScript = async (opts) => {
    assert.equal(opts.args[0].mode, 'check')
    assert.deepEqual(opts.target, { tabId: b.tab, frameIds: [0] })
    if (++attempts === 1) {
      lookup(b.tab).url = origin + '/results'
      return [{ frameId: 0, documentId: 'previous', result: null }]
    }
    return [{ frameId: 0, documentId: 'next', result: { ok: true } }]
  }
  const probe = () =>
    browser.execute(b, { mode: 'check', origin, view: '', expected: 'Book matches' }, guard)
  await assert.rejects(probe(), { reason: 'loading' })
  assert.equal(attempts, 1)
  assert.deepEqual(await probe(), { ok: true, documentId: 'next' })
  assert.equal(attempts, 2)
})

test('the empty expect result still checks origin, permission, task and ownership before waiting', async (t) => {
  const { b, lookup, revoke } = await startPair(t)
  const tab = lookup(b.tab)
  const probe = async (update, check = guard) => {
    chrome.scripting.executeScript = async () => {
      update()
      return [{ frameId: 0, documentId: 'previous', result: null }]
    }
    return browser.execute(b, { mode: 'check', origin, view: '' }, check)
  }
  await assert.rejects(
    probe(() => {
      tab.url = 'https://catalog.test:444/'
    }),
    { reason: 'scope' },
  )
  tab.url = url
  await assert.rejects(
    probe(() => {
      tab.groupId++
    }),
    { reason: 'moved' },
  )
  tab.groupId = b.group
  let cancelled = false
  await assert.rejects(
    probe(
      () => {
        cancelled = true
      },
      () => {
        if (cancelled) throw Error('stopped')
      },
    ),
    /stopped/,
  )
  await assert.rejects(probe(revoke), { reason: 'permission' })
})

test('a navigation after injection cannot report that a write was never sent', async (t) => {
  const { b, lookup } = await startPair(t)
  const tab = lookup(b.tab)
  let calls = 0
  chrome.scripting.executeScript = async () => {
    calls++
    tab.pendingUrl = origin + '/results'
    return [{ frameId: 0, documentId: 'doc', result: null }]
  }
  for (const mode of ['click', 'upload']) {
    const inject = () => browser.execute(b, { mode, origin, view: 'v' }, guard, 'doc')
    await assert.rejects(inject(), { reason: 'unknown' })
    await assert.rejects(inject(), { reason: 'loading' })
    delete tab.pendingUrl
  }
  assert.equal(calls, 2)
})

test('a same-URL list refresh can lose its response but never releases another frame', async (t) => {
  const { b } = await startPair(t)
  const input = { mode: 'refreshStudio', view: 'v', origin }
  const inject = () => browser.execute(b, input, guard, 'doc')
  for (const [frameId, documentId, reason] of [
    [0, 'doc', 'unknown'],
    [1, 'doc', 'scope'],
    [0, 'other', 'scope'],
  ]) {
    chrome.scripting.executeScript = async () => [{ frameId, documentId, result: null }]
    await assert.rejects(inject(), { reason })
  }
})

test('only a top-level unbound expect probe may wait on a null result', async (t) => {
  const { b } = await startPair(t)
  const empty = { frameId: 0, documentId: 'doc', result: null }
  const denied = (mode, id, reply = empty) => {
    chrome.scripting.executeScript = async () => [reply]
    return assert.rejects(browser.execute(b, { mode, origin, view: '' }, guard, id), { reason: 'scope' })
  }
  await denied('check', 'doc')
  for (const mode of ['click', 'fill', 'open', 'scroll']) await denied(mode, 'doc')
  for (const mode of ['read', 'receipt']) await denied(mode)
  for (const shape of [
    { frameId: 1 },
    { documentId: '' },
    { result: undefined },
    { result: { ok: false, code: 'scope' } },
  ]) {
    await denied('check', undefined, { ...empty, ...shape })
  }
})

test('an unbound, foreign-frame or rejected result is never released', async (t) => {
  const f = fakeBrowser(t)
  await restoreSlot(f.slot)
  const page = await browser.begin(url, guard, firstTask)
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

test('only links approved for navigation are exposed, with no destination URLs', async (t) => {
  const f = fakeBrowser(t)
  await restoreSlot(f.slot)
  const page = await browser.begin(url, guard, firstTask)
  const links = {
    good: origin + '/search?q=green&page=2#catalog',
    unknown: origin + '/search?q=green&redirect=other',
    encoded: origin + '/search?q=%74oken',
    crossOrigin: 'https://other.test/search?q=green',
    dangerous: origin + '/#/checkout',
  }
  const controls = [...Object.keys(links), 'missing'].map((ref) => ({
    role: 'link',
    ref,
    label: 'Next',
  }))
  chrome.scripting.executeScript = async () => [
    {
      documentId: 'doc',
      frameId: 0,
      result: { ok: true, page: { controls }, links },
    },
  ]
  const result = await browser.execute(page, { mode: 'read', origin, view: 'v' }, guard)
  assert.deepEqual(
    result.page.controls.map((c) => c.ref),
    ['good', 'unknown', 'encoded', 'dangerous'],
  )
  assert.doesNotMatch(JSON.stringify(result), /https|green|redirect|checkout/)
})

test('a redirected tab can be discarded without accessing the foreign site or affecting its neighbor', async (t) => {
  const f = fakeBrowser(t)
  await restoreSlot(f.slot)
  const a = await browser.begin(url, guard, firstTask)
  const b = await browser.begin(url, guard, secondTask)
  const tab = f.lookup(a.tab)
  tab.url = 'https://outside.test/path'
  f.calls.length = 0
  await assert.rejects(browser.check(a, origin), { reason: 'scope' })
  await assert.rejects(browser.close(a, origin, guard), { reason: 'scope' })
  await assert.rejects(browser.execute(a, { mode: 'read', origin, view: 'v' }, guard), {
    reason: 'scope',
  })
  for (const mutation of [
    { pinned: true },
    { groupId: b.group },
    { windowId: 99 },
    { discarded: true },
    { frozen: true },
  ]) {
    const previous = { ...tab }
    Object.assign(tab, mutation)
    await assert.rejects(browser.close(a, origin, guard, true))
    for (const k of Object.keys(mutation)) tab[k] = previous[k]
  }
  f.groups.get(a.group).shared = true
  await assert.rejects(browser.close(a, origin, guard, true))
  f.groups.get(a.group).shared = false
  await assert.rejects(browser.close({ ...a }, origin, guard, true))
  await assert.rejects(
    browser.close(
      a,
      origin,
      () => {
        throw Error('takeover')
      },
      true,
    ),
  )
  assert.deepEqual(f.calls, [])
  await browser.close(a, origin, guard, true)
  assert.deepEqual(f.calls, [
    ['ungroup', a.tab],
    ['remove', a.tab],
  ])
  assert.ok(f.lookup(b.tab))
  assert.ok(f.lookup(f.slot.anchor))
  await browser.check(b, origin)
  f.revoke()
  await assert.rejects(browser.close(b, origin, guard, true), { reason: 'permission' })
  assert.ok(f.lookup(b.tab))
})

test('lost main-frame results during a normal redirect are retriable for observations only', async (t) => {
  const { b, lookup } = await startPair(t)
  let injections = 0
  chrome.scripting.executeScript = async () => {
    injections++
    lookup(b.tab).url = origin + '/next' + injections
    return [{ frameId: 0, documentId: 'previous', result: null }]
  }
  for (const mode of ['read', 'receipt', 'click', 'fill', 'upload']) {
    const write = !['read', 'receipt'].includes(mode)
    await assert.rejects(
      browser.execute(b, { mode, origin, view: 'v' }, guard, write ? 'previous' : undefined),
      { reason: write ? 'unknown' : 'loading' },
    )
  }
  assert.equal(injections, 5)
  chrome.scripting.executeScript = async () => {
    lookup(b.tab).url = 'https://external.test/'
    return [{ frameId: 0, documentId: 'previous', result: null }]
  }
  await assert.rejects(browser.execute(b, { mode: 'read', origin, view: 'v' }, guard), {
    reason: 'scope',
  })
})

test('two finish requests during a never-committing navigation close only the owned tab once', async (t) => {
  const { Tasks } = await import('../dist/extension/tasks.js')
  const { defaults } = await import('../dist/extension/limits.js')
  const { random } = await import('../dist/extension/protocol.js')
  const f = fakeBrowser(t)
  await restoreSlot(f.slot)
  const saved = new Set()
  const tasks = new Tasks(
    browser,
    {
      access: () => 'auto',
      limits: () => ({ ...defaults, expectSeconds: 1 }),
      save: async (id, value) => {
        if (value) saved.add(id)
        else saved.delete(id)
      },
      notify() {},
      changed() {},
    },
    'test',
  )
  t.after(() => tasks.interrupt('expired'))
  const a = { task: firstTask, grant: random(32) },
    b = { task: secondTask, grant: random(32) }
  const cmd = (owner, op, args = {}) => tasks.dispatch({ v: 1, id: random(12), ...owner, op, args })
  for (const owner of [a, b])
    assert.equal(
      (await cmd(owner, 'start', { url, summary: 'Load page', interact: false })).state,
      'running',
    )
  const target = tasks.get(a.task).task.page.tab
  const other = tasks.get(b.task).task.page.tab
  Object.assign(f.lookup(target), { url: 'about:blank', pendingUrl: url, status: 'loading' })
  f.calls.length = 0
  chrome.scripting.executeScript = () => assert.fail('closing must never inspect a document')
  const first = await cmd(a, 'finish')
  const second = await cmd(a, 'finish')
  assert.deepEqual(
    [first.ok, second.ok, tasks.status().taskCount],
    [true, true, 1],
    JSON.stringify({ first, second, state: (await cmd(a, 'status')).state }),
  )
  assert.equal(first.kept, false)
  assert.equal(second.alreadyFinished, true)
  assert.deepEqual(f.calls, [
    ['ungroup', target],
    ['remove', target],
  ])
  assert.deepEqual([...saved], [b.task])
  assert.ok(f.lookup(other))
  assert.ok(f.lookup(f.slot.anchor))
  assert.equal((await cmd(b, 'status')).state, 'running')
  assert.equal((await cmd(b, 'finish')).kept, false)
  assert.equal(tasks.status().taskCount, 0)
  assert.equal(saved.size, 0)
  assert.equal(taskTabs(), 0)
})

test('a loading task can close without a renderer but never after a control, anchor, group or permission change', async (t) => {
  const f = await startPair(t)
  const tab = f.lookup(f.a.tab)
  Object.assign(tab, { status: 'loading', url: origin + '/previous', pendingUrl: url })
  f.calls.length = 0
  await assert.rejects(browser.execute(f.a, { mode: 'read', view: 'r', origin }, guard), {
    reason: 'loading',
  })
  for (const mutation of [
    { groupId: f.b.group },
    { windowId: 88 },
    { discarded: true },
    { frozen: true },
    { pinned: true },
    { incognito: true },
    { pendingUrl: 'https://foreign.test/x' },
  ]) {
    const old = { ...tab }
    Object.assign(tab, mutation)
    await assert.rejects(browser.close(f.a, origin, guard))
    for (const k of Object.keys(mutation)) tab[k] = old[k]
  }
  f.groups.get(f.a.group).shared = true
  await assert.rejects(browser.close(f.a, origin, guard))
  f.groups.get(f.a.group).shared = false
  await assert.rejects(
    browser.close(f.a, origin, () => {
      throw new Error('new owner')
    }),
  )
  assert.deepEqual(f.calls, [])
  await browser.close(f.a, origin, guard)
  assert.deepEqual(f.calls, [
    ['ungroup', f.a.tab],
    ['remove', f.a.tab],
  ])
  assert.ok(f.lookup(f.b.tab))
  f.revoke()
  await assert.rejects(browser.close(f.b, origin, guard), { reason: 'permission' })
  assert.ok(f.lookup(f.b.tab))
})

test('a tab removal acknowledgement with the owned tab still present cannot prove finish', async (t) => {
  const { a, b, lookup } = await startPair(t)
  const calls = []
  chrome.tabs.remove = async (id) => calls.push(id)
  await assert.rejects(browser.close(a, origin, guard), { reason: 'unknown' })
  assert.deepEqual(calls, [a.tab])
  assert.ok(agentTab(a, lookup(a.tab)))
  assert.ok(agentTab(b, lookup(b.tab)))
})

test('a stalled close identity query cannot block its neighbours or perform a late removal', async (t) => {
  const { a, b, lookup, calls } = await startPair(t)
  const original = chrome.windows.get
  const hold = Promise.withResolvers()
  const started = Promise.withResolvers()
  const win = await original(a.win, { populate: true })
  calls.length = 0
  chrome.windows.get = async (...args) => {
    chrome.windows.get = original
    started.resolve()
    return hold.promise
  }
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const closing = browser.close(a, origin, guard).then(
    () => 'closed',
    (error) => error.reason,
  )
  await started.promise
  t.mock.timers.tick(5000)
  const result = await Promise.race([
    closing,
    new Promise((resolve) => setImmediate(() => resolve('stuck'))),
  ])
  hold.resolve(win)
  await closing
  assert.equal(result, 'unknown')
  assert.equal(
    calls.some(([op]) => op === 'remove'),
    false,
  )
  assert.ok(agentTab(a, lookup(a.tab)))
  await browser.close(b, origin, guard)
  assert.ok(agentTab(a, lookup(a.tab)))
  assert.deepEqual(calls, [
    ['ungroup', b.tab],
    ['remove', b.tab],
  ])
})
