import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { Script } from 'node:vm'
import { execute } from '../dist/extension/page.js'

const origin = 'https://catalog.test'
function fixture(t, html) {
  const doc = new JSDOM(
    '<!doctype html><title>Personal inbox (3)</title><link rel="icon" href="a.ico"><body>' + html,
    { url: origin + '/items', runScripts: 'outside-only', pretendToBeVisual: true },
  )
  t.after(() => doc.window.close())
  const { window: w } = doc
  const d = w.document
  const rect = { top: 10, left: 20, width: 60, height: 30, bottom: 40, right: 80 }
  w.HTMLElement.prototype.getBoundingClientRect = () => rect
  w.HTMLElement.prototype.getClientRects = function () {
    return this.style.display === 'none' ? [] : [rect]
  }
  w.HTMLElement.prototype.checkVisibility = function () {
    return !this.closest('[style*="none"],[style*="hidden"]')
  }
  Object.defineProperty(w.HTMLElement.prototype, 'innerText', {
    get() {
      return this.textContent
    },
  })
  let hit
  d.elementFromPoint = () => hit
  const compiled = new Script('(' + execute.toString() + ')').runInContext(doc.getInternalVMContext())
  const run = (mode = 'read', args = {}) => compiled({ origin, mode, view: 'abcd', ...args })
  return {
    d,
    w,
    run,
    point: (selector) => {
      hit = d.querySelector(selector)
    },
  }
}

test('snapshot does not expose input values, login, secrets, hidden fields or query URLs', (t) => {
  const { d, run } = fixture(
    t,
    `
    <h1>Example table</h1>
    <p>Call 12345678901</p>
    <p>https://intranet.test/account?secret=special</p>
    <p>contact@example.org</p>
    <div hidden>hiddenStuff</div>
    <div style="display:none">hiddenStuff</div>
    <div contenteditable="true">privateDraft</div>
    <form><input type="password" value="privValue"><button>Search Login</button></form>
    <input type="hidden" name="secret" value="hiddenStuff">
    <input type="search" aria-label="password" value="unsafePass">
    <input type="search" autocomplete="one-time-code" aria-label="Search">
    <input type="search" aria-label="Search catalog" value="existingText">
    <textarea>privateDraft</textarea>
    <button>Delete all</button><button>Publish</button>
    <button>Search</button><button disabled>Next</button>
    <a href="https://elsewhere.test/">View</a>
    <a href="/docs">Docs</a>
    <a href="javascript:void(0)">Unsafe</a>
    <a href="/delete">Details</a>
    <a target="_blank" href="/tab">Details</a>`,
  )
  const head = d.head.outerHTML
  const out = run()
  assert.equal(out.ok, true)
  const body = JSON.stringify(out.page)
  for (const v of [
    'hiddenStuff',
    'privateDraft',
    'privValue',
    'existingText',
    'unsafePass',
    'special',
    '12345678901',
    'contact@example.org',
  ]) {
    assert.ok(!body.includes(v), v)
  }
  assert.equal(out.page.controls.map((o) => o.role).join(','), 'searchbox,button,link')
  assert.equal(d.head.outerHTML, head)
  assert.equal(run('read', { origin: 'https://elsewhere.test' }).code, 'scope')
})

test('only a fresh, still visible and unobscured element can be clicked once', (t) => {
  const { d, run, point } = fixture(t, '<button>Search</button><span>Cover</span>')
  let clicks = 0
  d.querySelector('button').addEventListener('click', () => clicks++)
  const ref = run().page.controls[0].ref
  point('span')
  assert.equal(run('click', { ref }).code, 'blocked')
  run()
  point('button')
  assert.ok(run('click', { ref }).ok)
  assert.equal(run('click', { ref }).code, 'stale')
  assert.equal(clicks, 1)
  run()
  d.querySelector('button').textContent = 'Delete'
  assert.equal(run('click', { ref }).code, 'stale')
  assert.equal(clicks, 1)
})

test('a replaced element or navigated document cannot inherit a reference', (t) => {
  const { d, w, run, point } = fixture(t, '<button>Search</button>')
  const ref = run().page.controls[0].ref
  d.querySelector('button').replaceWith(d.querySelector('button').cloneNode(true))
  point('button')
  assert.equal(run('click', { ref }).code, 'stale')
  run()
  w.history.replaceState({}, '', '/new')
  assert.equal(run('click', { ref }).code, 'stale')
})

