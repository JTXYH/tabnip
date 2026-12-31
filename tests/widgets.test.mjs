import assert from 'node:assert/strict'
import test from 'node:test'
import { editorFixture } from './receipt-fixture.mjs'
import { executeBound } from '../dist/extension/page.js'
import { allowsRole } from '../dist/extension/protocol.js'

const origin = 'https://widgets.test'
function fixture(t, body, target) {
  const { window: w, document: d, run } = editorFixture(t, body, origin)
  d.elementFromPoint = () => d.querySelector(target)
  w.DataTransfer = class {
    setData(type, value) {
      assert.equal(type, 'text/plain')
      this.data = value
    }
    getData(type) {
      assert.equal(type, 'text/plain')
      return this.data
    }
  }
  w.ClipboardEvent = class extends w.Event {
    constructor(type, options) {
      super(type, options)
      this.clipboardData = options.clipboardData
    }
  }
  const read = () => run(undefined, { mode: 'read' }).page
  const first = () => read().controls[0]?.ref
  return { w, d, run, read, first, act: (mode, ref, value) => run(undefined, { mode, ref, value }) }
}
const terminal =
  '<section data-session-id="one"><div class="xterm"><div class="xterm-viewport"></div><div class="xterm-screen"><div class="xterm-helpers"><textarea aria-label="Shell" class="xterm-helper-textarea">transient</textarea></div><div class="xterm-rows" aria-hidden="true"><div><span>HELLO</span><span> </span><span>WORLD</span></div><div>  中文终端  42</div></div></div></div></section>'
