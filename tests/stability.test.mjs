import test from 'node:test'
import assert from 'node:assert/strict'
import { editorFixture } from './receipt-fixture.mjs'
import { Driver } from '../dist/extension/driver.js'
import { defaults } from '../dist/extension/limits.js'
import { random } from '../dist/extension/protocol.js'
import { executeUpload } from '../dist/extension/upload.js'

const create = 'https://www.pinterest.com/pin-creation-tool/'
const edit = 'https://www.pinterest.com/pin/42/'
const labels = ['添加标题', '添加详细描述', '替代文本']
const copy = ['折纸船 · Lake', '一道折痕\n\nTwo folds 🌊', '蓝色的纸船']
const form = [
  '<label for="title-x">添加标题</label><input id="title-x">',
  '<div role="textbox" contenteditable="true" aria-label="添加详细描述"></div>',
  '<input placeholder="添加链接" type="url">',
  '<button type="button" aria-expanded="false" aria-controls="advanced">更多选项</button>',
  '<section id="advanced" hidden><span id="alt-label">替代文本</span><textarea aria-labelledby="alt-label"></textarea></section>',
  '<button type="button" data-test-id="board-dropdown-select-button">纸艺</button>',
  '<button type="button" id="ai-disclosure-switch" role="switch" aria-checked="true">标记为 AI 修改</button>',
  '<input type="checkbox" disabled id="ai-disclosure-switch-synthetic-performer">',
  '<output role="status"></output>',
].join('')
const read = (p, filter) => p.run(undefined, { mode: 'read', refs: true, filter }).page.controls
const fields = (pin) => ['title', 'description', 'altText'].map((k) => pin[k].value)
function openOptions(doc) {
  doc.querySelector('[aria-controls]').setAttribute('aria-expanded', 'true')
  doc.querySelector('#advanced').hidden = false
}
function point(doc, el) {
  doc.elementFromPoint = () => el
}

test('Pin creation uses the same controls as refs before publication, then the reopened editor reads the saved model', async (t) => {
  const p = editorFixture(t, '<main data-test-id="pin-creation-form">' + form + '</main>', create)
  const { document: doc, window: w } = p
  const receipt = () => p.run('pin', { timing: true })
  const before = receipt()
  assert.equal(before.pin.title.status, 'empty')
  assert.equal(before.pin.altText.reason, 'collapsed')
  assert.equal(before.pin.destination.status, 'empty')
  assert.ok(before.navigation)
  openOptions(doc)
  assert.deepEqual(
    Array.from(read(p, 'textbox'), (c) => c.label),
    [labels[0], labels[1], '添加链接', labels[2]],
  )
  const model = []
  let saved
  const controls = ['#title-x', '[contenteditable]', 'textarea'].map((s) => doc.querySelector(s))
  for (const [i, el] of controls.entries()) {
    el.addEventListener('input', () => {
      model[i] = el.value ?? el.textContent
    })
    el.addEventListener('change', () => {
      if (i !== 2) return
      w.setTimeout(() => {
        saved = model.slice()
        doc.querySelector('output').textContent = '更改已保存'
      }, 5)
    })
    point(doc, el)
    const [{ ref }] = read(p, labels[i])
    assert.equal((await p.run(undefined, { mode: 'fill', ref, value: copy[i] })).ok, true)
  }
  await new Promise((resolve) => w.setTimeout(resolve, 20))
  assert.equal(doc.querySelector('output').textContent, '更改已保存')
  assert.deepEqual(saved, copy)
  const { pin, currentUrl } = receipt()
  assert.equal(currentUrl, undefined)
  assert.deepEqual(fields(pin), copy)
  assert.equal(pin.destination.status, 'empty')
  assert.equal(pin.aiDisclosure.value, true)
  assert.equal(pin.syntheticPerformer.disabled, true)
  doc.body.innerHTML =
    '<main><input aria-label="标题" value="Other"></main><div role="dialog" aria-label="编辑 Pin 图">' +
    form +
    '</div>'
  w.history.pushState({}, '', edit)
  openOptions(doc)
  doc.querySelector('#title-x').value = saved[0]
  doc.querySelector('[contenteditable]').textContent = saved[1]
  doc.querySelector('textarea').value = saved[2]
  const reopened = receipt()
  assert.equal(reopened.pin.view, 'edit')
  assert.equal(reopened.currentUrl, edit)
  assert.deepEqual(fields(reopened.pin), copy)
  assert.equal(reopened.pin.destination.status, 'empty')
  assert.equal(reopened.pin.aiDisclosure.value, true)
  assert.equal(reopened.pin.syntheticPerformer.disabled, true)
  assert.doesNotMatch(JSON.stringify(read(p)), /折纸船|Two folds|蓝色的纸船/)
})

test('Pin labels, aliases and nested drafts are scoped, loading, hidden, ambiguous and unsafe controls are never empty', (t) => {
  const p = editorFixture(
    t,
    '<aside><input aria-label="Title" value="wrong"></aside><main data-test-id="pin-creation-form"><form data-test-id="pin-draft" aria-busy="true"><input placeholder="Add a title"><textarea aria-label="Tell everyone what your Pin is about"></textarea><div role="textbox" contenteditable="true" aria-label="Alt text">Boat</div><input aria-label="Link" type="url"></form></main>',
    create,
  )
  const pin = () => p.run('pin').pin
  const root = p.document.querySelector('form')
  assert.equal(pin().title.reason, 'loading')
  assert.equal(pin().destination.reason, 'loading')
  root.removeAttribute('aria-busy')
  assert.equal(pin().title.status, 'empty')
  assert.equal(pin().description.status, 'empty')
  assert.equal(pin().altText.value, 'Boat')
  const title = root.firstChild
  title.hidden = true
  assert.equal(pin().title.reason, 'not_visible')
  title.hidden = false
  title.setAttribute('autocomplete', 'one-time-code')
  assert.equal(pin().title.reason, 'redacted')
  title.removeAttribute('autocomplete')
  root.insertAdjacentHTML('beforeend', '<input aria-label="Title" value="Other">')
  assert.equal(pin().title.reason, 'ambiguous')
  root.lastChild.remove()
  root.querySelector('textarea').remove()
  assert.equal(pin().description.reason, 'not_exposed')
  root.querySelector('[contenteditable]').innerHTML = '<span hidden>Private</span>'
  assert.equal(pin().altText.reason, 'not_visible')
  root.parentNode.append(root.cloneNode(true))
  assert.equal(p.run('pin').code, 'pin_ambiguous')
})

function uploadScript(w) {
  // jsdom lacks DataTransfer and only accepts native FileLists. Run the
  // built transfer in the same isolated realm as the page reader.
  w.DataTransfer = class {
    files = []
    items = { add: (file) => this.files.push(file) }
  }
  for (const target of w.document.querySelectorAll('input[type=file]'))
    Object.defineProperty(target, 'files', { writable: true, value: target.files })
  return w.eval('(' + executeUpload.toString() + ')')
}

