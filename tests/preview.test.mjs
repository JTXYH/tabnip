import test from 'node:test'
import assert from 'node:assert/strict'
import { PreviewPlayer } from '../dist/extension/preview.js'

test('only a visible preview retains a short, bounded sequence of actions', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const shown = []
  const player = new PreviewPlayer((frame) => shown.push(frame?.sequence))
  const push = (sequence, action = 'click', motion = true) => player.push({ sequence, action }, motion)
  push(1, 'read')
  push(2, 'fill')
  push(3, 'read')
  push(4, 'select')
  push(5, 'read')
  push(6)
  push(6)
  push(7, 'read')
  assert.deepEqual(shown, [1, 2])
  t.mock.timers.tick(480)
  t.mock.timers.tick(480)
  t.mock.timers.tick(480)
  assert.deepEqual(shown, [1, 2, 4, 6, 7])
  for (let i = 8; i <= 26; i++) push(i)
  t.mock.timers.tick(480)
  assert.deepEqual(shown.slice(-2), [8, 24])
  player.reset()
  t.mock.timers.tick(5000)
  assert.equal(shown.at(-1), 24)
  push(27, 'fill', false)
  push(28, 'click', false)
  assert.deepEqual(shown.slice(-2), [27, 28])
})
