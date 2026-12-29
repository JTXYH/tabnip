import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { JSDOM } from 'jsdom'
import { card, interval } from '../scripts/tabnip-demo/shared.mjs'

test('local album refresh rate is bounded and shared', () => {
  for (const v of [500, 1200, 5000]) assert.equal(interval(String(v)), v)
  for (const v of [0, 499, 5001, 'no', '500.5']) assert.equal(interval(v), 1000)
})

test('local card binds an MCP resource without a browser grant, URL or arbitrary command', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tabnip-card-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const calls = [
    ['initialize', { protocolVersion: '2025-11-25' }],
    ['tools/list', {}],
    ['resources/read', { uri: 'ui://tabnip/album-v2.html' }],
    ['tools/call', { name: 'tabnip_demo_show', arguments: {} }],
    ['tools/call', { name: 'tabnip_demo_check', arguments: {} }],
    ['tools/call', { name: 'tabnip_demo_request', arguments: { task: 'other' } }],
    ['tools/call', { name: 'tabnip_demo_next', arguments: {} }],
    ['tools/call', { name: 'tabnip_demo_give', arguments: {} }],
    ['resources/read', { uri: 'file:///secret' }],
  ]
  const input =
    calls
      .map(([method, params], id) => JSON.stringify({ id, method, params, jsonrpc: '2.0' }))
      .join('\n') + '\n'
  const lines = execFileSync(process.execPath, ['scripts/tabnip-demo/mcp.mjs'], {
    input,
    encoding: 'utf8',
    env: { ...process.env, HOME: dir, TMPDIR: dir },
  })
    .trim()
    .split('\n')
    .map(JSON.parse)
  assert.equal(lines.length, calls.length)
  assert.equal(lines[0].result.protocolVersion, '2025-11-25')
  const { tools } = lines[1].result
  assert.deepEqual(
    tools.filter((t) => t._meta.ui.visibility.includes('model')).map((t) => t.name),
    ['tabnip_demo_show', 'tabnip_demo_check'],
  )
  const item = lines[2].result.contents[0]
  assert.equal(item.mimeType, 'text/html;profile=mcp-app')
  assert.equal(item.uri, tools[0]._meta.ui.resourceUri)
  assert.ok(item.text.includes('ui/initialize') && item.text.includes('tools/call'))
  assert.equal(lines[3].result._meta.state.phase, 'offline')
  assert.equal(lines[3].result._meta.state.image, null)
  assert.equal(tools[1]._meta.ui.resourceUri, undefined)
  assert.deepEqual(JSON.parse(lines[4].result.content[0].text), {
    version: 2,
    resourceReads: 1,
    stateCalls: 0,
    framesReturned: 0,
  })
  for (const line of lines.slice(5)) assert.equal(line.error.code, -32602)
})

