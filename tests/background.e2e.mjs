// Opt-in macOS integration, synthetic content only. Measure active selection
// from Chrome itself. A headless renderer may report visible on multiple tabs.
import assert from 'node:assert/strict'
import { cp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { environment, timed } from './native.mjs'
import { disposableSession } from './disposable-session.mjs'
import { popup } from './popup.mjs'
import { muteNotifications } from './settings.mjs'

assert.equal(process.env.TABNIP_ISOLATED_TEST, '1')
assert.equal(process.platform, 'darwin')
const e = await environment()
const fixture = (name) => `<!doctype html><meta charset="utf-8"><title>Fixture ${name}</title>
<h1>Document ${name}</h1><form>
<input aria-label="Title">
<select aria-label="Priority"><option>Low</option><option>High</option></select>
<button type="button">Save</button><div role="status"></div></form>
<button type="button" id="glyph" aria-label="Create a board" aria-haspopup="menu"><span><svg width="18" height="18"><circle cx="9" cy="9" r="6"/></svg></span></button>
<button type="button" id="trusted">Options</button><button type="button" id="drift">Moving menu</button>
<p id="events"></p>
<script>
  const events = document.getElementById('events')
  for (const id of ['glyph','trusted','drift']) {
    document.getElementById(id).onclick = e => events.textContent += id+' '+e.isTrusted+' '
  }
  document.getElementById('drift').onmousemove = e => {
    if(e.isTrusted) e.currentTarget.style.transform='translateY(65px)'
  }
  let clicks = 0
  document.querySelector('button').onclick = () => {
    const value = document.querySelector('input').value
    const level = document.querySelector('select').value
    const count = ++clicks
    setTimeout(() => {
      document.querySelector('[role=status]').textContent = 'Recorded ${name} ' + count + ' ' + value + ' ' + level
    }, 120)
  }
</script>`
const samples = []
let ctx
try {
  const ext = join(e.dir, 'extension')
  await cp(resolve('dist/extension'), ext, { recursive: true })
  ctx = await e.browser(ext)
  const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker', { timeout: 8000 }))
  await muteNotifications(worker)
  const id = new URL(worker.url()).host
  assert.equal((await e.cli(['install', id, '--link'])).linked, true)
  const exe = join(e.dir, '.local/bin/tabnip')
  const cli = (args, data = '') => e.cli(args, data, exe)
  const base = 'https://parallel.test/'
  const { unchanged, firstRead } = await disposableSession(ctx, worker, base)
  const ui = await popup(ctx, worker, e.dir)
  await ui.open()
  await ui.until('!!document.getElementById("connect")')
  await ui.click('connect')
  await ui.until('!!document.getElementById("confirmPair")')
  await ui.click('confirmPair')
  await ui.until('document.body.dataset.phase==="idle"')
  assert.equal((await cli(['doctor'])).automatic, true)
  const tabs = {}
  await ctx.route(base + '**', (route) => {
    const name = route.request().url().slice(base.length)
    return /^[ABC]$/.test(name)
      ? route.fulfill({ contentType: 'text/html', body: fixture(name) })
      : route.abort()
  })
  const action = async (name, op, ...args) => {
    await ui.open(undefined, true)
    if (op === 'take') {
      await ui.until(
        `!!document.querySelector('.tile[data-task="${tabs[name].task}"] [data-op="more"]:enabled')`,
      )
      await ui.click('more', tabs[name].task)
    }
    await ui.until(
      `!!document.querySelector('.tile[data-task="${tabs[name].task}"] [data-op="${op}"]:enabled')`,
    )
    await ui.click(op, tabs[name].task, ...args)
  }
  const active = () =>
    worker.evaluate(
      async (win) => (await chrome.tabs.query({ windowId: win, active: true }))[0].id,
      tabs.A.win,
    )
  const reset = () => worker.evaluate(() => globalThis.taskActivations.splice(0))
  const run = (name, cmd, args = [], value) => cli([cmd, tabs[name].task, ...args], value)
  for (const name of ['A', 'B', 'C']) {
    const r = await cli(['start', base + name, 'Independent ' + name, '--interact'])
    assert.equal(r.state, 'running', JSON.stringify(r))
    const first = await firstRead(base + name, () => cli(['read', r.task]))
    assert.ok(first.page?.text.includes('Document ' + name), JSON.stringify(first))
    const tab = await worker.evaluate(
      async (url) => (await chrome.tabs.query({})).find((t) => t.url === url),
      base + name,
    )
    tabs[name] = { task: r.task, tab: tab.id, win: tab.windowId, group: tab.groupId }
  }
  assert.equal(new Set(Object.values(tabs).map((t) => t.win)).size, 1)
  assert.equal(new Set(Object.values(tabs).map((t) => t.group)).size, 3)
  await worker.evaluate((win) => {
    globalThis.taskActivations = []
    chrome.tabs.onActivated.addListener(({ windowId, tabId }) => {
      if (windowId === win) globalThis.taskActivations.push(tabId)
    })
  }, tabs.A.win)
  const initial = await active()
  const safeRef = async (name) => {
    const r = await run(name, 'refs', ['Title'])
    assert.ok(r.ok && r.controls.length === 1 && r.controls[0].label === 'Title', JSON.stringify(r))
    return r.controls[0].ref
  }
  const ids = await Promise.all(['A', 'B', 'C'].map(safeRef))
  assert.equal(new Set(ids).size, 3)
  const wrong = await run('B', 'field', [ids[0]])
  assert.equal(wrong.code, 'stale')
  const metrics = async (name, phase, n) => {
    const value = name + '-' + n
    const call = async (cmd, args, data) => {
      const r = await timed(() => run(name, cmd, args, data))
      samples.push({ phase, cmd, name, ms: Math.round(r.ms), ok: r.value.ok })
      assert.ok(r.value.ok, JSON.stringify([name, cmd, r.value]))
      return r.value
    }
    const read = await call('read')
    assert.ok(read.page.text.includes('Document ' + name))
    const shot = await call('snapshot', ['both'])
    assert.ok(shot.text.includes('Document ' + name))
    assert.equal((await call('find', ['Document'])).text, 'Document ' + name)
    const ref = (await call('refs', ['Title'])).controls[0].ref
    assert.equal((await call('fill', [ref, 'title' + n], value)).outcome, 'committed')
    const fresh = (await call('refs', ['Title'])).controls[0].ref
    assert.equal((await call('field', [fresh])).field.value, value)
    const notice = 'Recorded ' + name + ' ' + n + ' ' + value + ' High'
    const saved = await call(
      'batch',
      ['save' + n],
      JSON.stringify([
        ['select', 'Priority', 'High'],
        ['click', 'Save'],
        ['expect', { saved: notice, fields: [{ control: 'Title', value }] }, 5],
      ]),
    )
    assert.equal(saved.outcome, 'saved', JSON.stringify(saved))
    assert.equal((await call('find', [notice])).text, notice)
  }
  await Promise.all(['A', 'B', 'C'].map((name) => metrics(name, 'minimized', 1)))
  for (const name of ['B', 'C', 'A', 'B'])
    assert.ok((await run(name, 'read')).page.text.includes('Document ' + name))
  const switches = await reset()
  console.log(
    'Minimized task selection changes:',
    switches.length,
    'same tab:',
    initial === (await active()),
  )
  assert.deepEqual(switches, [])
  assert.equal(await active(), initial)
  const gesture = async (name, label, id, forced = true) => {
    const fresh = await run(name, 'refs', [label])
    assert.equal(fresh.controls.length, 1, JSON.stringify(fresh))
    return run(name, 'click', [fresh.controls[0].ref, id, ...(forced ? ['--cdp'] : [])])
  }
  const eventLog = async (name) =>
    ctx
      .pages()
      .find((p) => p.url() === base + name)
      .locator('#events')
      .textContent()
  assert.equal(initial, tabs.C.tab)
  const icon = await gesture('B', 'Create a board', 'icon', false)
  assert.equal(icon.inputMode, 'dom', JSON.stringify(icon))
  assert.equal(await eventLog('B'), 'glyph false ')
  assert.deepEqual(await reset(), [])
  const pointer = await gesture('B', 'Options', 'options')
  assert.equal(pointer.code, 'dispatched', JSON.stringify(pointer))
  assert.equal(await eventLog('B'), 'glyph false trusted true ')
  assert.equal(await active(), initial)
  assert.deepEqual(await reset(), [tabs.B.tab, initial])
  const shifted = await gesture('B', 'Moving menu', 'moving')
  assert.equal(shifted.code, 'unknown', JSON.stringify(shifted))
  assert.equal(shifted.pointerPhase, 'move')
  assert.equal((await gesture('B', 'Moving menu', 'moving')).code, 'duplicate')
  assert.equal(await eventLog('B'), 'glyph false trusted true ')
  assert.equal(await active(), initial)
  assert.deepEqual(await reset(), [tabs.B.tab, initial])
  console.log(
    'Named action used DOM. Explicit pointer restored selection. Changed geometry stopped after move, zero presses and zero replay.',
  )
  await action('A', 'watch')
  for (let i = 0; i < 60 && (await active()) !== tabs.A.tab; i++) await delay(30)
  assert.equal(await active(), tabs.A.tab)
  await reset()
  await Promise.all(
    ['A', 'B', 'C'].map((name) => metrics(name, name === 'A' ? 'selected' : 'background', 2)),
  )
  assert.deepEqual(await reset(), [])
  assert.equal(await active(), tabs.A.tab)
  const watched = await gesture('B', 'Options', 'whilewatching')
  assert.equal(watched.code, 'blocked', JSON.stringify(watched))
  assert.deepEqual(watched.issues, ['preview_in_use'])
  assert.deepEqual(await reset(), [])
  await action('A', 'take')
  for (let i = 0; i < 60 && (await run('A', 'status')).state !== 'human'; i++) await delay(30)
  assert.equal((await run('A', 'status')).state, 'human')
  await reset()
  await Promise.all(['B', 'C'].map((name) => metrics(name, 'during-handoff', 3)))
  assert.deepEqual(await reset(), [])
  assert.equal(await active(), tabs.A.tab)
  const owned = await gesture('B', 'Options', 'whileowned')
  assert.equal(owned.code, 'blocked', JSON.stringify(owned))
  assert.deepEqual(owned.issues, ['handoff_in_use'])
  assert.deepEqual(await reset(), [])
  assert.equal(await eventLog('B'), 'glyph false trusted true ')
  assert.equal((await run('C', 'finish')).kept, false)
  assert.equal((await run('B', 'field', [await safeRef('B')])).field.value, 'B-3')
  assert.equal((await run('A', 'status')).state, 'human')
  await action('A', 'give')
  for (let i = 0; i < 60 && (await run('A', 'status')).state !== 'running'; i++) await delay(30)
  assert.equal((await run('A', 'status')).state, 'running')
  assert.equal((await run('A', 'field', [await safeRef('A')])).field.value, 'A-2')
  assert.equal((await run('B', 'finish')).kept, false)
  assert.ok((await run('A', 'read')).page.text.includes('Recorded A 2'))
  assert.equal((await run('A', 'finish')).kept, false)
  assert.equal((await cli(['doctor'])).taskCount, 0)
  await unchanged()
  console.log(
    'Chrome',
    ctx.browser().version(),
    'three tab groups, independent fields, selections, saves, refs and handoff passed',
  )
  for (const [label, group] of Object.entries(Object.groupBy(samples, (s) => s.phase))) {
    const times = group.map((s) => s.ms).sort((a, b) => a - b)
    console.log(label, {
      calls: times.length,
      failures: group.filter((s) => !s.ok).length,
      median: times[Math.floor(times.length / 2)],
      p95: times[Math.ceil(times.length * 0.95) - 1],
      max: times.at(-1),
    })
  }
} finally {
  await ctx?.close()
  await e.close()
}
