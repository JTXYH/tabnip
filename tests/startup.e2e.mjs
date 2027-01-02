// The first request can race a new background tab's initial document.
// Compare direct loopback with an intercepted fixture in fresh profiles.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { cp } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { environment } from './native.mjs'
import { popup } from './popup.mjs'
import { muteNotifications } from './settings.mjs'

assert.equal(process.env.TABNIP_ISOLATED_TEST, '1')
assert.equal(process.platform, 'darwin')
const html = '<!doctype html><p>First document</p>'
async function cold(loopback, round) {
  const e = await environment()
  let ctx,
    server,
    delivered = 0
  const trace = []
  try {
    const ext = join(e.dir, 'extension')
    await cp(resolve('dist/extension'), ext, { recursive: true })
    ctx = await e.browser(ext, { loopback })
    const worker =
      ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker', { timeout: 8000 }))
    await muteNotifications(worker)
    const id = new URL(worker.url()).host
    assert.equal((await e.cli(['install', id, '--link'])).linked, true)
    const cli = (...args) => e.cli(args, '', join(e.dir, '.local/bin/tabnip'))
    let url = 'https://cold.example.test/first'
    if (loopback) {
      server = createServer((req, res) => {
        if (req.url !== '/first' || req.method !== 'GET') return res.writeHead(404).end()
        delivered++
        res.writeHead(200, { 'Content-Type': 'text/html' }).end(html)
      })
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      url = 'http://127.0.0.1:' + server.address().port + '/first'
    } else {
      await ctx.route(url, (route) => {
        delivered++
        return route.fulfill({ contentType: 'text/html', body: html })
      })
    }
    const ui = await popup(ctx, worker, e.dir)
    await ui.open()
    await ui.until('!!document.getElementById("connect")')
    await ui.click('connect')
    await ui.until('!!document.getElementById("confirmPair")')
    await ui.click('confirmPair')
    await ui.until('document.body.dataset.phase==="idle"')
    await worker.evaluate((target) => {
      const states = new Map()
      globalThis.testStartupStates = states
      const blank = chrome.runtime.getURL('start.html')
      const add = (t, kind) => {
        const log = states.get(t.id) ?? []
        const doc =
          t.url === blank
            ? 'start'
            : t.url === target
              ? 'target'
              : t.url === 'about:blank'
                ? 'blank'
                : t.url?.startsWith('chrome-extension:')
                  ? 'extension'
                  : t.url
                    ? 'other'
                    : 'none'
        const state = [
          kind,
          t.status,
          doc,
          t.pendingUrl === target
            ? 'pending'
            : t.pendingUrl === blank
              ? 'starting'
              : t.pendingUrl
                ? 'other'
                : '-',
          t.groupId >= 0 ? 'group' : '-',
        ].join('/')
        if (log.at(-1) !== state) log.push(state)
        states.set(t.id, log)
        void chrome.runtime.getContexts({ tabIds: [t.id], windowIds: [t.windowId] }).then((frames) => {
          for (const c of frames) {
            const origin =
              c.documentUrl === blank
                ? 'start'
                : c.documentUrl?.startsWith(chrome.runtime.getURL('idle.html'))
                  ? 'idle'
                  : c.documentUrl === 'about:blank'
                    ? 'blank'
                    : c.documentUrl
                      ? 'other'
                      : 'missing'
            const entry = [
              'frame',
              origin,
              c.frameId,
              !!c.documentId,
              c.tabId === t.id,
              c.windowId === t.windowId,
            ].join('/')
            if (log.at(-1) !== entry) log.push(entry)
          }
        })
      }
      chrome.tabs.onCreated.addListener((t) => add(t, 'created'))
      chrome.tabs.onUpdated.addListener((_id, _change, t) => add(t, 'updated'))
    }, url)
    for (const kind of ['request', 'response', 'requestfinished', 'requestfailed']) {
      ctx.on(kind, (x) => {
        if (x.url() !== url) return
        trace.push(
          kind === 'requestfailed'
            ? (x.failure()?.errorText.match(/^net::[A-Z_]+$/u)?.[0] ?? kind)
            : kind,
        )
      })
    }
    const start = await cli('start', url, 'First read')
    if (start.state !== 'running') {
      const states = await worker.evaluate(() => Array.from(globalThis.testStartupStates.values()))
      console.log(
        'cold',
        JSON.stringify({ loopback, round, success: false, code: start.code, trace, delivered, states }),
      )
      return false
    }
    const read = await cli('read', start.task)
    const states = await worker.evaluate(async (id) => {
      const key = 'task:' + id
      const tab = (await chrome.storage.session.get(key))[key]?.page?.tab
      return globalThis.testStartupStates.get(tab)
    }, start.task)
    const success = read.ok && read.page?.text.includes('First document') && delivered === 1
    console.log(
      'cold',
      JSON.stringify({ loopback, round, success, code: read.code, trace, delivered, states }),
    )
    if (success) assert.equal((await cli('finish', start.task)).kept, false)
    return !!success
  } finally {
    await ctx?.close()
    server?.close()
    await e.close()
  }
}
const results = []
for (let i = 0; i < 4; i++) for (const direct of [true, false]) results.push(await cold(direct, i))
assert.equal(results.filter(Boolean).length, results.length)