async function harness(t, html, url = 'https://example.test/editor') {
  const p = editorFixture(t, html, url)
  const { document: doc, window: w } = p
  w.chrome = { runtime: { sendMessage: async () => true } }
  const task = random(6),
    grant = random(32)
  let saved,
    upload,
    closed = 0,
    documentId = 'document'
  const pages = {
    async begin() {
      return { tab: 2, anchor: 1, win: 1, group: 2 }
    },
    async execute(target, input, guard, id) {
      guard()
      if (id) assert.equal(id, documentId)
      const args = { ...input, checkOwnership: true }
      const result =
        input.mode === 'upload'
          ? await (upload ??= uploadScript(w))(args)
          : await p.run(input.detail, args)
      return { documentId, ...structuredClone(result) }
    },
    async close(_page, _origin, guard) {
      guard()
      closed++
    },
    async show() {},
    async minimize() {},
    async check() {},
  }
  const hooks = {
    access: () => 'auto',
    limits: () => ({ ...defaults, expectSeconds: 1 }),
    save: async (data) => {
      saved = structuredClone(data)
    },
    changed() {},
    notify() {},
  }
  const make = () => new Driver(pages, hooks, '0.0.1')
  let d = make()
  const cmd = (op, args = {}) => d.dispatch({ v: 1, id: random(12), task, grant, op, args })
  const batch = (batch, steps) => cmd('batch', { batch, steps })
  await cmd('start', { url, summary: 'Synthetic check', interact: true })
  t.after(() => d.interrupt('expired'))
  return {
    cmd,
    batch,
    p,
    doc,
    w,
    pages,
    driver: () => d,
    closed: () => closed,
    saved: () => saved,
    replaceDocument() {
      documentId += 'x'
    },
    async reconnect() {
      const state = structuredClone(saved)
      await d.interrupt('expired')
      d = make()
      await d.recover(state)
      const intent = (op) => d.intent({ op, task, round: d.task.round })
      await intent('take')
      await intent('give')
      const { ticket } = await cmd('wait', { seconds: 1 })
      assert.equal((await cmd('ack', { ticket })).state, 'running')
    },
  }
}

test('one create receipt waits for hydration without mixing drafts or interpreting missing fields as blank', async (t) => {
  const f = await harness(t, '<main data-test-id="pin-draft"></main>', create)
  const read = () => f.cmd('receipt', { detail: 'pin', timing: true })
  const pending = read()
  await new Promise(setImmediate)
  const root = f.doc.querySelector('main')
  root.innerHTML = form
  openOptions(f.doc)
  root.querySelector('#title-x').value = copy[0]
  root.querySelector('textarea').value = copy[2]
  root.querySelector('[contenteditable]').textContent = copy[1]
  f.driver().loaded(2)
  const r = await pending
  assert.deepEqual(fields(r.pin), copy)
  assert.equal(r.ok, true)
  assert.ok(r.timing.probes >= 2)
  assert.ok(r.pin.renderedLater.includes('altText'))
  assert.equal(r.pin.destination.status, 'empty')
  root.querySelector('textarea').remove()
  const incomplete = await read()
  assert.equal(incomplete.ok, false)
  assert.equal(incomplete.outcome, 'unknown')
  assert.equal(incomplete.pin.altText.reason, 'not_exposed')
  assert.doesNotMatch(JSON.stringify(f.saved()), /折纸船|Two folds|蓝色的纸船/)
})

test('a URL change within the same creation document invalidates all partial observations', async (t) => {
  const f = await harness(
    t,
    '<form data-test-id="pin-draft" aria-busy="true">' + form + '</form>',
    create + '?draft=first',
  )
  const pending = f.cmd('receipt', { detail: 'pin' })
  await new Promise(setImmediate)
  f.w.history.replaceState({}, '', create + '?draft=another')
  f.doc.querySelector('form').removeAttribute('aria-busy')
  f.driver().loaded(2)
  const reply = await pending
  assert.equal(reply.code, 'pin_changed')
  assert.equal(reply.pin, undefined)
  assert.doesNotMatch(JSON.stringify(reply), /draft=|another/)
})

test('generic reads use the bound ref and live value, without leaking draft values into normal reads', async (t) => {
  const f = await harness(
    t,
    '<input aria-label="Name" value="Initial"><div role="dialog"><div contenteditable role="textbox" aria-label="Post"><p>Hi</p><p>There</p></div><button type="button" role="switch" aria-checked="false">Enabled</button><input autocomplete="one-time-code" aria-label="OTP" value="sensitive"></div>',
  )
  const all = await f.cmd('read', { offset: 0, focus: 'refs' })
  assert.doesNotMatch(JSON.stringify(all), /Initial|sensitive|There/)
  const ref = (name) => all.page.controls.find((c) => c.label === name).ref
  const field = (name) => f.cmd('receipt', { detail: 'field', ref: ref(name) })
  const input = f.doc.querySelector('input')
  input.value = 'Live'
  assert.equal((await field('Name')).field.value, 'Live')
  input.value = ''
  assert.equal((await field('Name')).field.status, 'empty')
  assert.equal((await field('Post')).field.value, 'Hi\nThere')
  assert.equal((await field('OTP')).field.reason, 'redacted')
  assert.equal((await field('OTP')).ok, false)
  assert.equal((await field('Enabled')).field.value, false)
  const toggle = f.doc.querySelector('button')
  toggle.onclick = () => toggle.setAttribute('aria-checked', 'true')
  point(f.doc, toggle)
  assert.equal(
    (await f.cmd('select', { ref: ref('Enabled'), action: 'on', value: 'checked' })).outcome,
    'committed',
  )
  assert.equal((await field('Name')).code, 'stale')
  assert.doesNotMatch(JSON.stringify(f.saved()), /Initial|Live|sensitive|There/)
})

test('controlled inputs that roll back after blur or change stop before any click', async (t) => {
  for (const mode of ['fill', 'select', 'checkbox', 'rerender']) {
    const f = await harness(
      t,
      '<input aria-label="Title"><select aria-label="Choice"><option>A</option><option>B</option></select><input aria-label="Agree" type="checkbox"><button>Publish</button>',
    )
    const el = f.doc.querySelector(
      mode === 'select' ? 'select' : mode === 'checkbox' ? '[type=checkbox]' : 'input',
    )
    point(f.doc, el)
    let clicks = 0
    f.doc.querySelector('button').onclick = () => clicks++
    if (mode === 'fill')
      el.onblur = () =>
        f.w.setTimeout(() => {
          el.value = 'old'
        }, 0)
    if (mode === 'select')
      el.onchange = () =>
        f.w.setTimeout(() => {
          el.selectedIndex = 0
        }, 0)
    if (mode === 'checkbox')
      el.onchange = () =>
        f.w.setTimeout(() => {
          el.checked = false
        }, 0)
    if (mode === 'rerender') el.onchange = () => f.w.setTimeout(() => el.replaceWith(el.cloneNode()), 0)
    const first =
      mode === 'select'
        ? ['select', 'Choice', 'B']
        : mode === 'checkbox'
          ? ['select', 'Agree', 'checked']
          : ['fill', 'Title', 'draft']
    const result = await f.batch(mode, [first, ['click', 'Publish']])
    assert.equal(result.ok, false, mode)
    assert.equal(result.done, 0, mode)
    assert.equal(result.outcome, 'unknown', mode)
    assert.equal(clicks, 0)
    assert.equal((await f.cmd('status')).state, 'running')
  }
})

test('a saved create form with three textbox refs and no legacy IDs is readable directly', (t) => {
  const p = editorFixture(
    t,
    '<form><input aria-label="标题"><div role="textbox" contenteditable aria-label="描述"></div><textarea placeholder="添加替代文本"></textarea><div role="status">更改已保存</div></form>',
    create,
  )
  const doc = p.document
  doc.querySelector('input').value = copy[0]
  doc.querySelector('div').textContent = copy[1]
  doc.querySelector('textarea').value = copy[2]
  assert.equal(read(p, 'textbox').length, 3)
  assert.deepEqual(fields(p.run('pin', { timing: true }).pin), copy)
})

