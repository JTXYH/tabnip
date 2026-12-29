import assert from 'node:assert/strict'
import test from 'node:test'
import { Script } from 'node:vm'
import { JSDOM } from 'jsdom'
import { execute } from '../dist/extension/page.js'

const draft = '<div data-block="true" data-offset-key="a-0-0"><span data-text="true">old</span></div>'
const value = 'new <b>text</b>\n\ntoken=secret'

function editor(t, html = '<span>old</span>') {
  const dom = new JSDOM(
    '<body><div contenteditable="true" role="textbox" aria-label="Description">' +
      html +
      '</div><p>outside</p>',
    {
      url: 'https://www.pinterest.com/pin-creation-tool/',
      runScripts: 'outside-only',
      pretendToBeVisual: true,
    },
  )
  const { window: w } = dom
  t.after(() => w.close())
  const d = w.document
  const box = d.querySelector('[contenteditable]')
  w.TextEncoder ??= TextEncoder
  const rect = { top: 10, left: 10, bottom: 40, right: 90 }
  w.HTMLElement.prototype.getBoundingClientRect = () => rect
  w.HTMLElement.prototype.getClientRects = () => [rect]
  d.elementFromPoint = () => box
  w.chrome = { runtime: { sendMessage: async () => true } }
  Object.defineProperty(w.navigator, 'clipboard', {
    get: () => assert.fail('Edits must not access the system clipboard'),
  })
  const run = new Script('(' + execute.toString() + ')').runInContext(dom.getInternalVMContext())
  const args = { origin: w.location.origin, view: 'view' }
  const read = () => run({ ...args, mode: 'read' }).page
  const fill = () =>
    run({ ...args, mode: 'fill', value, ref: read().controls[0].ref, checkOwnership: true })
  return { w, d, box, fill, read }
}

function pasteEvents(w) {
  w.DataTransfer = class extends Map {
    setData(type, data) {
      this.set(type, data)
    }
    getData(type) {
      return this.get(type)
    }
  }
  w.ClipboardEvent = class extends w.Event {
    constructor(type, init) {
      super(type, init)
      this.clipboardData = init.clipboardData
    }
  }
}

test('a controlled Draft editor receives one plain-text paste over its selected model', async (t) => {
  const { w, d, box, fill, read } = editor(t, draft)
  pasteEvents(w)
  const edits = []
  let selected, model, blurred
  d.addEventListener('selectionchange', () => {
    if (d.activeElement === box) selected = d.getSelection().toString()
  })
  box.addEventListener('paste', (event) => {
    event.preventDefault()
    edits.push([event.type, selected, ...event.clipboardData.keys()])
    model = event.clipboardData.getData('text/plain')
    box.replaceChildren(
      ...model.split('\n').map((line, index) => {
        const block = d.createElement('div')
        block.dataset.block = 'true'
        block.dataset.offsetKey = index + '-0-0'
        if (line) block.textContent = line
        else block.append(d.createElement('br'))
        return block
      }),
    )
  })
  box.onblur = () => (blurred = model)
  d.execCommand = () => edits.push('native')
  const result = await fill()
  assert.ok(result.ok, JSON.stringify(result))
  assert.deepEqual(edits, [['paste', 'old', 'text/plain']])
  assert.equal(blurred, value)
  assert.equal(box.querySelector('b'), null)
  assert.doesNotMatch(JSON.stringify([result, read()]), /new|secret/)
})

test('Draft waits for focus, includes empty edge blocks and drops a late paste on takeover', async (t) => {
  const edge = '<div data-block="true" data-offset-key="edge"><span><br></span></div>'
  for (const takeover of [false, true]) {
    const { w, d, box, fill } = editor(t, edge + draft + edge)
    pasteEvents(w)
    let ready = false,
      owned = true,
      selection,
      pastes = 0
    w.chrome.runtime.sendMessage = async () => owned
    box.onfocus = () =>
      w.setTimeout(() => {
        ready = true
        owned = !takeover
      }, 0)
    d.addEventListener('selectionchange', () => {
      if (!ready || pastes || d.activeElement !== box) return
      const sel = d.getSelection()
      selection = [sel.anchorNode, sel.focusNode]
    })
    const edges = [box.firstElementChild.firstElementChild, box.lastElementChild.firstElementChild]
    box.addEventListener('paste', (e) => {
      e.preventDefault()
      pastes++
      box.textContent = e.clipboardData.getData('text/plain')
    })
    const result = await fill()
    if (takeover) {
      assert.equal(result.code, 'scope')
      assert.equal(pastes, 0)
      assert.equal(box.textContent, 'old')
    } else {
      assert.ok(result.ok)
      assert.equal(pastes, 1)
      assert.deepEqual(selection, edges)
    }
  }
})

