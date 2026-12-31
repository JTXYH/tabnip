import assert from 'node:assert/strict'
import test from 'node:test'
import { fixture } from './ui-fixture.mjs'
import { motionLabel } from '../dist/extension/motion-label.js'

const first = {
  id: '0123456789ab',
  origin: 'https://catalog.test',
  summary: 'Product lookup',
  phase: 'running',
  round: 2,
  interact: false,
  hasPage: true,
  motion: 'read',
}
const second = { ...first, id: '0123456789ac', origin: 'https://mirror.test', round: 5 }
const approval = {
  ...second,
  phase: 'approval',
  motion: 'confirm',
  hasPage: false,
  path: '/shop',
  origin: 'http://localhost:8080',
}
const manual = { ...second, phase: 'manual', motion: 'login', reason: 'login' }
const human = { ...second, phase: 'human', motion: 'human' }
const message = (op, t) => ({ op, task: t.id, round: t.round })
const buttons = (row) => [...row.querySelectorAll('button')].map((b) => b.dataset.op)

function assertStatus(get, label) {
  const counts = get('counts')
  assert.equal(counts.textContent.trim(), get('taskCount').textContent)
  assert.equal(get('taskStatus'), null)
  assert.ok(counts.title.split(' · ').includes(label), counts.title)
  assert.equal(counts.getAttribute('aria-label'), counts.title)
}

test('one or more tasks share the same list, summary and direct actions', async (t) => {
  const { state, get, row, action, fire, sent } = await fixture(t)
  state([first])
  const running = row(first)
  const watch = action(first, 'watch')
  const stop = action(first, 'stop')
  assert.ok(document.body.classList.contains('list-view'))
  assert.equal(get('counts').hidden, false)
  assert.equal(get('taskCount').textContent, '1 个任务')
  assertStatus(get, '1 个运行中')
  assert.equal(get('panel').hidden, true)
  assert.equal(get('overview').childElementCount, 1)
  assert.deepEqual(buttons(running), ['watch', 'more', 'take', 'stop'])
  assert.equal(running.querySelector('.summary').textContent, first.summary)
  assert.equal(running.querySelector('.site bdi').textContent, 'catalog.test')
  assert.equal(running.querySelector('.activity').textContent, '正在读取页面')
  for (const id of ['back', 'switcher', 'tasks', 'preview']) assert.equal(get(id), null)
  assert.equal(document.querySelector('.inspect, canvas'), null)
  state([first, manual])
  assert.equal(row(first), running)
  assert.equal(action(first, 'watch'), watch)
  assert.equal(action(first, 'stop'), stop)
  assert.ok(document.body.classList.contains('list-view'))
  assert.equal(get('counts').hidden, false)
  assert.equal(get('taskCount').textContent, '2 个任务')
  assertStatus(get, '1 个待接管')
  assert.deepEqual(buttons(row(second)), ['take', 'more', 'watch', 'stop'])
  assert.equal(get('counts').title, '2 个任务 · 1 个待接管 · 1 个运行中')
  action(manual, 'take').click()
  assert.deepEqual(sent, [])
  await fire(action(first, 'watch'))
  await fire(action(manual, 'take'))
  state([human], {}, 'update')
  const owned = row(human)
  const give = action(human, 'give')
  assertStatus(get, '1 个已接管')
  assert.equal(get('counts').title, '2 个任务 · 1 个已接管 · 1 个运行中')
  assert.equal(action(human, 'give').textContent, '交还')
  assert.deepEqual(buttons(row(human)), ['give', 'more', 'watch', 'stop'])
  state([human])
  assert.equal(row(human), owned)
  assert.ok(document.body.classList.contains('list-view'))
  assert.equal(get('counts').hidden, false)
  assert.equal(get('taskCount').textContent, '1 个任务')
  assertStatus(get, '1 个已接管')
  assert.equal(action(human, 'give'), give)
  assert.equal(give.textContent, '交还')
  assert.equal(get('overview').childElementCount, 1)
  assert.deepEqual(buttons(row(human)), ['give', 'more', 'watch', 'stop'])
  await fire(give)
  assert.deepEqual(sent, [message('watch', first), message('take', manual), message('give', human)])
})