test('click dispatch has unknown outcome, even with a trailing read. Cancellation and timeouts retain steps after reconnect', async (t) => {
  const f = await harness(t, '<button>Go</button><div>Old</div>')
  const button = f.doc.querySelector('button')
  point(f.doc, button)
  let calls = 0
  button.onclick = () => calls++
  const reply = await f.batch('go', [['click', 'Go'], ['read']])
  assert.equal(reply.ok, false)
  assert.equal(reply.code, 'dispatched')
  assert.equal(reply.outcome, 'unknown')
  assert.equal(reply.steps[0].phase, 'dispatched')
  assert.equal(calls, 1)
  const plan = [
    ['click', 'Go'],
    ['expect', 'New', 1],
    ['click', 'Go'],
  ]
  const pending = f.batch('next', plan)
  await new Promise(setImmediate)
  assert.equal((await f.cmd('status')).state, 'verify')
  assert.ok((await f.cmd('read', { offset: 0 })).ok)
  assert.ok((await f.cmd('cancel')).ok)
  assert.equal((await pending).outcome, 'cancelled')
  const timeout = await f.batch('last', plan)
  assert.equal(timeout.outcome, 'timeout')
  assert.equal(timeout.ok, false)
  assert.equal(timeout.done, 1)
  assert.equal(timeout.steps[0].phase, 'dispatched')
  assert.equal(timeout.steps[1].phase, 'timeout')
  assert.equal(calls, 3)
  assert.ok((await f.cmd('read', { offset: 0 })).ok)
  const last = (await f.cmd('status')).lastOperation
  assert.equal(last.phase, 'timeout')
  assert.equal(last.done, 1)
  assert.deepEqual(last.dispatched, [1])
  assert.doesNotMatch(JSON.stringify(last), /New|Old|Go|example/)
  await f.reconnect()
  assert.deepEqual((await f.cmd('status')).lastOperation, last)
  assert.equal((await f.batch('last', plan)).code, 'duplicate')
  assert.equal(calls, 3)
  assert.equal((await f.cmd('finish')).kept, false)
  assert.equal(f.closed(), 1)
})

test('SPA account changes require one new active identity outside the account picker', async (t) => {
  const f = await harness(
    t,
    '<button>Switch</button><ul role="listbox"><li aria-current="true">@new</li></ul><header data-active-account>@old</header>',
  )
  const button = f.doc.querySelector('button')
  point(f.doc, button)
  let clicks = 0
  button.onclick = () => {
    clicks++
    f.w.history.pushState({}, '', '/channel')
    f.w.setTimeout(() => {
      f.doc.querySelector('header').textContent = '@new'
    }, 50)
  }
  const plan = [
    ['click', 'Switch'],
    ['expect', { account: '@new' }, 1],
  ]
  const result = await f.batch('account', plan)
  assert.equal(result.ok, true)
  assert.equal(result.outcome, 'ready')
  assert.equal(f.doc.querySelector('header').textContent, '@new')
  assert.equal((await f.batch('same', plan)).code, 'stale')
  assert.equal(clicks, 1)
  assert.doesNotMatch(JSON.stringify(f.saved()), /@new|@old|channel/)
})

test('autosave waits for a fresh live status and exact field value. A stale receipt or a rollback never passes', async (t) => {
  const f = await harness(
    t,
    '<input aria-label="Title"><output role="status"></output><aside>Changes saved</aside>',
  )
  const el = f.doc.querySelector('input'),
    output = f.doc.querySelector('output')
  point(f.doc, el)
  let writes = 0,
    rollback = false
  el.oninput = () => {
    writes++
    output.textContent = 'Saving'
    f.w.setTimeout(() => {
      if (rollback) el.value = 'wrong'
      output.textContent = 'Changes saved'
    }, 40)
  }
  const plan = [
    ['fill', 'Title', 'Final'],
    ['expect', { saved: 'Changes saved', fields: [{ control: 'Title', value: 'Final' }] }, 1],
  ]
  const saved = await f.batch('save', plan)
  assert.equal(saved.ok, true)
  assert.equal(saved.outcome, 'saved')
  assert.deepEqual(
    saved.steps.map((s) => s.phase),
    ['committed', 'saved'],
  )
  assert.equal((await f.batch('stale', plan)).code, 'stale')
  assert.equal(writes, 1)
  rollback = true
  output.textContent = ''
  const bad = await f.batch('rollback', plan)
  assert.equal(bad.ok, false)
  assert.equal(bad.outcome, 'timeout')
  assert.doesNotMatch(JSON.stringify(bad), /Final|wrong/)
  assert.doesNotMatch(JSON.stringify(f.saved()), /Final|wrong|Changes saved/)
  assert.equal(writes, 2)
})

const profile = 'https://x.com/studio'
const postLink = '<aside><a href="/compose/post" role="link" aria-label="Post">Post</a></aside>'
const editor = { control: 'Post text', role: 'textbox' }

test('X Post link times out after 10 seconds without reserving a submission or preventing finish', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 })
  const f = await harness(t, postLink, profile)
  const link = f.doc.querySelector('a')
  point(f.doc, link)
  let opens = 0
  link.onclick = (event) => {
    event.preventDefault()
    opens++
  }
  const plan = [
    ['click', 'Post'],
    ['expect', editor, 10],
  ]
  const attempt = f.batch('compose', plan)
  await new Promise(setImmediate)
  const during = await f.cmd('status')
  assert.equal(during.state, 'verify')
  assert.equal(during.expectUntil, Date.now() + 10000)
  t.mock.timers.tick(10000)
  const result = await attempt
  assert.deepEqual([result.ok, result.outcome, result.state], [false, 'timeout', 'running'])
  assert.deepEqual([result.at, result.done, result.dispatched, result.unmatched], [2, 1, [1], editor])
  assert.equal(result.submission, undefined)
  assert.equal(during.submission, undefined)
  assert.equal(f.saved().pendingSubmission, undefined)
  assert.equal((await f.cmd('status')).submission, undefined)
  const { page } = await f.cmd('read', { offset: 0 })
  assert.deepEqual(
    page.controls.map((c) => [c.role, c.label]),
    [['link', 'Post']],
  )
  assert.equal((await f.batch('compose', plan)).code, 'duplicate')
  assert.equal(opens, 1)
  assert.deepEqual(await f.cmd('finish'), { ok: true, kept: false })
  assert.equal(f.closed(), 1)
})

test('X Post link opens an empty editor without clicking the final Post button', async (t) => {
  const f = await harness(t, postLink, profile)
  const link = f.doc.querySelector('a')
  point(f.doc, link)
  link.onclick = (event) => {
    event.preventDefault()
    f.w.history.pushState({}, '', link.href)
    f.doc.body.innerHTML =
      '<div role="dialog"><textarea aria-label="Post text"></textarea><button disabled>Post</button></div>'
    point(f.doc, f.doc.querySelector('textarea'))
  }
  const { page } = await f.cmd('read', { offset: 0 })
  const click = await f.cmd('click', { ref: page.controls[0].ref, action: 'open' })
  assert.deepEqual([click.code, click.submission], ['dispatched', undefined])
  const { controls } = (await f.cmd('read', { offset: 0 })).page
  assert.deepEqual(
    controls.map((c) => c.role),
    ['textbox'],
  )
  const receipt = await f.cmd('receipt', { detail: 'field', ref: controls[0].ref })
  assert.equal(receipt.field.status, 'empty')
  assert.deepEqual(await f.cmd('finish'), { ok: true, kept: false })
})

test('a link with an explicit submit action or button semantics still protects a possible publication', async (t) => {
  for (const attrs of ['href="/send" data-action="post"', 'href="/send" role="button"', 'href="#"']) {
    const f = await harness(t, '<a ' + attrs + '>Post</a>', profile)
    const link = f.doc.querySelector('a')
    point(f.doc, link)
    let posts = 0
    link.onclick = (event) => {
      event.preventDefault()
      posts++
    }
    assert.equal((await f.batch('send', [['click', 'Post']])).submission, 'unknown', attrs)
    assert.equal((await f.batch('retry', [['click', 'Post']])).code, 'unknown')
    assert.equal((await f.cmd('finish')).kept, true)
    assert.equal(posts, 1)
  }
})

