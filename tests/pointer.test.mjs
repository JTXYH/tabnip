import assert from 'node:assert/strict'
import test from 'node:test'
import { cancelInput, drivePointer } from '../dist/extension/pointer.js'
import { protocolLimits } from '../dist/extension/limits.js'

const task = { tab: 61, win: 4, group: 14 }
const guard = () => {}
const inspect = async () => ({ ok: true, point: { x: 97, y: 86 } })
function transport(t) {
  const calls = []
  const listeners = new Set()
  const api = {
    onDetach: {
      addListener: (listener) => listeners.add(listener),
      removeListener: (listener) => listeners.delete(listener),
    },
    async attach(target, version) {
      assert.equal(version, '1.3')
      calls.push(['attach', target.tabId])
    },
    async sendCommand(target, method, event) {
      assert.equal(method, 'Input.dispatchMouseEvent')
      calls.push([event.type, target.tabId])
    },
    async detach(target) {
      calls.push(['detach', target.tabId])
    },
  }
  globalThis.chrome = { debugger: api }
  t.after(() => {
    delete globalThis.chrome
    assert.equal(listeners.size, 0)
  })
  return { api, calls, listeners }
}

test('a failed attach never sends input or detaches a different debugger', async (t) => {
  const { api, calls } = transport(t)
  api.attach = async () => {
    throw Error('private Chrome error')
  }
  assert.deepEqual(await drivePointer(task, 'click', inspect, guard), { ok: false, code: 'blocked' })
  assert.deepEqual(calls, [])
})

test('manual detach or takeover ends an outstanding target check without replay', async (t) => {
  const { calls, listeners } = transport(t)
  for (const manual of [true, false]) {
    const checking = Promise.withResolvers()
    const pending = Promise.withResolvers()
    const done = drivePointer(
      task,
      'click',
      () => {
        checking.resolve()
        return pending.promise
      },
      guard,
    )
    await checking.promise
    assert.equal((await drivePointer({ ...task }, 'hover', inspect, guard)).code, 'blocked')
    cancelInput({ ...task })
    for (const fn of listeners) fn({ tabId: 88 })
    if (manual) for (const fn of listeners) fn({ tabId: task.tab })
    else cancelInput(task)
    assert.equal((await done).ok, false)
    pending.resolve(await inspect())
    await Promise.resolve()
    assert.deepEqual(
      calls.splice(0),
      manual
        ? [['attach', 61]]
        : [
            ['attach', 61],
            ['detach', 61],
          ],
    )
  }
})

test('a late attachment after the deadline is immediately detached without input', async (t) => {
  const { api, calls } = transport(t)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const pending = Promise.withResolvers()
  api.attach = () => pending.promise
  const result = drivePointer(task, 'hover', inspect, guard)
  t.mock.timers.tick(protocolLimits.injectionMs)
  assert.equal((await result).ok, false)
  pending.resolve()
  await Promise.resolve()
  assert.deepEqual(calls, [['detach', 61]])
})

test('a stalled mouse move reports the last attempted phase without sending a press', async (t) => {
  const { api, calls } = transport(t)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const moving = Promise.withResolvers()
  const ack = Promise.withResolvers()
  const send = api.sendCommand
  api.sendCommand = async (...args) => {
    await send(...args)
    moving.resolve()
    await ack.promise
  }
  const pending = drivePointer(task, 'click', inspect, guard)
  await moving.promise
  t.mock.timers.tick(protocolLimits.injectionMs)
  assert.deepEqual(await pending, { ok: false, code: 'unknown', pointerPhase: 'move' })
  ack.resolve()
  await Promise.resolve()
  assert.deepEqual(calls, [
    ['attach', 61],
    ['mouseMoved', 61],
    ['detach', 61],
  ])
})

test('changed geometry, navigation and lost acknowledgement never replay an input', async (t) => {
  const { api, calls } = transport(t)
  const navigated = async (phase) => {
    if (phase === 'move') return inspect()
    throw Error('document changed after mouse move')
  }
  assert.deepEqual(await drivePointer(task, 'click', navigated, guard), {
    ok: false,
    code: 'unknown',
    pointerPhase: 'move',
  })
  assert.deepEqual(calls.splice(0), [
    ['attach', 61],
    ['mouseMoved', 61],
    ['detach', 61],
  ])
  const shifted = async (phase) =>
    phase === 'move' ? inspect() : { ok: true, point: { x: 120, y: 86 } }
  assert.equal((await drivePointer(task, 'click', shifted, guard)).code, 'unknown')
  assert.deepEqual(calls.splice(0), [
    ['attach', 61],
    ['mouseMoved', 61],
    ['detach', 61],
  ])
  const stale = async () => ({ ok: false, code: 'stale' })
  assert.equal((await drivePointer(task, 'hover', stale, guard)).code, 'stale')
  assert.deepEqual(calls.splice(0), [
    ['attach', 61],
    ['detach', 61],
  ])
  const send = api.sendCommand
  api.sendCommand = async (...args) => {
    await send(...args)
    if (args[2].type === 'mousePressed') throw Error('acknowledgement lost')
  }
  assert.deepEqual(await drivePointer(task, 'click', inspect, guard), {
    ok: false,
    code: 'unknown',
    pointerPhase: 'press',
  })
  assert.deepEqual(calls, [
    ['attach', 61],
    ['mouseMoved', 61],
    ['mousePressed', 61],
    ['detach', 61],
  ])
})

test('parallel tabs keep independent lifetimes and recheck authority before every event', async (t) => {
  const { calls } = transport(t)
  const pause = Promise.withResolvers()
  const first = drivePointer(task, 'hover', () => pause.promise, guard)
  const other = { ...task, tab: 62 }
  let valid = true
  await assert.rejects(
    drivePointer(
      other,
      'click',
      async (phase) => {
        if (phase === 'press') valid = false
        return inspect()
      },
      () => {
        if (!valid) throw Error('lost ownership')
      },
    ),
    /lost ownership/,
  )
  pause.resolve(await inspect())
  assert.ok((await first).ok)
  assert.deepEqual(calls, [
    ['attach', 61],
    ['attach', 62],
    ['mouseMoved', 62],
    ['detach', 62],
    ['mouseMoved', 61],
    ['detach', 61],
  ])
})