test('the summary prioritizes requests, then human control, and keeps all counts in its tooltip', async (t) => {
  const { state, get, row, action } = await fixture(t)
  const third = { ...human, id: '0123456789ad', agent: 'Codex' }
  for (const language of ['zh', 'en']) {
    const zh = language === 'zh'
    state([first], { language })
    assert.equal(get('taskCount').textContent, zh ? '1 个任务' : '1 task')
    assertStatus(get, zh ? '1 个运行中' : '1 running')
    assert.equal(get('counts').title, zh ? '1 个任务 · 1 个运行中' : '1 task · 1 running')
    state([first, second], { language })
    assert.equal(get('taskCount').textContent, zh ? '2 个任务' : '2 tasks')
    assertStatus(get, zh ? '2 个运行中' : '2 running')
    assert.equal(get('counts').title, zh ? '2 个任务 · 2 个运行中' : '2 tasks · 2 running')
    state([first, third, manual], { language })
    assert.equal(get('taskCount').textContent, zh ? '3 个任务' : '3 tasks')
    assertStatus(get, zh ? '1 个待接管' : '1 needs help')
    assert.equal(
      get('counts').title,
      zh
        ? '3 个任务 · 1 个待接管 · 1 个已接管 · 1 个运行中'
        : '3 tasks · 1 needs help · 1 with you · 1 running',
    )
    const give = action(third, 'give')
    assert.equal(give.textContent, zh ? '交还' : 'Return')
    const owned = row(third)
    state([approval], { language }, 'update')
    assertStatus(get, zh ? '1 个待处理' : '1 pending')
    assert.equal(
      get('counts').title,
      zh
        ? '3 个任务 · 1 个待处理 · 1 个已接管 · 1 个运行中'
        : '3 tasks · 1 pending · 1 with you · 1 running',
    )
    state([third], { language })
    assert.equal(row(third), owned)
    assertStatus(get, zh ? '1 个已接管' : '1 with you')
    assert.equal(action(third, 'give'), give)
    assert.equal(give.textContent, zh ? '交还' : 'Return')
    assert.equal(owned.querySelector('.agent'), null)
    assert.doesNotMatch(owned.outerHTML, /Codex/)
    state([{ ...third, agent: 'Helper' }], { language }, 'update')
    assert.doesNotMatch(owned.outerHTML, /Codex|Helper/)
    assert.equal(action(third, 'give').textContent, zh ? '交还' : 'Return')
    state([manual], { language })
    assert.equal(get('counts').hidden, false)
    assertStatus(get, zh ? '1 个待接管' : '1 needs help')
    assert.equal(get('counts').title, zh ? '1 个任务 · 1 个待接管' : '1 task · 1 needs help')
    assert.equal(row(manual).querySelector('.activity').textContent, motionLabel('login', language))
    assert.deepEqual(buttons(row(manual)), ['take', 'more', 'watch', 'stop'])
  }
})

test('the summary distinguishes a returned task and never offers takeover for a mixed request', async (t) => {
  const { state, get, action } = await fixture(t)
  const returned = { ...human, phase: 'returned', motion: 'returned' }
  const other = { ...approval, id: first.id }
  for (const language of ['zh', 'en']) {
    const zh = language === 'zh'
    state([returned], { language })
    assertStatus(get, zh ? '等待助手确认' : 'Waiting for assistant')
    assert.equal(action(returned, 'take'), null)
    state([manual, other], { language })
    assertStatus(get, zh ? '2 个待处理' : '2 pending')
    assert.ok(action(manual, 'take'))
    assert.equal(action(other, 'take'), null)
    state([{ ...manual, hasPage: false }], { language })
    assert.equal(action(manual, 'take'), null)
    assertStatus(get, zh ? '1 个待处理' : '1 pending')
  }
})