async function postDraft(t, confirmed) {
  const f = await harness(
    t,
    '<textarea aria-label="Post text">Draft</textarea><button>Post</button><output></output>',
    'https://x.com/compose/post',
  )
  const button = f.doc.querySelector('button')
  point(f.doc, button)
  let posts = 0
  button.onclick = () => {
    posts++
    f.doc.querySelector('textarea').value = ''
    if (confirmed)
      f.doc.querySelector('output').innerHTML = 'Published<a href="/studio/status/9">View</a>'
  }
  return { ...f, posts: () => posts }
}

test('X Post button confirms a single publication with a new status link', async (t) => {
  const f = await postDraft(t, true)
  const result = await f.batch('send', [
    ['click', 'Post'],
    ['expect', { submitted: 'Published' }, 1],
  ])
  assert.deepEqual(
    [result.ok, result.submission, result.urls],
    [true, 'submitted', [profile + '/status/9']],
  )
  assert.equal(f.posts(), 1)
  assert.deepEqual(await f.cmd('finish'), { ok: true, kept: false })
})

test('X Post button timeout keeps the submission protected even when the editor has cleared', async (t) => {
  const f = await postDraft(t, false)
  const result = await f.batch('send', [
    ['click', 'Post'],
    ['expect', 'Published', 1],
  ])
  assert.deepEqual([result.outcome, result.submission], ['timeout', 'unknown'])
  assert.equal(f.saved().pendingSubmission, true)
  const { page } = await f.cmd('read', { offset: 0 })
  const receipt = await f.cmd('receipt', { detail: 'field', ref: page.controls[0].ref })
  assert.equal(receipt.field.status, 'empty')
  assert.equal((await f.batch('retry', [['click', 'Post']])).code, 'unknown')
  assert.equal((await f.batch('leave', [['open', profile]])).code, 'unknown')
  const finish = await f.cmd('finish')
  assert.deepEqual([finish.ok, finish.kept, finish.submission], [false, true, 'unknown'])
  assert.equal(f.closed(), 0)
  assert.equal(f.posts(), 1)
})

test('submission requires a fresh confirmation with its own public permalink. Unknown cannot be repeated under another action ID', async (t) => {
  for (const success of [false, true]) {
    const f = await harness(
      t,
      '<button>Share</button><a href="/posts/8">Suggested</a><div role="status"></div>',
      'http://127.0.0.1:8080/editor',
    )
    const button = f.doc.querySelector('button')
    point(f.doc, button)
    let calls = 0
    button.onclick = () => {
      calls++
      f.doc.querySelector('[role=status]').innerHTML =
        '<span>Published</span>' + (success ? '<a href="/posts/11">View</a>' : '')
    }
    const plan = [
      ['click', 'Share'],
      ['expect', { submitted: 'Published' }, 1],
    ]
    const result = await f.batch('post', plan)
    assert.equal(calls, 1)
    assert.equal(result.ok, success)
    if (success) {
      assert.equal(result.outcome, 'submitted')
      assert.deepEqual(result.urls, ['http://127.0.0.1:8080/posts/11'])
    } else {
      assert.equal(result.outcome, 'timeout')
      assert.equal(result.submission, 'unknown')
      f.doc.querySelector('[role=status]').textContent = ''
      await f.reconnect()
      assert.equal((await f.batch('newid', plan)).code, 'unknown')
      assert.equal((await f.batch('ordinary', [['click', 'Share']])).ok, false)
      assert.equal(calls, 1)
      assert.ok((await f.cmd('read', { offset: 0 })).ok)
    }
    assert.equal((await f.batch('post', plan)).code, 'duplicate')
    const finish = await f.cmd('finish')
    assert.equal(finish.kept, !success)
    assert.equal(finish.ok, success)
    assert.equal(f.closed(), Number(success))
    if (!success) {
      assert.equal(finish.submission, 'unknown')
      assert.equal((await f.cmd('stop')).kept, true)
    }
  }
})

test('a bridge loss after an attempted write keeps the action spent and reports uncertainty', async (t) => {
  const f = await harness(t, '<button>Share</button>')
  const run = f.pages.execute
  let attempts = 0
  f.pages.execute = async (...args) => {
    if (args[1].mode !== 'click') return run(...args)
    attempts++
    throw Error('document went away')
  }
  const plan = [
    ['click', 'Share'],
    ['expect', { submitted: 'Published' }, 1],
  ]
  const r = await f.batch('lost', plan)
  assert.equal(attempts, 1)
  assert.equal(r.ok, false)
  assert.equal(r.outcome, 'unknown')
  assert.equal(r.submission, 'unknown')
  await f.reconnect()
  assert.equal((await f.batch('again', plan)).code, 'unknown')
  assert.equal(attempts, 1)
  assert.ok((await f.cmd('read', { offset: 0 })).ok)
  const protectedPage = await f.cmd('finish')
  assert.equal(protectedPage.ok, false)
  assert.equal(protectedPage.kept, true)
  assert.equal(f.closed(), 0)
  assert.equal((await f.cmd('stop')).kept, true)
})

test('chip and file field receipts count only committed visible items and never return paths or suggestions', async (t) => {
  const f = await harness(
    t,
    '<label>Tags<input aria-owns="owned"></label><ul id="owned"><li class="chip">paper<button>Remove</button></li><li class="chip">art</li></ul><div role="listbox"><span class="chip">Wrong</span></div><input type="file" hidden>',
  )
  const { page } = await f.cmd('read', { offset: 0 })
  const readField = (ref) => f.cmd('receipt', { detail: 'field', ref })
  const [tags, file] = page.controls.filter((c) => ['file', 'textbox'].includes(c.role))
  assert.deepEqual((await readField(tags.ref)).field, { status: 'value', value: ['paper', 'art'] })
  assert.deepEqual((await readField(file.ref)).field, { status: 'empty' })
  f.doc.querySelector('ul').insertAdjacentHTML('beforeend', '<li class="chip">art</li>')
  assert.equal((await readField(tags.ref)).field.reason, 'ambiguous')
  f.doc.querySelector('ul').replaceChildren()
  f.doc.querySelector('input').value = 'not committed'
  assert.equal((await readField(tags.ref)).ok, false)
  assert.doesNotMatch(JSON.stringify(f.saved()), /paper|Wrong|committed/)
})

test('an upload with a requested completion notice waits for that notice, an error is conclusive and missing evidence times out', async (t) => {
  for (const mode of ['ok', 'failed', 'missing', 'stale']) {
    const f = await harness(t, '<input type="file" aria-label="Clip"><div role="status"></div>')
    const { page } = await f.cmd('read', { offset: 0 })
    const target = f.doc.querySelector('input')
    const status = f.doc.querySelector('[role=status]')
    if (mode === 'stale') status.textContent = 'Upload complete'
    let selected = 0
    target.onchange = () => {
      selected++
      f.w.setTimeout(() => {
        if (mode === 'ok') status.textContent = 'Upload complete'
        if (mode === 'failed') target.setAttribute('aria-invalid', 'true')
      }, 30)
    }
    const args = {
      action: 'clip',
      ref: page.controls[0].ref,
      expected: { uploaded: 'Upload complete' },
      chunk: {
        sequence: 0,
        last: true,
        data: '',
        file: { size: 0, modified: null, name: 'sample.txt' },
      },
    }
    const result = await f.cmd('upload', args)
    assert.equal(result.ok, mode === 'ok', mode)
    assert.equal(result.outcome, mode === 'ok' ? 'uploaded' : mode === 'missing' ? 'timeout' : 'failed')
    if (mode === 'failed') assert.equal(result.code, 'upload_failed')
    if (mode !== 'stale') {
      assert.equal(result.selected, 1)
      assert.equal((await f.cmd('upload', args)).code, 'duplicate')
    }
    assert.equal(selected, mode === 'stale' ? 0 : 1)
    const finish = await f.cmd('finish')
    assert.equal(finish.ok, mode !== 'missing')
    if (mode === 'missing') {
      assert.equal(finish.upload, 'unknown')
      assert.equal(finish.kept, true)
      assert.equal(f.closed(), 0)
      status.textContent = 'Upload complete'
      assert.equal((await f.cmd('expect', { resume: true, seconds: 1 })).outcome, 'uploaded')
      assert.equal((await f.cmd('finish')).kept, false)
      assert.equal(selected, 1)
    }
  }
})

