import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { browser, idleAddress } from '../dist/extension/browser.js'
import { random } from '../dist/extension/protocol.js'

function event() {
  const listeners = []
  return {
    addListener: (fn) => listeners.push(fn),
    async emit(...args) {
      await Promise.all(listeners.map((fn) => fn(...args)))
      await setImmediate()
    },
  }
}

function port(name, sender) {
  const messages = []
  const onMessage = event()
  return {
    name,
    sender,
    messages,
    onMessage,
    onDisconnect: event(),
    disconnect() {
      this.closed = true
    },
    postMessage(msg) {
      messages.push(structuredClone(msg))
    },
    send: (msg) => onMessage.emit(msg),
    last: (type) => messages.findLast((m) => m.type === type),
  }
}

// Exercise the packaged service worker with in-process Chrome and native
// adapters. This fixture has no access to real tabs, profiles or sites.
test('only a visible top-level settings tab receives activity and guarded controls', async (t) => {
  const runtimeId = 'a'.repeat(32)
  const url = (file) => 'chrome-extension://' + runtimeId + '/' + file
  const profile = random(6)
  const local = {
    profile,
    proof: random(32),
    automaticFor: profile,
    enabled: true,
    notify: false,
    limits: { maxTasks: 8 }, // Saved before independent CLI limits.
    blocked: ['blocked.test'],
  }
  const slot = { win: 7, anchor: 10, url: url('idle.html?slot=' + random(12)) }
  // The owner removed this stopped tab while the worker was asleep.
  const session = { slot, 'kept:29': { ...slot, tab: 29, group: 41 } }
  const access = []
  const store = (area) => ({
    async get() {
      return structuredClone(area)
    },
    async set(data) {
      Object.assign(area, structuredClone(data))
    },
    async remove(keys) {
      for (const k of [keys].flat()) delete area[k]
    },
    async setAccessLevel({ accessLevel }) {
      access.push(accessLevel)
    },
  })
  let native = port('host')
  const calls = []
  let windowState = 'minimized'
  const windows = []
  const original = { ...browser }
  Object.assign(browser, {
    async begin() {
      return { ...slot, tab: 12, group: 15 }
    },
    async execute(page, input, guard) {
      guard()
      return {
        ok: true,
        documentId: 'privateDocument',
        page: {
          view: input.view,
          aspect: 1,
          text: 'private body',
          controls: [{ role: 'textbox', label: 'private label', ref: 'privateField' }],
        },
      }
    },
    async watch(page, guard) {
      guard()
      calls.push(['watch', page.tab])
    },
    async show(page, guard) {
      guard()
      calls.push(['take', page.tab])
    },
    async check() {},
    async minimize() {
      calls.push(['give'])
    },
    async close() {},
  })
  const noop = async () => {}
  globalThis.chrome = {
    runtime: {
      id: runtimeId,
      getURL: url,
      getManifest: () => ({ version: '0.0.1' }),
      connectNative: () => native,
      getContexts: async () => [{ documentUrl: slot.url, frameId: 0, tabId: 10, windowId: 7 }],
      onConnect: event(),
      onMessage: event(),
      onStartup: event(),
      onInstalled: event(),
    },
    storage: { local: store(local), session: store(session) },
    permissions: { contains: async () => true, onRemoved: event() },
    tabs: {
      query: async () => [],
      onRemoved: event(),
      onReplaced: event(),
      onDetached: event(),
      onAttached: event(),
      onCreated: event(),
      onActivated: event(),
      onUpdated: event(),
    },
    windows: {
      getAll: async () => [{ id: slot.win }],
      onRemoved: event(),
      onFocusChanged: event(),
      onBoundsChanged: event(),
      get: async () => ({
        id: 7,
        type: 'normal',
        state: windowState,
        tabs: [{ id: 10, windowId: 7, groupId: -1, active: true }],
      }),
      async update(id, changes) {
        windows.push([id, changes])
        windowState = changes.state
      },
    },
    tabGroups: { onUpdated: event(), onRemoved: event(), query: async () => [] },
    i18n: { getUILanguage: () => 'en' },
    declarativeNetRequest: { ResourceType: {}, updateSessionRules: noop },
    action: {
      setBadgeText: noop,
      setBadgeBackgroundColor: noop,
      openPopup: async () => {
        calls.push(['review'])
      },
    },
  }
  t.after(() => {
    Object.assign(browser, original)
    delete globalThis.chrome
  })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  await import('../dist/extension/worker.js')
  await setImmediate()
  assert.equal(session['kept:29'], undefined)
  assert.deepEqual(access, ['TRUSTED_CONTEXTS', 'TRUSTED_CONTEXTS'])
  assert.equal(native.messages[0].op, 'hello')
  assert.equal(native.messages[0].cdpClick, true)
  assert.equal(native.messages[0].maxClients, 0)
  const standbySender = {
    id: runtimeId,
    url: slot.url,
    frameId: 0,
    tab: { id: slot.anchor, windowId: slot.win, active: true },
  }
  const minimize = async (changes = {}) => {
    windowState = 'normal'
    let answer
    await chrome.runtime.onMessage.emit(
      { op: 'park', win: 99 },
      { ...standbySender, ...changes },
      (reply) => (answer = reply),
    )
    return answer
  }
  for (const invalid of [
    { id: 'another' },
    { url: 'https://site.test/' },
    { url: url('options.html#other') },
    { url: url('options.html?untrusted#settings') },
    { frameId: 1 },
    { tab: { ...standbySender.tab, active: false } },
    { tab: { ...standbySender.tab, incognito: true } },
  ])
    assert.equal(await minimize(invalid), undefined)
  assert.deepEqual(windows, [])
  // The actual standby tab can be minimized even before the host is ready.
  assert.deepEqual(await minimize(), { ok: true })
  assert.deepEqual(windows, [[7, { state: 'minimized' }]])
  await native.send({
    v: 1,
    event: 'ready',
    metrics: true,
    paired: true,
    returnReceipt: true,
    clientLimits: true,
  })
  const sender = {
    id: runtimeId,
    url: url('options.html'),
    frameId: 0,
    tab: { id: 22, incognito: false },
  }
  for (const altered of [
    { id: 'another' },
    { url: 'https://site.test/' },
    { frameId: 2 },
    { tab: undefined },
    { tab: { incognito: true } },
  ]) {
    const bad = port('settings', { ...sender, ...altered })
    await chrome.runtime.onConnect.emit(bad)
    assert.ok(bad.closed)
    assert.deepEqual(bad.messages, [])
  }
  const settings = port('settings', { ...sender, url: url('options.html#settings') })
  await chrome.runtime.onConnect.emit(settings)
  assert.equal(settings.last('settings').value.connection, 'connected')
  assert.equal(settings.last('settings').value.clientLimits, true)
  assert.equal(settings.last('settings').value.limits.maxTasks, 8)
  assert.equal(settings.last('settings').value.autoCloseWindow, true)
  assert.equal(settings.last('settings').value.minimizeOnReturn, true)
  assert.equal(settings.last('history'), undefined)
  await settings.send({ op: 'observe', visible: true })
  assert.deepEqual(settings.last('history').rows, [])
  await t.test('disconnect requires a fresh confirmation from the same visible dashboard', async () => {
    const request = async () => {
      const prior = settings.last('disconnectPlan')
      await settings.send({ op: 'disconnectPlan' })
      const plan = settings.last('disconnectPlan')
      assert.notEqual(plan, prior)
      assert.equal(plan.windows, 1)
      assert.equal(plan.tasks, 0)
      assert.deepEqual(Object.keys(plan).sort(), ['kept', 'tasks', 'token', 'type', 'windows'])
      return { op: 'disconnect', token: plan.token, closeWindows: true }
    }
    const denied = async (view, msg) => {
      const prior = view.last('saved')
      await view.send(msg)
      assert.notEqual(view.last('saved'), prior)
      assert.equal(view.last('saved').code, 'stale')
      assert.equal(local.enabled, true)
      assert.equal(settings.last('settings').value.connection, 'connected')
    }
    await denied(settings, { op: 'disconnect' })
    const first = await request()
    const other = port('settings', sender)
    await chrome.runtime.onConnect.emit(other)
    await other.send({ op: 'observe', visible: true })
    await denied(other, first)
    await other.onDisconnect.emit()
    await denied(settings, { ...first, closeWindows: 'true' })
    await denied(settings, first)
    const second = await request()
    await settings.send({ op: 'observe', visible: false })
    await denied(settings, { op: 'disconnectPlan' })
    await settings.send({ op: 'observe', visible: true })
    await denied(settings, second)
  })
  let task, grant
  const dispatch = async (op, args = {}, identity) => {
    // Match the native CLI. A finished ID identifies a closure receipt,
    // and must never be reused to launch an unrelated task.
    if (op === 'start' && !identity) {
      task = random(6)
      grant = random(32)
    }
    const id = random(12)
    await native.send({ v: 1, ...(identity ?? { task, grant }), id, op, args })
    return native.messages.find((m) => m.id === id)?.result
  }
  const control = async (action, round) => {
    await settings.send({ op: 'control', task, action, round })
    return settings.last('controlled').code
  }
  const start = await dispatch('start', {
    url: 'https://shop.test/catalog?q=private',
    summary: 'private summary',
    name: 'Shopping',
    agent: 'Worker',
    interact: true,
  })
  assert.equal(start.state, 'running')
  assert.deepEqual(await minimize(), { ok: true })
  assert.equal(windows.length, 2)
  assert.equal((await dispatch('status')).state, 'running')
  assert.equal(settings.last('live').rows[0].name, 'Shopping')
  assert.equal(await control('approve', 2), 'stale')
  assert.equal(await control('take', 2), 'stale')
  assert.equal(await control('watch', 1), 'stale')
  assert.deepEqual(calls, [])
  assert.equal(await control('watch', 2), undefined)
  assert.deepEqual(calls, [['watch', 12]])
  assert.equal((await dispatch('status')).round, 2)
  assert.equal((await dispatch('read', { offset: 0 })).ok, true)
  assert.equal(
    (await dispatch('fill', { ref: 'privateField', value: 'private input', action: 'privateAction' }))
      .ok,
    true,
  )
  assert.equal(local.activityHistory, undefined)
  await settings.send({ op: 'expand', task })
  const steps = () => settings.last('live').rows[0].steps.map((s) => s[1])
  assert.deepEqual(steps(), ['open', 'read', 'fill'])
  await dispatch('handoff', { reason: 'login', seconds: 10 })
  assert.equal(await control('watch', 2), 'stale')
  assert.equal(await control('watch', 3), 'stale')
  assert.equal(await control('take', 3), undefined)
  assert.equal((await dispatch('read', { offset: 0 })).code, 'manual')
  assert.equal(await control('give', 4), undefined)
  const ticket = native.messages.find((m) => m.result?.ticket)?.result.ticket
  assert.equal((await dispatch('ack', { ticket })).state, 'running')
  assert.deepEqual(steps(), ['open', 'read', 'fill', 'pause', 'take', 'give', 'resume'])
  assert.ok(!native.messages.some((m) => m.op === 'return'))
  const popup = port('task-card', { id: runtimeId, url: url('popup.html') })
  await chrome.runtime.onConnect.emit(popup)
  await setImmediate()
  const rows = popup.last('state').value.tasks
  assert.equal(rows.length, 1)
  assert.equal(rows[0].id, task)
  assert.equal(rows[0].name, 'Shopping')
  assert.equal(rows[0].agent, 'Worker')
  assert.equal(rows[0].summary, 'private summary')
  assert.ok(!('preview' in rows[0]))
  // Hints come through the same paired dispatcher as browser commands.
  assert.equal((await dispatch('activity', { kind: 'think' })).ok, true)
  assert.equal(popup.last('update').value.tasks[0].motion, 'think')
  assert.equal((await dispatch('activity', { kind: 'done' })).ok, false)
  assert.equal(popup.last('update').value.tasks[0].motion, 'think')
  await popup.send({ op: 'take', task, round: 6 })
  assert.equal(popup.last('error').code, 'stale')
  await popup.send({ op: 'watch', task, round: 6 })
  assert.equal(popup.last('shown').task, task)
  assert.equal((await dispatch('status')).state, 'running')
  const requestId = random(12)
  await native.send({
    v: 1,
    task,
    grant,
    id: requestId,
    op: 'handoff',
    args: { reason: 'login', seconds: 10 },
  })
  assert.equal(popup.last('update').value.tasks[0].motion, 'login')
  await native.send({ v: 1, event: 'cancel_wait', id: requestId })
  await popup.send({ op: 'take', task, round: 7, alternate: true })
  assert.equal(popup.last('error').code, 'stale')
  await popup.send({ op: 'watch', task, round: 7, alternate: true })
  assert.equal(popup.last('shown').round, 7)
  assert.equal((await dispatch('status')).state, 'manual')
  await popup.send({ op: 'stop', task, round: 6 })
  assert.equal(popup.last('error').code, 'stale')
  await popup.send({ op: 'take', task, round: 7 })
  assert.equal((await dispatch('status')).state, 'human')
  await popup.send({ op: 'give', task, round: 8 })
  const receipt = native.messages.find((m) => m.op === 'return')
  assert.match(receipt.ticket, /^[a-f0-9]{32}$/)
  assert.deepEqual(receipt, { v: 1, op: 'return', task, grant, ticket: receipt.ticket })
  assert.equal((await dispatch('status')).state, 'returned')
  assert.equal((await dispatch('ack', { ticket: receipt.ticket })).state, 'running')
  assert.doesNotMatch(JSON.stringify(popup.messages), /grant|ticket|proof|private body/)
  assert.equal((await dispatch('finish')).ok, true)
  assert.deepEqual(session.finishedTasks, [task])
  assert.equal(local.finishedTasks, undefined)
  assert.equal((await dispatch('status', { finished: task }, {})).alreadyFinished, true)
  assert.deepEqual(popup.last('finished'), { type: 'finished', task, round: 10 })
  assert.ok(popup.messages.indexOf(popup.last('finished')) < popup.messages.indexOf(popup.last('state')))
  assert.deepEqual(popup.last('state').value.tasks, [])
  await popup.onDisconnect.emit()
  assert.deepEqual(settings.last('live').rows, [])
  const history = settings.last('history').rows
  assert.equal(history.length, 1)
  assert.equal(history[0].count, 11)
  assert.ok(!history[0].steps)
  await settings.send({ op: 'details', key: history[0].key })
  assert.equal(settings.last('details').steps.length, 11)
  assert.doesNotMatch(
    JSON.stringify(settings.messages),
    /private|blocked\.test|documentId|proof|grant|ticket|https:/i,
  )
  assert.doesNotMatch(JSON.stringify(local.activityHistory), /private|proof|grant|ticket|https:/i)
  assert.doesNotMatch(JSON.stringify(native.messages), /activityHistory|blocked\.test/)
  await settings.send({ op: 'sites' })
  assert.deepEqual(settings.last('sites').blocked, ['blocked.test'])
  const draft = {
    op: 'save',
    profile,
    notify: false,
    automatic: true,
    days: 0,
    clear: true,
    revision: 0,
    blocked: ['new.test'],
  }
  const limits = settings.last('settings').value.limits
  assert.ok(limits.taskMinutes > 0)
  for (const key of ['autoCloseWindow', 'minimizeOnReturn']) {
    for (const invalid of [null, 1, 'false', {}]) {
      await settings.send({ ...draft, [key]: invalid, limits })
      assert.equal(settings.last('saved').code, 'settings')
      assert.equal(settings.last('settings').value[key], true)
      assert.equal(local[key], undefined)
    }
  }
  for (const invalid of [
    { ...limits, taskMinutes: -1 },
    { ...limits, maxTasks: -1 },
    { ...limits, maxClients: Number.MAX_SAFE_INTEGER + 1 },
    { ...limits, sampleSeconds: 0 },
    { taskMinutes: 0 },
  ]) {
    await settings.send({ ...draft, limits: invalid })
    assert.ok(settings.last('saved').code)
    assert.equal(local.activityHistory.length, 1)
    assert.deepEqual(local.blocked, ['blocked.test'])
  }
  assert.ok(!native.messages.some((m) => m.op === 'limits'))
  draft.limits = {
    ...limits,
    taskMinutes: 0,
    maxTasks: 19,
    maxClients: 31,
    historyRows: 25,
    sampleSeconds: 5,
  }
  await settings.send({ ...draft, autoCloseWindow: false, minimizeOnReturn: false })
  assert.equal(settings.last('saved').code, undefined)
  assert.equal(local.autoCloseWindow, false)
  assert.equal(local.minimizeOnReturn, false)
  assert.equal(settings.last('settings').value.autoCloseWindow, false)
  assert.equal(settings.last('settings').value.minimizeOnReturn, false)
  assert.deepEqual(local.limits, draft.limits)
  assert.deepEqual(
    native.messages.filter((m) => m.op === 'limits'),
    [{ v: 1, op: 'limits', maxClients: 31 }],
  )
  const statusId = random(12)
  await native.send({ v: 1, id: statusId, op: 'status', args: {} })
  const status = native.messages.find((msg) => msg.id === statusId).result
  assert.equal(status.maxTasks, 19)
  assert.equal(status.maxClients, 31)
  assert.deepEqual(local.activityHistory, [])
  assert.deepEqual(local.blocked, ['new.test'])
  await settings.send({ ...draft, blocked: [], minimizeOnReturn: true })
  assert.equal(settings.last('saved').code, 'conflict')
  assert.equal(local.minimizeOnReturn, false)
  assert.deepEqual(local.blocked, ['new.test'])
  await settings.send({ op: 'observe', visible: false })
  const before = settings.messages.length
  await settings.send({ op: 'metrics' })
  await settings.send({ op: 'sites' })
  await native.send({ event: 'metrics', v: 1, clients: 1 })
  assert.equal(settings.messages.length, before)
  await settings.send({ op: 'observe', visible: true })
  // Exercise approval outside the profile's HTTPS-only automatic scope.
  const review = await dispatch('start', {
    url: 'http://shop.test/login',
    summary: 'Sign in',
    interact: false,
  })
  assert.equal(review.state, 'approval')
  assert.equal(review.expiresAt, null)
  assert.deepEqual(review.activeTaskIds, [task])
  await settings.send({ op: 'sites' })
  const { active, revision } = settings.last('sites')
  assert.deepEqual(active, [task])
  await settings.send({
    ...draft,
    revision,
    clear: false,
    limits: { ...draft.limits, taskMinutes: 9, maxClients: 0 },
    applyTo: active,
  })
  assert.equal(settings.last('saved').code, undefined)
  assert.equal(local.limits.taskMinutes, 9)
  assert.equal(local.autoCloseWindow, false, 'older forms must preserve the saved opt-out')
  assert.equal(local.minimizeOnReturn, false, 'older forms must preserve the return behavior')
  assert.equal(native.messages.findLast((m) => m.op === 'limits').maxClients, 0)
  const expiry = (await dispatch('status')).expiresAt
  assert.ok(expiry > Date.now() + 8 * 60000 && expiry <= Date.now() + 9 * 60000)
  assert.deepEqual(await minimize(), { ok: true })
  assert.equal((await dispatch('status')).state, 'approval')
  assert.equal(await control('approve', 1), 'stale')
  assert.equal(await control('review', 1), undefined)
  assert.deepEqual(calls.at(-1), ['review'])
  assert.equal((await dispatch('status')).state, 'approval')
  assert.equal(await control('stop', 1), undefined)
  assert.deepEqual(local.activityHistory, [])
  await t.test(
    'an older HTTPS grant neither starts HTTP tasks nor expands on a denied save',
    async () => {
      const state = () => settings.last('settings').value
      assert.equal(state().automaticScope, 'https')
      const http = { url: 'http://localhost:5173/docs', summary: 'Local sample', interact: false }
      assert.equal((await dispatch('start', http)).state, 'approval')
      await settings.send({ op: 'prepare' })
      assert.equal((await dispatch('status')).state, 'approval')
      assert.equal(await control('stop', 1), undefined)
      const grants = new Set(['https://*/*'])
      chrome.permissions.contains = async ({ origins }) => origins.every((o) => grants.has(o))
      const revokeInChrome = async ({ origins }) => {
        for (const origin of origins) grants.delete(origin)
        await chrome.permissions.onRemoved.emit({ origins })
        return true
      }
      const changeScope = async (automaticScope) => {
        const prior = settings.last('saved')
        await settings.send({ ...draft, clear: false, automaticScope, revision: state().revision })
        // Storage and dashboard updates may finish after the first reply.
        if (prior === settings.last('saved')) await setImmediate()
        assert.notEqual(prior, settings.last('saved'))
        return settings.last('saved').code
      }
      for (const value of [null, 'unknown', 'constructor', '*']) {
        assert.equal(await changeScope(value), 'settings')
      }
      assert.equal(await changeScope('both'), 'permission')
      assert.equal(state().automaticScope, 'https')
      assert.equal(local.automaticFor, profile)
      grants.add('http://*/*')
      assert.equal(await changeScope('both'), undefined)
      assert.equal(local.automaticScope, 'both')
      assert.equal(
        (await dispatch('start', { ...http, url: 'http://sub.new.test:8000/' })).code,
        'site_blocked',
      )
      assert.equal((await dispatch('start', http)).state, 'running')
      assert.equal(settings.last('live').rows[0].domain, 'http://localhost:5173')
      assert.equal((await dispatch('read', { offset: 0 })).ok, true)
      assert.equal((await dispatch('finish')).ok, true)
      assert.equal((await dispatch('start', http)).state, 'running')
      assert.equal((await dispatch('read', { offset: 0 })).ok, true)
      await revokeInChrome({ origins: ['https://*/*'] })
      assert.equal((await dispatch('status')).state, 'running')
      assert.equal(state().automaticScope, 'http')
      assert.equal(local.automaticScope, 'http')
      assert.equal((await dispatch('finish')).ok, true)
      assert.equal(
        (await dispatch('start', { ...http, url: 'https://localhost:5173/docs' })).state,
        'approval',
      )
      assert.equal(await control('stop', 1), undefined)
      grants.add('https://*/*')
      assert.equal(await changeScope('https'), undefined)
      assert.deepEqual([...grants].sort(), ['http://*/*', 'https://*/*'])
      assert.equal(state().automaticScope, 'https')
      assert.equal((await dispatch('start', http)).state, 'approval')
      assert.equal(await control('stop', 1), undefined)
      await revokeInChrome({ origins: ['https://*/*'] })
      assert.equal(state().automatic, false)
      assert.equal(local.automaticFor, undefined)
      assert.equal(state().automaticScope, 'both')
      assert.equal((await dispatch('start', http)).state, 'approval')
      assert.equal(await control('stop', 1), undefined)
    },
  )
  await t.test(
    'old hosts never receive live updates and new connections get the saved limit',
    async () => {
      const reconnect = async () => {
        await native.onDisconnect.emit()
        native = port('host')
        t.mock.timers.tick(1000)
        assert.equal(native.messages[0].op, 'hello')
      }
      await reconnect()
      await native.send({ v: 1, event: 'ready', paired: true })
      const current = settings.last('settings').value
      assert.equal(current.clientLimits, false)
      await settings.send({
        ...draft,
        automatic: false,
        clear: false,
        revision: current.revision,
        limits: { ...current.limits, maxClients: 55 },
      })
      assert.equal(settings.last('saved').code, undefined)
      assert.equal(local.limits.maxClients, 55)
      assert.ok(!native.messages.some((m) => m.op === 'limits'))
      await reconnect()
      assert.equal(native.messages[0].maxClients, 55)
      await native.send({ v: 1, event: 'ready', paired: true, clientLimits: true })
      assert.equal(settings.last('settings').value.clientLimits, true)
    },
  )
  await t.test('start prepares one local window independently of site approval', async () => {
    const created = []
    const opened = []
    let live = slot
    let delay
    chrome.permissions.contains = async () => true
    chrome.runtime.getContexts = async () =>
      live ? [{ documentUrl: live.url, frameId: 0, tabId: live.anchor, windowId: live.win }] : []
    const windowInfo = () => ({ id: live.win, type: 'normal', state: 'minimized', focused: false })
    chrome.windows.getAll = async () => (live ? [windowInfo()] : [])
    chrome.windows.get = async (id) => {
      if (!live || id !== live.win) throw Error('Window closed')
      return {
        ...windowInfo(),
        tabs: [{ id: live.anchor, windowId: id, groupId: -1, active: true }],
      }
    }
    chrome.windows.create = async (options) => {
      const n = created.push(options)
      await delay
      live = { win: 100 + n, anchor: 200 + n, url: options.url }
      return chrome.windows.get(live.win)
    }
    browser.begin = async (address, guard) => {
      guard()
      const n = opened.push(address)
      return { ...live, tab: 300 + n, group: 400 + n }
    }
    const close = async () => {
      const { anchor, win } = live
      live = undefined
      await chrome.tabs.onRemoved.emit(anchor, { windowId: win, isWindowClosing: true })
      assert.equal(session.slot, undefined)
      assert.equal(local.taskWindowId, win)
      await chrome.windows.onRemoved.emit(win)
      assert.equal(local.taskWindowId, undefined)
      assert.equal((await dispatch('status', {}, {})).prepared, false)
    }
    await close()
    assert.equal(settings.last('settings').value.automatic, false)
    const args = { url: 'https://shop.test/catalog', summary: 'Browse catalog', interact: false }
    const start = (changes) => dispatch('start', { ...args, ...changes })
    assert.equal((await start({ url: 'https://new.test/' })).code, 'site_blocked')
    assert.equal((await start({ url: 'file:///private' })).code, 'url')
    assert.equal((await start({ summary: '' })).code, 'request')
    assert.deepEqual(created, [])
    const pending = await start()
    assert.equal(pending.state, 'approval')
    assert.equal(created.length, 1)
    assert.ok(idleAddress(live.url))
    assert.deepEqual(created[0], { type: 'normal', state: 'minimized', focused: false, url: live.url })
    assert.deepEqual(session.slot, live)
    await chrome.windows.onRemoved.emit(slot.win)
    assert.equal(local.taskWindowId, live.win)
    const review = port('task-card', { id: runtimeId, url: url('popup.html') })
    await chrome.runtime.onConnect.emit(review)
    await close()
    assert.equal(created.length, 1)
    assert.deepEqual(opened, [])
    await review.send({ op: 'approve', task, round: pending.round })
    assert.equal(created.length, 2)
    assert.deepEqual(opened, [args.url])
    assert.equal((await dispatch('finish')).ok, true)
    await review.onDisconnect.emit()

    // Saving settings never retires a lost reservation. An inconclusive
    // extension context also prevents recovery, even on demand.
    await chrome.tabs.onRemoved.emit(live.anchor, { windowId: live.win, isWindowClosing: false })
    const contexts = chrome.runtime.getContexts
    chrome.runtime.getContexts = async () => []
    await settings.send({ ...draft, revision: settings.last('settings').value.revision })
    assert.equal(settings.last('saved').code, undefined)
    assert.equal(local.automaticFor, profile)
    assert.equal(created.length, 2)
    chrome.runtime.getContexts = async () => [{}]
    assert.equal((await start()).state, 'approval')
    const blocked = port('task-card', { id: runtimeId, url: url('popup.html') })
    await chrome.runtime.onConnect.emit(blocked)
    assert.ok(blocked.last('state').value.tasks[0].needsWindow)
    await blocked.send({ op: 'recoverWindow' })
    await blocked.onDisconnect.emit()
    await settings.send({ op: 'prepare' })
    assert.equal(settings.last('saved').code, 'window')
    assert.equal(settings.last('windowRecovery'), undefined)
    assert.equal((await dispatch('stop')).ok, true)
    chrome.runtime.getContexts = async () => []
    const recovery = async () => {
      const prior = settings.last('windowRecovery')
      await settings.send({ op: 'prepare' })
      const plan = settings.last('windowRecovery')
      assert.notEqual(plan, prior)
      assert.deepEqual(Object.keys(plan).sort(), ['token', 'type'])
      return { op: 'recoverWindow', token: plan.token }
    }
    const failRecovery = async (msg) => {
      await settings.send(msg)
      assert.equal(settings.last('saved').code, 'stale')
      assert.equal(created.length, 2)
      assert.equal(local.taskWindowId, live.win)
      assert.equal(local.automaticFor, profile)
    }
    const stale = await recovery()
    await settings.send({ op: 'observe', visible: false })
    await settings.send({ op: 'observe', visible: true })
    await failRecovery(stale)
    const wrong = await recovery()
    await failRecovery({ ...wrong, op: 'disconnect', closeWindows: true })
    await failRecovery(wrong)
    const busy = await recovery()
    chrome.runtime.getContexts = async () => [{}]
    assert.equal((await start()).state, 'approval')
    await failRecovery(busy)
    assert.equal((await dispatch('stop')).ok, true)
    chrome.runtime.getContexts = async () => []
    const returning = await recovery()
    chrome.runtime.getContexts = contexts
    await failRecovery(returning)
    await close()
    assert.equal(created.length, 2)
    const gate = Promise.withResolvers()
    delay = gate.promise
    const first = start()
    await setImmediate()
    assert.equal(created.length, 3)
    const other = { task: random(6), grant: random(32) }
    const second = dispatch('start', { ...args, url: 'https://other.test/' }, other)
    await setImmediate()
    assert.deepEqual(opened, [args.url])
    gate.resolve()
    assert.equal((await first).state, 'running')
    assert.equal((await second).state, 'running')
    assert.equal(created.length, 3)
    assert.equal(new Set(created.map((o) => o.url)).size, 3)
    assert.deepEqual(opened.slice(1).sort(), ['https://other.test/', args.url])
    assert.equal((await dispatch('finish')).ok, true)
    assert.equal((await dispatch('finish', {}, other)).ok, true)

    const orphan = live
    await chrome.tabs.onRemoved.emit(live.anchor, { windowId: live.win, isWindowClosing: false })
    chrome.runtime.getContexts = async () => (live === orphan ? [] : contexts())
    assert.equal((await dispatch('status', {}, {})).prepared, false)
    assert.equal((await start({ url: 'https://new.test/' })).code, 'site_blocked')
    assert.equal(local.taskWindowId, orphan.win)
    assert.equal(created.length, 3)
    const ids = [
      { task: random(6), grant: random(32) },
      { task: random(6), grant: random(32) },
    ]
    const recovered = await Promise.all(ids.map((id) => dispatch('start', args, id)))
    assert.deepEqual(
      recovered.map((r) => r.state),
      ['running', 'running'],
    )
    assert.equal(created.length, 4)
    assert.equal(created.at(-1).focused, false)
    assert.equal(created.at(-1).state, 'minimized')
    assert.notEqual(live.win, orphan.win)
    assert.equal(local.taskWindowId, live.win)
    await chrome.windows.onRemoved.emit(orphan.win)
    assert.equal(local.taskWindowId, live.win)
    for (const id of ids) assert.equal((await dispatch('finish', {}, id)).ok, true)
  })
  await settings.onDisconnect.emit()
})