function shell(t, body = terminal) {
  return fixture(t, body, '.xterm-screen')
}
test('terminal helper is never an ordinary textbox, a field receipt or output evidence', async (t) => {
  const { read, run, d, act, first } = shell(t)
  const page = read()
  assert.equal(page.controls.length, 1)
  const [{ ref, role, label }] = page.controls
  assert.deepEqual([role, label], ['terminal', 'Shell'])
  assert.doesNotMatch(JSON.stringify(page), /transient|HELLO|中文终端/)
  assert.equal(run('field', { ref }).code, 'blocked')
  assert.equal(act('click', ref).code, 'blocked')
  assert.equal(run('terminal', { ref }).code, 'stale')
  const seen = run('terminal', { ref: first() }).terminalFrame
  assert.deepEqual(
    [seen.source, seen.text, seen.truncated],
    ['rows', 'HELLO WORLD\n  中文终端  42', false],
  )
  d.querySelector('.xterm-rows').replaceChildren()
  assert.equal((await run('terminal', { ref: first() })).code, 'terminal_unavailable')
  for (const role of ['searchbox', 'textbox', 'button', 'file'])
    assert.equal(allowsRole('enter', role), false)
  for (const op of ['click', 'hover', 'select']) assert.equal(allowsRole(op, 'terminal'), false)
})
test('terminal reads skip concealed cells and off-viewport rows, including nested spans', (t) => {
  const { d, first, run } = shell(t)
  const rows = d.querySelector('.xterm-rows')
  rows.insertAdjacentHTML(
    'beforeend',
    '<div><span style="opacity:0">hidden item</span></div><div><input value="hidden item"></div><div data-offscreen>offscreen item</div>',
  )
  const frame = run('terminal', { ref: first() }).terminalFrame
  assert.doesNotMatch(frame.text, /item/)
  assert.ok(frame.truncated)
})
test('an accessibility tree belongs to exactly the active screen and only exposes its list items', (t) => {
  const { d, run, first } = shell(t)
  d.querySelector('.xterm-rows').outerHTML = '<canvas class="xterm-text-layer"></canvas>'
  d.querySelector('.xterm').insertAdjacentHTML(
    'beforeend',
    '<div class="xterm-accessibility"><div role="list" class="xterm-accessibility-tree"><div role="listitem">Session ready</div><div>ignore</div></div></div>',
  )
  const ref = first()
  const frame = run('terminal', { ref }).terminalFrame
  assert.deepEqual([frame.text, frame.source], ['Session ready', 'accessibility'])
  const tree = d.querySelector('[role=list]')
  tree.replaceWith(tree.cloneNode(true))
  assert.equal(run('terminal', { ref }).code, 'stale')
})
test('terminal paste is single-line only and Enter is a separate, focused key event', async (t) => {
  const { d, first, act, run } = shell(t)
  const input = d.querySelector('textarea'),
    log = []
  input.onpaste = (e) => {
    log.push(e.clipboardData.getData('text/plain'))
    input.value = ''
  }
  for (const type of ['keydown', 'keyup'])
    input.addEventListener(type, (e) => log.push([e.type, e.key, e.keyCode]))
  for (const v of ['', 'one\ntwo', 'one\r', '\t', 'a\u001bb', 'line\u2028break', '\u009b'])
    assert.equal((await act('fill', first(), v)).code, 'blocked')
  assert.equal(
    run(undefined, { mode: 'fill', value: 'first', commit: 'enter', ref: first() }).code,
    'blocked',
  )
  assert.deepEqual(log, [])
  assert.ok((await act('fill', first(), 'Draft only')).ok)
  assert.equal(input.value, '')
  assert.deepEqual(log, ['Draft only'])
  assert.ok((await act('enter', first())).ok)
  assert.deepEqual(log, ['Draft only', ['keydown', 'Enter', 13], ['keyup', 'Enter', 13]])
})
test('terminal output and Enter fail closed on stale, busy, replaced or covered screens', async (t) => {
  for (const change of [
    (d) => (d.querySelector('section').dataset.sessionId = 'two'),
    (d) => (d.querySelector('[data-active-account]').dataset.activeAccount = 'bob'),
    (d) => d.querySelector('.xterm').setAttribute('aria-busy', 'true'),
    (d) => {
      const layer = d.querySelector('.xterm-rows')
      layer.replaceWith(layer.cloneNode(true))
    },
    (d) => {
      const helper = d.querySelector('textarea')
      helper.replaceWith(helper.cloneNode(true))
    },
    (d) => (d.elementFromPoint = () => d.body),
  ]) {
    const { d, first, run, act } = shell(t, '<div data-active-account="alice"></div>' + terminal)
    let count = 0
    d.onkeydown = () => count++
    const ref = first()
    change(d)
    assert.equal(run('terminal', { ref }).ok, false)
    assert.equal((await act('enter', ref)).ok, false)
    assert.equal(count, 0)
  }
})
test('a standalone helper or multiple terminal renderers never authorize Enter', (t) => {
  for (const html of [
    '<textarea class="xterm-helper-textarea"></textarea>',
    terminal.replace('xterm-viewport', 'other'),
    terminal.replace(
      '<div class="xterm-rows"',
      '<canvas class="xterm-text-layer"></canvas><div class="xterm-rows"',
    ),
    terminal.replace('<textarea', '<textarea class="xterm-helper-textarea"></textarea><textarea'),
  ])
    assert.equal(shell(t, html).read().controls.length, 0)
})

const editors = [
  ['CodeMirror', '', 'CodeMirror-code', 'CodeMirror-line'],
  ['monaco-editor', 'inputarea', 'view-lines', 'view-line'],
  ['ace_editor', 'ace_text-input', 'ace_text-layer', 'ace_line'],
]
function code(t, [kind, sink, layer, row] = editors[0]) {
  const body =
    '<div data-current-account="alice"></div><div class="' +
    kind +
    '" aria-label="表达式"><textarea class="' +
    sink +
    '" style="opacity:0">helper only</textarea><div class="' +
    layer +
    '"><div class="' +
    row +
    '">private document</div></div></div>'
  const f = fixture(t, body, '.' + row)
  const input = f.d.querySelector('textarea'),
    line = f.d.querySelector('.' + row)
  return { ...f, input, line }
}
for (const spec of editors)
  test(spec[0] + ' exposes one textbox and verifies rendered text, including clearing it', async (t) => {
    const { read, run, act, first, input, line } = code(t, spec)
    const page = read()
    assert.equal(page.controls.length, 1)
    assert.doesNotMatch(JSON.stringify(page), /helper only|private document/)
    const [{ role, label, ref }] = page.controls
    assert.deepEqual([role, label], ['textbox', '表达式'])
    const log = []
    input.onkeydown = (e) => {
      log.push(e.key)
      if (e.key === 'a' && e.metaKey) e.preventDefault()
      if (e.key === 'Backspace') line.textContent = ''
    }
    input.onpaste = (e) => {
      log.push(e.type)
      line.textContent = e.clipboardData.getData('text/plain')
      e.preventDefault()
    }
    const value = '(http.request.method eq "GET")'
    assert.ok((await act('fill', ref, value)).ok)
    assert.equal(run('field', { ref }).code, 'stale')
    assert.equal(run('field', { ref: first() }).field.value, value)
    assert.equal(input.value, 'helper only')
    assert.ok((await act('fill', first(), '')).ok)
    assert.equal(line.textContent, '')
    assert.deepEqual(log, ['a', 'paste', 'a', 'Backspace'])
  })
