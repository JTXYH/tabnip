// Opt-in macOS test. Only the test browser's temporary profile, local synthetic
// tasks and a fixture MCP host participate. Never read or write the system clipboard.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { cp, readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { cardServer, environment, hex } from './native.mjs'
import { muteNotifications, usePerTaskApproval } from './settings.mjs'
import { popup } from './popup.mjs'
import { windowLifecycle } from './window-lifecycle.mjs'

assert.equal(process.env.TABNIP_ISOLATED_TEST, '1')
assert.equal(process.platform, 'darwin')
const zh = process.env.TABNIP_LANGUAGE === 'zh'
const out = 'dist/test-results'
await mkdir(out, { recursive: true })
const runtime = cardServer()
const e = await environment()
delete e.env.CODEX_THREAD_ID
delete e.env.TABNIP_CARD_CHAT
if (process.env.TABNIP_LANGUAGE === 'zh') e.env.TABNIP_LANG = 'zh'
let ctx, task
const children = []
function run() {
  const proc = spawn(process.execPath, [runtime], {
    env: { ...e.env, TMPDIR: e.dir, TABNIP_CARD_INTERVAL_MS: '500' },
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  children.push(proc)
  return proc
}
async function untilTrue(fn, message) {
  for (let i = 0; i < 100; i++) {
    if (await fn()) return
    await delay(90)
  }
  throw Error(message)
}
const taskHTML = `<!doctype html><meta charset="utf-8"><title>Local fixture title</title>
<h1>Local fixture heading</h1><button type="button" onclick="setTimeout(()=>this.textContent='Updated label',3200)">Next</button>`
const server = createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html;charset=utf-8')
  if (req.url === '/host') return res.end('<!doctype html><title>Card host</title><body></body>')
  res.end(taskHTML)
})
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = 'http://127.0.0.1:' + server.address().port + '/sample'
  const ext = join(e.dir, 'extension')
  const manifest = JSON.parse(await readFile('dist/extension/manifest.json'))
  assert.deepEqual(manifest.host_permissions, ['https://*/*', 'http://*/*'])
  await cp('dist/extension', ext, { recursive: true })
  ctx = await e.browser(ext, {
    locale: zh ? 'zh-CN' : 'en-US',
    colorScheme: zh ? 'light' : 'dark',
    loopback: true,
    scale: 2,
  })
  ctx.setDefaultTimeout(8500)
  const client = ctx.pages()[0]
  const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'))
  const id = new URL(worker.url()).host
  await muteNotifications(worker)
  assert.equal((await e.cli(['install', id])).linked, false)
  const ui = await popup(ctx, worker, e.dir)
  await ui.open()
  await ui.until('!!document.getElementById("connect")')
  await ui.click('connect')
  await ui.until('!!document.getElementById("confirmPair")')
  assert.equal(await ui.read('!document.querySelector(".pin,input[type=password],#copyCode")'), true)
  assert.equal((await e.cli(['doctor'])).code, 'unpaired')
  await ui.click('cancelPair')
  await ui.until('!!document.getElementById("connect")')
  await ui.click('connect')
  await ui.until('!!document.getElementById("confirmPair")')
  await ui.click('confirmPair')
  await ui.until('document.body.dataset.phase==="idle"')
  console.log('Isolated Chrome', ctx.browser().version(), 'paired')
  assert.equal((await e.cli(['doctor'])).automatic, true)
  if (zh) {
    // Keep the approval-to-running transition covered for profiles that opt out.
    const [settings] = await Promise.all([ctx.waitForEvent('page'), ui.click('prefs')])
    await usePerTaskApproval(settings)
    await settings.close()
    await ui.open(undefined, true)
  }
  const windowFor = (target) =>
    worker.evaluate(
      async (url) => (await chrome.tabs.query({})).find((t) => t.url === url)?.windowId,
      target,
    )
  let ordinary
  if (!zh) {
    const url = new URL('/ordinary', address).href
    const started = await e.cli(['start', url, 'Ordinary task'])
    assert.equal(started.state, 'running')
    await untilTrue(
      async () => (await e.cli(['status', started.task])).state === 'running',
      'Ordinary task not ready',
    )
    await untilTrue(() => windowFor(url), 'Ordinary window missing')
    ordinary = { task: started.task, win: await windowFor(url) }
  }
  // Observe actual Chrome focus changes. Never compensate for a stolen focus
  // by raising the host after takeover.
  await worker.evaluate(() => {
    globalThis.focusHistory = []
    chrome.windows.onFocusChanged.addListener((id) => globalThis.focusHistory.push(id))
  })
  const chat = hex(16)
  e.env.TABNIP_CARD_CHAT = chat
  const created = await e.cli([
    'start',
    address,
    'Private task summary',
    '--agent',
    'Codex',
    '--name',
    'Private label',
    '--interact',
  ])
  assert.equal(created.state, zh ? 'approval' : 'running')
  task = created.task
  assert.equal(created.progressCard.name, 'tabnip_card_show')
  assert.equal(created.progressCard.arguments.task, task)
  assert.equal(created.progressCard.arguments.profile, (await e.cli(['doctor'])).profile)
  const { group } = created.progressCard.arguments
  assert.match(group, /^[a-f0-9]{32}$/)
  assert.notEqual(group, chat)
  assert.equal(created.progressCard.index, 1)
  const mcp = run()
  const pending = new Map()
  let sequence = 0
  createInterface({ input: mcp.stdout }).on('line', (line) => {
    const msg = JSON.parse(line)
    pending.get(msg.id)?.(msg.result)
    pending.delete(msg.id)
  })
  function call(method, params) {
    return new Promise((resolve) => {
      const id = ++sequence
      pending.set(id, resolve)
      mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    })
  }
  await call('initialize', {})
  const { resources } = await call('resources/list', {})
  const { contents } = await call('resources/read', { uri: resources[0].uri })
  assert.deepEqual(contents[0]._meta['openai/ui'], {
    availableDisplayModes: ['inline'],
    preferredDisplayMode: 'inline',
  })
  const result = await call('tools/call', {
    name: 'tabnip_card_show',
    arguments: created.progressCard.arguments,
  })
  const initial = result._meta.state
  assert.equal(initial.phase, 'group')
  assert.equal(initial.tasks.length, 1)
  assert.equal(initial.tasks[0].phase, created.state)
  // Give the fixture host its own local secure context, separate from the task.
  await client.goto('http://127.0.0.1:' + server.address().port + '/host')
  await client.exposeFunction('fixtureCall', async (method, p) => {
    assert.ok(['tabnip_card_state', 'tabnip_card_request'].includes(p.name))
    const reply = await call(method, p)
    assert.equal(reply._meta.state.session, initial.session)
    assert.ok(!JSON.stringify(reply).includes(group))
    assert.doesNotMatch(
      JSON.stringify(reply),
      /fixture title|fixture heading|Private|Next|Updated label|127\.0\.0\.1|image|frame|handoff/,
    )
    return reply
  })
  await client.evaluate(
    ({ html, result }) => {
      document.body.replaceChildren()
      const frame = document.createElement('iframe')
      frame.style = 'width:420px;height:620px;border:0;color-scheme:light dark'
      window.addEventListener('message', async (e) => {
        if (e.source !== frame.contentWindow) return
        const { method, params, id } = e.data
        const reply = (message) => frame.contentWindow.postMessage({ jsonrpc: '2.0', ...message }, '*')
        if (method === 'ui/initialize') {
          if (JSON.stringify(params.appCapabilities.availableDisplayModes) !== '["inline"]')
            throw Error('Unexpected placement')
          reply({ id, result: { hostContext: { displayMode: 'inline' } } })
        }
        if (method === 'ui/notifications/initialized')
          reply({ method: 'ui/notifications/tool-result', params: result })
        if (method === 'ui/notifications/size-changed') {
          if (!Number.isSafeInteger(params.height) || params.height < 1 || params.height > 600)
            throw Error('Invalid inline height')
          frame.style.height = params.height + 'px'
        }
        if (method === 'ui/request-display-mode') throw Error('Unexpected display mode request')
        if (method === 'tools/call') reply({ id, result: await window.fixtureCall(method, params) })
      })
      frame.srcdoc = html
      document.body.append(frame)
    },
    { html: contents[0].text, result },
  )
  const card = client.frameLocator('iframe')
  const element = (id) => card.locator('#' + id)
  const mascot = element('mark')
  await mascot.locator('.tn-cat').waitFor()
  if (zh) {
    await element('step').filter({ hasText: '等待在 Chrome 中批准' }).waitFor()
    assert.ok(await element('take').isHidden())
    assert.ok(await element('preview').isHidden())
    await ui.until('!!document.querySelector("[data-op=approve]:not(:disabled)")')
    await ui.click('approve', task)
  }
  const status = async () => (await e.cli(['status', task])).state
  await untilTrue(async () => (await status()) === 'running', 'Task not ready')
  await untilTrue(() => ctx.pages().some((p) => p.url() === address), 'Page not ready')
  await untilTrue(
    async () => (await mascot.getAttribute('data-motion')) !== 'confirm',
    'Card did not follow approval',
  )
  console.log('One inline card followed the same task from', created.state)
  const anchor = await mascot.boundingBox()
  assert.ok(anchor)
  assert.equal(await card.locator('#scene').count(), 0)
  assert.ok(await card.locator('body').isVisible())
  const win = await windowFor(address)
  assert.ok(win)
  if (ordinary) assert.equal(win, ordinary.win)
  const snap = async (name) => {
    await client.mouse.move(0, 0)
    const main = card.locator('main')
    const position = await mascot.boundingBox()
    if (name !== 'ended' && name !== 'collapsed') {
      assert.equal(position.x, anchor.x, 'Mascot drifted during ' + name)
      assert.equal(position.width, anchor.width)
    }
    await untilTrue(
      () => main.evaluate((el) => Math.ceil(el.getBoundingClientRect().height) === window.innerHeight),
      'Host did not resize for ' + name,
    )
    assert.ok(
      await main.evaluate((el) => {
        const mark = el.querySelector('#mark').getBoundingClientRect()
        const box = el.getBoundingClientRect()
        const text = el.querySelector('section').getBoundingClientRect()
        const action = el.querySelector('.heading > button:not([hidden])')?.getBoundingClientRect()
        const title = el.querySelector('#step').getBoundingClientRect()
        return (
          box.width === window.innerWidth &&
          box.height <= window.innerHeight &&
          getComputedStyle(el).borderRadius === '0px' &&
          mark.left >= box.left &&
          mark.right < text.left &&
          mark.bottom <= box.bottom &&
          text.right <= box.right &&
          (!action ||
            (action.left > title.right &&
              action.right <= box.right &&
              Math.abs(action.top + action.height / 2 - text.top - text.height / 2) < 1))
        )
      }),
    )
    await main.screenshot({
      path: join(out, (zh ? 'zh' : 'en') + '-card-' + name + '.png'),
      animations: 'disabled',
      omitBackground: true,
    })
    assert.ok(await main.evaluate((el) => el.scrollWidth <= el.clientWidth))
  }
  const state = (windowId = win) =>
    worker.evaluate(async (id) => {
      const w = await chrome.windows.get(id)
      return { state: w.state, focused: w.focused, raised: globalThis.focusHistory.includes(id) }
    }, windowId)
  const activeUrl = (id) =>
    worker.evaluate(
      async (windowId) => (await chrome.tabs.query({ windowId, active: true }))[0]?.url,
      id,
    )
  await element('count')
    .filter({ hasText: zh ? '步' : 'step' })
    .waitFor()
  assert.equal(await card.locator('input,img,canvas,textarea,iframe').count(), 0)
  assert.ok(await element('take').isHidden())
  const preview = element('preview')
  await preview.waitFor()
  const checkWidth = async (button) => {
    for (const width of [280, 320, 375, 500, 960, 420]) {
      await client.locator('iframe').evaluate((el, w) => (el.style.width = w + 'px'), width)
      const fits = await button.evaluate((el, w) => {
        const card = el.closest('main')
        const box = card.getBoundingClientRect()
        const title = document.getElementById('step').getBoundingClientRect()
        const icon = document.getElementById('mark').getBoundingClientRect()
        const action = el.getBoundingClientRect()
        return (
          box.width === w &&
          box.height <= 130 &&
          card.scrollWidth === card.clientWidth &&
          action.width > 0 &&
          action.left > title.right &&
          action.right <= box.right &&
          icon.right < title.left
        )
      }, width)
      assert.ok(fits, 'Card layout at ' + width + 'px')
    }
  }
  await checkWidth(preview)
  await preview.evaluate((btn) => btn.click())
  for (let i = 0; i < 4; i++) assert.ok((await e.cli(['read', task])).ok)
  await element('details').waitFor()
  assert.ok(await element('recent').isHidden())
  const batch = e.cli(
    ['batch', task, 'progress'],
    JSON.stringify([['click', 'Next'], ['expect', 'Updated label', 10], ['read']]),
  )
  await card.locator('#track[aria-valuenow="2"]').waitFor()
  assert.equal(await element('track').getAttribute('aria-valuenow'), '2')
  assert.equal(await element('track').getAttribute('aria-valuemax'), '3')
  assert.equal(await mascot.getAttribute('data-motion'), 'loading')
  assert.ok(await preview.isVisible())
  await snap('progress')
  assert.ok((await batch).ok)
  await element('track').waitFor({ state: 'hidden' })
  await element('details').click()
  await element('recent').waitFor()
  await untilTrue(
    async () => (await element('log').locator('li').count()) === 5,
    'Missing action groups',
  )
  assert.ok(await element('count').isVisible())
  await snap('activity')
  await element('details').click()
  await element('step').hover()
  await client.mouse.wheel(0, 360)
  assert.equal(await status(), 'running')
  assert.deepEqual(await state(), { state: 'minimized', focused: false, raised: false })
  console.log('Real batch progress, no page content, no control on scroll or foreground change')
  for (const reason of ['login', 'confirm']) {
    const waiting = e.cli(['handoff', task, reason, '22'])
    await element('take').waitFor()
    assert.ok(await preview.isHidden())
    assert.equal(await status(), 'manual')
    assert.equal((await state()).state, 'minimized')
    assert.equal(await mascot.getAttribute('data-motion'), reason)
    await mascot.locator('.tn-hello').waitFor()
    await checkWidth(element('take'))
    await snap(reason)
    await element('take').evaluate((btn) => btn.click())
    assert.equal(await status(), 'manual')
    await element('take').click()
    await untilTrue(async () => (await status()) === 'human', 'Task not transferred')
    await untilTrue(async () => {
      const w = await state()
      return w.state === 'normal' && w.focused && w.raised
    }, 'Chrome did not raise the requested task')
    assert.equal(await activeUrl(win), address)
    await element('take').waitFor({ state: 'hidden' })
    await mascot.locator('.tn-snooze').waitFor()
    assert.ok(await preview.isHidden())
    assert.equal(await element('step').textContent(), zh ? '由你操作' : 'You’re in control')
    assert.match(await element('count').textContent(), /Chrome/)
    await snap('human')
    await ui.open(win, true)
    await ui.until('!!document.querySelector("[data-op=give]:not(:disabled)")')
    assert.ok(await ui.read('!document.querySelector("#share-card,#stop-share")'))
    await ui.click('give', task)
    assert.equal((await waiting).state, 'running')
    assert.equal(await status(), 'running')
    await untilTrue(async () => (await state()).state === 'minimized', 'Window not minimized on return')
    await mascot.locator('.tn-snooze').waitFor({ state: 'hidden' })
    assert.ok(await element('take').isHidden())
    console.log('Card accepted one ' + reason + ' handoff, Chrome returned control')
  }
  await preview.waitFor()
  const before = await e.cli(['status', task])
  await snap('preview')
  await preview.click()
  await untilTrue(async () => (await state()).focused, 'Preview did not show the task window')
  assert.equal(await activeUrl(win), address)
  assert.equal(await status(), 'running')
  assert.equal((await e.cli(['status', task])).round, before.round)
  const check = await e.cli(['find', task, 'Updated label'])
  assert.ok(check.ok && check.text.includes('Updated label'))
  console.log('Preview raised the task in Chrome without interrupting the next read')
  await element('details').click()
  await element('recent').waitFor()
  assert.ok((await e.cli(['finish', task])).ok)
  await element('step')
    .filter({ hasText: zh ? '任务已结束' : 'Task ended' })
    .waitFor()
  assert.equal(await mascot.getAttribute('data-motion'), 'done')
  assert.ok(await preview.isHidden())
  assert.ok(await element('recent').isHidden())
  await snap('ended')
  await element('details').click()
  assert.ok(await element('recent').isVisible())
  if (ordinary) {
    assert.equal((await e.cli(['status', ordinary.task])).state, 'running')
    assert.ok((await e.cli(['finish', ordinary.task])).ok)
  }
  assert.equal((await e.cli(['doctor'])).prepared, false)
  assert.ok(!client.isClosed())
  console.log('Card ended and only the last finish closed the managed window')

  // Let the first task end before starting any more. Keep the host and iframe
  // mounted. Every subsequent update must arrive through the original binding.
  const launch = async (path, scope) => {
    e.env.TABNIP_CARD_CHAT = scope
    const url = new URL(path, address).href
    const { task: id, state, progressCard } = await e.cli(['start', url, 'Private sample'])
    assert.equal(state, zh ? 'approval' : 'running')
    if (zh) {
      await ui.open(await windowFor(client.url()), true)
      await ui.until(
        `!!document.querySelector('.tile[data-task="${id}"] [data-op=approve]:not(:disabled)')`,
      )
      await ui.click('approve', id)
    }
    const status = async () => (await e.cli(['status', id])).state
    await untilTrue(async () => (await status()) === 'running', path + ' did not start')
    await untilTrue(() => windowFor(url), path + ' tab missing')
    return { id, url, status, progressCard }
  }
  const foreign = await launch('/different-chat', hex(16))
  assert.notEqual(foreign.progressCard.arguments.group, group)
  assert.equal(foreign.progressCard.index, 1)
  const second = await launch('/second', chat)
  const toggle = element('toggle')
  await toggle.filter({ hasText: zh ? '2 个任务' : '2 tasks' }).waitFor()
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
  assert.ok(await element('tasks').isVisible())
  const third = await launch('/third', chat)
  for (const [index, { progressCard }] of [
    [2, second],
    [3, third],
  ]) {
    assert.equal(progressCard.arguments.group, group)
    assert.equal(progressCard.index, index)
    assert.equal(progressCard.reuse, true)
  }
  await untilTrue(
    () =>
      ctx
        .pages()
        .find((p) => p.url() === third.url)
        ?.locator('h1')
        .isVisible(),
    'Third page not ready',
  )
  assert.ok((await e.cli(['find', third.id, 'Local fixture heading'])).ok)
  const rows = element('tasks').locator('li')
  const row = (n) => element('tasks').locator('[data-index="' + n + '"]')
  await toggle.filter({ hasText: zh ? '3 个任务' : '3 tasks' }).waitFor()
  const waiting = e.cli(['handoff', second.id, 'confirm', '22'])
  await element('count').locator('[data-kind="take"]').waitFor()
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
  const accept = row(2).locator('.take')
  await accept.waitFor()
  assert.equal(await rows.count(), 3)
  assert.equal(await row(1).getAttribute('data-kind'), 'ended')
  assert.equal(await row(2).getAttribute('data-kind'), 'take')
  assert.equal(await row(3).getAttribute('data-kind'), 'running')
  await row(3)
    .locator('.status')
    .filter({ hasText: zh ? '步' : 'step' })
    .waitFor()
  const watch = row(3).locator('.preview')
  await watch.waitFor()
  assert.equal(await element('tasks').locator('button:visible').count(), 2)
  await untilTrue(
    () => card.locator('main').evaluate((el) => el.offsetHeight <= window.innerHeight),
    'Expanded card clipped by host',
  )
  for (const width of [280, 320, 540, 720, 420]) {
    await client.locator('iframe').evaluate((el, w) => (el.style.width = w + 'px'), width)
    assert.ok(
      await element('tasks').evaluate((list) => {
        const area = list.getBoundingClientRect()
        return (
          list.scrollWidth <= list.clientWidth &&
          [...list.querySelectorAll('button:not([hidden])')].every((button) => {
            const box = button.getBoundingClientRect()
            const label = button.closest('li').querySelector('.detail').getBoundingClientRect()
            return label.right < box.left && box.right <= area.right && box.height >= 28
          })
        )
      }),
      'Group layout at ' + width + 'px',
    )
  }
  await snap('group')
  await toggle.click()
  assert.ok(await element('tasks').isHidden())
  await toggle.click()
  await accept.waitFor()
  const groupWindow = await windowFor(second.url)
  // Start on a different tab. An ignored click must not pass just because
  // the third task was the last one the assistant read in the background.
  await worker.evaluate(
    async ({ windowId, url }) => {
      const tab = (await chrome.tabs.query({ windowId })).find((t) => t.url === url)
      await chrome.tabs.update(tab.id, { active: true })
    },
    { windowId: groupWindow, url: second.url },
  )
  assert.equal(await activeUrl(groupWindow), second.url)
  await watch.click()
  await untilTrue(
    async () => (await state(groupWindow)).focused && (await activeUrl(groupWindow)) === third.url,
    'Wrong preview tab',
  )
  assert.equal(await second.status(), 'manual')
  assert.equal(await third.status(), 'running')
  await accept.click()
  await untilTrue(async () => (await second.status()) === 'human', 'Second task not transferred')
  await element('tasks').locator('[data-index="2"][data-kind="human"]').waitFor()
  assert.match(await row(2).locator('.status').textContent(), /Chrome/)
  assert.equal(await third.status(), 'running')
  assert.equal(await foreign.status(), 'running')
  assert.equal(await activeUrl(groupWindow), second.url)
  await ui.open(groupWindow, true)
  await ui.until('!!document.querySelector("[data-op=give]:not(:disabled)")')
  await ui.click('give', second.id)
  assert.equal((await waiting).state, 'running')
  await element('tasks').locator('[data-index="2"][data-kind="running"]').waitFor()
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
  for (const { id } of [second, third, foreign]) assert.ok((await e.cli(['finish', id])).ok)
  await toggle.filter({ hasText: zh ? '3 个任务已结束' : '3 tasks ended' }).waitFor()
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
  assert.ok(await element('tasks').isHidden())
  assert.equal(await rows.count(), 3)
  await snap('collapsed')
  await toggle.click()
  await element('tasks').waitFor()
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
  assert.equal((await e.cli(['doctor'])).prepared, false)
  console.log('One card followed three tasks, took over only the second and excluded a different chat')
  await client.locator('iframe').evaluate((frame) => frame.remove())
  delete e.env.TABNIP_CARD_CHAT
  await windowLifecycle({ ctx, worker, e, address, client, untilTrue, ui })
} finally {
  for (const proc of children) {
    if (proc.exitCode === null && proc.signalCode === null) {
      const exit = once(proc, 'exit')
      proc.kill()
      await exit
    }
  }
  await ctx?.close()
  server.closeAllConnections()
  server.close()
  await e.close()
}