test('ordinary input and select fire bounded native events, without echoing the field', (t) => {
  const { d, run, point } = fixture(
    t,
    `
    <input type="search" placeholder="查找">
    <select aria-label="筛选"><option>One</option><option>Two</option></select>`,
  )
  let inputs = 0,
    changes = 0
  d.body.addEventListener('input', () => inputs++)
  d.body.addEventListener('change', () => changes++)
  point('input')
  const fill = run('fill', { ref: run().page.controls[0].ref, value: 'Sample Query' })
  assert.ok(fill.ok)
  assert.ok(!JSON.stringify(fill).includes('Sample Query'))
  assert.equal(d.querySelector('input').value, 'Sample Query')
  point('select')
  assert.ok(run('select', { ref: run().page.controls[1].ref, value: 'Two' }).ok)
  assert.equal(d.querySelector('select').value, 'Two')
  assert.equal(inputs, 2)
  assert.equal(changes, 2)
})

test('large documents are truncated, control pages stay bounded', (t) => {
  const { run } = fixture(t, '<button>Query</button>'.repeat(82) + '<p>ordinary text</p>'.repeat(900))
  const a = run().page
  assert.equal(a.controls.length, 40)
  assert.equal(a.next, 40)
  assert.equal(a.truncated, true)
  assert.ok(a.text.length <= 8000)
  assert.equal(run('read', { offset: 80 }).page.controls.length, 2)
  assert.ok(JSON.stringify(a).length < 20000)
})

test('forms, disabled buttons and deliberate dangerous action labels require a person', (t) => {
  const { run } = fixture(
    t,
    `
    <form><button>Search</button></form>
    <button type="reset">Search</button>
    <input type="submit" value="Search">
    <button>查询并支付</button><button>Save and search</button>
    <button role="button" aria-disabled="true">View</button>
    <button type="button">确定</button>
    <a download href="/blob">Details</a>
    <a href="https://catalog.test:8443/doc">View</a>
    <a href="/doc?k=value">View</a>
    <input type="text" autocomplete="cc-number" aria-label="Search">
    <div role="dialog"><button>Query</button></div>`,
  )
  assert.equal(run().page.controls.length, 0)
})

test('password and one-time-code form associations include controls outside the form', (t) => {
  const { run } = fixture(
    t,
    `<form id="login"><input type="password"></form>
    <input form="login" type="search" aria-label="Search">
    <form id="other"><button type="button">Search</button></form>
    <input form="other" autocomplete="one-time-code">
    <label for="find">Verification code</label><input id="find" type="search" aria-label="Search">`,
  )
  assert.deepEqual(Array.from(run().page.controls), [])
})
test('a hidden option, a disabled group and an ambiguous long list are never selected', (t) => {
  const { run, point } = fixture(
    t,
    `<select aria-label="Filter">
    <option>One</option><option hidden>Hidden</option>
    <optgroup disabled><option>Blocked</option></optgroup>
    ${'<option>More</option>'.repeat(14)}<option>One</option></select>`,
  )
  const [control] = run().page.controls
  assert.ok(!control.options.includes('Hidden') && !control.options.includes('Blocked'))
  point('select')
  assert.equal(run('select', { ref: control.ref, value: 'One' }).ok, false)
})
test('changing a link destination through base invalidates the previous action', (t) => {
  const { d, run, point } = fixture(t, '<base href="/one/"><a href="detail">View</a>')
  const [control] = run().page.controls
  point('a')
  d.querySelector('base').href = '/two/'
  let clicks = 0
  d.querySelector('a').onclick = (e) => {
    e.preventDefault()
    clicks++
  }
  assert.equal(run('click', { ref: control.ref }).code, 'stale')
  assert.equal(clicks, 0)
})

test('a changed select value cannot inherit a label from an old view', (t) => {
  const { run, d, point } = fixture(
    t,
    '<select aria-label="Filter"><option>Recent</option><option value="one">Popular</option></select>',
  )
  const [control] = run().page.controls
  d.querySelectorAll('option')[1].value = 'two'
  point('select')
  assert.equal(run('select', { ref: control.ref, value: 'Popular' }).code, 'stale')
  assert.equal(d.querySelector('select').selectedIndex, 0)
})

test('a truncated paragraph stays well-formed and pagination stops at a safe limit', (t) => {
  const { run } = fixture(t, '<p>' + '中'.repeat(1023) + '😀</p>' + '<button>Next</button>'.repeat(550))
  const page = run('read', { offset: 500 }).page
  assert.equal(page.next, undefined)
  assert.ok(page.truncated)
  assert.ok(page.text.isWellFormed())
  assert.equal(page.controls.length, 40)
})

test('control-only reads keep the preview and checks still compare sanitized visible text', (t) => {
  const { run } = fixture(t, '<h1>Catalog</h1><p>Old</p><button>Query</button><p>New</p><p>Later</p>')
  const controls = run('read', { controlsOnly: true, viewport: true })
  const all = run('read', { viewport: true })
  assert.equal(controls.page.text, '')
  assert.deepEqual(controls.lines, all.lines)
  assert.deepEqual(controls.page.controls, all.page.controls)
  const result = run('check', { expected: 'New' }).page
  assert.ok(result.text.includes('New'))
  assert.ok(!result.text.includes('Later'))
})