const studio = 'https://studio.youtube.com/channel/demo/videos'
const composer = 'https://x.com/compose/post'
const privateLink = '<a href="https://youtu.be/abc01234567">视频链接</a>'
const completion = '<output>上传完毕</output><span>私享</span>' + privateLink

async function pendingClip(t, url, { consumed = false, before = '', expected, modified = 1234 } = {}) {
  const f = await harness(
    t,
    '<div role="dialog" data-draft-id="draft-one"><input type="file" hidden aria-label="Clip">' +
      '<textarea aria-label="Description"></textarea><button>Post</button>' +
      before +
      '</div>',
    url,
  )
  const draft = f.doc.querySelector('[role=dialog]')
  const picker = draft.querySelector('input')
  const events = []
  picker.oninput = () => events.push('input')
  picker.onchange = () => {
    events.push('change')
    if (consumed) picker.files = []
  }
  // Either the site consumes the file immediately or the transfer succeeds
  // but its reply never reaches the driver.
  if (!consumed) {
    const run = f.pages.execute
    f.pages.execute = async (...args) => {
      const result = await run(...args)
      if (args[1].mode === 'upload' && result.ok) throw Error('Lost selection reply')
      return result
    }
  }
  const send = async (action) => {
    const { page } = await f.cmd('read', { offset: 0 })
    return f.cmd('upload', {
      action,
      ref: page.controls.find((c) => c.role === 'file').ref,
      ...(expected ? { expected: { uploaded: expected } } : {}),
      chunk: {
        sequence: 0,
        last: true,
        file: { name: 'private-clip.mp4', size: 2, modified },
        data: 'AQI=',
      },
    })
  }
  assert.equal((await send('clip')).outcome, 'unknown')
  assert.equal((await f.cmd('status')).upload, 'unknown')
  assert.equal((await send('clip')).code, 'duplicate')
  assert.equal((await send('newID')).code, 'unknown')
  assert.equal((await f.cmd('finish')).kept, true)
  assert.deepEqual(events, ['input', 'change'])
  assert.doesNotMatch(JSON.stringify(f.saved()), /private-clip|draft-one|abc01234567|AQI=/)
  const resume = () => f.cmd('expect', { resume: true, seconds: 1 })
  return { ...f, draft, picker, events, resume, send }
}

function attachPreview(f, removable = true) {
  const video = f.doc.createElement('video')
  Object.defineProperties(video, {
    readyState: { value: 4 },
    videoWidth: { value: 1080 },
    videoHeight: { value: 1920 },
    duration: { value: 16.5 },
  })
  f.draft.append(video)
  if (removable) f.draft.insertAdjacentHTML('beforeend', '<button aria-label="移除媒体"></button>')
}

test('a late YouTube Studio receipt recovers a consumed file without counting the private link as publication', async (t) => {
  const f = await pendingClip(t, studio, { consumed: true })
  const waiting = f.resume()
  await new Promise(setImmediate)
  assert.equal((await f.cmd('status')).state, 'verify')
  f.draft.insertAdjacentHTML('beforeend', completion)
  const result = await waiting
  assert.deepEqual([result.ok, result.outcome, result.submission], [true, 'uploaded', undefined])
  assert.doesNotMatch(JSON.stringify([result, f.saved()]), /private-clip|abc01234567|draft-one|AQI=/)
  assert.equal((await f.cmd('status')).upload, undefined)
  assert.equal((await f.send('anotherID')).code, 'duplicate_file')
  point(f.doc, f.draft.querySelector('textarea'))
  assert.equal((await f.batch('edit', [['fill', 'Description', 'Paper boat']])).outcome, 'committed')
  assert.deepEqual(f.events, ['input', 'change'])
  assert.deepEqual(await f.cmd('finish'), { ok: true, kept: false })
})

test('the requested Studio notice alone cannot recover a video without a unique new link', async (t) => {
  const f = await pendingClip(t, studio, { consumed: true, expected: '上传完毕', modified: null })
  f.draft.insertAdjacentHTML('beforeend', '<output>上传完毕</output>')
  const pending = await f.resume()
  assert.deepEqual([pending.ok, pending.upload], [false, 'unknown'])
  assert.equal((await f.cmd('finish')).kept, true)
  f.draft.insertAdjacentHTML('beforeend', privateLink)
  assert.equal((await f.resume()).outcome, 'uploaded')
  f.draft.querySelector('output').remove()
  assert.equal((await f.send('anotherID')).code, 'duplicate_file')
  assert.deepEqual(f.events, ['input', 'change'])
  assert.deepEqual(await f.cmd('finish'), { ok: true, kept: false })
})

test('a lost upload reply retains the original requested notice for a read-only resume', async (t) => {
  const f = await pendingClip(t, 'https://example.test/new', { expected: 'Transfer complete' })
  assert.doesNotMatch(JSON.stringify(f.saved()), /Transfer complete/)
  await f.reconnect()
  f.draft.insertAdjacentHTML('beforeend', '<output>Transfer complete</output>')
  const result = await f.resume()
  assert.deepEqual([result.ok, result.outcome, result.selected], [true, 'uploaded', 1])
  assert.equal((await f.resume()).code, 'stale')
  assert.deepEqual(f.events, ['input', 'change'])
  assert.deepEqual(await f.cmd('finish'), { ok: true, kept: false })
})

test('a failed picker takes precedence over an apparent upload completion during recovery', async (t) => {
  const f = await pendingClip(t, studio)
  f.draft.insertAdjacentHTML('beforeend', completion)
  f.picker.setAttribute('aria-invalid', 'true')
  const result = await f.resume()
  assert.deepEqual([result.ok, result.code, result.outcome], [false, 'upload_failed', 'failed'])
  assert.equal((await f.cmd('status')).upload, undefined)
  assert.deepEqual(f.events, ['input', 'change'])
  assert.deepEqual(await f.cmd('finish'), { ok: true, kept: false })
})

test('a reconnected X task verifies the original attachment and requires an independent Post receipt', async (t) => {
  const f = await pendingClip(t, composer)
  await f.reconnect()
  attachPreview(f)
  const button = f.draft.querySelector('button')
  let posts = 0
  button.onclick = () => {
    posts++
    f.draft.insertAdjacentHTML(
      'beforeend',
      '<output>Published<a href="/studio/status/9">View</a></output>',
    )
  }
  point(f.doc, button)
  assert.equal((await f.batch('blocked', [['click', 'Post']])).code, 'unknown')
  const result = await f.resume()
  assert.deepEqual([result.ok, result.outcome, result.submission], [true, 'attached', undefined])
  assert.equal((await f.cmd('status')).upload, undefined)
  assert.equal(posts, 0)
  const posted = await f.batch('send', [
    ['click', 'Post'],
    ['expect', { submitted: 'Published' }, 1],
  ])
  assert.deepEqual([posted.ok, posted.submission, posts], [true, 'submitted', 1])
  assert.deepEqual(f.events, ['input', 'change'])
  assert.deepEqual(await f.cmd('finish'), { ok: true, kept: false })
})

