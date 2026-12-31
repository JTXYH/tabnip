import { Driver } from '../dist/extension/driver.js'
import { paired } from './native.mjs'
import assert from 'node:assert/strict'
import { Script } from 'node:vm'
import { JSDOM } from 'jsdom'
import { execute } from '../dist/extension/page.js'

export function fixture(t, url, html = '') {
  const dom = new JSDOM('<!doctype html><body>' + html, {
    url,
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  })
  const { window } = dom
  t.after(() => window.close())
  const { document } = window
  Object.defineProperty(document, 'visibilityState', { value: 'hidden' })
  Object.defineProperty(window.navigator, 'clipboard', {
    get: () => assert.fail('A receipt must never inspect the clipboard'),
  })
  window.TextEncoder ??= TextEncoder
  const rect = { left: 10, right: 50, top: 20, bottom: 40 }
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    return this.hasAttribute('data-offscreen') ? { ...rect, top: 2000, bottom: 2050 } : rect
  }
  window.HTMLElement.prototype.getClientRects = () => [rect]
  window.HTMLElement.prototype.checkVisibility = function () {
    return !this.closest('[style*="none"]')
  }
  const compiled = new Script('(' + execute.toString() + ')').runInContext(dom.getInternalVMContext())
  const run = (detail, extra) =>
    compiled({ origin: window.location.origin, mode: 'receipt', detail, view: 'a', ...extra })
  return { document, window, run }
}

export function editorFixture(t, html, url) {
  const page = fixture(t, url, html)
  const proto = page.window.HTMLElement.prototype
  if (!('innerText' in proto))
    Object.defineProperty(proto, 'innerText', {
      get() {
        return this.textContent
      },
    })
  proto.checkVisibility = function (options) {
    return !this.closest('[style*="none"]') && !(options?.checkOpacity && this.style.opacity === '0')
  }
  return page
}

// Real CLI, native host, driver and injected function. Only the browser
// surface is simulated. All state belongs to a disposable test profile.
export async function session(t) {
  const host = await paired(t)
  const opened = [],
    closed = []
  let page, task
  const driver = new Driver(
    {
      async begin(url, guard) {
        guard()
        opened.push(url)
        page = editorFixture(t, '', url)
        return { tab: opened.length + 1, anchor: 1, win: 1, group: opened.length }
      },
      async execute(target, input, guard) {
        guard()
        assert.equal(target.tab, opened.length + 1)
        assert.equal(input.origin, page.window.location.origin)
        return {
          documentId: 'doc' + target.tab,
          ...structuredClone(await page.run(input.detail, input)),
        }
      },
      async close(target, origin, guard, discard) {
        guard()
        closed.push([target.tab, origin, discard])
      },
    },
    {
      access: () => 'auto',
      changed() {},
      notify() {},
      async save(data) {
        assert.doesNotMatch(JSON.stringify(data ?? {}), /Paper lake|aiDisclosure|Folding a boat/)
      },
    },
    '0.0.1',
  )
  t.after(() => driver.interrupt('expired'))
  async function send(args, value) {
    const sent = host.cli(args, value)
    const request = await host.receive()
    const result = await driver.dispatch(request)
    host.reply(request, result)
    return sent
  }
  async function start(url, interact = false) {
    const result = await send(['start', url, 'Check work', ...(interact ? ['--interact'] : [])])
    assert.equal(result.state, 'running')
    task = result.task
    return page.document
  }
  return {
    start,
    opened,
    closed,
    driver,
    cmd: (op, ...args) => send([op, task, ...args]),
    brief: (op, ...args) => send(['--brief', op, task, ...args]),
    batch: (id, steps) => send(['batch', task, id], JSON.stringify(steps)),
    select: (ref, id) => send(['select', task, ref, id], 'checked\n'),
  }
}