test('each task motion and localized caption follows its own activity, including batch completion', async (t) => {
  const { state, row, action } = await fixture(t)
  state([first, second])
  const other = row(first)
  const all = [
    'open',
    'read',
    'find',
    'up',
    'down',
    'click',
    'fill',
    'select',
    'verify',
    'think',
    'idle',
    'loading',
    'login',
    'confirm',
    'blocked',
    'human',
    'returned',
    'paused',
    'error',
    'done',
  ]
  for (const language of ['en', 'zh'])
    for (const motion of all) {
      const phase = ['verify', 'human', 'returned', 'paused'].includes(motion)
        ? motion
        : ['login', 'confirm', 'blocked'].includes(motion)
          ? 'manual'
          : motion === 'error'
            ? 'paused'
            : 'running'
      const task = { ...second, motion, phase }
      state([task], { language }, 'update')
      const expected =
        phase === 'human'
          ? language === 'zh'
            ? '由你操作'
            : 'You’re in control'
          : motionLabel(motion, language)
      assert.equal(row(second).dataset.motion, motion)
      assert.equal(row(second).querySelector('.activity').textContent, expected)
      assert.equal(row(first), other)
      assert.equal(other.dataset.motion, first.motion)
    }
  assert.ok(action(second, 'watch'))
  assert.ok(action(second, 'stop'))
})

test('group names label tasks independently of descriptions, page titles and agents', async (t) => {
  const { state, row } = await fixture(t)
  const named = {
    ...first,
    name: '商品目录',
    summary: 'Find the latest products and compare their prices across stores',
    agent: 'Codex',
    title: 'Products page',
  }
  const sibling = { ...second, name: '核对说明' }
  state([named])
  const item = row(named)
  const heading = item.querySelector('.summary')
  assert.equal(heading.textContent, named.name)
  assert.ok(heading.title.includes(named.summary))
  assert.doesNotMatch(item.outerHTML, /Codex/)
  assert.equal(item.querySelector('.agent'), null)
  state([named, sibling])
  assert.equal(row(named).querySelector('.summary').textContent, named.name)
  assert.equal(row(sibling).querySelector('.summary').textContent, sibling.name)
  assert.equal(row(sibling).querySelector('.agent'), null)
  state([{ ...named, name: '比对价格' }], {}, 'update')
  assert.equal(heading.textContent, '比对价格')
  assert.ok(heading.title.includes(named.summary))
  assert.doesNotMatch(item.outerHTML, /Codex/)
  assert.equal(row(sibling).querySelector('.summary').textContent, sibling.name)
  state([{ ...named, name: undefined }], {}, 'update')
  assert.equal(heading.textContent, named.summary)
})

test('approval always shows the full request alongside a distinct group name', async (t) => {
  const { state, row } = await fixture(t)
  const task = {
    ...approval,
    name: '商品检查',
    summary: 'Read the product description and compare prices before adding items to the cart',
  }
  state([task])
  const item = row(task)
  const notice = item.querySelector('.notice')
  assert.equal(item.querySelector('.summary').textContent, task.name)
  assert.equal(notice.hidden, false)
  assert.ok(notice.textContent.includes(task.summary))
  assert.match(notice.textContent, /HTTP.*不加密/)
  for (const request of [
    { ...task, name: undefined },
    { ...task, summary: task.name },
  ]) {
    state([request], {}, 'update')
    assert.equal(item.querySelector('.summary').textContent, request.summary)
    assert.ok(!notice.textContent.includes(request.summary))
  }
  state([task], {}, 'update')
  assert.ok(notice.textContent.includes(task.summary))
})

test('website icons, site identity and progress remain scoped to each task', async (t) => {
  const { state, row, get } = await fixture(t)
  const one = { ...first, title: 'Products page', agent: '调研助手', color: 'green', motion: 'down' }
  const two = { ...second, motion: 'fill', progress: { step: 3, total: 5, op: 'fill' } }
  state([one, two])
  assert.equal(get('overview').querySelectorAll('.favicon img').length, 2)
  for (const task of [first, second]) {
    const url = new URL(row(task).querySelector('.favicon img').src)
    assert.equal(url.protocol, 'chrome-extension:')
    assert.equal(url.pathname, '/_favicon/')
    assert.equal(url.searchParams.get('pageUrl'), task.origin + '/')
  }
  assert.equal(row(first).querySelector('.site bdi').textContent, 'catalog.test')
  assert.equal(row(second).querySelector('.site bdi').textContent, 'mirror.test')
  assert.doesNotMatch(row(first).outerHTML, /调研助手/)
  assert.match(row(first).querySelector('.summary').title, /Products page/)
  assert.equal(row(first).querySelector('.activity').textContent, '正在向下滚动')
  assert.equal(row(second).querySelector('.progress').textContent, '3/5')
  assert.equal(row(second).querySelector('.progress').title, '本批 3/5')
  assert.equal(row(second).querySelector('.activity').textContent, '正在输入文字')
  assert.equal(row(second).querySelector('.agent'), null)
  state([{ ...one, phase: 'manual', motion: 'login', reason: 'login' }, manual])
  assert.doesNotMatch(row(first).outerHTML, /Products page/)
  assert.equal(row(second).querySelector('.progress').textContent, '')
})

