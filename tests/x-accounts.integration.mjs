import test from 'node:test'
import assert from 'node:assert/strict'
import { session } from './receipt-fixture.mjs'
import { accounts } from './x-accounts.mjs'

test('X CLI selects a single account ref and waits for the actual signed-in identity', async (t) => {
  const s = await session(t)
  const doc = await s.start('https://x.com/home', true)
  doc.body.innerHTML = accounts
  const active = doc.querySelector('#current')
  const list = doc.querySelector('[role="menu"]').firstElementChild
  const [, second, third] = list.children
  const clicks = []
  list.addEventListener('click', ({ target }) => {
    const choice = target.querySelector('span')
    clicks.push(choice.textContent)
    choice.setAttribute('data-active-account', '')
    if (target === second) setTimeout(() => (active.textContent = choice.textContent), 120)
  })
  const rows = (await s.cmd('refs', '@')).controls.filter((c) => c.label.startsWith('@'))
  assert.deepEqual(
    rows.map((row) => row.label),
    ['@first', '@second', '@third'],
  )
  assert.equal(new Set(rows.map((c) => c.ref)).size, 3)
  doc.elementFromPoint = () => third
  assert.equal((await s.cmd('click', rows[2].ref, 'third')).code, 'dispatched')
  assert.deepEqual(clicks, ['@third'])
  assert.equal(active.textContent, '@first')
  assert.equal((await s.cmd('expect', '--resume', '1')).code, 'timeout')
  active.textContent = '@third'
  assert.equal((await s.cmd('expect', '--resume', '1')).outcome, 'ready')
  assert.deepEqual(clicks, ['@third'])
  const select = [
    ['click', '@second'],
    ['expect', { account: '@second' }, 1],
  ]
  doc.elementFromPoint = () => second
  const switched = await s.batch('switch', select)
  assert.equal(switched.outcome, 'ready', JSON.stringify(switched))
  assert.equal(active.textContent, '@second')
  assert.equal((await s.batch('same', select)).code, 'stale')
  assert.deepEqual(clicks, ['@third', '@second'])
  assert.equal((await s.cmd('status')).submission, undefined)
  assert.equal((await s.cmd('finish')).kept, false)
})
