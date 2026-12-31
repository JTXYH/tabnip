import assert from 'node:assert/strict'
import test from 'node:test'
import { openSettings } from '../dist/extension/settings-tab.js'

function fixture(t) {
  const calls = []
  const url = 'chrome-extension://fixture/options.html'
  const owner = { id: 3, state: 'normal', type: 'normal', focused: false }
  const other = { ...owner, id: 4 }
  const reserved = { ...owner, id: 8, state: 'minimized' }
  const windows = [reserved, owner, other]
  globalThis.chrome = {
    windows: {
      getCurrent: async () => owner,
      getAll: async () => windows,
      getLastFocused: async () => reserved,
    },
    runtime: { getURL: () => url, getContexts: async () => [] },
    tabs: {
      create: async (opts) => calls.push(['create', opts]),
      update: async (id, opts) => calls.push(['update', id, opts]),
    },
  }
  t.after(() => {
    delete globalThis.chrome
  })
  return { calls, owner, other, reserved, url }
}

test('settings use the popup owner when no regular Chrome window reports focus', async (t) => {
  const { calls, owner, reserved, url } = fixture(t)
  await openSettings(reserved.id)
  assert.deepEqual(calls, [['create', { windowId: owner.id, url, active: true }]])
})

test('the gear opens preferences in a new or existing dashboard in the owner window', async (t) => {
  const { calls, owner, reserved, url } = fixture(t)
  await openSettings(reserved.id, true)
  chrome.runtime.getContexts = async () => [
    { frameId: 0, tabId: 20, windowId: reserved.id, documentUrl: url },
    { frameId: 0, tabId: 30, windowId: owner.id, documentUrl: url },
  ]
  await openSettings(reserved.id, true)
  assert.deepEqual(calls, [
    ['create', { windowId: owner.id, url: url + '#settings', active: true }],
    ['update', 30, { active: true, url: url + '#settings' }],
  ])
})

test('settings cannot be added to a task, minimized or incognito window', async (t) => {
  const { calls, owner, other, reserved } = fixture(t)
  reserved.state = 'normal'
  owner.state = 'minimized'
  other.incognito = true
  await assert.rejects(openSettings(reserved.id), /settings/)
  assert.deepEqual(calls, [])
})

test('settings skip both the ordinary workspace and the independent chat window', async (t) => {
  const { calls, owner, other, reserved, url } = fixture(t)
  reserved.state = 'normal'
  await openSettings([owner.id, reserved.id])
  assert.deepEqual(calls, [['create', { windowId: other.id, url, active: true }]])
  await assert.rejects(openSettings([owner.id, reserved.id, other.id]), /settings/)
  assert.equal(calls.length, 1)
})

test('a popup without a regular owner uses the last eligible window', async (t) => {
  const { calls, reserved, other, url } = fixture(t)
  chrome.windows.getCurrent = async () => reserved
  chrome.windows.getLastFocused = async () => other
  chrome.runtime.getContexts = async () => {
    throw Error('lookup failed')
  }
  await openSettings(reserved.id)
  assert.deepEqual(calls, [['create', { windowId: other.id, url, active: true }]])
})

test('reuse only our top-level settings in the same window and tolerate a closed tab', async (t) => {
  const { calls, owner, other, reserved, url } = fixture(t)
  const match = { frameId: 0, tabId: 30, windowId: owner.id, documentUrl: url }
  chrome.runtime.getContexts = async () => [
    { ...match, tabId: 11, windowId: other.id },
    { ...match, tabId: 12, frameId: 2 },
    { ...match, tabId: 13, documentUrl: url + '?other' },
    match,
  ]
  await openSettings(reserved.id)
  assert.deepEqual(calls, [['update', 30, { active: true }]])
  chrome.tabs.update = async () => {
    throw Error('tab closed')
  }
  await openSettings(reserved.id)
  assert.deepEqual(calls[1], ['create', { windowId: owner.id, url, active: true }])
})