test('a pointer down on Preview cannot turn into Take over or follow a stale round', async (t) => {
  const { state, action, sent, fire } = await fixture(t)
  state([first, second])
  const oldWatch = action(second, 'watch')
  state([{ ...second, phase: 'verify', motion: 'verify' }], {}, 'update')
  assert.equal(action(second, 'watch'), oldWatch)
  state([manual], {}, 'update')
  fire(oldWatch)
  const oldTake = action(second, 'take')
  state([{ ...manual, round: manual.round + 1 }], {}, 'update')
  fire(oldTake)
  const newTake = action(second, 'take')
  state([first])
  fire(newTake)
  assert.deepEqual(sent, [])
})

test('Stop requires a separate trusted confirmation, with safe cancel and Escape focus', async (t) => {
  const { state, row, action, sent, fire, window } = await fixture(t)
  state([first, manual])
  const stop = action(first, 'stop')
  stop.click()
  assert.equal(action(first, 'confirm'), null)
  fire(stop)
  assert.equal(row(first).querySelector('.activity').textContent, '停止后保留页面。')
  assert.deepEqual(buttons(row(first)), ['confirm', 'cancel'])
  assert.equal(document.activeElement, action(first, 'cancel'))
  fire(stop)
  action(first, 'confirm').click()
  assert.deepEqual(sent, [])
  fire(action(first, 'cancel'))
  assert.equal(document.activeElement, action(first, 'more'))
  fire(action(first, 'stop'))
  const escape = new window.KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
  document.dispatchEvent(escape)
  assert.equal(escape.defaultPrevented, true)
  assert.equal(document.activeElement, action(first, 'more'))
  fire(action(first, 'stop'))
  const stale = action(first, 'confirm')
  fire(action(manual, 'stop'))
  assert.deepEqual(buttons(row(first)), ['watch', 'more', 'take', 'stop'])
  fire(stale)
  assert.deepEqual(sent, [])
  await fire(action(manual, 'confirm'))
  assert.deepEqual(sent, [message('stop', manual)])
})

test('Stop survives activity but cannot cross ownership rounds, expired tasks or removals', async (t) => {
  const { state, action, fire, sent } = await fixture(t)
  state([first, second])
  fire(action(second, 'stop'))
  const confirmation = action(second, 'confirm')
  state([
    { ...first, motion: 'click' },
    { ...second, phase: 'verify', motion: 'verify' },
  ])
  assert.equal(action(second, 'confirm'), confirmation)
  state([{ ...second, round: second.round + 1 }], {}, 'update')
  fire(confirmation)
  assert.ok(action(second, 'stop'))
  fire(action(second, 'stop'))
  const removed = action(second, 'confirm')
  state([first])
  fire(removed)
  state([first, manual])
  assert.equal(action(second, 'confirm'), null)
  assert.deepEqual(sent, [])
})

test('approval is inline with the untruncated request and checks exact-origin Chrome access', async (t) => {
  const { state, row, action, chrome, fire, sent } = await fixture(t)
  const requests = []
  chrome.permissions.contains = async ({ origins }) => {
    requests.push(origins)
    return true
  }
  state([first, { ...approval, interact: true }])
  const item = row(approval)
  assert.equal(item.querySelector('.site bdi').textContent, 'http://localhost:8080/shop')
  assert.match(item.querySelector('.notice').textContent, /HTTP.*不加密/)
  assert.match(item.querySelector('.scope').textContent, /点击.*填写/)
  assert.equal(item.querySelectorAll('[src]').length, 1)
  const icon = new URL(item.querySelector('.favicon img').src)
  assert.equal(icon.protocol, 'chrome-extension:')
  assert.equal(icon.searchParams.get('pageUrl'), approval.origin + '/')
  assert.doesNotMatch(icon.href, /shop/)
  assert.deepEqual(buttons(item), ['approve', 'stop'])
  await fire(action(approval, 'approve'))
  assert.deepEqual(requests, [['http://localhost:8080/*']])
  assert.deepEqual(sent, [message('approve', approval)])
})

