import assert from 'node:assert/strict'

// Only the container has a button role. The site delegates clicks to individual
// rows, some of which are deliberately outside the normal tab order.
export const accounts = `
<nav><button data-testid="SideNav_AccountSwitcher_Button" aria-label="Account menu">
  <span>Paper Studio</span><span id="current">@first</span></button>
  <a href="/compose/post" aria-label="Post">Post</a></nav>
<div role="menu" data-testid="Dropdown">
  <div role="button" data-testid="AccountSwitcher_AccountList">
    <div data-testid="UserCell"><b>Paper Studio</b><span>@first</span></div>
    <div data-testid="UserCell" tabindex="-1"><b>Paper Studio</b><span>@second</span></div>
    <div data-testid="AccountSwitcher_SwitchToAccountButton"><span>@third</span></div>
  </div>
  <button>Add account</button><button>Log out @first</button>
</div>`

const html = `<!doctype html><meta charset="utf-8">
<style>[data-testid] { padding: 6px }</style>
${accounts}
<script>
const menu = document.querySelector('[role=menu]')
const current = document.querySelector('#current')
const list = menu.firstElementChild
const switches = window.switches = []
current.textContent = sessionStorage.getItem('account') || '@first'
menu.hidden = true
document.querySelector('nav button').onclick = () => { menu.hidden = false }
list.addEventListener('click', event => {
  const row = event.target.closest('[data-testid]')
  const name = row.querySelector('span').textContent
  switches.push(name)
  row.querySelector('span').setAttribute('data-active-account', '')
  if (name === '@third') return // An optimistic check mark, with no actual switch.
  menu.hidden = true
  setTimeout(() => {
    sessionStorage.setItem('account', name)
    current.textContent = name
  }, 150)
})
document.querySelector('a').onclick = event => {
  event.preventDefault()
  document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><textarea aria-label="Post text"></textarea><button disabled>Post</button></div>')
}
</script>`

export async function xAccountChecks({ ctx, e, click, until, popupOpen }) {
  const url = 'https://x.com/account-test'
  await ctx.route(url, (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }))
  await popupOpen()
  const { task, state } = await e.cli(['start', url, 'Check account choices', '--interact'])
  assert.equal(state, 'approval')
  const competing = await e.cli([
    'start',
    'https://www.twitter.com/account-test',
    'Other account',
    '--interact',
  ])
  assert.equal(competing.code, 'busy', JSON.stringify(competing))
  assert.deepEqual(competing.issues, ['shared_session'])
  assert.equal(competing.task, undefined)
  await until(`!!document.querySelector('.tile[data-task="${task}"] [data-op=approve]:enabled')`)
  await click('approve', task)
  const cli = (op, ...args) => e.cli([op, task, ...args])
  const batch = (id, steps) => e.cli(['batch', task, id], JSON.stringify(steps))
  assert.equal((await cli('wait', '10')).state, 'running')
  const open = [
    ['click', 'Account menu'],
    ['expect', { control: '@second', role: 'button' }, 3],
  ]
  const select = (name) => [
    ['click', name],
    ['expect', { account: name }, 1],
  ]
  const opened = await batch('menu', open)
  assert.equal(opened.outcome, 'ready', JSON.stringify(opened))
  const page = ctx.pages().find((p) => p.url() === url)
  const rows = (await cli('refs', '@')).controls.filter((c) => c.label.startsWith('@'))
  assert.deepEqual(
    rows.map((c) => c.label),
    ['@first', '@second', '@third'],
  )
  assert.equal(new Set(rows.map((c) => c.ref)).size, 3)
  assert.equal((await batch('wrong', select('@third'))).outcome, 'timeout')
  assert.equal(await page.locator('#current').textContent(), '@first')
  const switched = await batch('switch', select('@second'))
  assert.equal(switched.outcome, 'ready', JSON.stringify(switched))
  assert.equal(await page.locator('#current').textContent(), '@second')
  assert.deepEqual(await page.evaluate(() => window.switches), ['@third', '@second'])
  await page.reload()
  assert.equal(await page.locator('#current').textContent(), '@second')
  assert.equal((await batch('reopen', open)).outcome, 'ready')
  assert.equal((await batch('unchanged', select('@second'))).code, 'stale')
  assert.deepEqual(await page.evaluate(() => window.switches), [])
  const compose = await batch('compose', [
    ['click', 'Post'],
    ['expect', { control: 'Post text', role: 'textbox' }, 3],
  ])
  assert.equal(compose.outcome, 'ready', JSON.stringify(compose))
  const field = (await cli('refs', 'Post text')).controls[0].ref
  await page.locator('#current').evaluate((node) => {
    node.textContent = '@first'
  })
  assert.equal((await cli('field', field)).code, 'stale')
  assert.equal((await e.cli(['fill', task, field, 'wrongowner'], 'Never write this')).code, 'stale')
  assert.equal(await page.locator('textarea').inputValue(), '')
  assert.equal((await cli('status')).submission, undefined)
  assert.equal((await cli('finish')).kept, false)
}