test('insufficient upload evidence never unblocks another write or closes the task', async (t) => {
  const cases = [
    [
      'old video ID under a different URL',
      studio,
      (f) => f.draft.querySelector('a').remove(),
      '<a href="https://www.youtube.com/watch?v=abc01234567">Previous</a>',
    ],
    ['new document', studio, (f) => f.replaceDocument()],
    ['old completion', studio, () => {}, '<output>上传完毕</output>'],
    [
      'unrelated link',
      studio,
      (f) => {
        const aside = f.doc.createElement('aside')
        aside.append(f.draft.querySelector('a'))
        f.draft.append(aside)
      },
    ],
    [
      'title instead of status',
      studio,
      (f) => {
        f.draft.querySelector('output').outerHTML = '<div>上传完毕</div>'
      },
    ],
    ['other draft', studio, (f) => f.draft.setAttribute('data-draft-id', 'draft-two')],
    [
      'replaced file',
      studio,
      (f) => {
        const [first] = f.picker.files
        f.picker.files = [
          new f.w.File([first], first.name, { type: first.type, lastModified: first.lastModified }),
        ]
      },
    ],
    [
      'multiple links',
      studio,
      (f) => f.draft.insertAdjacentHTML('beforeend', '<a href="https://youtu.be/def01234567">Other</a>'),
    ],
    ['preview alone', composer, (f) => attachPreview(f, false)],
    [
      'two previews',
      composer,
      (f) => {
        attachPreview(f)
        attachPreview(f, false)
      },
    ],
  ]
  await Promise.all(
    cases.map(async ([mode, url, change, before]) => {
      const f = await pendingClip(t, url, { before })
      if (url === studio) f.draft.insertAdjacentHTML('beforeend', completion)
      change(f)
      assert.equal((await f.resume()).ok, false, mode)
      assert.equal((await f.cmd('status')).upload, 'unknown', mode)
      assert.equal((await f.batch('post', [['click', 'Post']])).code, 'unknown', mode)
      const finish = await f.cmd('finish')
      assert.deepEqual([finish.ok, finish.kept, f.closed()], [false, true, 0], mode)
      assert.deepEqual(f.events, ['input', 'change'], mode)
    }),
  )
})

test('a late publication receipt can be checked after a timeout without replaying the action', async (t) => {
  const f = await harness(
    t,
    '<button>Publish</button><div role="status"></div>',
    'http://127.0.0.1:8088/editor',
  )
  let clicks = 0
  const b = f.doc.querySelector('button')
  b.onclick = () => clicks++
  point(f.doc, b)
  const result = await f.batch('attempt', [
    ['click', 'Publish'],
    ['expect', { submitted: 'Done' }, 1],
  ])
  assert.equal(result.outcome, 'timeout')
  assert.equal((await f.cmd('status')).submission, 'unknown')
  f.doc.querySelector('div').innerHTML = '<span>Done</span><a href="/posts/2">View</a>'
  const reply = await f.cmd('expect', { resume: true, seconds: 1 })
  assert.equal(reply.outcome, 'submitted')
  assert.deepEqual(reply.urls, ['http://127.0.0.1:8088/posts/2'])
  assert.equal(clicks, 1)
  assert.equal((await f.cmd('expect', { resume: true, seconds: 1 })).code, 'stale')
})

test('ordinary publication actions and interrupted submission checks never accept a bare readiness cue as publication', async (t) => {
  const f = await harness(t, '<button>Publish</button><output role="status"></output>')
  let clicks = 0
  const b = f.doc.querySelector('button')
  point(f.doc, b)
  b.onclick = () => {
    clicks++
    f.doc.querySelector('output').textContent = 'A message'
  }
  const r = await f.batch('publish', [
    ['click', 'Publish'],
    ['expect', 'A message', 1],
  ])
  assert.equal(r.submission, 'unknown')
  assert.equal(r.ok, false)
  assert.equal((await f.batch('again', [['click', 'Publish']])).code, 'unknown')
  assert.equal(clicks, 1)
  const protectedPage = await f.cmd('finish')
  assert.equal(protectedPage.ok, false)
  assert.equal(protectedPage.kept, true)
  assert.equal(f.closed(), 0)
  assert.equal((await f.cmd('stop')).kept, true)
})

test('legacy clicks without an expectation cannot trigger a later publication in the same unverified batch', async (t) => {
  const f = await harness(t, '<button>Switch account</button><button>Publish</button>')
  const [switcher, publish] = f.doc.querySelectorAll('button')
  point(f.doc, switcher)
  switcher.onclick = () => point(f.doc, publish)
  let posts = 0
  publish.onclick = () => posts++
  const r = await f.batch('unsafe', [
    ['click', 'Switch account'],
    ['click', 'Publish'],
  ])
  assert.equal(posts, 0)
  assert.equal(r.ok, false)
  assert.equal(r.outcome, 'unknown')
})

test('a trailing read, refused resume or duplicate cannot replace the recorded write or its progress', async (t) => {
  const f = await harness(t, '<button>Continue</button><span></span>')
  point(f.doc, f.doc.querySelector('button'))
  const plan = [['click', 'Continue'], ['read']]
  const result = await f.batch('trailing', plan)
  assert.equal(result.outcome, 'unknown')
  const first = (await f.cmd('status')).lastOperation
  assert.equal(first.op, 'click')
  assert.equal(first.phase, 'dispatched')
  assert.deepEqual(first.dispatched, [1])
  assert.equal((await f.cmd('expect', { resume: true, seconds: 1 })).code, 'stale')
  assert.equal((await f.batch('trailing', plan)).code, 'duplicate')
  assert.deepEqual((await f.cmd('status')).lastOperation, first)
  const waiting = f.batch('waiting', [
    ['click', 'Continue'],
    ['expect', 'Next page', 1],
  ])
  await new Promise(setImmediate)
  const live = (await f.cmd('status')).lastOperation
  assert.equal(live.phase, 'dispatched')
  assert.equal(live.done, 1)
  assert.deepEqual(live.dispatched, [1])
  assert.equal((await waiting).outcome, 'timeout')
  f.doc.querySelector('span').textContent = 'Next page'
  const resumed = await f.cmd('expect', { resume: true, seconds: 1 })
  assert.equal(resumed.outcome, 'ready')
  assert.equal((await f.cmd('status')).lastOperation.phase, 'ready')
})

test('an unchecked account action stays unresolved across an intermediate edit and cannot lead to a publication', async (t) => {
  const f = await harness(t, '<button>Switch</button><input aria-label="Title"><button>Publish</button>')
  const [switcher, publish] = f.doc.querySelectorAll('button')
  const field = f.doc.querySelector('input')
  point(f.doc, switcher)
  publish.getBoundingClientRect = () => ({ left: 100, right: 140, top: 20, bottom: 40 })
  switcher.onclick = () => {
    f.doc.elementFromPoint = (x) => (x >= 100 ? publish : field)
  }
  let posts = 0
  publish.onclick = () => posts++
  const result = await f.batch('unsafe', [
    ['click', 'Switch'],
    ['fill', 'Title', 'Draft'],
    ['click', 'Publish'],
  ])
  assert.equal(result.at, 3)
  assert.equal(posts, 0)
  assert.equal(result.ok, false)
  assert.equal(result.outcome, 'unknown')
})

test('a POST form submitter is protected even without an English or Chinese publishing label', async (t) => {
  const f = await harness(t, '<form method="POST"><button>Envoyer</button><output></output></form>')
  point(f.doc, f.doc.querySelector('button'))
  let calls = 0
  f.doc.querySelector('form').onsubmit = (event) => {
    event.preventDefault()
    calls++
    f.doc.querySelector('output').textContent = 'Next'
  }
  const r = await f.batch('one', [
    ['click', 'Envoyer'],
    ['expect', 'Next', 1],
  ])
  assert.equal(r.ok, false)
  assert.equal(r.submission, 'unknown')
  assert.equal((await f.batch('two', [['click', 'Envoyer']])).code, 'unknown')
  assert.equal(calls, 1)
})