test('declining an application never approves it and also requires confirmation', async (t) => {
  const { state, action, fire, sent } = await fixture(t)
  state([approval])
  fire(action(approval, 'stop'))
  assert.equal(action(approval, 'confirm').textContent, '确认拒绝')
  assert.deepEqual(sent, [])
  await fire(action(approval, 'confirm'))
  assert.deepEqual(sent, [message('stop', approval)])
})

test('Chrome denial, stale grants, canceled prompts and sibling activity are handled independently', async (t) => {
  const { state, action, chrome, fire, sent, get } = await fixture(t)
  state([first, approval])
  chrome.permissions.contains = async () => false
  await fire(action(approval, 'approve'))
  assert.match(get('error').textContent, /Chrome.*网站访问权限/)
  assert.equal(action(approval, 'approve').disabled, false)
  for (const change of [
    { ...approval, round: approval.round + 1 },
    { ...approval, interact: true },
    { ...approval, path: '/elsewhere' },
    manual,
    undefined,
  ]) {
    state([first, approval])
    const permission = Promise.withResolvers()
    chrome.permissions.contains = () => permission.promise
    const button = action(approval, 'approve')
    const pending = fire(button)
    state([{ ...first, motion: 'click' }], {}, 'update')
    assert.equal(action(approval, 'approve'), button)
    assert.ok(button.disabled)
    if (change) state([first, change])
    else fire(action(approval, 'stop'))
    permission.resolve(true)
    await pending
  }
  assert.deepEqual(sent, [])
})

test('a lost task window under automatic access never asks the user to approve the site again', async (t) => {
  const { state, row, action, sent, fire } = await fixture(t)
  const task = { ...approval, needsWindow: true }
  state([task], { automatic: true, prepared: false })
  assert.deepEqual(buttons(row(task)), ['prepare', 'stop'])
  assert.match(row(task).textContent, /等待任务窗口/)
  assert.match(row(task).textContent, /恢复待命页/)
  assert.doesNotMatch(row(task).textContent, /允许这次任务/)
  await fire(action(task, 'prepare'))
  assert.deepEqual(sent, [message('prepare', task)])
})

test('unprepared, occupied and inaccessible tabs never expose an invalid primary control', async (t) => {
  const { state, row, action, sent, fire, chrome } = await fixture(t)
  chrome.permissions.contains = async () => true
  state([approval], { prepared: false })
  assert.deepEqual(buttons(row(approval)), ['approve', 'stop'])
  await fire(action(approval, 'approve'))
  assert.deepEqual(sent, [message('approve', approval)])
  state([approval], { prepared: false, preparing: true })
  assert.equal(action(approval, 'approve').disabled, true)
  state([approval], { prepared: false, windowVisible: true })
  assert.deepEqual(buttons(row(approval)), ['prepare', 'stop'])
  state([first, approval], { prepared: false })
  assert.deepEqual(buttons(row(approval)), ['stop'])
  assert.match(row(approval).textContent, /原任务窗口/)
  for (const restricted of [
    { ...first, hasPage: false },
    { ...first, reason: 'moved' },
    { ...first, reason: 'permission' },
  ]) {
    state([restricted])
    assert.deepEqual(buttons(row(first)), ['stop'])
  }
  state([first], { connection: 'offline' })
  assert.deepEqual(buttons(row(first)), ['stop'])
  fire(action(first, 'stop'))
  assert.equal(sent.length, 1)
  await fire(action(first, 'confirm'))
  assert.deepEqual(sent.at(-1), message('stop', first))
})

test('only an unacknowledged return on an older host asks for confirmation in the Mac app', async (t) => {
  const { state, row } = await fixture(t)
  for (const phase of ['manual', 'paused', 'human', 'returned']) {
    const task = { ...human, phase }
    state([first, task])
    assert.equal(row(second).querySelector('.notice .waiting'), null)
    state([first, task], { returnReceipt: false })
    const message = row(second).querySelector('.notice .waiting')
    if (phase === 'returned') assert.match(message.textContent, /Mac 版 Tabnip.*确认交还/)
    else assert.equal(message, null)
    assert.equal(row(first).querySelector('.notice .waiting'), null)
    assert.equal(row(second).querySelector('.notice code'), null)
    state([first, { ...task, waiting: true }], { returnReceipt: false })
    assert.equal(row(second).querySelector('.notice .waiting'), null)
    assert.ok(!row(second).querySelector('.waiting i').parentNode.hidden)
  }
  state([{ ...human, phase: 'returned' }], { returnReceipt: false, language: 'en' })
  assert.match(row(second).querySelector('.notice').textContent, /Tabnip for Mac.*Confirm Return/)
})

