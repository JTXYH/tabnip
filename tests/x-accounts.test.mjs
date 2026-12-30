import test from 'node:test'
import assert from 'node:assert/strict'
import { editorFixture } from './receipt-fixture.mjs'
import { accounts } from './x-accounts.mjs'

const refs = (p, filter) =>
  Array.from(p.run(undefined, { mode: 'read', refs: true, filter }).page.controls)

test('X account rows have distinct, correctly bound refs even when the display name is identical', (t) => {
  const p = editorFixture(t, accounts, 'https://x.com/home')
  const list = p.document.querySelector('[role=menu] > div')
  const rows = refs(p)
  assert.deepEqual(
    rows.map((c) => c.label),
    ['Account menu', 'Post', '@first', '@second', '@third', 'Add account', 'Log out @first'],
  )
  const clicks = []
  for (const [i, item] of Array.from(list.children).entries()) {
    const label = item.querySelector('span').textContent
    item.onclick = () => clicks.push(label)
    p.document.elementFromPoint = () => item.querySelector('span')
    const [{ ref, role }] = refs(p, label)
    assert.equal(role, 'button')
    assert.equal(p.run(undefined, { mode: 'click', ref }).ok, true)
    assert.equal(clicks[i], label)
  }
  assert.deepEqual(clicks, ['@first', '@second', '@third'])
  const [{ ref }] = refs(p, '@second')
  const target = list.children[1]
  p.document.elementFromPoint = () => target
  const mismatch = p.run(undefined, { mode: 'click', ref, expected: { account: '@third' } })
  assert.equal(mismatch.code, 'stale')
  const [fresh] = refs(p, '@second')
  target.querySelector('span').textContent = '@changed'
  assert.equal(p.run(undefined, { mode: 'click', ref: fresh.ref }).code, 'stale')
  assert.equal(clicks.length, 3)
})

test('X delegated rows keep the nested click target when the switch button itself aggregates accounts', (t) => {
  const p = editorFixture(
    t,
    '<div role="menu"><div role="button" data-testid="AccountSwitcher_SwitchToAccountButton">' +
      '<div data-testid="UserCell">@one</div><div data-testid="UserCell">@two</div></div></div>',
    'https://x.com/home',
  )
  const rows = refs(p)
  assert.deepEqual(
    rows.map((c) => c.label),
    ['@one', '@two'],
  )
  let clicked
  const second = p.document.querySelectorAll('[data-testid="UserCell"]')[1]
  p.document.elementFromPoint = () => second
  second.parentElement.onclick = (e) => (clicked = e.target)
  assert.equal(p.run(undefined, { mode: 'click', ref: rows[1].ref }).ok, true)
  assert.equal(clicked, second)
})

test('an X sign-out command containing a nested handle never becomes an account ref', (t) => {
  const p = editorFixture(t, accounts, 'https://x.com/home')
  const list = p.document.querySelector('[role=menu] > div')
  list.insertAdjacentHTML('beforeend', '<button>Log out <span>@second</span></button>')
  const choices = refs(p).filter((row) => row.label.includes('@second'))
  assert.deepEqual(
    choices.map((row) => row.label),
    ['@second', 'Log out @second'],
  )
  assert.equal(choices[1].accountSwitch, undefined)
})

test('X does not invent refs for ambiguous, disabled, hidden or unrelated user rows', (t) => {
  const p = editorFixture(t, accounts, 'https://x.com/home')
  const list = p.document.querySelector('[role=menu] > div')
  list.children[0].setAttribute('aria-disabled', 'true')
  list.children[1].hidden = true
  list.children[2].insertAdjacentHTML('beforeend', '<span>@other</span>')
  p.document.body.insertAdjacentHTML('beforeend', '<div data-testid="UserCell">@unrelated</div>')
  assert.deepEqual(
    refs(p).map((c) => c.label),
    ['Account menu', 'Post', 'Add account', 'Log out @first'],
  )
  const outside = editorFixture(t, accounts, 'https://x.com.invalid/home')
  assert.equal(
    refs(outside).some((c) => c.label === '@second'),
    false,
  )
})

test('X account evidence checks the signed-in handle outside the menu and rejects conflicting identities', (t) => {
  const p = editorFixture(t, accounts, 'https://x.com/home')
  const check = () => p.run(undefined, { mode: 'check', expected: { account: '@second' } }).verified
  p.document.querySelector('[tabindex="-1"] span').setAttribute('data-active-account', '')
  assert.equal(check(), undefined)
  const current = p.document.querySelector('#current')
  current.textContent = '@second'
  assert.equal(check(), 'account')
  current.parentElement.setAttribute('aria-busy', 'true')
  assert.equal(check(), undefined)
  current.parentElement.removeAttribute('aria-busy')
  current.insertAdjacentHTML('afterend', '<span>@other</span>')
  assert.equal(check(), undefined)
  current.nextElementSibling.hidden = true
  assert.equal(check(), 'account')
  p.document.body.insertAdjacentHTML('beforeend', '<header data-active-account>@other</header>')
  assert.equal(check(), undefined)
})