test('unconfirmed publication blocks later edits within the plan and never sets the completed motion', async (t) => {
  const f = await harness(t, '<button>Publish</button><input aria-label="Title"><output></output>')
  const button = f.doc.querySelector('button'),
    field = f.doc.querySelector('input')
  point(f.doc, button)
  button.onclick = () => {
    f.doc.querySelector('output').textContent = 'New page'
    point(f.doc, field)
  }
  const r = await f.batch('mixed', [
    ['click', 'Publish'],
    ['expect', 'New page', 1],
    ['fill', 'Title', 'Unwanted'],
  ])
  assert.equal(r.ok, false)
  assert.equal(r.outcome, 'unknown')
  assert.equal(field.value, '')
  assert.equal(r.done, 1)
  assert.equal(r.at, 2)
})

test('a publish target that definitely went stale before dispatch can be found afresh', async (t) => {
  const f = await harness(t, '<button>Publish</button>')
  const button = f.doc.querySelector('button')
  point(f.doc, button)
  const { page } = await f.cmd('read', { offset: 0 })
  button.textContent = 'Different'
  const r = await f.cmd('click', { ref: page.controls[0].ref, action: 'gone' })
  assert.equal(r.code, 'stale')
  assert.equal((await f.cmd('status')).submission, undefined)
  let clicks = 0
  button.textContent = 'Publish'
  button.onclick = () => clicks++
  assert.equal((await f.batch('valid', [['click', 'Publish']])).code, 'dispatched')
  assert.equal(clicks, 1)
})

test('save proof is bound to the same editor, draft and document, even when another form looks identical', async (t) => {
  const trials = await Promise.allSettled(
    ['form', 'spa', 'draft', 'document', 'unrelated'].map(async (mode) => {
      const f = await harness(
        t,
        '<main data-draft-id="draft-a"><form><input aria-label="Title"><output></output></form><form><input aria-label="Other" value="Stored"><output></output></form></main>',
      )
      const title = f.doc.querySelector('input')
      point(f.doc, title)
      title.oninput = () => {
        if (mode === 'spa') f.w.history.pushState({}, '', '/other')
        if (mode === 'draft') f.doc.querySelector('main').dataset.draftId = 'draft-b'
        if (mode === 'document') f.replaceDocument()
        f.doc.querySelectorAll('output')[mode === 'form' ? 1 : 0].textContent = 'Saved'
      }
      const result = await f.batch('save', [
        ['fill', 'Title', 'Text'],
        [
          'expect',
          {
            saved: 'Saved',
            fields:
              mode === 'unrelated'
                ? [{ control: 'Other', value: 'Stored' }]
                : [{ control: 'Title', value: 'Text' }],
          },
          1,
        ],
      ])
      assert.equal(result.ok, false, mode)
      assert.notEqual(result.outcome, 'saved', mode)
      assert.doesNotMatch(JSON.stringify(f.saved()), /Text|Stored|draft-[ab]/)
    }),
  )
  const failures = trials.filter((r) => r.status === 'rejected')
  if (failures.length)
    throw new AggregateError(
      failures.map((r) => r.reason),
      failures.map((r) => r.reason.message).join(', '),
    )
})

test('moving an old suggested permalink into a new notice is still an unknown publication', async (t) => {
  const f = await harness(
    t,
    '<button>Share</button><a href="/posts/77">View</a><output></output>',
    'http://localhost:8080/editor',
  )
  const b = f.doc.querySelector('button')
  point(f.doc, b)
  b.onclick = () => f.doc.querySelector('output').append('Published', f.doc.querySelector('a'))
  const r = await f.batch('submit', [
    ['click', 'Share'],
    ['expect', { submitted: 'Published' }, 1],
  ])
  assert.equal(r.ok, false)
  assert.equal(r.submission, 'unknown')
  assert.equal(r.urls, undefined)
})

test('a stale success marker that appears on focus is detected before dispatch', async (t) => {
  const f = await harness(t, '<button>Share</button><output></output>', 'http://localhost:8080/editor')
  const b = f.doc.querySelector('button')
  point(f.doc, b)
  let calls = 0
  b.onfocus = () => {
    f.doc.querySelector('output').innerHTML = 'Done<a href="/posts/21">Old</a>'
  }
  b.onclick = () => calls++
  const r = await f.batch('submit', [
    ['click', 'Share'],
    ['expect', { submitted: 'Done' }, 1],
  ])
  assert.equal(calls, 0)
  assert.equal(r.code, 'stale')
  assert.equal((await f.cmd('status')).submission, undefined)
})

test('a page tab marked current is not an authenticated identity', async (t) => {
  const f = await harness(t, '<button>Switch</button><a href="/profile" aria-current="page">@old</a>')
  const b = f.doc.querySelector('button')
  point(f.doc, b)
  b.onclick = () => {
    f.doc.querySelector('a').textContent = '@new'
  }
  const r = await f.batch('switch', [
    ['click', 'Switch'],
    ['expect', { account: '@new' }, 1],
  ])
  assert.equal(r.ok, false)
  assert.equal(r.outcome, 'timeout')
})

test('explicit field reads with sensitive accessible names or concealed chip lists do not manufacture empty or reveal data', async (t) => {
  const f = await harness(
    t,
    '<label for="a">OTP</label><input id="a" value="code"><label for="b">验证码</label><input id="b" value="private"><section class="chip-editor"><input aria-label="Tags"><ul class="chips" hidden><li class="chip">Draft</li></ul></section>',
  )
  const { page } = await f.cmd('read', { offset: 0 })
  assert.equal(page.controls.length, 3)
  for (const c of page.controls) {
    const r = await f.cmd('receipt', { detail: 'field', ref: c.ref })
    assert.equal(r.ok, false, c.label)
    assert.equal(r.field.status, 'unavailable', c.label)
    assert.equal(r.field.reason, c.label === 'Tags' ? 'not_visible' : 'redacted', c.label)
    assert.equal(r.field.value, undefined, c.label)
  }
})

test('unnamed edit dialogs and creation pages share the same semantic controls without copying across independent forms', (t) => {
  const p = editorFixture(t, '<div role="dialog"><form>' + form + '</form></div>', edit)
  openOptions(p.document)
  p.document.querySelector('input').value = 'One'
  const r = p.run('pin')
  assert.equal(r.pin?.view, 'edit')
  assert.equal(r.pin.title.value, 'One')
  p.window.history.pushState({}, '', create)
  p.document.body.innerHTML =
    '<form><input aria-label="Title" value="One"><textarea aria-label="Description">X</textarea></form><form><textarea aria-label="Alt text">Other</textarea><input type="url" aria-label="Link"></form>'
  const mixed = p.run('pin')
  assert.ok(mixed.code === 'pin_ambiguous' || mixed.pin.altText.status === 'unavailable')
})

test('a later readiness cue cannot upgrade an earlier unchecked action in the same batch', async (t) => {
  const f = await harness(t, '<button>First</button><button>Second</button><output></output>')
  const [a, b] = f.doc.querySelectorAll('button')
  point(f.doc, a)
  a.onclick = () => point(f.doc, b)
  b.onclick = () => {
    f.doc.querySelector('output').textContent = 'Next'
  }
  const r = await f.batch('multiple', [
    ['click', 'First'],
    ['click', 'Second'],
    ['expect', 'Next', 1],
    ['read'],
  ])
  assert.equal(r.ok, false)
  assert.equal(r.outcome, 'unknown')
  assert.notEqual(r.code, 'ready')
  assert.deepEqual(
    r.steps.map((s) => s.phase),
    ['dispatched', 'dispatched', 'ready', 'ready'],
  )
  assert.deepEqual((await f.cmd('status')).lastOperation.dispatched, [1, 2])
})