test('explicit focus scrolls directly to the chosen task once without stealing later scroll', async (t) => {
  const { state, row, window, get, action, fire, sent } = await fixture(t)
  const calls = []
  window.HTMLElement.prototype.scrollIntoView = function (opts) {
    calls.push([this, opts.block])
  }
  const tasks = Array.from({ length: 8 }, (_, i) => ({ ...first, id: String(i).padStart(12, '0') }))
  const last = tasks.at(-1)
  state(tasks, { focusTask: last.id })
  get('overview').scrollTop = 280
  state([{ ...last, motion: 'down' }], { focusTask: first.id }, 'update')
  assert.deepEqual(calls, [[row(last), 'nearest']])
  assert.equal(get('overview').scrollTop, 280)
  await fire(action(last, 'watch'))
  assert.deepEqual(sent, [message('watch', last)])
})

test('activity reuses each icon, navigation changes it and unknown sites have local initials', async (t) => {
  const { state, row, get, window } = await fixture(t)
  state([first, second])
  const icon = row(first).querySelector('.favicon img')
  const other = row(second).querySelector('.favicon img')
  state([{ ...first, motion: 'click' }], {}, 'update')
  assert.equal(row(first).querySelector('.favicon img'), icon)
  assert.equal(row(first).querySelector('.activity').textContent, motionLabel('click', 'zh'))
  icon.dispatchEvent(new window.Event('error'))
  assert.equal(row(first).querySelector('.favicon').textContent, 'C')
  state([{ ...first, origin: 'http://www.new.test:8080' }], {}, 'update')
  const next = row(first).querySelector('.favicon img')
  assert.equal(new URL(next.src).searchParams.get('pageUrl'), 'http://www.new.test:8080/')
  next.dispatchEvent(new window.Event('error'))
  assert.equal(row(first).querySelector('.favicon').textContent, 'N')
  assert.equal(row(second).querySelector('.favicon img'), other)
  state([], { automatic: true })
  assert.equal(get('overview').childElementCount, 0)
  assert.ok(get('overview').hidden)
  assert.ok(get('counts').hidden)
})

test('the More menu exposes only the secondary action for the current task and round', async (t) => {
  const { state, row, action, fire, sent } = await fixture(t)
  state([first, manual])
  const menu = row(first).querySelector('.task-menu')
  assert.equal(menu.popover, 'auto')
  assert.equal(action(first, 'more').popoverTargetElement, menu)
  assert.ok(menu.contains(action(first, 'stop')))
  assert.ok(!menu.contains(action(first, 'watch')))
  const take = action(first, 'take')
  assert.ok(menu.contains(take))
  take.click()
  assert.deepEqual(sent, [])
  await fire(take)
  await fire(action(manual, 'watch'))
  state([{ ...first, round: first.round + 1 }], {}, 'update')
  await fire(take)
  assert.deepEqual(sent, [
    { ...message('take', first), alternate: true },
    { ...message('watch', manual), alternate: true },
  ])
})

test('idle popup shows the connection and preserves focus across window changes', async (t) => {
  const { state, get, sent } = await fixture(t)
  for (const language of ['zh', 'en']) {
    const zh = language === 'zh'
    state([first], { language })
    for (const automatic of [false, true]) {
      state([], { language, automatic, prepared: false })
      const settings = get('prefs')
      assert.equal(settings.getAttribute('aria-label'), zh ? '设置' : 'Settings')
      assert.equal(get('manage').getAttribute('aria-label'), zh ? '任务管理' : 'Manage tasks')
      assert.equal(get('setupAutomatic'), null)
      settings.focus()
      for (const windowState of [
        { prepared: false },
        { prepared: false, preparing: true },
        { prepared: true },
        { prepared: true, windowVisible: true },
        { prepared: false, windowVisible: true },
      ]) {
        state([], { language, automatic, ...windowState }, 'update')
        assert.equal(document.body.dataset.phase, 'idle')
        assert.ok(!document.body.classList.contains('list-view'))
        assert.ok(get('counts').hidden && get('overview').hidden)
        assert.ok(get('panel').hidden)
        assert.ok(!get('empty').hidden && !get('connection').hidden)
        assert.equal(get('empty').textContent, zh ? '暂无后台任务' : 'No background tasks')
        assert.equal(get('connection').textContent, zh ? '已连接' : 'Connected')
        assert.equal(get('hint').childNodes.length, 0)
        assert.equal(get('prepare'), null)
        assert.equal(get('actions').childElementCount, 0)
        assert.equal(get('prefs'), settings)
        assert.equal(document.activeElement, settings)
      }
    }
  }
  assert.deepEqual(sent, [])
})