test('card hides frames throughout manual control and rejects a different session', async (t) => {
  let poll, next
  const calls = []
  const running = {
    session: 'a'.repeat(24),
    round: 2,
    phase: 'running',
    seq: 1,
    page: 0,
    image: 'data:image/jpeg;base64,/9j/AA==',
    intervalMs: 500,
  }
  next = running
  const dom = new JSDOM(card('local'), {
    runScripts: 'dangerously',
    url: 'http://127.0.0.1:34567/card#test',
    beforeParse(w) {
      w.AbortSignal = AbortSignal
      w.fetch = async (url, init) => {
        assert.equal(url, '/api')
        calls.push(JSON.parse(init.body))
        return { ok: true, json: async () => next }
      }
      w.setTimeout = (fn) => {
        poll = fn
        return 1
      }
    },
  })
  t.after(() => dom.window.close())
  const get = (id) => dom.window.document.getElementById(id)
  const settle = () => new Promise((r) => setImmediate(r))
  await settle()
  assert.equal(get('frame').src, running.image)
  next = { ...running, image: null, page: null }
  get('next').click()
  await settle()
  assert.equal(calls.at(-1).op, 'next')
  assert.equal(get('frame').src, running.image)
  assert.equal(get('frame').hidden, false)
  assert.equal(get('notice').hidden, true)
  assert.equal(get('scene').textContent, '富士山')
  assert.equal(get('next').disabled, true)
  assert.equal(get('request').disabled, false)
  next = { ...running, image: 'data:image/jpeg;base64,/9j/AQ==', seq: 2, page: 1 }
  await poll()
  assert.equal(get('scene').textContent, '托斯卡纳')
  assert.equal(get('frame').src, next.image)
  assert.equal(get('next').disabled, false)
  next = { ...running, image: null, page: null }
  get('next').click()
  await settle()
  next = { ...running, phase: 'requesting' }
  get('request').click()
  assert.equal(get('frame').getAttribute('src'), null)
  await settle()
  assert.deepEqual(calls.at(-1), { op: 'request', identity: { session: running.session, round: 2 } })
  for (const [phase, round] of [
    ['manual', 3],
    ['human', 4],
    ['returned', 5],
  ]) {
    next = { ...running, phase, round }
    await poll()
    assert.equal(get('frame').getAttribute('src'), null)
    assert.equal(get('next').disabled, true)
  }
  next = { ...running, round: 6, page: 2, seq: 2 }
  await poll()
  assert.equal(get('scene').textContent, '罗弗敦群岛')
  next = { ...running, round: 7, image: null, page: null }
  await poll()
  assert.equal(get('frame').getAttribute('src'), null)
  next = { ...running, round: 7 }
  await poll()
  next = { ...next, image: null, page: null }
  await poll()
  assert.equal(get('frame').src, running.image)
  await poll()
  assert.equal(get('frame').getAttribute('src'), null)
  next = { ...running, session: 'b'.repeat(24) }
  await poll()
  assert.equal(get('frame').getAttribute('src'), null)
  assert.equal(get('request').disabled, true)
})

test('album publishes on page changes, coalesces clicks and never reuses a permit', async (t) => {
  const source = readFileSync('scripts/tabnip-demo/emit.js', 'utf8')
  let release,
    tick,
    encodes = 0
  const paths = [],
    frames = []
  const dom = new JSDOM(`<script data-token="fixture" data-interval="1200">${source}</script>`, {
    runScripts: 'dangerously',
    beforeParse(w) {
      w.setTimeout = (fn, ms) => {
        assert.equal(ms, 1200)
        tick = fn
        return 1
      }
      w.fetch = async (url, opts) => {
        paths.push(url)
        if (url === '/permit')
          return new Promise((resolve) => {
            release = resolve
          })
        frames.push(JSON.parse(opts.body))
        return { status: 200 }
      }
    },
  })
  t.after(() => dom.window.close())
  const canvas = {
    toDataURL() {
      encodes++
      return 'jpeg'
    },
  }
  const show = (page) => dom.window.demoFrame(canvas, page)
  const settle = () => new Promise((resolve) => setImmediate(resolve))
  const permit = async (round) => {
    release({ ok: true, json: async () => ({ round }) })
    await settle()
  }
  show(0)
  await settle()
  show(1)
  show(2)
  assert.deepEqual(paths, ['/permit'])
  await permit(2)
  assert.equal(encodes, 0)
  assert.deepEqual(paths, ['/permit', '/permit'])
  await permit(2)
  assert.deepEqual(frames, [{ page: 2, round: 2, image: 'jpeg' }])
  show(0)
  assert.equal(paths.at(-1), '/permit')
  await permit(null)
  assert.equal(encodes, 1)
  tick()
  release({ status: 410 })
  await settle()
  const count = paths.length
  show(1)
  assert.equal(paths.length, count)
})

