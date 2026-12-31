import assert from 'node:assert/strict'
import test from 'node:test'
import { PopupFeed, pageTitle } from '../dist/extension/popup-feed.js'

function eightTasks() {
  return Array.from({ length: 8 }, (_, i) => ({
    id: (i + 1).toString(16).padStart(12, '0'),
    origin: 'https://catalog.test',
    summary: 'Read products',
    phase: 'running',
    round: 2,
    interact: true,
    hasPage: true,
    motion: 'read',
  }))
}

function state(tasks, focusTask) {
  return {
    tasks,
    focusTask,
    automatic: true,
    prepared: true,
    preparing: false,
    windowVisible: false,
    connection: 'connected',
    language: 'zh',
  }
}

test('each popup receives eight rows once without a detail view', () => {
  const tasks = eightTasks()
  const feed = new PopupFeed()
  const first = feed.next(state(tasks))
  assert.equal(first.type, 'state')
  assert.ok(!('selected' in first.value))
  assert.deepEqual(first.value.tasks, tasks)
  assert.ok(!('task' in first.value))
  // The worker rebuilds each summary but reuses unchanged progress objects.
  const unchanged = tasks.map((task) => ({ ...task }))
  assert.equal(feed.next(state(unchanged)), undefined)
  assert.deepEqual(new PopupFeed().next(state(unchanged)), first)
})

test('renaming a group sends just that row without changing its description or agent', () => {
  const feed = new PopupFeed()
  const tasks = eightTasks()
  const original = { ...tasks[1], agent: 'Codex' }
  feed.next(state(tasks.with(1, original)))
  for (const name of ['商品目录', '比对价格', undefined]) {
    const renamed = { ...original, name }
    const next = state(tasks.with(1, renamed))
    const message = feed.next(next)
    assert.equal(message.type, 'update')
    assert.deepEqual(message.value.tasks, [renamed])
    assert.equal(feed.next(next), undefined)
  }
})

test('a background task sends only its own motion, progress and handoff metadata', () => {
  const feed = new PopupFeed()
  let tasks = eightTasks()
  feed.next(state(tasks))
  for (const patch of [
    { motion: 'click' },
    { progress: { step: 1, total: 2, op: 'scroll' } },
    { progress: { step: 2, total: 2, op: 'read' } },
    { progress: undefined },
    { phase: 'manual', round: 3, motion: 'login' },
    { waiting: true },
    { waiting: false },
    { phase: 'human', round: 4, motion: 'human' },
  ]) {
    tasks = tasks.with(7, { ...tasks[7], ...patch })
    const update = feed.next(state(tasks))
    assert.equal(update.type, 'update')
    assert.deepEqual(update.value.tasks, [tasks[7]])
    assert.equal(feed.next(state(tasks)), undefined)
  }
})

test('opening from a notification focuses once and controls target a displayed round', () => {
  const feed = new PopupFeed()
  const tasks = eightTasks()
  const id = tasks[3].id
  assert.equal(feed.includes(id, 2), false)
  assert.equal(feed.next(state(tasks, id)).value.focusTask, id)
  assert.equal(feed.next(state(tasks)), undefined)
  assert.equal(feed.includes(id, 2), true)
  assert.equal(feed.includes(id, 1), false)
  const meta = feed.next({ ...state(tasks), language: 'en' })
  assert.equal(meta.value.focusTask, undefined)
  assert.deepEqual(meta.value.tasks, [])
  feed.next(state(tasks.slice(4)))
  assert.equal(feed.includes(id, 2), false)
})

test('removal, replacement and reordering reset the list', () => {
  const feed = new PopupFeed()
  const tasks = eightTasks()
  feed.next(state(tasks))
  const remaining = tasks.slice(1)
  const replaced = remaining.with(0, tasks[0])
  for (const rows of [remaining, replaced, replaced.toReversed(), []]) {
    const message = feed.next(state(rows))
    assert.equal(message.type, 'state')
    assert.deepEqual(message.value.tasks, rows)
    assert.equal(feed.next(state(rows)), undefined)
  }
})

test('popup titles keep identifiers and links while rejecting formatting controls and overlong strings', () => {
  assert.equal(pageTitle('  商品列表 · 第 2 页  '), '商品列表 · 第 2 页')
  assert.equal(pageTitle('文'.repeat(96)), '文'.repeat(96))
  for (const title of [
    undefined,
    '',
    '   ',
    '文'.repeat(97),
    'left\nright',
    'untrusted\u202etitle',
    'soft\u00adhyphen',
  ])
    assert.equal(pageTitle(title), undefined, title)
  for (const title of [
    'https://catalog.test/private',
    'www.catalog.test',
    'test@example.org',
    'token: abc',
    '验证码 1234',
    'Code 123456',
    'Bearer private',
    'a'.repeat(32),
    'search?q',
    'item#details',
    'key=value',
  ]) {
    assert.equal(pageTitle(title), title)
  }
})