test('only an actual completion shows a brief inert row and leaves siblings actionable', async (t) => {
  const { state, row, receive, action, fire, sent, get } = await fixture(t)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  state([first, second])
  receive({ type: 'finished', task: first.id, round: first.round + 1 })
  assert.ok(action(first, 'watch'))
  fire(action(first, 'stop'))
  const stale = action(first, 'confirm')
  receive({ type: 'finished', task: first.id, round: first.round })
  state([second])
  assert.equal(row(first).dataset.motion, 'done')
  assertStatus(get, '1 个运行中')
  assert.equal(row(first).querySelector('.activity').textContent, '任务已完成')
  assert.deepEqual(buttons(row(first)), [])
  fire(stale)
  await fire(action(second, 'watch'))
  assert.deepEqual(sent, [message('watch', second)])
  t.mock.timers.tick(1601)
  assert.equal(row(first), null)
  assert.ok(action(second, 'watch'))
  receive({ type: 'finished', task: second.id, round: second.round })
  state([])
  assertStatus(get, '任务已完成')
  state([], { language: 'en' })
  assertStatus(get, 'Task complete')
  assert.deepEqual(buttons(row(second)), [])
  t.mock.timers.tick(1601)
  assert.equal(document.body.dataset.phase, 'idle')
  assert.ok(get('counts').hidden)
})

test('a confirmed Stop sends only once and unlocks only for a matching rejection', async (t) => {
  const { state, action, fire, sent, receive, get } = await fixture(t)
  state([first, second])
  fire(action(first, 'stop'))
  const confirm = action(first, 'confirm')
  await fire(confirm)
  await fire(confirm)
  assert.equal(confirm.disabled, true)
  assert.deepEqual(sent, [message('stop', first)])
  receive({ type: 'error', task: first.id, round: first.round - 1, code: 'stale' })
  assert.equal(get('error').textContent, '')
  assert.equal(confirm.disabled, true)
  receive({ type: 'error', task: first.id, round: first.round, code: 'window' })
  assert.equal(confirm.disabled, false)
  assert.match(get('error').textContent, /原任务窗口/)
})

test('only the last matching watch acknowledgement closes the popup', async (t) => {
  const { state, action, fire, receive } = await fixture(t)
  let closed = 0
  globalThis.window = {
    close: () => {
      closed++
    },
  }
  t.after(() => delete globalThis.window)
  state([first, second])
  await fire(action(first, 'watch'))
  await fire(action(second, 'watch'))
  const shown = (task) => receive({ type: 'shown', task: task.id, round: task.round })
  shown(first)
  shown({ ...second, round: second.round - 1 })
  assert.equal(closed, 0)
  shown(second)
  assert.equal(closed, 1)
})