test('unhandled and rejected Draft pastes never fall back to a DOM overwrite', async (t) => {
  for (const cancel of [true, false]) {
    const { w, d, box, fill } = editor(t, draft)
    pasteEvents(w)
    const attempts = []
    box.addEventListener('paste', (event) => {
      if (cancel) event.preventDefault()
      attempts.push('paste')
    })
    d.execCommand = () => attempts.push('native')
    const result = await fill()
    assert.equal(result.code, 'unconfirmed')
    assert.deepEqual(attempts, ['paste'])
    assert.equal(box.textContent, 'old')
  }
})

test('a native edit that emitted input is never replayed, even on a false command result', async (t) => {
  const { w, d, box, fill, read } = editor(t)
  const events = []
  for (const name of ['beforeinput', 'input', 'change', 'blur', 'keydown', 'click'])
    box.addEventListener(name, (event) => events.push(event.type))
  d.execCommand = (name, show, data) => {
    events.push([name, show, d.getSelection().toString(), data])
    box.textContent = data
    box.dispatchEvent(new w.InputEvent('input', { data, bubbles: true }))
    return false
  }
  const result = await fill()
  assert.ok(result.ok)
  assert.deepEqual(events, [
    'beforeinput',
    ['insertText', false, 'old', value],
    'input',
    'change',
    'blur',
  ])
  assert.doesNotMatch(JSON.stringify([result, read()]), /new|secret/)
})

test('native divs with a placeholder br preserve a single blank line', async (t) => {
  const { w, d, box, fill } = editor(t)
  d.execCommand = (_name, _show, data) => {
    const [first, , last] = data.split('\n')
    const blank = d.createElement('div')
    blank.append(d.createElement('br'))
    const end = d.createElement('div')
    end.textContent = last
    box.replaceChildren(first, blank, end)
    box.dispatchEvent(new w.InputEvent('input', { data }))
    return true
  }
  assert.ok((await fill()).ok)
})

test('a silent DOM mutation, rollback on blur and takeover are not edit receipts', async (t) => {
  for (const failure of ['silent', 'rollback', 'takeover']) {
    const { w, d, box, fill } = editor(t)
    let owned = true
    w.chrome.runtime.sendMessage = async () => owned
    let writes = 0
    d.execCommand = (_name, _show, data) => {
      writes++
      box.textContent = data
      if (failure !== 'silent') box.dispatchEvent(new w.InputEvent('input', { data }))
      return true
    }
    box.onblur = () => {
      if (failure === 'rollback') w.setTimeout(() => (box.textContent = 'old'), 0)
      if (failure === 'takeover') owned = false
    }
    const result = await fill()
    assert.equal(result.code, failure === 'takeover' ? 'scope' : 'unconfirmed')
    assert.equal(writes, 1)
    assert.doesNotMatch(JSON.stringify(result), /old|new|secret/)
  }
})

test('cancellation or a moved selection cannot redirect a pending native write', async (t) => {
  for (const failure of ['cancel', 'move', 'shrink', 'navigate']) {
    const { w, d, box, fill } = editor(t)
    let writes = 0
    d.execCommand = () => writes++
    box.onbeforeinput = (event) => {
      if (failure === 'cancel') event.preventDefault()
      if (failure === 'move') d.getSelection().selectAllChildren(d.querySelector('p'))
      if (failure === 'shrink') d.getSelection().collapseToStart()
      if (failure === 'navigate') w.history.pushState({}, '', '/other')
    }
    assert.equal((await fill()).code, failure === 'cancel' ? 'blocked' : 'stale')
    assert.equal(writes, 0)
    assert.equal(d.body.textContent, 'oldoutside')
  }
})
