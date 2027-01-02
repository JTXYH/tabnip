import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { Script } from 'node:vm'
import { Driver } from '../dist/extension/driver.js'
import { protocolLimits } from '../dist/extension/limits.js'
import { execute } from '../dist/extension/page.js'
import { random } from '../dist/extension/protocol.js'

const origin = 'https://catalog.test'
function fixture(t, html, origin = 'https://catalog.test') {
  const doc = new JSDOM(
    '<!doctype html><title>Personal inbox (3)</title><link rel="icon" href="a.ico"><body>' + html,
    { url: origin + '/items', runScripts: 'outside-only', pretendToBeVisual: true },
  )
  t.after(() => doc.window.close())
  const { window: w } = doc
  const d = w.document
  w.TextEncoder ??= TextEncoder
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
    set(text) {
      this.textContent = text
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

test('visibility describes only empty observations, never a filtered-out control', (t) => {
  const { run, d } = fixture(t, '')
  assert.equal(run().visibility, 'visible')
  Object.defineProperty(d, 'visibilityState', { value: 'hidden' })
  assert.equal(run().visibility, 'hidden')
  assert.equal(run('read', { controlsOnly: true }).visibility, undefined)
  d.body.innerHTML = '<input aria-label="Title">'
  const filtered = run('read', { matchLabel: 'Different' })
  assert.equal(filtered.page.controls.length, 0)
  assert.equal(filtered.visibility, undefined)
  assert.equal(run().page.controls.length, 1)
})

test('only the foreground modal owns refs, including when it opens or closes without a read', (t) => {
  const { run, d, point } = fixture(
    t,
    '<textarea aria-label="Background"></textarea><input type="file" hidden>' +
      '<div role="dialog" aria-modal="true"></div>' +
      '<div role="dialog" aria-modal="true" hidden><button>Old</button></div>' +
      '<div id="panel" role="dialog" aria-modal="true" hidden>' +
      '<h2>Markup</h2><textarea aria-label="Source"></textarea><button>Insert</button></div>',
  )
  const panel = d.querySelector('#panel')
  const background = run().page.controls[0].ref
  panel.hidden = false
  point('#panel textarea')
  const field = (ref) => run('receipt', { detail: 'field', ref })
  assert.equal(field(background).code, 'stale')
  assert.equal(run('fill', { ref: background, value: 'wrong' }).code, 'stale')
  const read = run('read', { refs: true }).page
  assert.deepEqual(
    Array.from(read.controls, (c) => [c.label, c.inDialog]),
    [
      ['Source', true],
      ['Insert', true],
    ],
  )
  assert.equal(read.text, 'Markup\nInsert')
  assert.equal(run('read', { filter: 'missing' }).filteredOut, true)
  const { ref } = run().page.controls[0]
  panel.hidden = true
  point('textarea')
  assert.equal(field(ref).code, 'stale')
  assert.equal(run('fill', { ref, value: 'wrong' }).code, 'stale')
  assert.equal(run().page.controls[0].label, 'Background')
  assert.equal(d.querySelector('textarea').value, '')
})

test('named focused portal dialogs isolate real modal controls without aria-modal', (t) => {
  const { run, d, w } = fixture(
    t,
    '<main id="app"><button id="outside">Background</button><input aria-label="Other editor"></main>' +
      '<div id="shade" style="position:fixed" hidden></div>' +
      '<div id="portal" role="presentation" style="position:fixed;pointer-events:none" hidden>' +
      '<div style="display:contents;pointer-events:none"><div style="display:contents">' +
      '<div id="dialog" role="dialog" aria-labelledby="title" tabindex="-1" style="pointer-events:auto">' +
      '<h2 id="title">Drafts</h2><button id="back" aria-label="Back">Back</button>' +
      '<a role="tab" href="/items">Unsent posts</a><p>Hold that thought</p></div></div></div></div>',
  )
  // The DOM simulator must reflect browser layout: display:contents and
  // pointer-events:none on ancestors do not hide hit-tested descendants.
  w.HTMLElement.prototype.checkVisibility = function () {
    return !this.closest('[style*="display:none"],[style*="visibility:hidden"]')
  }
  const app = d.querySelector('#app'),
    portal = d.querySelector('#portal')
  const shade = d.querySelector('#shade'),
    dialog = d.querySelector('#dialog')
  const back = d.querySelector('#back'),
    outside = d.querySelector('#outside')
  const full = () => ({
    left: 0,
    top: 0,
    right: w.innerWidth,
    bottom: w.innerHeight,
    width: w.innerWidth,
    height: w.innerHeight,
  })
  app.getBoundingClientRect = portal.getBoundingClientRect = shade.getBoundingClientRect = full
  const bounds = () => ({ left: 200, top: 100, right: 600, bottom: 500, width: 400, height: 400 })
  dialog.getBoundingClientRect = back.getBoundingClientRect = bounds
  let block = false,
    hit = back,
    count = 0
  d.elementFromPoint = (x) => (x < 100 ? (block ? shade : outside) : hit)
  back.onclick = () => count++
  const page = () => run('read', { refs: true }).page
  const labels = () => Array.from(page().controls, (c) => c.label)
  const before = page().controls.find((c) => c.label === 'Background').ref
  portal.hidden = false
  // Portal and name/focus alone are ordinary non-modal UI.
  dialog.focus()
  assert.ok(labels().includes('Background'))
  // Variant 1: a true backdrop stops background interaction.
  shade.hidden = false
  block = true
  assert.equal(run('click', { ref: before }).code, 'stale')
  let modal = page()
  assert.deepEqual(
    Array.from(modal.controls, (c) => c.label),
    ['Back', 'Unsent posts'],
  )
  assert.ok(modal.controls.every((c) => c.inDialog))
  assert.match(modal.text, /Hold that thought/)
  assert.doesNotMatch(modal.text, /Background/)
  assert.equal(run('click', { ref: modal.controls[0].ref }).ok, true)
  assert.equal(count, 1)
  // Variant 2: an aria-hidden/inert background application next to a portal.
  shade.hidden = true
  block = false
  app.setAttribute('aria-hidden', 'true')
  dialog.focus()
  modal = page()
  assert.deepEqual(
    Array.from(modal.controls, (c) => c.label),
    ['Back', 'Unsent posts'],
  )
  assert.ok(modal.controls.every((c) => c.inDialog))
  const prior = modal.controls[0].ref
  // A removed modal or a different panel must invalidate the old reference.
  dialog.replaceWith(dialog.cloneNode(true))
  assert.equal(run('click', { ref: prior }).code, 'stale')
  assert.equal(count, 1)
})

test('implicit modal inference rejects explicit non-modal, non-blocking or hidden portals', (t) => {
  const { run, d, w } = fixture(
    t,
    '<main><button>Background</button></main><div id="shade" style="position:fixed"></div>' +
      '<div id="portal" style="position:fixed"><div id="panel" tabindex="-1" role="dialog" aria-label="Inspector"><button>Inside</button></div></div>',
  )
  const panel = d.querySelector('#panel'),
    shade = d.querySelector('#shade')
  const portal = d.querySelector('#portal'),
    inside = panel.querySelector('button')
  const full = () => ({
    left: 0,
    top: 0,
    right: w.innerWidth,
    bottom: w.innerHeight,
    width: w.innerWidth,
    height: w.innerHeight,
  })
  shade.getBoundingClientRect = portal.getBoundingClientRect = full
  portal.getBoundingClientRect = () => ({ ...full(), right: 100 })
  d.elementFromPoint = (x) => (x === w.innerWidth * 0.05 ? shade : inside)
  panel.focus()
  const labels = () => Array.from(run('read', { refs: true }).page.controls, (c) => c.label)
  assert.ok(labels().includes('Background'))
  portal.getBoundingClientRect = full
  panel.setAttribute('aria-modal', 'false')
  assert.ok(labels().includes('Background'))
  panel.removeAttribute('aria-modal')
  panel.removeAttribute('aria-label')
  assert.ok(labels().includes('Background'))
  panel.setAttribute('aria-label', 'Inspector')
  panel.hidden = true
  assert.ok(labels().includes('Background'))
  panel.hidden = false
  d.querySelector('main button').focus()
  assert.ok(labels().includes('Background'))
})

test('an unchanged rendered account can recover after a modal hydration gap without authorizing a write during that gap', (t) => {
  for (const origin of ['https://catalog.test', 'https://x.com']) {
    for (const variant of ['same', 'changed', 'replaced', 'duplicate', 'inert', 'detached', 'expired']) {
      const owner = origin.endsWith('x.com')
        ? '<button data-testid="SideNav_AccountSwitcher_Button"><span>@writer</span></button>'
        : '<header data-current-account="writer">Writer</header>'
      const { run, d, point, w } = fixture(
        t,
        '<div id="account">' +
          owner +
          '</div><button id="wait">Waiting</button>' +
          '<div role="dialog" id="wrapper"><div role="dialog" aria-modal="true" id="panel" hidden>' +
          '<h2>Drafts</h2><button id="back">Back</button></div></div>',
        origin,
      )
      const marker = d.querySelector('#account').firstElementChild
      const wrap = d.querySelector('#account'),
        panel = d.querySelector('#panel')
      let clicks = 0
      d.querySelector('#wait').onclick = () => clicks++
      d.querySelector('#back').onclick = () => clicks++
      const read = () => run('read', { refs: true }).page.controls
      const action = (label) => run('click', { ref: read().find((c) => c.label === label).ref })
      point('#wait')
      assert.ok(read().some((c) => c.label === 'Waiting'))
      wrap.setAttribute('aria-hidden', 'true')
      if (variant === 'changed') {
        if (origin.endsWith('x.com')) marker.querySelector('span').textContent = '@other'
        else marker.dataset.currentAccount = 'other'
      } else if (variant === 'replaced') marker.replaceWith(marker.cloneNode(true))
      else if (variant === 'duplicate') wrap.append(marker.cloneNode(true))
      else if (variant === 'inert') wrap.setAttribute('inert', '')
      else if (variant === 'detached') marker.remove()
      // This is the real loading gap: the old account is AX-suppressed,
      // but the new modal is not yet visible/hit-tested. No click allowed.
      point('#wait')
      assert.equal(action('Waiting').code, 'stale', origin + ' ' + variant)
      assert.equal(clicks, 0)
      if (variant === 'changed') {
        if (origin.endsWith('x.com')) marker.querySelector('span').textContent = '@writer'
        else marker.dataset.currentAccount = 'writer'
      } else if (variant === 'replaced') wrap.replaceChildren(marker)
      else if (variant === 'duplicate') wrap.replaceChildren(marker)
      else if (variant === 'inert') wrap.removeAttribute('inert')
      else if (variant === 'detached') wrap.append(marker)
      if (variant === 'expired') {
        const then = w.Date.now()
        w.Date.now = () => then + 16_000
      }
      panel.hidden = false
      point('#back')
      const result = action('Back')
      assert.equal(result.ok, variant === 'same', origin + ' ' + variant + ' ' + JSON.stringify(result))
      assert.equal(clicks, variant === 'same' ? 1 : 0)
    }
  }
})

test('a picker and unnamed button cannot mask an inaccessible or loading editor', (t) => {
  const { run, d, point } = fixture(
    t,
    '<div role="dialog" aria-modal="true"><input type="file" hidden><button></button></div>',
  )
  point('button')
  const panel = d.querySelector('div')
  for (const args of [
    {},
    { controlsOnly: true, refs: true, filter: 'textbox' },
    { textOnly: true, filter: 'markup' },
  ])
    assert.equal(run('read', args).unreadable, 'unreadable_dialog')
  assert.equal(run('read', { refs: true, filter: 'file' }).page.controls[0].role, 'file')
  const frame = surface(d.createElement('iframe'))
  frame.setAttribute('sandbox', 'allow-same-origin')
  panel.append(frame)
  point('iframe')
  assert.equal(run().unreadable, 'restricted_frame')
  frame.remove()
  point('button')
  panel.setAttribute('aria-hidden', 'true')
  panel.append(d.createElement('textarea'))
  assert.equal(run().unreadable, 'hidden_content')
  panel.removeAttribute('aria-hidden')
  assert.equal(run().unreadable, undefined)
})

test('visibility diagnostics do not return labels, identifiers, or the obscured draft', (t) => {
  const { run, d, point } = fixture(
    t,
    '<div aria-hidden="true"><div role="dialog"><textarea id="private-name" aria-label="Private label">Private value</textarea></div></div>',
  )
  point('textarea')
  d.querySelector('textarea').focus()
  const result = run('read', { refs: true })
  assert.equal(result.unreadable, 'hidden_content')
  for (const flag of ['hidden_focus', 'dialog_parent_hidden', 'editor_focused', 'editor_exposed'])
    assert.ok(result.issues.includes(flag), flag)
  assert.doesNotMatch(JSON.stringify(result), /private/i)
  assert.equal(result.page.controls.length, 0)
})

test('a misplaced ARIA flag requires live editor focus, geometry, and a distinct blocking layer', (t) => {
  const { d, run, w } = fixture(
    t,
    '<h1>Main text</h1><button id="prior">Background</button>' +
      '<div id="shade" style="position:fixed"></div>' +
      '<section style="position:absolute" aria-hidden="true"><label>Source<textarea></textarea></label>' +
      '<button>Insert</button><select aria-label="Format"><option>Plain</option></select>' +
      '<p>Preview</p><div aria-hidden="true"><button>Hidden</button></div>' +
      '<input type="password" aria-label="Password"></section>',
  )
  const root = d.querySelector('section')
  const editor = d.querySelector('textarea')
  const shade = d.querySelector('#shade')
  const page = () => run('read', { refs: true }).page
  const labels = () => Array.from(page().controls, (c) => c.label)
  const background = page().controls[0].ref
  const field = (ref) => run('receipt', { detail: 'field', ref })
  const full = () => ({ left: 0, top: 0, right: w.innerWidth, bottom: w.innerHeight })
  let outside = shade,
    target = editor
  d.elementFromPoint = (_x, y) => (y === w.innerHeight / 2 ? outside : target)
  shade.getBoundingClientRect = full
  assert.deepEqual(labels(), ['Background'])
  editor.focus()
  target = shade
  assert.deepEqual(labels(), ['Background'])
  target = editor
  shade.getBoundingClientRect = () => ({ left: 0, top: 0, right: 80, bottom: 60 })
  assert.deepEqual(labels(), ['Background'])
  shade.getBoundingClientRect = full
  assert.equal(field(background).code, 'stale')
  const dialog = page()
  assert.deepEqual(
    Array.from(dialog.controls, (c) => [c.label, c.inDialog]),
    [
      ['Source', true],
      ['Insert', true],
      ['Format', true],
    ],
  )
  assert.doesNotMatch(JSON.stringify(dialog), /Background|Hidden|Password|Main text/)
  const ref = dialog.controls[0].ref
  editor.blur()
  assert.equal(field(ref).field.status, 'empty')
  outside = shade.cloneNode()
  outside.getBoundingClientRect = full
  d.body.append(outside)
  assert.equal(field(ref).code, 'stale')
  assert.deepEqual(labels(), ['Background'])
  editor.focus()
  assert.equal(page().controls[0].label, 'Source')
  d.querySelector('#prior').focus()
  assert.deepEqual(labels(), ['Background'])
  for (const attr of ['hidden', 'inert']) {
    root.setAttribute(attr, '')
    editor.focus()
    assert.deepEqual(labels(), ['Background'])
    root.removeAttribute(attr)
  }
  editor.setAttribute('aria-hidden', 'true')
  assert.deepEqual(labels(), ['Background'])
})

test('fill reports the specific obstruction without retrying or replacing protected content', (t) => {
  const { run, d, point } = fixture(
    t,
    '<div contenteditable="true" aria-label="Body"><span contenteditable="false">Reserved</span></div><textarea></textarea>',
  )
  const fill = () => run('fill', { ref: run().page.controls[0].ref, value: 'New text' })
  point('div')
  const blocked = fill()
  assert.equal(blocked.code, 'blocked')
  assert.ok(blocked.issues.includes('protected_region'))
  assert.doesNotMatch(JSON.stringify(blocked), /Reserved|New text/)
  point('textarea')
  assert.ok(fill().issues.includes('covered'))
  assert.equal(d.querySelector('div').textContent, 'Reserved')
})

function surface(el, height = 540) {
  Object.defineProperties(el, {
    clientWidth: { value: 900 },
    clientHeight: { value: height },
    scrollHeight: { value: height * 3, configurable: true },
  })
  el.scrollBy = ({ top }) => {
    el.scrollTop = Math.max(0, Math.min(el.scrollHeight - height, el.scrollTop + top))
  }
  return el
}
function scroll(f, direction = 'down') {
  const { view } = f.run().page
  return f.run('scroll', { view, direction })
}

test('scroll reports both edges without requesting manual control or reusing a view', (t) => {
  const f = fixture(t, '<main>hello</main>')
  f.point('main')
  assert.equal(scroll(f).scroll, 'none')
  const root = surface(f.d.documentElement)
  Object.defineProperty(f.d, 'scrollingElement', { value: root })
  assert.equal(scroll(f, 'up').scroll, 'top')
  assert.equal(scroll(f).scroll, 'page')
  assert.equal(root.scrollTop, 432)
  assert.equal(f.run('scroll', { direction: 'down' }).code, 'stale')
  root.scrollTop = 1080
  assert.equal(scroll(f).scroll, 'bottom')
  assert.equal(scroll(f, 'up').scroll, 'page')
  assert.equal(root.scrollTop, 648)
})

test('scroll targets a visible reading pane, ignores editors, and never guesses between equal panes', (t) => {
  const f = fixture(
    t,
    '<main style="overflow-y:auto"><p>entry</p></main><section style="overflow-y:scroll"></section><textarea></textarea>',
  )
  const main = surface(f.d.querySelector('main'))
  const second = surface(f.d.querySelector('section'))
  const editor = surface(f.d.querySelector('textarea'))
  editor.style.overflowY = 'auto'
  f.point('p')
  assert.equal(scroll(f).scroll, 'region')
  assert.equal(main.scrollTop, 432)
  assert.equal(second.scrollTop, 0)
  f.point('textarea')
  assert.equal(scroll(f).scroll, 'none')
  assert.equal(editor.scrollTop, 0)
  f.d.elementFromPoint = (x) =>
    x < f.w.innerWidth * 0.45 ? main : x > f.w.innerWidth * 0.55 ? second : null
  assert.equal(scroll(f).scroll, 'ambiguous')
  assert.equal(main.scrollTop, 432)
  assert.equal(second.scrollTop, 0)
})

test('scroll geometry alone cannot qualify an unrelated document for reading', (t) => {
  const top = fixture(t, '<iframe></iframe>')
  const frame = surface(top.d.querySelector('iframe'))
  top.point('iframe')
  const child = fixture(t, '<button>frame content</button><section>frame text</section>')
  const root = surface(child.d.documentElement)
  child.point('section')
  Object.defineProperties(frame, {
    contentDocument: { value: child.d, configurable: true },
    offsetWidth: { value: 900 },
    offsetHeight: { value: 540 },
  })
  assert.doesNotMatch(JSON.stringify(top.run().page), /frame content|frame text/)
  assert.equal(scroll(top).scroll, 'frame')
  assert.equal(root.scrollTop, 432)
  frame.setAttribute('sandbox', '')
  assert.equal(scroll(top).scroll, 'unavailable')
  frame.removeAttribute('sandbox')
  for (const site of ['http://catalog.test', 'https://catalog.test:8443', 'https://other.test']) {
    const other = fixture(t, '<p>private</p>', site)
    const area = surface(other.d.documentElement)
    Object.defineProperty(frame, 'contentDocument', { value: other.d })
    assert.equal(scroll(top).scroll, 'unavailable')
    assert.equal(area.scrollTop, 0)
  }
  Object.defineProperty(frame, 'contentDocument', { value: null })
  assert.equal(scroll(top).scroll, 'unavailable')
  assert.equal(root.scrollTop, 432)
})

test('HTTP custom-port pages allow reads, local edits, GET forms and exact-origin links only', (t) => {
  const site = 'http://localhost:8080'
  const { d, run, point } = fixture(
    t,
    '<form action="/find"><input name="q" type="search" aria-label="Product"><button>查询</button></form>' +
      '<a href="/docs">Same</a><a href="http://localhost:8081/docs">Other port</a>' +
      '<a href="https://localhost:8080/docs">Other scheme</a><a href="blob:http://localhost:8080/id">Blob</a>',
    site,
  )
  assert.equal(run('read', { origin: 'http://localhost:8081' }).code, 'scope')
  const read = run()
  assert.equal(read.ok, true)
  assert.deepEqual(
    Array.from(
      read.page.controls.filter((c) => c.role === 'link'),
      (c) => c.label,
    ),
    ['Same'],
  )
  point('input')
  assert.ok(run('fill', { ref: read.page.controls[0].ref, value: 'Sample' }).ok)
  let submits = 0
  d.addEventListener('submit', (e) => {
    e.preventDefault()
    submits++
  })
  point('button')
  const ref = () => run().page.controls.find((c) => c.role === 'button')?.ref
  assert.ok(run('click', { ref: ref() }).ok)
  assert.equal(submits, 1)
  d.querySelector('form').action = 'http://localhost:8081/find'
  assert.equal(ref(), undefined)
})

test('a delayed injection rechecks the tab with Chrome before reading or writing', async (t) => {
  const { d, w, run, point } = fixture(t, '<input type="search" placeholder="Search">')
  point('input')
  const ref = run().page.controls[0].ref
  let allowed = false
  w.chrome = {
    runtime: {
      sendMessage: async (msg) => {
        assert.equal(JSON.stringify(msg), '{"op":"task-access"}')
        return allowed
      },
    },
  }
  assert.equal((await run('read', { checkOwnership: true })).code, 'scope')
  assert.equal((await run('fill', { ref, value: 'Sample', checkOwnership: true })).code, 'scope')
  assert.equal(d.querySelector('input').value, '')
  allowed = true
  assert.equal((await run('read', { checkOwnership: true })).ok, true)
})

test('snapshot preserves visible contact details and addresses without disclosing form values or hidden fields', (t) => {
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
  for (const v of ['hiddenStuff', 'privateDraft', 'privValue', 'existingText', 'unsafePass']) {
    assert.ok(!body.includes(v), v)
  }
  for (const value of [
    'https://intranet.test/account?secret=special',
    '12345678901',
    'contact@example.org',
  ])
    assert.ok(out.page.text.includes(value), value)
  const labels = Array.from(out.page.controls, (c) => c.label)
  for (const text of [
    'Search Login',
    'Delete all',
    'Publish',
    'Search catalog',
    'Search',
    'Docs',
    'Details',
  ])
    assert.ok(labels.includes(text))
  for (const text of ['Next', 'View', 'Unsafe']) assert.ok(!labels.includes(text))
  assert.equal(d.head.outerHTML, head)
  assert.equal(run('read', { origin: 'https://elsewhere.test' }).code, 'scope')
})

test('find, refs, options and field keep readable identifiers, filenames and URL parameters', (t) => {
  const id = '0123456789abcdef0123456789abcdef'
  const email = 'tab+123456@example.org'
  const filename = 'demo-12345678901.png'
  const url = `https://demo.test/go?q=${id}&user=${email}#part`
  const { run } = fixture(
    t,
    `<p>${id} ${email} ${filename}</p><button>${email}</button>` +
      `<select aria-label="File"><option>${filename}</option></select>` +
      `<input type="url" aria-label="Address" value="${url}">`,
  )
  const found = run('read', { textOnly: true, filter: id })
  assert.equal(found.page.text, `${id} ${email} ${filename}`)
  const matches = run('read', { refs: true, controlsOnly: true, filter: email }).page.controls
  assert.deepEqual(
    Array.from(matches, (c) => c.label),
    [email],
  )
  const { controls } = run().page
  assert.equal(controls.find((c) => c.label === 'File').options[0], filename)
  const ref = controls.find((c) => c.label === 'Address').ref
  assert.equal(run('receipt', { detail: 'field', ref }).field.value, url)
})

test('pointer checks bind the document, reference, phase, hit target and menu child', (t) => {
  const { run, point, d } = fixture(
    t,
    '<button><svg><title>More</title></svg></button><div role="treeitem"><a>Entry</a></div><aside>Other</aside>',
  )
  const [icon, item] = run().page.controls
  assert.equal(icon.label, 'More')
  point('button')
  assert.ok(run('hover', { ref: icon.ref }).pointer)
  assert.equal(run('hover', { ref: item.ref, pointerPhase: 'move' }).code, 'stale')
  assert.equal(run('click', { ref: icon.ref, pointerPhase: 'press' }).code, 'stale')
  point('aside')
  assert.equal(run('hover', { ref: icon.ref, pointerPhase: 'move' }).code, 'blocked')
  point('button')
  assert.equal(run('hover', { ref: icon.ref, pointerPhase: 'move' }).code, 'stale')
  run()
  point('a')
  assert.ok(run('click', { ref: item.ref }).pointer)
  assert.equal(run('click', { ref: item.ref, pointerPhase: 'move' }).point.x, 50)
  const leaf = d.querySelector('a')
  leaf.replaceWith(leaf.cloneNode(true))
  point('a')
  assert.equal(run('click', { ref: item.ref, pointerPhase: 'press' }).code, 'stale')
})

test('decorative menu icons do not force a mouse click on a named row', (t) => {
  const { run, point, d } = fixture(
    t,
    '<ul role="menu"><li role="menuitem" tabindex="-1"><i><svg><path/></svg></i><span>终端</span></li></ul>',
  )
  const item = d.querySelector('li')
  let clicks = 0
  item.addEventListener('click', () => clicks++)
  const { ref, label } = run().page.controls[0]
  assert.equal(label, '终端')
  point('path')
  assert.equal(run('click', { ref }).inputMode, 'dom')
  assert.equal(d.activeElement, item)
  assert.equal(clicks, 1)
  point('span')
  assert.ok(run('click', { ref: run().page.controls[0].ref, forcePointer: true }).pointer)
  assert.ok(run('hover', { ref: run().page.controls[0].ref }).pointer)
  assert.equal(clicks, 1)
})

test('a menu row that gains a nested link during focus is stale before dispatch', (t) => {
  const { run, point, d } = fixture(t, '<li role="menuitem" tabindex="-1"><span>数据库</span></li>')
  const item = d.querySelector('li')
  let clicks = 0
  item.addEventListener('click', () => clicks++)
  item.onfocus = () => {
    item.innerHTML = '<a href="/other">数据库</a>'
    point('a')
  }
  point('span')
  const result = run('click', { ref: run().page.controls[0].ref })
  assert.equal(result.code, 'stale')
  assert.equal(result.pointer, undefined)
  assert.equal(clicks, 0)
})

test('icon-only, expanding and delegated menu items retain pointer targeting', (t) => {
  for (const [attrs, body, hit] of [
    ['aria-label="Tools"', '<i><svg></svg></i>', 'i'],
    ['aria-expanded="false"', '<span>Tools</span>', 'span'],
    ['aria-haspopup="menu"', '<span>Tools</span>', 'span'],
    ['', '<a>Tools</a>', 'a'],
  ]) {
    const { run, point } = fixture(t, '<li role="menuitem" ' + attrs + '>' + body + '</li>')
    const { ref } = run().page.controls[0]
    point(hit)
    assert.ok(run('click', { ref }).pointer, attrs || body)
  }
})

test('a named icon button can open its own menu once through the DOM', (t) => {
  for (const tag of ['button type="button"', 'div role="button" tabindex="0"']) {
    const { run, point, d } = fixture(
      t,
      '<' +
        tag +
        ' aria-label="Create a board" aria-haspopup="menu"><span><svg><path/></svg></span></' +
        tag.split(' ')[0] +
        '>',
    )
    const el = d.querySelector('[aria-label]')
    const events = []
    el.addEventListener('click', (e) => events.push(e.isTrusted))
    point('path')
    const { ref } = run().page.controls[0]
    assert.equal(run('click', { ref }).inputMode, 'dom')
    assert.deepEqual(events, [false])
    assert.ok(run('click', { ref: run().page.controls[0].ref, forcePointer: true }).pointer)
    assert.deepEqual(events, [false])
  }
})

test('an automatic retry requires the original view, node, label, dialog and URL', (t) => {
  for (const change of ['none', 'view', 'replace', 'rename', 'dialog', 'route']) {
    const { run, w, d, point } = fixture(t, '<button>Details</button>')
    const button = d.querySelector('button')
    const first = run().page.controls[0]
    point('button')
    assert.equal(run('click', { ref: first.ref }).inputMode, 'dom')
    if (change === 'replace') button.replaceWith(button.cloneNode(true))
    if (change === 'rename') button.textContent = 'Other'
    if (change === 'dialog') {
      const dialog = d.createElement('div')
      dialog.setAttribute('role', 'dialog')
      d.body.append(dialog)
      dialog.append(button)
    }
    if (change === 'route') w.history.pushState({}, '', '/other')
    const { ref } = run('read', { view: 'second' }).page.controls[0]
    point('button')
    const result = run('click', { ref, view: 'second', retryView: change === 'view' ? 'old' : 'abcd' })
    assert.ok(result.ok, change)
    if (change === 'none') {
      assert.ok(result.pointer)
      assert.ok(result.fallback)
    } else assert.equal(result.inputMode, 'dom', change)
  }
})

test('a partial cover allows only a verified point on the same button before focus', (t) => {
  const { run, d } = fixture(t, '<button>Details</button><span>Cover</span>')
  const button = d.querySelector('button')
  const cover = d.querySelector('span')
  let events = 0
  button.onfocus = button.onclick = () => events++
  d.elementFromPoint = (x) => (x < 40 ? button : cover)
  const { ref } = run().page.controls[0]
  assert.ok(run('click', { ref }).fallback)
  assert.equal(run('click', { ref, pointerPhase: 'move' }).point.x, 35)
  d.elementFromPoint = () => cover
  assert.equal(run('click', { ref, pointerPhase: 'press' }).code, 'blocked')
  assert.equal(events, 0)
  d.elementFromPoint = () => button
  button.onfocus = () => {
    d.elementFromPoint = (x) => (x < 40 ? button : cover)
  }
  run()
  const blocked = run('click', { ref })
  assert.equal(blocked.code, 'blocked')
  assert.equal(blocked.pointer, undefined)
  assert.equal(events, 0)
})

test('pointer clicks reject nested actions and preserve regular submit handling', (t) => {
  const { run, point, d } = fixture(
    t,
    '<div role="menuitem"><a href="/elsewhere">Entry</a></div>' +
      '<div role="menuitem"><span role="button">Open</span></div>' +
      '<form><button aria-haspopup="menu">Send</button></form>',
  )
  const [item, , row, , submit] = run().page.controls
  point('a')
  assert.equal(run('click', { ref: item.ref }).code, 'blocked')
  run()
  point('span')
  assert.equal(run('click', { ref: row.ref }).code, 'blocked')
  let count = 0
  d.querySelector('form').onsubmit = (e) => {
    count++
    e.preventDefault()
  }
  run()
  point('button')
  assert.equal(run('click', { ref: submit.ref, forcePointer: true }).code, 'blocked')
  assert.equal(count, 0)
  run()
  assert.equal(run('click', { ref: submit.ref }).pointer, undefined)
  assert.equal(count, 1)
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

test('the extension strip alone does not obscure the target or bypass a page cover', (t) => {
  const { d, w, run } = fixture(t, '<button><span>Search</span></button><div>Cover</div>')
  const strip = d.createElement('div')
  const takeover = d.createElement('button')
  takeover.textContent = 'Take over'
  strip.attachShadow({ mode: 'closed' }).append(takeover)
  d.documentElement.append(strip)
  w[Symbol.for('Tabnip.strip')] = strip
  const button = d.querySelector('button')
  const child = button.firstElementChild
  const cover = d.body.querySelector('div')
  const clicks = []
  button.addEventListener('click', () => clicks.push('search'))
  takeover.addEventListener('click', () => clicks.push('takeover'))
  d.elementFromPoint = () => strip
  const click = (...stack) => {
    d.elementsFromPoint = () => stack
    const { page } = run()
    assert.equal(page.controls.length, 1)
    assert.ok(!page.text.includes('Take over'))
    return run('click', { ref: page.controls[0].ref })
  }
  assert.equal(click(strip, cover, child, button).code, 'blocked')
  assert.equal(click(strip).code, 'blocked')
  assert.ok(click(strip, child, button).ok)
  assert.deepEqual(clicks, ['search'])
})

test('a named, cloned, moved or unregistered strip cannot be ignored during a write', (t) => {
  const { d, w, run } = fixture(t, '<input type="search" placeholder="Search">')
  const input = d.querySelector('input')
  const strip = d.createElement('div')
  strip.id = 'Tabnip.strip'
  d.documentElement.append(strip)
  const fill = (hit) => {
    d.elementFromPoint = () => hit
    d.elementsFromPoint = () => [hit, input]
    return run('fill', { ref: run().page.controls[0].ref, value: 'Example' })
  }
  assert.equal(fill(strip).code, 'blocked')
  strip.removeAttribute('id')
  const clone = strip.cloneNode()
  d.documentElement.append(clone)
  const key = Symbol.for('Tabnip.strip')
  w[key] = strip
  assert.equal(fill(clone).code, 'blocked')
  d.body.append(strip)
  assert.equal(fill(strip).code, 'blocked')
  d.documentElement.append(strip)
  delete w[key]
  assert.equal(fill(strip).code, 'blocked')
  assert.equal(input.value, '')
  w[key] = strip
  assert.ok(fill(strip).ok)
  assert.equal(input.value, 'Example')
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

test('a controlled field that rolls back a fill returns an error without exposing the draft', async (t) => {
  const { w, d, run, point } = fixture(t, '<input aria-label="Title">')
  const field = d.querySelector('input')
  const calls = []
  w.chrome = {
    runtime: {
      sendMessage: async (msg) => {
        calls.push(msg.fillId)
        return true
      },
    },
  }
  field.onchange = () =>
    w.queueMicrotask(() => {
      field.value = 'Private draft'
    })
  point('input')
  const result = await run('fill', {
    ref: run().page.controls[0].ref,
    value: 'A new title',
    checkOwnership: true,
    fillId: 'edit-one',
  })
  assert.equal(result.ok, false)
  assert.equal(result.code, 'unconfirmed')
  assert.doesNotMatch(JSON.stringify(result), /Private draft|A new title/)
  assert.deepEqual(calls, ['edit-one', 'edit-one'])
})

test('Studio-style tags require visible chips, skip duplicates and confirm after async render', async (t) => {
  const { d, w, run, point } = fixture(
    t,
    '<form><ytcp-form-input-container><ytcp-free-text-chip-bar><ytcp-chip>Existing private tag</ytcp-chip>' +
      '<ytcp-chip>snackturn</ytcp-chip><input aria-label="标签"></ytcp-free-text-chip-bar>' +
      '<span id="counter">30/500</span></ytcp-form-input-container><button>Publish</button></form>',
  )
  Object.defineProperty(d, 'visibilityState', { value: 'hidden' })
  const field = d.querySelector('input')
  point('input')
  const events = []
  field.onkeydown = (e) => {
    events.push([e.key, e.code, e.keyCode, field.value])
    if (e.key !== ',') return
    e.preventDefault()
    const chip = d.createElement('ytcp-chip')
    const label = d.createElement('span')
    label.id = 'chip-text'
    label.textContent = field.value
    chip.append(label, 'Remove')
    field.value = ''
    w.setTimeout(() => {
      field.before(chip)
      const counter = d.querySelector('#counter')
      counter.textContent = parseInt(counter.textContent, 10) + label.textContent.length + 1 + '/500'
    }, 5)
  }
  field.onkeyup = (e) => events.push(e.key)
  d.onsubmit = () => events.push('submit')
  const value = 'mirror soles,snackturn,puzzlegame,'
  const fill = () => run('fill', { ref: run().page.controls[0].ref, value, deadline: Date.now() + 1500 })
  for (let i = 0; i < 2; i++) {
    const result = await fill()
    assert.ok(result.ok)
    assert.deepEqual(Array.from(result.committed), ['mirror soles', 'snackturn', 'puzzlegame'])
    assert.doesNotMatch(JSON.stringify(result), /Existing private tag/)
    assert.equal(d.querySelector('#counter').textContent, '54/500')
  }
  assert.deepEqual(events, [
    [',', 'Comma', 188, 'mirror soles'],
    ',',
    [',', 'Comma', 188, 'puzzlegame'],
    ',',
  ])
})

test('keydown chips in a separate list are verified once per tag for comma and Enter', async (t) => {
  for (const commit of ['comma', 'enter']) {
    const { d, run, point } = fixture(
      t,
      '<section><label>Tags<input></label><div id="chips"></div></section>' +
        '<section><span class="chip">snackturn</span></section>',
    )
    const field = d.querySelector('input')
    const list = d.querySelector('#chips')
    const keys = []
    point('input')
    field.onkeydown = (event) => {
      event.preventDefault()
      keys.push([event.key, field.value])
      const item = d.createElement('span')
      const remove = d.createElement('button')
      remove.textContent = 'Remove'
      item.append(field.value, remove)
      field.value = ''
      list.append(item)
    }
    const parts = ['mirror soles', 'snackturn', 'puzzlegame']
    const fill = (value) =>
      run('fill', {
        ref: run().page.controls[0].ref,
        value,
        commit,
        deadline: Date.now() + protocolLimits.injectionMs,
      })
    if (commit === 'enter') {
      const single = await fill('mirror soles')
      assert.deepEqual(Array.from(single.committed), ['mirror soles'])
    }
    for (const value of [parts.join(',') + ',', 'mirror soles,snackturn,snackturn,puzzlegame']) {
      const result = await fill(value)
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.deepEqual(Array.from(result.committed), parts)
    }
    assert.deepEqual(
      keys,
      parts.map((part) => [commit === 'enter' ? 'Enter' : ',', part]),
    )
    assert.deepEqual(
      Array.from(list.children, (el) => el.firstChild.data),
      parts,
    )
  }
})

test('partial receipts separate skipped, attempted and untouched tags, including on retry', async (t) => {
  const { d, w, run, point } = fixture(
    t,
    '<div class="chip-editor"><div class="chips"><span>existing</span></div>' +
      '<div class="entry"><input aria-label="Tags"></div></div>',
  )
  const field = d.querySelector('input')
  const list = d.querySelector('.chips')
  const keys = []
  point('input')
  let refuse = true
  field.onkeydown = (event) => {
    event.preventDefault()
    const value = field.value
    keys.push(value)
    field.value = ''
    if (refuse && value === 'snackturn') return
    const item = d.createElement('span')
    item.textContent = value
    w.setTimeout(() => list.append(item), 5)
  }
  const fill = () =>
    run('fill', {
      ref: run().page.controls[0].ref,
      value: 'mirror soles,snackturn,existing,puzzlegame,',
      commit: 'comma',
      deadline: Date.now() + protocolLimits.injectionMs,
    })
  const partial = await fill()
  assert.equal(partial.code, 'unconfirmed')
  assert.deepEqual(Array.from(partial.committed), ['mirror soles', 'existing'])
  assert.deepEqual(Array.from(partial.unconfirmed), ['snackturn'])
  assert.deepEqual(Array.from(partial.uncommitted), ['puzzlegame'])
  assert.deepEqual(keys, ['mirror soles', 'snackturn'])
  refuse = false
  const resumed = await fill()
  assert.equal(resumed.ok, true)
  assert.deepEqual(Array.from(resumed.committed), [
    'mirror soles',
    'snackturn',
    'existing',
    'puzzlegame',
  ])
  assert.deepEqual(keys, ['mirror soles', 'snackturn', 'snackturn', 'puzzlegame'])
})

test('a label can have a nameless adjacent chip tray, never an unrelated form', async (t) => {
  const { d, run, point } = fixture(
    t,
    '<form><div id="chips"><span class="chip">second</span></div></form>' +
      '<label>Tags<input></label><div></div>',
  )
  point('input')
  const field = d.querySelector('input')
  const keys = []
  field.onkeydown = () => {
    keys.push(field.value)
    const chip = d.createElement('span')
    chip.className = 'chip'
    chip.textContent = field.value
    d.body.lastChild.append(chip)
    field.value = ''
  }
  const fill = () => run('fill', { ref: run().page.controls[0].ref, value: 'first,second,' })
  assert.ok((await fill()).ok)
  assert.ok((await fill()).ok)
  assert.deepEqual(keys, ['first', 'second'])
})

test('explicit Enter and literal comma input work only in tag controls', async (t) => {
  for (const commit of ['enter', 'comma']) {
    const { d, run, point } = fixture(
      t,
      '<div><input aria-label="Tags"></div><input aria-label="Title">',
    )
    const field = d.querySelector('input')
    const accept = () => {
      const chip = d.createElement('span')
      chip.className = 'chip'
      chip.textContent = field.value.replace(/,$/, '')
      field.before(chip)
      field.value = ''
    }
    const keys = []
    d.onkeydown = (e) => {
      keys.push(e.key)
      if (e.key === 'Enter' && e.which === 13) accept()
    }
    field.oninput = (e) => {
      if (e.data === ',') accept()
    }
    const fill = (i, extras) =>
      run('fill', { ref: run().page.controls[i].ref, value: 'one,two', ...extras })
    point('input')
    const result = await fill(0, { commit })
    assert.ok(result.ok)
    assert.deepEqual(Array.from(result.committed), ['one', 'two'])
    point('[aria-label=Title]')
    assert.equal((await fill(1, { commit })).code, 'blocked')
    assert.ok((await fill(1)).ok)
    assert.equal(d.activeElement.value, 'one,two')
    assert.deepEqual(keys, commit === 'enter' ? ['Enter', 'Enter'] : [',', ','])
  }
})

test('an owned list can rerender without replaying a chip or accepting suggestions', async (t) => {
  const { d, run, point } = fixture(
    t,
    '<label>Tags<input aria-controls="suggestions selected"></label>' +
      '<div role="listbox" id="suggestions"><span class="chip">second</span></div>' +
      '<ul id="selected"><li><span class="chip">first</span></li></ul>',
  )
  point('input')
  const field = d.querySelector('input')
  const events = []
  field.onkeydown = () => {
    events.push(field.value)
    const old = d.querySelector('#selected')
    const fresh = old.cloneNode(true)
    const item = d.createElement('li')
    item.textContent = field.value
    fresh.append(item)
    old.replaceWith(fresh)
    // The site does not preventDefault. Clear on keyup, after creating the chip.
  }
  field.onkeypress = () => events.push('unexpected keypress')
  field.onkeyup = () => {
    field.value = ''
  }
  const result = await run('fill', { ref: run().page.controls[0].ref, value: 'first,second,third,' })
  assert.equal(result.ok, true)
  assert.deepEqual(Array.from(result.committed), ['first', 'second', 'third'])
  assert.deepEqual(events, ['second', 'third'])
})

test('duplicate evidence, disappearing chips and a zero counter fail closed', async (t) => {
  for (const problem of ['duplicate', 'removed', 'zero']) {
    const { d, run, point } = fixture(
      t,
      '<div class="tag-input"><span class="chip">first</span><input aria-label="Tags">' +
        '<span data-tag-count>5/500</span></div>',
    )
    const field = d.querySelector('input')
    const first = d.querySelector('.chip')
    point('input')
    const keys = []
    field.onkeydown = (event) => {
      event.preventDefault()
      keys.push(field.value)
      const chip = first.cloneNode(true)
      chip.textContent = field.value
      field.before(chip)
      field.value = ''
      if (problem === 'duplicate') field.before(chip.cloneNode(true))
      if (problem === 'removed') first.remove()
      if (problem === 'zero') d.querySelector('[data-tag-count]').textContent = '0/500'
    }
    const reply = await run('fill', { ref: run().page.controls[0].ref, value: 'first,second,third,' })
    assert.equal(reply.code, 'unconfirmed')
    assert.deepEqual(keys, ['second'])
    assert.deepEqual(
      Array.from(reply.committed),
      problem === 'zero' ? [] : [problem === 'duplicate' ? 'first' : 'second'],
    )
    assert.deepEqual(
      Array.from(reply.unconfirmed),
      problem === 'zero' ? ['first', 'second'] : [problem === 'duplicate' ? 'second' : 'first'],
    )
    assert.deepEqual(Array.from(reply.uncommitted), ['third'])
  }
})

test('a native tag edit replaces the selection and never replays a consumed comma', async (t) => {
  const { d, w, run, point } = fixture(
    t,
    '<div class="tag-input"><input value="old"><span data-tag-count>0/500</span></div>',
  )
  point('input')
  const field = d.querySelector('input')
  const edits = []
  d.execCommand = (name, show, data) => {
    assert.equal(d.activeElement, field)
    edits.push([name, show, data, field.selectionStart, field.selectionEnd])
    field.setRangeText(data)
    field.dispatchEvent(new w.InputEvent('input', { data }))
    return false
  }
  const changes = []
  field.oninput = (e) => {
    changes.push(e.data)
    if (e.data !== ',') return
    const chip = d.createElement('span')
    chip.className = 'chip'
    chip.textContent = field.value.slice(0, -1)
    field.before(chip)
    field.value = ''
  }
  const fill = () => run('fill', { ref: run().page.controls[0].ref, value: 'mirror soles,' })
  const rejected = await fill()
  assert.equal(rejected.code, 'unconfirmed')
  assert.deepEqual(Array.from(rejected.committed), [])
  d.querySelector('[data-tag-count]').textContent = '12/500'
  assert.deepEqual(Array.from((await fill()).committed), ['mirror soles'])
  assert.deepEqual(edits, [
    ['insertText', false, 'mirror soles', 0, 3],
    ['insertText', false, ',', 12, 12],
  ])
  assert.deepEqual(changes, ['mirror soles', ','])
})

test('ignored keys, hidden chips, suggestions and counters never prove a committed value', async (t) => {
  const { d, run, point } = fixture(
    t,
    '<div><input aria-label="标签"><span class="chip">first</span><span class="chip" hidden>second</span>' +
      '<div role="listbox"><span class="chip">second</span></div><span>12/500</span></div>' +
      '<span class="chip">second</span>',
  )
  point('input')
  const field = d.querySelector('input')
  const keys = []
  field.onkeydown = (e) => {
    keys.push(field.value)
    e.preventDefault()
    field.value = ''
  }
  const fill = (value) => run('fill', { ref: run().page.controls[0].ref, value, commit: 'enter' })
  const result = await fill('first,second,third')
  assert.equal(result.ok, false)
  assert.equal(result.code, 'unconfirmed')
  assert.deepEqual(Array.from(result.committed), ['first'])
  assert.deepEqual(Array.from(result.unconfirmed), ['second'])
  assert.deepEqual(Array.from(result.uncommitted), ['third'])
  assert.deepEqual(keys, ['second'])
  for (const text of ['token=private', 'https://example.test/?secret=private', '123456']) {
    const result = await fill(text)
    assert.equal(result.code, 'unconfirmed')
    assert.equal(keys.at(-1), text)
    assert.deepEqual(Array.from(result.unconfirmed), [text])
  }
  field.onkeydown = null
  assert.equal((await fill('only input')).code, 'unconfirmed')
  assert.equal(field.value, 'only input')
})

test('a takeover after the first chip prevents all remaining edits', async (t) => {
  const { d, w, run, point } = fixture(t, '<div data-chip-input><input aria-label="Tags"></div>')
  point('input')
  const field = d.querySelector('input')
  const keys = []
  field.onkeydown = () => {
    keys.push(field.value)
    const chip = d.createElement('span')
    chip.className = 'chip'
    chip.textContent = field.value
    field.before(chip)
    field.value = ''
  }
  w.chrome = { runtime: { sendMessage: async () => !keys.length } }
  const result = await run('fill', {
    ref: run().page.controls[0].ref,
    value: 'first,second',
    checkOwnership: true,
  })
  assert.equal(result.code, 'scope')
  assert.deepEqual(keys, ['first'])
})

test('native focus precedes each edit, selection and click without an extra scroll', (t) => {
  const { d, w, run, point } = fixture(
    t,
    '<input type="search"><textarea></textarea><select><option>A</option><option>B</option></select>' +
      '<input type="checkbox"><button>Continue</button>',
  )
  const calls = []
  const native = w.HTMLElement.prototype.focus
  w.HTMLElement.prototype.focus = function (options) {
    calls.push([this, options.preventScroll])
    return native.call(this, options)
  }
  const events = []
  for (const type of ['focusin', 'beforeinput', 'input', 'change', 'click']) {
    d.body.addEventListener(type, (event) => {
      events.push([event.type, event.target === d.activeElement])
    })
  }
  for (const [index, selector, mode, value, expected] of [
    [0, 'input', 'fill', 'Query', ['focusin', 'beforeinput', 'input', 'change']],
    [1, 'textarea', 'fill', 'Two\nlines', ['focusin', 'beforeinput', 'input', 'change']],
    [2, 'select', 'select', 'B', ['focusin', 'input', 'change']],
    [3, 'input[type=checkbox]', 'select', 'checked', ['focusin', 'click', 'input', 'change']],
    [4, 'button', 'click', undefined, ['focusin', 'click']],
  ]) {
    point(selector)
    assert.ok(run(mode, { ref: run().page.controls[index].ref, value }).ok)
    assert.deepEqual(calls.splice(0), [[d.querySelector(selector), true]])
    assert.deepEqual(
      events.splice(0),
      expected.map((type) => [type, true]),
    )
  }
})

test('plain text fields respect a cancelled beforeinput and never emit a completed edit', (t) => {
  for (const markup of ['<input value="Old">', '<textarea>Old</textarea>']) {
    const { d, run, point } = fixture(t, markup)
    const field = d.body.firstElementChild
    const events = []
    field.addEventListener('beforeinput', (e) => {
      events.push([e.type, e.inputType, e.data, e.cancelable, e.composed])
      e.preventDefault()
    })
    field.oninput = field.onchange = (e) => events.push(e.type)
    point(field.localName)
    assert.equal(run('fill', { ref: run().page.controls[0].ref, value: 'New' }).code, 'blocked')
    assert.equal(field.value, 'Old')
    assert.deepEqual(events, [['beforeinput', 'insertText', 'New', true, true]])
  }
})

test('focus and beforeinput cannot redirect a pending write to a changed target', (t) => {
  for (const event of ['focus', 'beforeinput']) {
    for (const change of ['replace', 'navigate', 'cover', 'scroll']) {
      const { d, w, run, point } = fixture(t, '<input value="Old"><span>Cover</span>')
      const field = d.querySelector('input')
      field.addEventListener(event, () => {
        if (change === 'replace') field.replaceWith(field.cloneNode())
        if (change === 'navigate') w.history.pushState({}, '', '/other')
        if (change === 'cover') point('span')
        if (change === 'scroll')
          field.getBoundingClientRect = () => ({ top: -40, bottom: -10, left: 0, right: 60 })
      })
      point('input')
      const result = run('fill', { ref: run().page.controls[0].ref, value: 'New' })
      assert.equal(result.code, ['cover', 'scroll'].includes(change) ? 'blocked' : 'stale')
      assert.equal(field.value, 'Old')
      assert.equal(d.querySelector('input').value, 'Old')
    }
  }
})

test('a redirected focus stops an edit while non-focusable buttons still work', (t) => {
  const { d, run, point } = fixture(t, '<input><textarea></textarea><div role="button">Apply</div>')
  d.querySelector('input').onfocus = () => d.querySelector('textarea').focus()
  point('input')
  assert.equal(run('fill', { ref: run().page.controls[0].ref, value: 'New' }).code, 'blocked')
  assert.equal(d.activeElement, d.querySelector('textarea'))
  assert.equal(d.querySelector('input').value, '')
  let clicks = 0
  d.querySelector('div').onclick = () => clicks++
  point('div')
  assert.ok(run('click', { ref: run().page.controls[2].ref }).ok)
  assert.equal(clicks, 1)
})

test('focus cannot cover a button or replace the selected option before dispatch', (t) => {
  const { d, run, point } = fixture(
    t,
    '<button>Next</button><span>Cover</span><select><option>A</option><option>B</option></select>',
  )
  let clicks = 0
  const button = d.querySelector('button')
  button.onfocus = () => point('span')
  button.onclick = () => clicks++
  point('button')
  assert.equal(run('click', { ref: run().page.controls[0].ref }).code, 'blocked')
  assert.equal(clicks, 0)
  const select = d.querySelector('select')
  select.onfocus = () => select.options[1].replaceWith(select.options[1].cloneNode(true))
  point('select')
  assert.equal(run('select', { ref: run().page.controls[1].ref, value: 'B' }).code, 'stale')
  assert.equal(select.value, 'A')
})

test('labelled text fields, textareas and single selects stay private and support fresh writes', (t) => {
  const { d, run, point } = fixture(
    t,
    '<label>Project title<input value="oldTitle"></label>' +
      '<label>Outline<textarea maxlength="12">privateDraft</textarea></label>' +
      '<label>Language<select><option>EN</option><option>中文</option></select></label>',
  )
  const snapshot = run().page
  assert.deepEqual(
    Array.from(snapshot.controls, (c) => [c.role, c.label]),
    [
      ['textbox', 'Project title'],
      ['textbox', 'Outline'],
      ['select', 'Language'],
    ],
  )
  assert.doesNotMatch(JSON.stringify(snapshot), /privateDraft|oldTitle/)
  const events = []
  for (const name of ['input', 'change']) d.body.addEventListener(name, (e) => events.push(e.type))
  point('input')
  assert.ok(run('fill', { ref: snapshot.controls[0].ref, value: 'Report' }).ok)
  point('textarea')
  assert.equal(run('fill', { ref: run().page.controls[1].ref, value: 'a'.repeat(13) }).code, 'blocked')
  assert.equal(d.querySelector('textarea').value, 'privateDraft')
  assert.ok(run('fill', { ref: run().page.controls[1].ref, value: 'New draft' }).ok)
  assert.equal(d.querySelector('textarea').value, 'New draft')
  point('select')
  assert.ok(run('select', { ref: run().page.controls[2].ref, value: '中文' }).ok)
  assert.deepEqual(events, ['input', 'change', 'input', 'change', 'input', 'change'])
  assert.doesNotMatch(JSON.stringify(run().page), /privateDraft|New draft|oldTitle|Report/)
})

test('checkbox and radio selections verify state without toggling twice or exposing values', (t) => {
  const { d, run, point } = fixture(
    t,
    '<label><input type="checkbox" value="internalFlag">In stock</label>' +
      '<label><input type="radio" name="sort" value="internalChoice" checked>Recent</label>' +
      '<label><input type="radio" name="sort" value="price">Price</label>',
  )
  const snapshot = run().page
  assert.doesNotMatch(JSON.stringify(snapshot), /internalFlag|internalChoice/)
  assert.deepEqual(
    Array.from(snapshot.controls, (c) => [c.role, c.checked, ...c.options]),
    [
      ['checkbox', false, 'checked', 'unchecked'],
      ['radio', true, 'checked'],
      ['radio', false, 'checked'],
    ],
  )
  let clicks = 0
  d.body.addEventListener('click', () => clicks++)
  const choose = (i, value) => run('select', { ref: run().page.controls[i].ref, value })
  point('input[type=checkbox]')
  assert.ok(choose(0, 'checked').ok)
  assert.ok(choose(0, 'checked').ok)
  assert.equal(clicks, 1)
  assert.ok(choose(0, 'unchecked').ok)
  point('input[value=price]')
  assert.ok(choose(2, 'checked').ok)
  assert.equal(choose(2, 'unchecked').code, 'blocked')
  assert.deepEqual(
    Array.from(run().page.controls, (c) => c.checked),
    [false, false, true],
  )
  assert.equal(clicks, 3)
})

test('a changed, mixed or cancelled checkbox cannot silently complete', (t) => {
  const { d, run, point } = fixture(t, '<input type="checkbox" aria-label="Available">')
  const checkbox = d.querySelector('input')
  point('input')
  const { ref } = run().page.controls[0]
  checkbox.checked = true
  assert.equal(run('select', { ref, value: 'unchecked' }).code, 'stale')
  checkbox.indeterminate = true
  assert.equal(run().page.controls.length, 0)
  checkbox.indeterminate = false
  checkbox.addEventListener('click', (e) => e.preventDefault())
  assert.equal(run('select', { ref: run().page.controls[0].ref, value: 'unchecked' }).code, 'unknown')
})

test('publishing, messaging and form controls are addressable regardless of wording', (t) => {
  const { run, d, point } = fixture(
    t,
    '<div role="dialog" aria-modal="true"><form id="post" action="/publish" method="post">' +
      '<label>姓名<input name="name" autocomplete="name" value="privateValue"></label>' +
      '<label>邮箱<input type="email" name="email"></label>' +
      '<label>I agree<input type="checkbox"></label>' +
      '<label>Payment method<select><option>Save</option></select></label>' +
      '<input type="hidden" name="token" value="privateValue">' +
      '<input type="password" value="privateValue">' +
      '<button>发布</button></form></div>' +
      '<label>Message<textarea form="post">privateDraft</textarea></label>' +
      '<textarea readonly aria-label="Draft"></textarea>' +
      '<button type="button">Send</button>',
  )
  const snapshot = run().page
  assert.deepEqual(
    Array.from(snapshot.controls, (c) => c.label),
    ['姓名', '邮箱', 'I agree', 'Payment method', '发布', 'Message', 'Send'],
  )
  assert.doesNotMatch(JSON.stringify(snapshot), /privateDraft|privateValue/)
  const draft = '第一行\nSecond line 📸'
  point('textarea')
  assert.ok(
    run('fill', { ref: snapshot.controls.find((c) => c.label === 'Message').ref, value: draft }).ok,
  )
  assert.equal(d.querySelector('textarea').value, draft)
  let sent = 0
  d.body.addEventListener('submit', (e) => {
    e.preventDefault()
    sent++
  })
  point('form button')
  const ref = run().page.controls.find((c) => c.label === '发布').ref
  assert.ok(run('click', { ref }).ok)
  assert.equal(run('click', { ref }).code, 'stale')
  assert.equal(sent, 1)
})

test('Pin, custom actions, tab and menu controls keep their labels and dispatch', (t) => {
  const { d, run, point } = fixture(
    t,
    '<h1>Pin</h1><a href="/pin/123/?view=post">Create Pin</a><img alt="Pin cover">' +
      '<div role="menuitem">Upload</div><div role="tab">保存</div><button>确认</button>' +
      '<span onclick="">Send</span><button><img alt="编辑"></button><button disabled>删除</button>',
  )
  const first = run()
  assert.match(first.page.text, /Pin cover/)
  assert.match(first.page.text, /Create Pin/)
  assert.ok(run('check', { expected: 'Pin' }).page.text.includes('Pin'))
  assert.deepEqual(
    Array.from(first.page.controls, (c) => c.label),
    ['Create Pin', 'Upload', '保存', '确认', 'Send', '编辑'],
  )
  assert.equal(first.links[first.page.controls[0].ref], origin + '/pin/123/?view=post')
  const clicked = []
  d.body.addEventListener('click', (e) => {
    e.preventDefault()
    clicked.push(e.target.textContent)
  })
  for (const [selector, label] of [
    ['a', 'Create Pin'],
    ['[role="menuitem"]', 'Upload'],
    ['[role="tab"]', '保存'],
    ['span', 'Send'],
  ]) {
    point(selector)
    const ref = run().page.controls.find((c) => c.label === label).ref
    assert.ok(run('click', { ref }).ok)
  }
  assert.deepEqual(clicked, ['Create Pin', 'Upload', '保存', 'Send'])
})

test('file pickers remain discoverable through hidden containers and never echo a file', (t) => {
  const { run, d, w } = fixture(
    t,
    '<label>上传图片<input type="file" hidden></label>' +
      '<div hidden><input type="file" aria-label="Upload" multiple><button>Invisible</button></div>' +
      '<input type="file" style="display:none"><input disabled type="file">',
  )
  for (const input of d.querySelectorAll('input')) {
    input.getBoundingClientRect = () => ({ top: 0, bottom: 0, left: 0, right: 0 })
    Object.defineProperty(input, 'value', { value: 'private-path.jpg' })
  }
  for (const viewport of [false, true]) {
    const { page } = run('read', { viewport })
    assert.deepEqual(
      Array.from(page.controls, (c) => [c.role, c.label]),
      [
        ['file', '上传图片'],
        ['file', 'Upload'],
        ['file', 'file'],
      ],
    )
    assert.doesNotMatch(JSON.stringify(page), /private-path/)
    const ref = page.controls[0].ref
    const entry = w.__tabnipView.entries.get(ref)
    assert.equal(entry.element, d.querySelector('input'))
    assert.equal(entry.isCurrent(), true)
    entry.element.multiple = true
    assert.equal(entry.isCurrent(), false)
    entry.element.multiple = false
    assert.equal(run('fill', { ref, value: 'x' }).code, 'blocked')
  }
})

test('contenteditable drafts remain private while accepting plain multiline edits', (t) => {
  const { d, run, point } = fixture(
    t,
    '<div role="textbox" contenteditable="true" aria-label="Post"><span>Private draft</span></div>',
  )
  const box = d.querySelector('div')
  const text = 'New post\n<em>plain text</em>'
  const events = []
  for (const name of ['beforeinput', 'input', 'change'])
    d.body.addEventListener(name, (e) => events.push(e.type))
  const snapshot = run().page
  assert.deepEqual(
    Array.from(snapshot.controls, (c) => [c.role, c.label]),
    [['textbox', 'Post']],
  )
  assert.doesNotMatch(JSON.stringify(snapshot), /Private draft/)
  point('div')
  assert.ok(run('fill', { ref: snapshot.controls[0].ref, value: text }).ok)
  assert.equal(box.textContent, text)
  assert.equal(box.querySelector('em'), null)
  assert.deepEqual(events, ['beforeinput', 'input', 'change'])
  assert.doesNotMatch(JSON.stringify(run().page), /New post/)
  box.addEventListener('beforeinput', (e) => e.preventDefault())
  assert.equal(run('fill', { ref: run().page.controls[0].ref, value: 'Cancelled' }).code, 'blocked')
  assert.equal(box.textContent, text)
})

test('open shadow content is readable and hit-testing descends into nested components', (t) => {
  const { d, run, point } = fixture(t, '<app-shell></app-shell>')
  const shell = d.querySelector('app-shell')
  const root = shell.attachShadow({ mode: 'open' })
  root.innerHTML = '<h2>频道信息中心</h2><my-editor></my-editor>'
  const host = root.querySelector('my-editor')
  const child = host.attachShadow({ mode: 'open' })
  child.innerHTML = '<span id="title">发布</span><button aria-labelledby="title"></button><i>Cover</i>'
  const button = child.querySelector('button')
  point('app-shell')
  root.elementFromPoint = () => host
  child.elementFromPoint = () => child.querySelector('i')
  const snapshot = run().page
  assert.match(snapshot.text, /频道信息中心/)
  assert.equal(snapshot.controls[0].label, '发布')
  let clicks = 0
  button.onclick = () => clicks++
  assert.equal(run('click', { ref: snapshot.controls[0].ref }).code, 'blocked')
  child.elementFromPoint = () => button
  assert.ok(run('click', { ref: run().page.controls[0].ref }).ok)
  assert.equal(clicks, 1)
})

test('an offscreen target is scrolled into view and checked again before clicking', (t) => {
  const { d, run, point } = fixture(t, '<button>Upload</button>')
  const button = d.querySelector('button')
  let visible = false,
    clicks = 0
  button.getBoundingClientRect = () =>
    visible
      ? { top: 10, bottom: 40, left: 20, right: 80 }
      : { top: -80, bottom: -20, left: 20, right: 80 }
  button.scrollIntoView = () => {
    visible = true
  }
  button.onclick = () => clicks++
  point('button')
  assert.ok(run('click', { ref: run().page.controls[0].ref }).ok)
  assert.equal(clicks, 1)
  visible = false
  button.scrollIntoView = () => {
    visible = true
    button.textContent = 'Different'
  }
  assert.equal(run('click', { ref: run().page.controls[0].ref }).code, 'stale')
  assert.equal(clicks, 1)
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

test('late controls remain reachable on large studio pages and via batch labels', (t) => {
  const { run } = fixture(
    t,
    '<i></i>'.repeat(5100) +
      '<button>Read</button>'.repeat(565) +
      '<button>Publish</button><input type="file" hidden>',
  )
  assert.equal(run('read', { offset: 480 }).page.next, 520)
  assert.equal(run('read', { offset: 560 }).page.controls.at(-1).role, 'file')
  const result = run('read', { viewport: true, forAction: true, matchLabel: 'Publish' })
  assert.equal(result.page.controls.length, 1)
  assert.equal(result.page.controls[0].label, 'Publish')
  assert.equal(result.page.next, undefined)
})

test('enabled submit, reset, download, query-string links and dialog controls appear', (t) => {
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
  assert.deepEqual(
    Array.from(run().page.controls, (c) => c.label),
    [
      'Search',
      'Search',
      'Search',
      '查询并支付',
      'Save and search',
      '确定',
      'Details',
      'View',
      'Search',
      'Query',
    ],
  )
})

test('a visible same-origin GET search submits once without exporting field values', (t) => {
  const { d, run, point } = fixture(
    t,
    '<form id="catalog" action="/find" method="GET" target="_self">' +
      '<input name="q" type="search" aria-label="Product">' +
      '<select name="order" aria-label="Order"><option value="asc">Ascending</option></select>' +
      '<button>查询</button></form><input name="page" value="1" form="catalog">' +
      '<form><input name="keyword" value="Other title"><input type="submit" value="Search"></form>',
  )
  const submitted = []
  d.body.addEventListener('submit', (e) => {
    e.preventDefault()
    submitted.push(e.submitter)
  })
  point('input[name=q]')
  assert.ok(run('fill', { ref: run().page.controls[0].ref, value: 'Private search' }).ok)
  assert.doesNotMatch(JSON.stringify(run()), /Private search|Other title/)
  for (const [selector, label] of [
    ['button', '查询'],
    ['input[type=submit]', 'Search'],
  ]) {
    point(selector)
    const { ref } = run().page.controls.find((c) => c.role === 'button' && c.label === label)
    assert.ok(run('click', { ref }).ok)
    assert.equal(submitted.at(-1), d.querySelector(selector))
    assert.equal(run('click', { ref }).code, 'stale')
  }
  assert.equal(submitted.length, 2)
})

test('form targets remain bound to the original origin and submitter', (t) => {
  const { d, run, point } = fixture(
    t,
    '<form action="/create" method="post"><input name="getAttribute"><button>Submit</button></form>',
  )
  const button = d.querySelector('button')
  const form = d.querySelector('form')
  point('button')
  const submit = () => run().page.controls.find((c) => c.role === 'button')
  for (const [el, key, value] of [
    [form, 'action', 'https://other.test/'],
    [button, 'formaction', 'https://catalog.test:8443/'],
    [button, 'formaction', 'javascript:void(0)'],
    [form, 'action', 'https://user@catalog.test/'],
    [button, 'formtarget', '_blank'],
  ]) {
    const ref = submit().ref
    const previous = el.getAttribute(key)
    el.setAttribute(key, value)
    assert.equal(run('click', { ref }).code, 'stale')
    assert.equal(submit(), undefined)
    if (previous === null) el.removeAttribute(key)
    else el.setAttribute(key, previous)
  }
  const ref = submit().ref
  form.action = '/different'
  assert.equal(run('click', { ref }).code, 'stale')
  assert.ok(submit())
})

test('password fields stay private without disabling other fields in the same form', (t) => {
  const { run } = fixture(
    t,
    '<form id="login"><input type="password" aria-label="Pass" value="private-password"></form>' +
      '<input form="login" type="search" aria-label="Search">' +
      '<input form="login" autocomplete="one-time-code" aria-label="Code" value="private-code">' +
      '<button form="login">Sign in</button>',
  )
  const { page } = run()
  assert.deepEqual(
    Array.from(page.controls, (c) => c.label),
    ['Search', 'Code', 'Sign in'],
  )
  assert.doesNotMatch(JSON.stringify(page), /private-password|private-code/)
})

test('a long select exposes and selects options after the original initial page', (t) => {
  const { run, point, d } = fixture(
    t,
    '<select aria-label="Country">' +
      Array.from({ length: 520 }, (_, i) => '<option>Choice ' + i + '</option>').join('') +
      '</select>',
  )
  const control = run().page.controls[0]
  assert.equal(control.options.at(-1), 'Choice 519')
  point('select')
  assert.ok(run('select', { ref: control.ref, value: 'Choice 519' }).ok)
  assert.equal(d.querySelector('select').selectedIndex, 519)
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

test('a truncated paragraph stays well-formed and pagination reaches the final control', (t) => {
  const { run } = fixture(t, '<p>' + '中'.repeat(1023) + '😀</p>' + '<button>Next</button>'.repeat(550))
  const page = run('read', { offset: 500 }).page
  assert.equal(page.next, 540)
  const end = run('read', { offset: page.next }).page
  assert.equal(end.controls.length, 10)
  assert.equal(end.next, undefined)
  assert.ok(page.truncated)
  assert.ok(page.text.isWellFormed())
  assert.equal(page.controls.length, 40)
})

// Keep the real filtered lookup and the isolated script on the same document.
async function createBatch(t, html, target, render) {
  const { run, d, point } = fixture(t, '<button id="create">Create</button>' + html)
  point('#create')
  let clicks = 0,
    checks = 0
  d.querySelector('#create').addEventListener('click', () => clicks++)
  const driver = new Driver(
    {
      async begin() {
        return { tab: 1, win: 2, anchor: 3, group: 4 }
      },
      async execute(_page, input, guard) {
        guard()
        if (input.mode === 'check' && clicks) {
          checks++
          render?.(d, checks, point)
        }
        return { ...structuredClone(await run(input.mode, input)), documentId: 'studio' }
      },
    },
    {
      access: () => 'auto',
      async save() {},
      changed() {},
      notify() {},
    },
    '0.0.1',
  )
  t.after(() => driver.interrupt('expired'))
  const task = random(6),
    grant = random(32)
  const send = (op, args) => driver.dispatch({ v: 1, task, grant, id: random(12), op, args })
  const start = await send('start', { url: origin, summary: 'Create draft', interact: true })
  assert.equal(start.state, 'running')
  const result = await send('batch', {
    batch: 'draft',
    steps: [['click', 'Create'], ['expect', target, 2], ['read']],
  })
  return { clicks, checks, result }
}

test('batch waits through the old view for a newly enabled textbox before reading', async (t) => {
  const { clicks, checks, result } = await createBatch(
    t,
    '<h1>Old view</h1><button>Title</button><input aria-label="Title" hidden>' +
      '<input aria-label="Title" disabled><input aria-label="Title help">',
    { control: 'Title', role: 'textbox' },
    (d, check, point) => {
      if (check === 2) {
        d.body.innerHTML = '<h1>New draft</h1><input aria-label="Title"><div>Loading</div>'
        point('div')
      }
      if (check === 3) {
        d.querySelector('div').remove()
        point('input')
      }
    },
  )
  assert.equal(clicks, 1)
  assert.equal(checks, 3)
  assert.equal(result.code, 'ready')
  assert.equal(result.done, 3)
  assert.equal(result.text, 'New draft')
  assert.deepEqual(result.controls, [['textbox', 'Title']])
})

test('a hidden upload picker can be read but cannot satisfy a batch expectation', async (t) => {
  const { clicks, checks, result } = await createBatch(
    t,
    '<div hidden><input aria-label="Upload" type="file"></div>',
    { control: 'Upload', role: 'file' },
    (d, check, point) => {
      point('input')
      if (check === 2) d.querySelector('div').hidden = false
    },
  )
  assert.equal(clicks, 1)
  assert.equal(checks, 2)
  assert.equal(result.code, 'ready')
})

test('a control probe ignores offscreen fields, filters before pagination and leaves refs intact', (t) => {
  const { d, run, point } = fixture(t, '<button>Next</button>'.repeat(45) + '<input aria-label="Title">')
  const read = run().page
  const check = () => run('check', { expected: { control: 'Title' }, viewport: true }).page
  const field = d.querySelector('input')
  point('input')
  field.getBoundingClientRect = () => ({ top: -50, bottom: -10, left: 20, right: 100 })
  assert.equal(check().controls.length, 0)
  delete field.getBoundingClientRect
  const page = check()
  assert.equal(page.controls.length, 1)
  assert.equal(page.controls[0].role, 'textbox')
  assert.equal(page.next, undefined)
  point('button')
  assert.ok(run('click', { ref: read.controls[0].ref }).ok)
})

test('batch rejects old evidence beyond the control and text snapshot limits before clicking', async (t) => {
  const longText = ('<p>' + 'Sample line '.repeat(80) + '</p>').repeat(10)
  for (const [html, target] of [
    ['<button>Other</button>'.repeat(45) + '<input aria-label="Title">', { control: 'Title' }],
    [longText + '<p>Current account is Team</p>', 'Current account is Team'],
  ]) {
    const { clicks, result } = await createBatch(t, html, target)
    assert.equal(clicks, 0)
    assert.equal(result.code, 'stale')
    assert.equal(result.done, 0)
  }
})

test('a pending parser yields loading, and layout is checked only for relevant visible text', async (t) => {
  const f = fixture(
    t,
    '<p>Unrelated</p>'.repeat(400) + '<div hidden>Hidden result</div><h1>Destination</h1>',
  )
  const { w, d, run } = f
  w.chrome = { runtime: { sendMessage: async () => true } }
  Object.defineProperty(d, 'readyState', { value: 'loading', configurable: true })
  assert.equal((await run('check', { checkOwnership: true, expected: 'Destination' })).code, 'loading')
  Object.defineProperty(d, 'readyState', { value: 'interactive' })
  let probes = 0
  w.HTMLElement.prototype.getBoundingClientRect = () => {
    probes++
    return { top: -50, bottom: -10, left: 40, right: 200 }
  }
  const check = (expected) => run('check', { viewport: true, expected, checkOwnership: true })
  const seen = await check('Destination')
  assert.equal(seen.outsideViewport, true)
  assert.equal(seen.page.text, '')
  assert.equal(probes, 1)
  assert.equal((await check('Hidden result')).outsideViewport, undefined)
  assert.equal((await check('Missing')).outsideViewport, undefined)
  assert.equal(probes, 1)
})

test('control-only reads keep the preview and checks still compare visible text', (t) => {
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

test('filtered snapshots and document refs search before paging and keep exact identities', (t) => {
  const { run, d, point } = fixture(
    t,
    '<button>Other</button>'.repeat(55) +
      '<button id="target">目标 Export</button><button disabled>目标 disabled</button>' +
      '<input type="file" hidden aria-label="附件"><input type="password" aria-label="目标 hidden">' +
      '<select aria-label="City"><option>Private option</option></select>' +
      '<input value="Private draft" aria-label="Notes">',
  )
  const read = (filter, extra = {}) => run('read', { controlsOnly: true, filter, ...extra })
  const viewport = read('exPORT', { viewport: true })
  assert.deepEqual(
    Array.from(viewport.page.controls, (c) => c.label),
    ['目标 Export'],
  )
  assert.equal(viewport.page.next, undefined)
  assert.equal(viewport.page.truncated, false)
  assert.equal(read('file').page.controls.length, 0)
  const files = read('FILE', { refs: true })
  assert.deepEqual(
    Array.from(files.page.controls, (c) => c.label),
    ['附件'],
  )
  const none = read('nothing', { refs: true })
  assert.equal(none.filteredOut, true)
  assert.equal(none.visibility, undefined)
  assert.equal(none.page.truncated, false)
  assert.doesNotMatch(JSON.stringify(read('City', { refs: true })), /Private/)
  assert.equal(read('Other', { refs: true }).page.next, 40)
  assert.equal(read('Other', { refs: true, offset: 40 }).page.controls.length, 15)
  const target = read('目标', { refs: true, view: 'fresh' }).page.controls[0]
  point('#target')
  let count = 0
  d.querySelector('#target').onclick = () => count++
  assert.ok(run('click', { view: 'fresh', ref: target.ref }).ok)
  assert.equal(run('click', { view: 'fresh', ref: target.ref }).code, 'stale')
  assert.equal(count, 1)
})

test('focused text searches literal paragraphs, across the text limit and outside the viewport', (t) => {
  const { run, d } = fixture(
    t,
    '<p>Unrelated heading</p>'.repeat(500) +
      '<p>' +
      'İ😀'.repeat(1100) +
      ' Target receipt tester@example.org 密码：SampleOnly! ' +
      ' 中'.repeat(100) +
      '</p>' +
      '<p id="below">target beyond viewport</p><p hidden>target hidden</p><textarea>target private</textarea>' +
      '<div contenteditable>target draft</div><button>Other</button>'.repeat(45),
  )
  d.getElementById('below').getBoundingClientRect = () => ({
    top: 3000,
    bottom: 3020,
    left: 0,
    right: 50,
  })
  const read = (filter, viewport = false) => run('read', { filter, textOnly: true, viewport })
  const doc = read('taRget')
  assert.ok(doc.page.text.includes('Target receipt tester@example.org 密码：SampleOnly!'))
  assert.match(doc.page.text, /target beyond viewport/)
  assert.ok(doc.page.text.isWellFormed())
  assert.ok(doc.page.text.length < 270)
  assert.equal(doc.page.truncated, true)
  assert.equal(doc.page.controls.length, 0)
  assert.doesNotMatch(JSON.stringify(doc), /private|draft|hidden|Unrelated/)
  assert.doesNotMatch(read('target', true).page.text, /beyond viewport/)
  assert.ok(read('SampleOnly').page.text.includes('密码：SampleOnly!'))
  assert.ok(read('tester').page.text.includes('tester@example.org'))
  assert.equal(read('missing').page.truncated, false)
})

test('long text flags partial evidence while exact checks match beyond the excerpt', (t) => {
  const { run } = fixture(
    t,
    '<p>' + '中'.repeat(1018) + ' sample@example.org ' + '记录 '.repeat(500) + '已确认</p>',
  )
  const read = run()
  assert.equal(read.incompleteText, true)
  assert.equal(read.page.truncated, true)
  assert.doesNotMatch(read.page.text, /sample|example/)
  assert.equal(run('check', { expected: '已确认' }).page.text, '已确认')
  assert.equal(run('read', { expected: '已确认', forAction: true }).code, 'stale')
  assert.equal(run('check', { expected: 'sample@example.org' }).page.text, 'sample@example.org')
})

test('batch refuses an existing receipt deep in a single paragraph and can verify a new one', async (t) => {
  const long = '明细记录 '.repeat(1900)
  const old = await createBatch(t, '<p>' + long + '既有回执</p>', '既有回执')
  assert.equal(old.clicks, 0)
  assert.equal(old.result.code, 'stale')
  assert.equal(old.result.done, 0)
  const fresh = await createBatch(t, '<p>' + long + '</p>', '新增回执', (d) => {
    d.querySelector('p').textContent = long + '新增回执'
  })
  assert.equal(fresh.clicks, 1)
  assert.equal(fresh.result.code, 'ready')
  assert.equal(fresh.checks, 1)
})