test('resuming a delayed proof retains original batch progress and cannot be redirected to a weaker cue', async (t) => {
  const f = await harness(t, '<button>Share</button><output></output>', 'http://localhost:8080/editor')
  const button = f.doc.querySelector('button')
  point(f.doc, button)
  button.onclick = () => {
    f.doc.querySelector('output').textContent = 'Notice'
  }
  const r = await f.batch('late', [['click', 'Share'], ['expect', { submitted: 'Done' }, 1], ['read']])
  assert.equal(r.code, 'timeout')
  const before = (await f.cmd('status')).lastOperation
  assert.equal((await f.cmd('expect', { text: 'Notice', seconds: 1 })).code, 'stale')
  assert.deepEqual((await f.cmd('status')).lastOperation, before)
  f.doc.querySelector('output').innerHTML = 'Done<a href="/posts/33">View</a>'
  const result = await f.cmd('expect', { resume: true, seconds: 1 })
  assert.equal(result.outcome, 'submitted')
  const last = (await f.cmd('status')).lastOperation
  assert.equal(last.done, 2)
  assert.equal(last.phase, 'submitted')
  assert.deepEqual(last.dispatched, [1])
})

test('visible controls inside open shadow roots use the same labels for refs, field and Pin receipts', async (t) => {
  const f = await harness(
    t,
    '<main data-test-id="pin-draft"><x-copy></x-copy><x-related hidden></x-related></main>',
    create,
  )
  const host = f.doc.querySelector('x-copy')
  const inner = host.attachShadow({ mode: 'open' })
  inner.innerHTML =
    '<label for="t">Title</label><input id="t" value="Shadow"><div contenteditable="true" aria-label="Description">Text</div><input placeholder="Link" type="url"><textarea aria-label="Alt text">Boat</textarea>'
  f.doc.querySelector('x-related').attachShadow({ mode: 'open' }).innerHTML =
    '<input aria-label="Title" value="Other">'
  const { page } = await f.cmd('read', { offset: 0, focus: 'refs' })
  const target = page.controls.find((c) => c.label === 'Title')
  assert.equal((await f.cmd('receipt', { detail: 'field', ref: target.ref })).field.value, 'Shadow')
  assert.deepEqual(fields(f.p.run('pin').pin), ['Shadow', 'Text', 'Boat'])
  host.setAttribute('aria-busy', 'true')
  assert.equal(f.p.run('pin').pin.title.reason, 'loading')
  assert.equal((await f.cmd('receipt', { detail: 'field', ref: target.ref })).field.reason, 'loading')
  host.removeAttribute('aria-busy')
  host.hidden = true
  assert.equal(f.p.run('pin').pin.title.status, 'unavailable')
  assert.equal((await f.cmd('receipt', { detail: 'field', ref: target.ref })).ok, false)
})

test('a failed status from an asynchronous upload is attributed only to the requested picker', async (t) => {
  const f = await harness(
    t,
    '<form><input type="file" aria-label="First"><output></output></form><form><input type="file" aria-label="Second"><output></output></form>',
  )
  const { page } = await f.cmd('read', { offset: 0 })
  const target = f.doc.querySelector('input')
  target.onchange = () => {
    f.w.setTimeout(() => {
      target.setAttribute('aria-invalid', 'true')
      f.doc.querySelectorAll('output')[1].textContent = 'Uploaded'
    }, 30)
  }
  const r = await f.cmd('upload', {
    ref: page.controls[0].ref,
    action: 'first',
    expected: { uploaded: 'Uploaded' },
    chunk: { sequence: 0, last: true, data: '', file: { size: 0, name: 'a.png', modified: null } },
  })
  assert.equal(r.code, 'upload_failed')
  assert.equal(r.ok, false)
})

test('a new success notice from an unrelated editor cannot settle a publication', async (t) => {
  const f = await harness(
    t,
    '<form><button type="button">Publish</button></form><form data-draft-id="other"><output></output></form>',
    'http://127.0.0.1:8080/editor',
  )
  const button = f.doc.querySelector('button')
  point(f.doc, button)
  let attempts = 0
  button.onclick = () => {
    attempts++
    f.doc.querySelector('output').innerHTML = 'Published<a href="/posts/93">Open</a>'
  }
  const result = await f.batch('first', [
    ['click', 'Publish'],
    ['expect', { submitted: 'Published' }, 1],
  ])
  assert.equal(result.ok, false)
  assert.equal(result.submission, 'unknown')
  assert.equal((await f.cmd('finish')).kept, true)
  assert.equal((await f.batch('other', [['click', 'Publish']])).ok, false)
  assert.equal(attempts, 1)
})

test('unconfirmed submit buttons are protected even outside a native POST form', async (t) => {
  for (const [label, attr] of [
    ['Submit', ''],
    ['Post now', ''],
    ['提交', ''],
    ['发布 Pin 图', ''],
    ['Complete', 'data-action="publish"'],
  ]) {
    const f = await harness(t, '<button type="button" ' + attr + '>' + label + '</button>')
    const button = f.doc.querySelector('button')
    point(f.doc, button)
    let clicks = 0
    button.onclick = () => clicks++
    const result = await f.batch('one', [['click', label]])
    assert.deepEqual(
      [result.ok, result.outcome, result.submission],
      [false, 'unknown', 'unknown'],
      label,
    )
    assert.equal((await f.cmd('finish')).kept, true)
    assert.equal((await f.batch('again', [['click', label]])).ok, false)
    assert.equal(clicks, 1)
  }
})

test('a Pin description uses the same labelled rich textbox as field even in a shared comment editor', (t) => {
  const text = 'Lake view\n' + '纸'.repeat(407)
  const label = '为你的 Pin 图编写描述'
  for (const [url, root, close] of [
    [create, '<main data-test-id="pin-draft">', '</main>'],
    [edit, '<section role="dialog" aria-label="编辑 Pin 图">', '</section>'],
  ]) {
    const p = editorFixture(
      t,
      root +
        '<input aria-label="标题" value="Title">' +
        '<div data-test-id="story-pin-description"><div data-test-id="comment-editor">' +
        '<div contenteditable="true" role="textbox" aria-label="' +
        label +
        '"></div></div></div>' +
        '<input type="url" aria-label="链接"><textarea aria-label="替代文本">Alt</textarea>' +
        '<section data-test-id="comment-list"><textarea aria-label="Description">Other comment</textarea></section>' +
        close,
      url,
    )
    const el = p.document.querySelector('[contenteditable]')
    el.textContent = text
    const { ref } = read(p, 'textbox').find((c) => c.label === label)
    const single = p.run('field', { ref }).field
    assert.equal(single.value, text)
    const pin = p.run('pin', { timing: true }).pin
    assert.equal(pin.description.status, single.status, JSON.stringify(pin.description))
    assert.equal(pin.description.value, single.value)
    assert.equal(pin.altText.value, 'Alt')
    assert.equal(pin.destination.status, 'empty')
    el.parentElement.parentElement.removeAttribute('data-test-id')
    assert.equal(p.run('pin').pin.description.value, text)
    el.parentElement.setAttribute('data-test-id', 'comment-list')
    assert.equal(p.run('pin').pin.description.reason, 'not_exposed')
  }
})

test('Pin field detection stays within the editor and never treats a placeholder or discussion as copy', (t) => {
  const p = editorFixture(
    t,
    '<main data-test-id="pin-draft">' +
      '<div role="textbox" contenteditable="true" aria-placeholder="描述你的 Pin 图"></div>' +
      '<div data-test-id="comment-composer"><textarea aria-label="Description">Unsent</textarea></div>' +
      '<aside><textarea aria-label="Description">Aside copy</textarea></aside>' +
      '</main>',
    create,
  )
  const description = () => p.run('pin').pin.description
  const el = p.document.querySelector('[contenteditable]')
  assert.equal(description().status, 'empty')
  el.textContent = 'Real copy'
  assert.equal(description().value, 'Real copy')
  el.setAttribute('aria-busy', 'true')
  assert.equal(description().reason, 'loading')
  el.remove()
  assert.equal(description().reason, 'not_exposed')
})
