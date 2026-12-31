import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
export async function fixture(t, page = 'popup') {
  const { window } = new JSDOM(
    readFileSync(new URL(`../dist/extension/${page}.html`, import.meta.url)),
    {
      pretendToBeVisual: true,
    },
  )
  const sent = []
  const handlers = new WeakMap()
  let receive, disconnect
  const port = {
    onMessage: { addListener: (fn) => (receive = fn) },
    onDisconnect: { addListener: (fn) => (disconnect = fn) },
    postMessage: (message) => sent.push(message),
  }
  const { document } = window
  if (page === 'options') {
    window.HTMLDialogElement.prototype.showModal = function () {
      this.open = true
    }
    window.HTMLDialogElement.prototype.close = function () {
      this.open = false
      this.dispatchEvent(new window.Event('close'))
    }
    window.HTMLElement.prototype.scrollIntoView = function () {}
  }
  const chrome = {
    i18n: { getUILanguage: () => 'en' },
    runtime: {
      getURL: (path) => 'chrome-extension://test' + path,
      connect: () => port,
      getManifest: () => ({ version: '0.0.1' }),
    },
    permissions: {},
    tabs: {
      getCurrent: async () => ({ active: true, windowId: 1, id: 10 }),
      onActivated: { addListener() {} },
    },
    storage: { local: { getBytesInUse: async () => 2048 } },
  }
  Object.assign(globalThis, {
    chrome,
    document,
    Option: window.Option,
    matchMedia: () => ({ matches: true, addEventListener() {} }),
  })
  t.after(() => {
    disconnect?.()
    window.close()
    delete globalThis.chrome
    delete globalThis.document
    delete globalThis.Option
    delete globalThis.matchMedia
  })
  // jsdom can dispatch synthetic events only. Capture the actual callbacks
  // so both rejected synthetic input and accepted user input can be tested.
  const listen = window.HTMLElement.prototype.addEventListener
  window.HTMLElement.prototype.addEventListener = function (type, fn, options) {
    if (type === 'click' || type === 'change') handlers.set(this, fn)
    listen.call(this, type, fn, options)
  }
  await import(`../dist/extension/${page}.js?${encodeURIComponent(t.name)}`)
  const get = (id) => document.getElementById(id)
  const fire = (element) => handlers.get(element)({ isTrusted: true, currentTarget: element })
  const trigger = (id) => fire(get(id))
  const state = (tasks, extra = {}, type = 'state') =>
    receive({
      type,
      value: {
        connection: 'connected',
        language: 'zh',
        prepared: true,
        returnReceipt: true,
        tasks,
        ...extra,
      },
    })
  const row = (task) => document.querySelector(`.tile[data-task="${task.id}"]`)
  const action = (task, op) => row(task)?.querySelector(`[data-op="${op}"]`)
  return { chrome, get, receive, sent, state, trigger, fire, window, row, action, disconnect }
}