test('MCP UI waits for the host binding before asking for frames and sends the displayed round', async (t) => {
  const sent = []
  const dom = new JSDOM(card('mcp'), {
    runScripts: 'dangerously',
    beforeParse(w) {
      w.postMessage = (m) => sent.push(structuredClone(m))
    },
  })
  t.after(() => dom.window.close())
  const w = dom.window
  const notify = async (payload) => {
    w.dispatchEvent(new w.MessageEvent('message', { source: w, data: { jsonrpc: '2.0', ...payload } }))
    await new Promise((resolve) => setImmediate(resolve))
  }
  assert.equal(sent[0].method, 'ui/initialize')
  await notify({ id: sent[0].id, result: { protocolVersion: '2026-01-26' } })
  assert.deepEqual(
    sent.map((m) => m.method),
    ['ui/initialize', 'ui/notifications/initialized'],
  )
  assert.equal(Object.hasOwn(sent[1], 'id'), false)
  const first = { session: 'c'.repeat(24), round: 2 }
  await notify({ method: 'ui/notifications/tool-result', params: { _meta: { state: first } } })
  assert.deepEqual(sent[2].params, { name: 'tabnip_demo_state', arguments: first })
  const live = {
    ...first,
    round: 6,
    phase: 'running',
    seq: 15,
    page: 1,
    image: 'data:image/jpeg;base64,/9j/AA==',
    intervalMs: 5000,
  }
  await notify({ id: sent[2].id, result: { _meta: { state: live } } })
  assert.equal(w.document.getElementById('scene').textContent, '托斯卡纳')
  w.document.getElementById('request').click()
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(sent[3].params, {
    name: 'tabnip_demo_request',
    arguments: { session: first.session, round: 6 },
  })
  await notify({ id: sent[3].id, result: { _meta: { state: { ...live, phase: 'manual', round: 7 } } } })
  assert.equal(w.document.getElementById('frame').getAttribute('src'), null)
})

test('inline MCP card reports the initial height and resizes without extra requests', async (t) => {
  const sent = []
  let resized,
    height = 342
  const dom = new JSDOM(card('mcp'), {
    runScripts: 'dangerously',
    beforeParse(w) {
      w.postMessage = (message) => sent.push(structuredClone(message))
      w.HTMLElement.prototype.getBoundingClientRect = () => ({ height })
      w.ResizeObserver = class {
        constructor(cb) {
          resized = cb
        }
        observe(node) {
          assert.equal(node, w.document.body)
        }
      }
    },
  })
  t.after(() => dom.window.close())
  const w = dom.window
  w.dispatchEvent(
    new w.MessageEvent('message', {
      source: w,
      data: { jsonrpc: '2.0', id: sent[0].id, result: { protocolVersion: '2026-01-26' } },
    }),
  )
  await new Promise((resolve) => setImmediate(resolve))
  resized()
  height = 391.2
  resized()
  assert.deepEqual(sent.slice(1), [
    { jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} },
    { jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { height: 342 } },
    { jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { height: 392 } },
  ])
})

test('MCP card answers ping separately and can retry a failed initialization', async (t) => {
  const sent = []
  const dom = new JSDOM(card('mcp'), {
    runScripts: 'dangerously',
    beforeParse(w) {
      w.postMessage = (message) => sent.push(structuredClone(message))
    },
  })
  t.after(() => dom.window.close())
  const w = dom.window
  const notify = async (payload) => {
    w.dispatchEvent(new w.MessageEvent('message', { source: w, data: { jsonrpc: '2.0', ...payload } }))
    await new Promise((resolve) => setImmediate(resolve))
  }
  const id = sent[0].id
  await notify({ method: 'ping', id })
  assert.deepEqual(sent[1], { jsonrpc: '2.0', id, result: {} })
  await notify({ id, error: { code: -32603, message: 'Unavailable' } })
  const retry = w.document.getElementById('retry')
  assert.equal(retry.hidden, false)
  retry.click()
  assert.equal(sent[2].method, 'ui/initialize')
  assert.notEqual(sent[2].id, id)
  await notify({ id: sent[2].id, result: { protocolVersion: '2026-01-26' } })
  await notify({
    method: 'ui/notifications/tool-result',
    params: { _meta: { state: { session: 'd'.repeat(24), round: 2 } } },
  })
  assert.equal(sent[4].params.name, 'tabnip_demo_state')
})