test('setup copies only public IDs and pairs without codes on a trusted click', async (t) => {
  const { chrome, window, get, state, trigger, fire, sent, disconnect } = await fixture(t)
  chrome.runtime.id = 'abcdefghijklmnopabcdefghijklmnop'
  globalThis.window = window
  t.after(() => delete globalThis.window)
  const profile = '0123456789ab'
  const pairRequest = '1'.repeat(32)
  const copied = []
  const noCommands = () =>
    assert.doesNotMatch(
      get('panel').textContent,
      /终端|命令|Terminal|\bCLI\b|tabnip (install|forget|--profile)/i,
    )
  window.navigator.clipboard = { writeText: async (value) => copied.push(value) }

  for (const language of ['zh', 'en']) {
    const zh = language === 'zh'
    state([], { connection: 'offline', language })
    noCommands()
    assert.equal(get('body').querySelector('code').textContent, chrome.runtime.id)
    assert.match(
      get('body').textContent,
      zh ? /Mac 版 Tabnip.*登记或更换/ : /Tabnip for Mac.*register or change/,
    )
    const copy = get('copyId')
    copy.click()
    assert.equal(copied.length, 0)
    await trigger('copyId')
    assert.equal(copied.pop(), chrome.runtime.id)
    assert.equal(copy.textContent, zh ? '已复制' : 'Copied')

    state([], { connection: 'pair', language, profile, pairRequest })
    noCommands()
    assert.match(get('body').textContent, /0123456789ab/)
    assert.equal(get('body').querySelector('.pin,input'), null)
    assert.ok(!get('panel').textContent.includes(pairRequest))
    assert.match(get('hint').textContent, zh ? /2 分钟/ : /2 minutes/)
    assert.equal(get('copyId'), null)
    await fire(copy)
    const button = get('confirmPair')
    assert.equal(button.textContent, zh ? '确认配对' : 'Confirm pairing')
    button.click()
    assert.deepEqual(sent, [])
    await fire(button)
    await fire(button)
    assert.deepEqual(sent.splice(0), [{ op: 'confirmPair', request: pairRequest }])
    state([], { connection: 'pair', language, profile, pairRequest, prepared: false }, 'update')
    assert.equal(get('confirmPair'), button)
    assert.equal(button.disabled, true)

    state([], { connection: 'mismatch', language, profile })
    await fire(button)
    assert.equal(copied.length, 0)
    noCommands()
    assert.match(get('body').textContent, zh ? /重置配对/ : /Reset Pairing/)
    assert.equal(get('body').querySelector('code').textContent, profile)
    assert.equal(get('body').querySelector('.pin'), null)
    await trigger('copyId')
    assert.equal(copied.pop(), profile)
    state([], { connection: 'version', language })
    noCommands()
  }
  assert.deepEqual(sent, [])
  window.navigator.clipboard = undefined
  state([], { connection: 'offline' })
  await trigger('copyId')
  assert.match(get('error').textContent, /⌘C/)
  assert.equal(get('body').querySelector('code').textContent, chrome.runtime.id)
  state([], { connection: 'pair', profile, pairRequest })
  disconnect()
  assert.equal(get('body').querySelector('.pin'), null)
})

test('pair cancellation and replaced requests never confirm a later connection', async (t) => {
  const { get, state, fire, trigger, sent, disconnect } = await fixture(t)
  const pair = { connection: 'pair', profile: '0123456789ab', pairRequest: '7'.repeat(32) }
  state([], pair)
  const stale = get('confirmPair')
  await trigger('cancelPair')
  await fire(stale)
  assert.deepEqual(sent.splice(0), [{ op: 'cancelPair', request: pair.pairRequest }])
  state([], { ...pair, pairRequest: 'a'.repeat(32) })
  await fire(stale)
  const fresh = get('confirmPair')
  assert.notEqual(fresh, stale)
  disconnect()
  await fire(fresh)
  assert.equal(get('confirmPair'), null)
  assert.deepEqual(sent, [])
})

test('idle setup, pairing, reconnect and port teardown preserve their own controls', async (t) => {
  const { state, get, trigger, sent, disconnect, action, fire } = await fixture(t)
  state([], { connection: 'offline' })
  assert.equal(get('art').hidden, false)
  await trigger('connect')
  assert.deepEqual(sent, [{ op: 'connect' }])
  state([], { connection: 'pair', profile: '0123456789ab', pairRequest: 'a'.repeat(32) })
  assert.match(get('body').textContent, /0123456789ab/)
  state([], { prepared: false })
  assert.equal(get('confirmPair'), null)
  assert.equal(get('connection').textContent, '已连接')
  state([], { windowVisible: true })
  assert.equal(get('prepare'), null)
  assert.equal(get('setupAutomatic'), null)
  state([first])
  const watch = action(first, 'watch')
  disconnect()
  fire(watch)
  assert.equal(get('overview').hidden, true)
  assert.equal(get('overview').childElementCount, 0)
  assert.equal(get('connection').textContent, '未连接')
  assert.deepEqual(sent, [{ op: 'connect' }])
})