test('no pasted data after rejected selection, changed account or lost focus', async (t) => {
  for (const change of [
    () => {},
    (e, d) => {
      e.preventDefault()
      d.querySelector('[data-current-account]').dataset.currentAccount = 'bob'
    },
    (e, d) => {
      e.preventDefault()
      d.querySelector('textarea').blur()
    },
    (e, d) => {
      e.preventDefault()
      d.querySelector('.CodeMirror-code').replaceChildren()
    },
  ]) {
    const { d, input, first, act } = code(t)
    let pastes = 0
    input.onkeydown = (e) => change(e, d)
    input.onpaste = () => pastes++
    assert.equal((await act('fill', first(), 'new text')).ok, false)
    assert.equal(pastes, 0)
  }
})
test('a paste with no render or with a rollback stays unconfirmed and is never replayed', async (t) => {
  for (const delayed of [false, true]) {
    const { input, line, first, act } = code(t)
    let pastes = 0
    input.onkeydown = (e) => e.preventDefault()
    input.onpaste = (e) => {
      pastes++
      if (delayed) line.textContent = e.clipboardData.getData('text/plain')
    }
    input.onblur = () => {
      line.textContent = 'private document'
    }
    assert.equal((await act('fill', first(), 'value')).code, 'unconfirmed')
    assert.equal(pastes, 1)
  }
})
test('virtualized, folded and concealed text are not full field receipts', (t) => {
  for (const spec of editors) {
    const { d, line, first, run } = code(t, spec)
    const ref = first()
    line.innerHTML = '<span style="opacity:0">masked</span>'
    assert.equal(run('field', { ref }).field.status, 'unavailable')
    line.innerHTML = '<span class="ace_fold">folded</span>'
    assert.equal(run('field', { ref }).field.status, 'unavailable')
    line.textContent = 'prefix'
    const layer = line.parentElement
    if (spec[0] === 'CodeMirror') {
      const wrapper = d.createElement('div')
      wrapper.className = 'CodeMirror-sizer'
      layer.classList.add('CodeMirror-lines')
      layer.replaceWith(wrapper)
      wrapper.append(layer)
      Object.defineProperty(wrapper, 'offsetHeight', { value: 3000 })
    } else Object.defineProperty(line, 'offsetTop', { value: 125 })
    assert.equal(run('field', { ref }).field.status, 'unavailable')
  }
})
test('reusing the isolated executor asks for access again and never falls back on a stale document', async (t) => {
  const { w, first, input, line } = code(t)
  const bound = w.eval('(' + executeBound.toString() + ')')
  const ref = first()
  const action = { mode: 'fill', view: 'a', origin, ref, value: 'update' }
  assert.equal((await bound(action)).code, 'stale')
  let seen
  w[w.Symbol.for('Tabnip.executor')] = (request) => {
    seen = request
    return { ok: false, code: 'scope' }
  }
  assert.equal((await bound({ ...action, checkOwnership: false })).code, 'scope')
  assert.equal(seen.checkOwnership, true)
  assert.equal(line.textContent, 'private document')
  assert.equal(input.value, 'helper only')
})
