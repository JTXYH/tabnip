import test from 'node:test'
import assert from 'node:assert/strict'
import { editorFixture } from './receipt-fixture.mjs'
import { Driver } from '../dist/extension/driver.js'
import { AssetReference } from '../dist/extension/attachments.js'
import { Unsafe } from '../dist/extension/browser.js'
import { defaults } from '../dist/extension/limits.js'
import { random } from '../dist/extension/protocol.js'
import { executeUpload } from '../dist/extension/upload.js'
import { html as pinDraft, image as pinImage, assetId } from './pin-draft.mjs'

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

test('Pin labels and nested drafts are scoped, autocomplete does not change a field value', (t) => {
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
  assert.equal(pin().title.status, 'empty')
  title.value = 'Order 123456'
  assert.equal(pin().title.value, title.value)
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

async function harness(
  t,
  html,
  url = 'https://example.test/editor',
  interact = true,
  tab = interact ? 2 : 3,
) {
  const p = editorFixture(t, html, url)
  const { document: doc, window: w } = p
  w.chrome = { runtime: { sendMessage: async () => true } }
  const task = random(6),
    grant = random(32)
  let saved,
    upload,
    closed = 0,
    documentId = interact ? 'document' : 'independent'
  const pages = {
    async begin() {
      return { tab, anchor: 1, win: 1, group: tab }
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
  const cmd = (op, args = {}, autoVerify) =>
    d.dispatch({ v: 1, id: random(12), task, grant, op, args, autoVerify })
  const batch = (batch, steps) => cmd('batch', { batch, steps })
  await cmd('start', { url, summary: 'Synthetic check', interact })
  t.after(() => d.interrupt('expired'))
  return {
    cmd,
    batch,
    p,
    doc,
    w,
    pages,
    hooks,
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

test('Pin reads wait for the same saved draft image after readyState complete', async (t) => {
  const f = await harness(t, pinDraft, create)
  const img = f.doc.createElement('img')
  img.src = pinImage
  f.doc.querySelector('main').append(img)
  await new Promise(setImmediate)
  assert.equal(f.doc.readyState, 'complete')
  const result = f.cmd('receipt', { detail: 'pin', timing: true })
  f.w.setTimeout(() => {
    Object.defineProperties(img, {
      complete: { value: true },
      naturalWidth: { value: 920 },
      naturalHeight: { value: 1080 },
    })
  }, 60)
  const read = await result
  assert.deepEqual(read.pin.asset, { status: 'preview', id: assetId, width: 920, height: 1080 })
  assert.ok(read.timing.probes >= 2)
})

test('a saved Pin can mount its entire picture after the first second with no placeholder', async (t) => {
  const f = await harness(t, pinDraft.replace(/<main[^>]*>/, '<main>'), create)
  f.hooks.limits = () => ({ ...defaults, expectSeconds: 3 })
  f.doc.querySelector('output').textContent = '草稿已保存'
  await new Promise(setImmediate)
  assert.equal(f.doc.readyState, 'complete')
  const pending = f.cmd('receipt', { detail: 'pin', timing: true })
  f.w.setTimeout(() => {
    const img = f.doc.createElement('img')
    img.src = pinImage
    Object.defineProperties(img, {
      complete: { value: true },
      naturalWidth: { value: 736 },
      naturalHeight: { value: 980 },
    })
    f.doc.querySelector('main').append(img)
  }, 1250)
  const result = await pending
  assert.deepEqual(result.pin.asset, { status: 'preview', id: assetId, width: 736, height: 980 })
  assert.ok(result.timing.probes > 1)
  assert.equal(result.pin.destination.value, 'https://example.test/?key=private')
  assert.doesNotMatch(JSON.stringify(result), /private-draft|pinimg|sig=/)
})

test('a late Pin image cannot migrate to a replacement anonymous editor or another account', async (t) => {
  for (const change of ['editor', 'account', 'unmarked']) {
    const f = await harness(
      t,
      change === 'unmarked'
        ? pinDraft.replace(/<main[^>]*>/, '<main>')
        : pinDraft.replace('data-draft-id="private-draft"', ''),
      create,
    )
    const root = f.doc.querySelector('main')
    root.insertAdjacentHTML('beforeend', '<div data-test-id="media-preview" aria-busy="true"></div>')
    const read = f.cmd('receipt', { detail: 'pin' })
    await new Promise(setImmediate)
    if (change !== 'account') root.replaceWith(root.cloneNode(true))
    else f.doc.body.insertAdjacentHTML('afterbegin', '<div data-current-account="other">Other</div>')
    f.doc.querySelector('[aria-busy]').remove()
    f.driver().loaded(2)
    const result = await read
    assert.equal(result.code, 'pin_changed', change)
    assert.equal(result.pin, undefined)
  }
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
  assert.equal((await field('OTP')).field.value, 'sensitive')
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

test('reused inputs belong to the original record, even when the URL, label and node are unchanged', async (t) => {
  await allVideoChecks(
    ['form', 'record', 'settle'].map(async (mode) => {
      const f = await harness(t, '<form data-item-id="old"><input aria-label="Title"></form>')
      const field = f.doc.querySelector('input'),
        form = f.doc.querySelector('form')
      point(f.doc, field)
      let writes = 0
      field.oninput = () => {
        writes++
        if (mode === 'settle') form.dataset.itemId = 'new'
      }
      const { page } = await f.cmd('read', { offset: 0 })
      if (mode === 'form') {
        const copy = form.cloneNode()
        form.replaceWith(copy)
        copy.append(field)
      }
      if (mode === 'record') form.dataset.itemId = 'new'
      const result = await f.cmd(
        'fill',
        { action: 'one', ref: page.controls[0].ref, value: 'Final' },
        true,
      )
      assert.equal(result.ok, false, mode + JSON.stringify(result))
      assert.equal(result.code, mode === 'settle' ? 'unconfirmed' : 'stale')
      assert.equal(writes, mode === 'settle' ? 1 : 0)
    }),
  )
})

test('a delayed label cannot move a write to a different account, draft, modal, route or document', async (t) => {
  await allVideoChecks(
    ['owner', 'draft', 'modal', 'route', 'document'].map(async (mode) => {
      const f = await harness(
        t,
        '<header data-current-account="alice">A</header><div data-draft-id="first"><button>Existing</button></div>',
      )
      let events = 0,
        lookups = 0
      const execute = f.pages.execute
      f.pages.execute = async (...args) => {
        const result = await execute(...args)
        if (result.lookupPending && lookups++ === 0) {
          const draft = f.doc.querySelector('div')
          if (mode === 'owner') f.doc.querySelector('header').dataset.currentAccount = 'other'
          if (mode === 'draft') draft.dataset.draftId = 'second'
          if (mode === 'route') f.w.history.pushState({}, '', '/other')
          if (mode === 'document') f.replaceDocument()
          const button = f.doc.createElement('button')
          button.textContent = 'Later'
          if (mode === 'modal') {
            const overlay = f.doc.createElement('div')
            overlay.setAttribute('role', 'dialog')
            overlay.setAttribute('aria-modal', 'true')
            overlay.append(button)
            f.doc.body.append(overlay)
          } else draft.append(button)
          point(f.doc, button)
          button.onclick = () => events++
        }
        return result
      }
      const reply = await f.cmd('batch', { batch: 'deferred', steps: [['click', 'Later']] }, true)
      assert.deepEqual(
        [reply.ok, reply.code, lookups, events],
        [false, 'stale', 1, 0],
        mode + JSON.stringify(reply),
      )
    }),
  )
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

test('a single account choice in a batch can be checked after navigation without replaying it', async (t) => {
  for (const delegated of [false, true]) {
    const f = await harness(
      t,
      delegated
        ? '<nav><button data-testid="SideNav_AccountSwitcher_Button"><span id="active">@first</span></button></nav><div role="menu"><div data-testid="UserCell"><span>@second</span></div></div>'
        : '<header data-current-account id="active">@first</header><div role="menu"><button data-account="@second">@second</button></div>',
      delegated ? 'https://x.com/home' : 'https://writer.example.test/desk',
    )
    const item = f.doc.querySelector('[role="menu"]').firstElementChild
    point(f.doc, item)
    let clicks = 0
    item.onclick = () => {
      clicks++
      item.parentElement.remove()
    }
    const sent = await f.batch('once', [['click', '@second']])
    assert.equal(sent.code, 'dispatched', JSON.stringify(sent))
    const original = f.pages.execute
    let checks = 0
    f.pages.execute = async (...args) => {
      if (args[1].mode === 'check') {
        const n = ++checks
        if (n === 1) {
          f.replaceDocument()
          f.w.history.pushState({}, '', '/after')
          throw new Unsafe('loading')
        }
        if (n === 3) f.doc.querySelector('#active').textContent = '@second'
        if (n === 4) f.replaceDocument()
      }
      return original(...args)
    }
    const result = await f.cmd('expect', { resume: true, seconds: 2 }, true)
    assert.equal(result.outcome, 'ready', JSON.stringify(result))
    assert.ok(checks >= 5, String(checks))
    assert.equal((await f.cmd('expect', { resume: true, seconds: 1 })).code, 'stale')
    assert.equal(clicks, 1)
    assert.doesNotMatch(JSON.stringify(f.saved()), /@first|@second/)
  }
})

test('an identity needs consecutive evidence and never follows a conflicting account or an unrelated menu action', async (t) => {
  const f = await harness(
    t,
    '<header data-current-account>@old</header><div role="menu"><button data-account="@next">@next</button><button>Log out @next</button></div>',
  )
  const [switcher, other] = f.doc.querySelectorAll('button')
  let count = 0
  switcher.onclick = () => {
    count++
  }
  point(f.doc, switcher)
  const seen = await f.cmd('read', { offset: 0 })
  assert.equal(seen.page.controls[1].accountSwitch, undefined)
  const send = await f.cmd('click', { ref: seen.page.controls[0].ref, action: 'switchonly' }, true)
  assert.equal(send.code, 'dispatched')
  const original = f.pages.execute
  let probes = 0
  f.pages.execute = async (...args) => {
    if (args[1].mode === 'check')
      f.doc.querySelector('header').textContent = ++probes === 1 ? '@next' : '@other'
    return original(...args)
  }
  const mismatch = await f.cmd('expect', { resume: true, seconds: 1 }, true)
  assert.equal(mismatch.code, 'timeout', JSON.stringify(mismatch))
  assert.ok(mismatch.issues.includes('identity_mismatch'))
  f.pages.execute = original
  f.doc.querySelector('header').textContent = '@next'
  f.doc.body.insertAdjacentHTML('beforeend', '<span data-active-account>@other</span>')
  const conflict = await f.cmd('expect', { resume: true, seconds: 1 }, true)
  assert.equal(conflict.code, 'timeout')
  assert.ok(conflict.issues.includes('identity_conflict'))
  f.doc.body.lastElementChild.remove()
  assert.equal((await f.cmd('expect', { resume: true, seconds: 1 }, true)).outcome, 'ready')
  assert.equal(count, 1)
  assert.ok(other.isConnected)
})

test('an exact handle may display one leading @ while different account declarations stay blocked', async (t) => {
  for (const url of ['https://writer.example.test/desk', 'https://x.com/home']) {
    const f = await harness(
      t,
      '<header data-active-account="sample">@sample</header><button>Details</button>',
      url,
    )
    const button = f.doc.querySelector('button'),
      marker = f.doc.querySelector('header')
    const check = () => f.p.run(undefined, { mode: 'check', expected: { account: '@sample' } })
    assert.equal(check().verified, 'account', url)
    for (const other of ['sam', 'sample2', 'Sample', '@@sample', 'someone@sample']) {
      marker.dataset.activeAccount = other
      assert.equal(check().verified, undefined, other)
    }
    marker.dataset.activeAccount = 'sample'
    point(f.doc, button)
    let clicks = 0
    button.onclick = () => clicks++
    const seen = await f.cmd('read', { offset: 0 })
    const result = await f.cmd('click', { ref: seen.page.controls[0].ref, action: 'once' })
    assert.equal(result.code, 'dispatched', JSON.stringify(result))
    assert.equal(clicks, 1)
  }
})

test('an active marker cannot contradict itself or borrow the identity of a loading page', (t) => {
  const p = editorFixture(
    t,
    '<header data-current-account="@target" data-active-account="@other">@target</header>',
    'https://account.example.test/',
  )
  const header = p.document.querySelector('header')
  const check = () => p.run(undefined, { mode: 'check', expected: { account: '@target' } })
  assert.deepEqual(Array.from(check().issues ?? []), ['identity_conflict'])
  header.removeAttribute('data-active-account')
  header.setAttribute('aria-current', 'true')
  header.dataset.account = '@wrong'
  assert.equal(check().verified, undefined)
  header.dataset.account = '@target'
  header.setAttribute('aria-busy', 'true')
  assert.deepEqual(Array.from(check().issues ?? []), ['identity_loading'])
  header.removeAttribute('aria-busy')
  assert.equal(check().verified, 'account')
})

test('a menu action with contradictory visible text is not an automatic account choice', async (t) => {
  const f = await harness(
    t,
    '<header data-current-account>@old</header><div role="menu">' +
      '<button data-account="@other" aria-label="@other">Log out @other</button>' +
      '<button data-account="@third" aria-label="@third" data-action="logout">@third</button></div>',
  )
  const seen = await f.cmd('read', { offset: 0 })
  assert.equal(seen.page.controls.length, 2)
  assert.ok(seen.page.controls.every((c) => !c.accountSwitch))
})

test('an explicit account check bound to a draft cannot follow it to a different editor', async (t) => {
  for (const change of ['draft', 'document', 'form']) {
    const f = await harness(
      t,
      '<header data-current-account>@old</header><section data-draft-id="one"><form><button type="button">Switch</button></form></section>',
    )
    const button = f.doc.querySelector('button')
    let clicks = 0
    point(f.doc, button)
    button.onclick = () => {
      clicks++
      f.doc.querySelector('header').textContent = '@next'
      if (change === 'draft') f.doc.querySelector('section').dataset.draftId = 'two'
      if (change === 'form') f.doc.querySelector('form').replaceWith(f.doc.createElement('form'))
    }
    const original = f.pages.execute
    f.pages.execute = async (...args) => {
      if (change === 'document' && clicks && args[1].mode === 'check') f.replaceDocument()
      return original(...args)
    }
    const result = await f.batch('switch', [
      ['click', 'Switch'],
      ['expect', { account: '@next' }, 1],
    ])
    assert.equal(result.code, 'timeout', JSON.stringify(result))
    assert.ok(result.issues?.includes('identity_scope_changed'), JSON.stringify(result))
    assert.equal(clicks, 1)
  }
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
  // The controlled input now fails the write itself, before save verification.
  assert.deepEqual(
    [bad.at, bad.done, bad.code, bad.outcome, bad.issues],
    [1, 0, 'unconfirmed', 'unknown', ['value_unstable']],
  )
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
  // Even after the notification is removed and the worker reconnects,
  // changing the operation ID cannot post again from this same control.
  f.doc.querySelector('output').textContent = ''
  await f.reconnect()
  assert.equal((await f.batch('different', [['click', 'Post']])).code, 'duplicate')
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
  assert.equal(f.saved().pendingSubmission.receipt, true)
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

async function ordinaryPost(
  t,
  { before = '', url = 'https://writing.example.test:8443/articles/3571/edit', lost = false } = {},
) {
  const f = await harness(
    t,
    '<form data-draft-id="3571"><button type="button">Publish</button><output>' +
      before +
      '</output><div role="alert"></div></form>',
    url,
  )
  Object.defineProperty(f.w.crypto, 'subtle', { value: crypto.subtle })
  const button = f.doc.querySelector('button')
  const output = f.doc.querySelector('output')
  const error = f.doc.querySelector('[role=alert]')
  point(f.doc, button)
  let clicks = 0
  button.onclick = () => clicks++
  const run = f.pages.execute
  if (lost)
    f.pages.execute = async (...args) => {
      const result = await run(...args)
      if (args[1].mode === 'click' && result.ok) throw new Error('lost the click receipt')
      return result
    }
  const send = async (action) => {
    const { page } = await f.cmd('read', { offset: 0 })
    return f.cmd('click', { action, ref: page.controls.find((c) => c.label === 'Publish').ref })
  }
  const sent = await send('first')
  assert.equal(sent.submission, 'unknown', JSON.stringify(sent))
  return {
    ...f,
    output,
    error,
    clicks: () => clicks,
    send,
    resume: () => f.cmd('expect', { resume: true, seconds: 1 }),
  }
}

const genericReceipt = 'Published<a rel="bookmark" href="/articles/3571">View article</a>'
test('generic submission recovers only the matching editor receipt after the dispatch reply is lost', async (t) => {
  const f = await ordinaryPost(t, { lost: true })
  await f.reconnect()
  assert.equal((await f.cmd('finish')).kept, true)
  assert.equal((await f.send('another')).code, 'unknown')
  f.output.innerHTML = genericReceipt
  const result = await f.resume()
  assert.deepEqual(
    [result.ok, result.outcome, result.sameDraft, result.urls],
    [true, 'submitted', true, undefined],
    JSON.stringify(result),
  )
  assert.doesNotMatch(JSON.stringify([f.saved(), result]), /articles|"3571"|Published|View article/)
  assert.equal((await f.send('duplicate')).code, 'duplicate')
  assert.match(f.saved().submittedDrafts[0], /^[a-f0-9]{64}$/)
  delete f.w.__tabnipSubmission
  f.output.innerHTML = ''
  f.replaceDocument()
  await f.reconnect()
  assert.equal((await f.send('reload')).code, 'duplicate')
  assert.equal(f.clicks(), 1)
  assert.equal((await f.cmd('finish')).kept, false)
})

test('an explicit draft ID blocks replay across navigation and restart without blocking a different draft', async (t) => {
  const f = await harness(
    t,
    '<form data-draft-id="private-one"><button type="button">Post</button><output></output></form>',
    'https://x.com/compose/post',
  )
  Object.defineProperty(f.w.crypto, 'subtle', { value: crypto.subtle })
  const button = f.doc.querySelector('button')
  const output = f.doc.querySelector('output')
  point(f.doc, button)
  let clicks = 0
  button.onclick = () => {
    output.innerHTML = 'Published<a href="/demo/status/' + ++clicks + '">View</a>'
  }
  const submit = (action) =>
    f.batch(action, [
      ['click', 'Post'],
      ['expect', { submitted: 'Published' }, 1],
    ])
  assert.equal((await submit('first')).outcome, 'submitted')
  assert.doesNotMatch(JSON.stringify(f.saved()), /private-one|demo\/status/)
  delete f.w.__tabnipSubmission
  output.textContent = ''
  f.replaceDocument()
  await f.reconnect()
  assert.equal((await submit('repeat')).code, 'duplicate')
  assert.equal(clicks, 1)
  button.form.dataset.draftId = 'private-two'
  assert.equal((await submit('second')).outcome, 'submitted')
  assert.equal(clicks, 2)
  assert.equal((await f.cmd('finish')).kept, false)
})

test('an account change after lookup invalidates the old upload and publish controls before any event', async (t) => {
  for (const op of ['upload', 'click']) {
    const f = await harness(
      t,
      '<div data-current-account="alpha">A</div><form><input type="file"><button type="button">Publish</button></form>',
    )
    const btn = f.doc.querySelector('button')
    point(f.doc, btn)
    const events = []
    f.doc.querySelector('input').onchange = () => events.push('change')
    btn.onclick = () => events.push('click')
    const { page } = await f.cmd('read', { offset: 0 })
    const ref = page.controls.find((c) => c.role === (op === 'upload' ? 'file' : 'button')).ref
    f.doc.querySelector('[data-current-account]').dataset.currentAccount = 'beta'
    const result = await f.cmd(op, {
      action: 'one',
      ref,
      ...(op === 'upload'
        ? {
            chunk: {
              sequence: 0,
              last: true,
              data: 'AQI=',
              file: { size: 2, name: 'a.png', modified: 1 },
            },
          }
        : {}),
    })
    assert.equal(result.code, 'stale', op)
    assert.deepEqual(events, [])
    assert.equal((await f.cmd('finish')).kept, false)
  }
})

test('a final action cannot be disguised with a weaker account or save expectation', async (t) => {
  for (const label of ['Publish', 'Complete']) {
    const f = await harness(t, '<button data-action="publish">' + label + '</button>')
    const button = f.doc.querySelector('button')
    point(f.doc, button)
    let clicks = 0
    button.onclick = () => {
      clicks++
      f.doc.body.insertAdjacentHTML('beforeend', '<div data-current-account="@new">@new</div>')
    }
    const result = await f.batch('one', [
      ['click', label],
      ['expect', { account: '@new' }, 1],
    ])
    assert.equal(result.ok, false, label)
    assert.equal(clicks, 0, label)
    assert.equal((await f.cmd('finish')).kept, false)
  }
})

test('a POST form of unknown purpose cannot be reclassified by the requested receipt', async (t) => {
  const saved = { saved: 'Saved', fields: [{ control: 'Title', value: 'Paper' }] }
  for (const expected of [{ account: '@new' }, saved]) {
    const f = await harness(
      t,
      '<form><input aria-label="Title" value="Paper"><button formmethod="POST">Envoyer</button><output></output></form>',
    )
    point(f.doc, f.doc.querySelector('button'))
    let calls = 0
    f.doc.querySelector('form').onsubmit = (event) => {
      event.preventDefault()
      calls++
      f.doc.querySelector('output').textContent = 'Saved'
      f.doc.body.insertAdjacentHTML('beforeend', '<header data-active-account>@new</header>')
    }
    const reply = await f.batch('misleading', [
      ['click', 'Envoyer'],
      ['expect', expected, 1],
    ])
    assert.equal(calls, 0)
    assert.equal(reply.code, 'blocked')
    assert.equal((await f.cmd('finish')).kept, false)
  }
})

test('an explicit Save draft POST can still use exact field and save evidence', async (t) => {
  const f = await harness(
    t,
    '<form method="post"><input aria-label="Title" value="Paper"><button>Save draft</button><output></output></form>',
  )
  point(f.doc, f.doc.querySelector('button'))
  let calls = 0
  f.doc.querySelector('form').onsubmit = (event) => {
    event.preventDefault()
    calls++
    f.doc.querySelector('output').textContent = 'Saved'
  }
  const reply = await f.batch('save', [
    ['click', 'Save draft'],
    ['expect', { saved: 'Saved', fields: [{ control: 'Title', value: 'Paper' }] }, 1],
  ])
  assert.equal(reply.outcome, 'saved', JSON.stringify(reply))
  assert.equal(calls, 1)
  assert.equal((await f.cmd('finish')).kept, false)
})

test('a generic publish control cannot silently switch drafts or accounts on focus', async (t) => {
  for (const change of ['draft', 'account']) {
    const f = await harness(
      t,
      '<form data-draft-id="3571"><button type="button">Publish</button></form>',
    )
    const button = f.doc.querySelector('button')
    point(f.doc, button)
    let clicks = 0
    button.onclick = () => clicks++
    button.onfocus = () => {
      if (change === 'draft') button.parentElement.dataset.draftId = 'other'
      else f.doc.body.insertAdjacentHTML('beforeend', '<div data-current-account="other">Other</div>')
    }
    const result = await f.batch('post', [['click', 'Publish']])
    assert.equal(result.code, 'stale')
    assert.equal(clicks, 0)
    assert.equal((await f.cmd('finish')).kept, false)
  }
})

test('generic explicit submission failures recover only in the original form, with no implicit retry', async (t) => {
  const f = await ordinaryPost(t)
  f.error.textContent = 'Publishing failed'
  const result = await f.resume()
  assert.deepEqual([result.ok, result.outcome, result.code], [false, 'failed', 'submission_failed'])
  assert.equal((await f.cmd('status')).submission, undefined)
  assert.equal(f.clicks(), 1)
  assert.equal((await f.cmd('finish')).kept, false)
})

test('a batch preserves its exact requested confirmation through reconnect and refuses a weaker notice', async (t) => {
  const f = await harness(
    t,
    '<form><button type="button">Share</button><output></output></form>',
    'https://writing.example.test:8443/articles/3571/edit',
  )
  const button = f.doc.querySelector('button')
  const output = f.doc.querySelector('output')
  point(f.doc, button)
  let clicks = 0
  button.onclick = () => {
    clicks++
    output.innerHTML = genericReceipt
  }
  const result = await f.batch('first', [
    ['click', 'Share'],
    ['expect', { submitted: 'Accepted by editor' }, 1],
  ])
  assert.equal(result.outcome, 'timeout')
  assert.doesNotMatch(JSON.stringify(f.saved()), /Accepted|"3571"|articles/)
  await f.reconnect()
  output.innerHTML = genericReceipt.replace('Published', 'Accepted by editor')
  const verified = await f.cmd('expect', { resume: true, seconds: 1 })
  assert.equal(verified.sameDraft, true)
  assert.equal(clicks, 1)
  assert.equal((await f.cmd('finish')).kept, false)
})

test('generic recovery never takes another item, a different page or conflicting messages as evidence', async (t) => {
  const results = await Promise.allSettled(
    [
      ['another item', (f) => (f.output.innerHTML = genericReceipt.replace('3571', '3572'))],
      ['a query', (f) => (f.output.innerHTML = genericReceipt.replace('3571', '3571?token=private'))],
      [
        'a different port',
        (f) =>
          (f.output.innerHTML = genericReceipt.replace(
            '/articles',
            'https://writing.example.test/articles',
          )),
      ],
      [
        'a changed editor',
        (f) => {
          f.output.innerHTML = genericReceipt
          f.output.parentElement.dataset.draftId = '3572'
        },
      ],
      [
        'another form',
        (f) =>
          f.doc.body.insertAdjacentHTML(
            'beforeend',
            '<form><div role="alert">Publishing failed</div></form>',
          ),
      ],
      [
        'another document',
        (f) => {
          f.output.innerHTML = genericReceipt
          f.replaceDocument()
        },
      ],
      [
        'conflict',
        (f) => {
          f.output.innerHTML = genericReceipt
          f.error.textContent = 'Publishing failed'
        },
      ],
      [
        'an old link',
        (f) => (f.output.innerHTML = genericReceipt),
        '<a href="/articles/3571">Preview</a>',
      ],
      ['an old failure', (f) => (f.output.textContent = 'Publishing failed'), 'Publishing failed'],
      ['an unqualified notice', (f) => (f.output.textContent = 'Published')],
      ['an unrelated link', (f) => (f.output.innerHTML = genericReceipt.replace('articles', 'profile'))],
    ].map(async ([name, change, before]) => {
      const f = await ordinaryPost(t, { before })
      change(f)
      assert.equal((await f.resume()).outcome, 'timeout', name)
      assert.equal((await f.send('again')).code, 'unknown', name)
      assert.equal((await f.cmd('finish')).kept, true, name)
      assert.equal(f.clicks(), 1, name)
    }),
  )
  for (const result of results) if (result.status === 'rejected') throw result.reason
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
const studioDraft = '<div role="dialog" data-video-id="AbCdEf12345"><button>Publish</button></div>'
const studioRow = (id, state, error = '') =>
  `<ytcp-video-row><a href="/video/${id}/edit">Movie</a>
    <div class="tablecell-visibility">${state}</div>${error}</ytcp-video-row>`

const targetVideo = 'AbCdEf12345'
async function crossPanel(t, video, after, sourceInteractive = false) {
  const base = video ? studio : 'https://editor.example.test/workspaces/books'
  const attr = video ? 'data-video-id="' + targetVideo + '"' : 'data-item-id="chapter-87"'
  const header = '<header data-current-account="writer">Writer</header>'
  const f = await harness(
    t,
    header + '<form ' + attr + '><button type="button">Publish</button></form>',
    base + '/edit',
  )
  const source = await harness(
    t,
    header + '<div role="row" ' + attr + '><span data-visibility>Public</span></div>',
    base + '/list',
    sourceInteractive,
    3,
  )
  const s = source.driver().task
  let reads = 0,
    clicks = 0
  f.hooks.source = (id) => (id === s.id ? source.driver() : undefined)
  const read = source.pages.execute
  source.pages.execute = async (...args) => {
    assert.equal(args[1].publication, 'rows')
    reads++
    return read(...args)
  }
  const mark = video ? '<h2>发布于 2027年1月1日</h2>' : '<output>Published</output>'
  const link = video ? '<a href="https://www.youtube.com/shorts/' + targetVideo + '">Watch</a>' : ''
  const done =
    '<section role="dialog" ' +
    attr +
    '>' +
    mark +
    '<div role="dialog">' +
    link +
    '<button>Close</button></div></section>'
  const target = f.doc.querySelector('button')
  point(f.doc, target)
  target.onclick = () => {
    clicks++
    target.parentElement.outerHTML = after ? after(done) : done
  }
  const ref = (await f.cmd('read', { offset: 0 })).page.controls.find((c) => c.label === 'Publish').ref
  const sent = await f.cmd('click', { ref, action: 'one' })
  assert.equal(sent.submission, 'unknown', JSON.stringify(sent))
  const check = () =>
    f.cmd('expectFrom', { resume: true, from: s.id, sourceGrant: s.grant, seconds: 1 }, true)
  return { ...f, source, check, reads: () => reads, clicks: () => clicks }
}
test('bound publication joins nested confirmation and a separate read-only list only after two identical observations', async (t) => {
  for (const video of [false, true]) {
    const f = await crossPanel(t, video)
    const missing = await f.cmd('expect', { resume: true, seconds: 1 }, true)
    assert.equal(missing.submission, 'unknown')
    assert.deepEqual(missing.issues, ['public_row_missing'])
    assert.equal(f.reads(), 0)
    const final = await f.check()
    assert.equal(final.outcome, 'submitted', JSON.stringify(final))
    assert.equal(final.publicRow, true)
    assert.equal(f.reads(), 3)
    assert.equal(f.clicks(), 1)
    assert.ok(f.doc.querySelector('section [role=dialog]'))
    assert.equal((await f.cmd('finish')).kept, false)
  }
})
test('an authenticated interactive result task is not a read-only source, and cannot erase pending submission', async (t) => {
  for (const video of [false, true]) {
    const f = await crossPanel(t, video, undefined, true)
    const rejected = await f.check()
    assert.equal(rejected.code, 'stale')
    assert.deepEqual(rejected.issues, ['source_readonly_required'])
    assert.equal(f.reads(), 0)
    assert.ok(f.driver().task.pendingSubmission)
    assert.equal(f.clicks(), 1)
    // An invalid grant must not reveal the source's permissions.
    const wrong = await f.cmd(
      'expectFrom',
      {
        resume: true,
        from: f.source.driver().task.id,
        sourceGrant: '0'.repeat(64),
        seconds: 1,
      },
      true,
    )
    assert.deepEqual(wrong.issues, ['source_changed'])
    assert.equal((await f.cmd('finish')).kept, true)
  }
})

test('bound publication rejects competing overlays, account changes and mismatched IDs even with a public row', async (t) => {
  await allVideoChecks(
    [
      'account',
      'wrapper',
      'status',
      'busy',
      'second',
      'editable',
      'wrong row',
      'duplicate row',
      'unrelated wrapper',
      'hidden conflict',
      'split error',
    ].map(async (mode) => {
      const f = await crossPanel(t, true, (html) => {
        if (mode === 'second') return html + '<div role="dialog">Something else</div>'
        if (mode === 'wrapper')
          return html
            .replace(targetVideo, 'OtherVid999')
            .replace('<h2>', '<h2>Video published</h2><h2>')
            .replace('<a ', '<span>Video published</span><a ')
        if (mode === 'status') return html.replace('<a ', '<span>Publish failed</span><a ')
        if (mode === 'busy') return html.replace('<a ', '<progress></progress><a ')
        if (mode === 'editable') return html.replace('<a ', '<textarea>Changed</textarea><a ')
        if (mode === 'unrelated wrapper')
          return html.replace('<section ', '<section data-item-id="other" ')
        if (mode === 'hidden conflict')
          return html
            .replace('<h2>', '<h2 hidden>')
            .replace('<a ', '<span hidden>Video published</span><a ')
        if (mode === 'split error')
          return html.replace('<a ', '<p>Publish <strong>failed</strong></p><a ')
        return html
      })
      if (mode === 'duplicate row')
        f.source.doc
          .querySelector('[role=row]')
          .insertAdjacentHTML('afterend', studioRow(targetVideo, 'Private'))
      if (mode === 'wrong row') f.source.doc.querySelector('[role=row]').dataset.videoId = 'OtherVid999'
      if (mode === 'account') f.doc.querySelector('header').dataset.currentAccount = 'other'
      assert.equal((await f.check()).submission, 'unknown', mode)
      assert.equal((await f.cmd('finish')).kept, true)
      assert.equal(f.clicks(), 1)
    }),
  )
})
test('bound publication cannot use the legacy list path after a workspace switch', async (t) => {
  const f = await crossPanel(t, true)
  f.doc.querySelector('header').dataset.currentAccount = 'other'
  f.doc.querySelector('section').outerHTML = studioRow(targetVideo, 'Public')
  const result = await f.cmd('expect', { resume: true, seconds: 1 }, true)
  assert.equal(result.submission, 'unknown')
  assert.equal(f.clicks(), 1)
  assert.equal((await f.cmd('finish')).kept, true)
})
const publishedDialog = `<div role="dialog"><h2>视频已发布</h2><p>发布于 2026年12月30日</p>
  <a href="https://youtu.be/${targetVideo}">观看</a><button>关闭</button></div>`
async function staleStudio(t, after, refreshed, url = studio + '/upload') {
  const row = studioRow(targetVideo, '草稿')
  const f = await harness(t, studioDraft + row, url)
  const publish = f.doc.querySelector('button')
  const events = []
  point(f.doc, publish)
  f.doc.addEventListener('click', (e) => events.push(e.target.textContent))
  publish.onclick = () => {
    f.doc.body.innerHTML = after(row)
  }
  const run = f.pages.execute
  f.pages.execute = async (...args) => {
    const [, input, guard, documentId] = args
    if (input.mode === 'refreshStudio') {
      guard()
      assert.equal(documentId, 'document')
      assert.equal(input.studioVideoId, targetVideo)
      assert.ok(input.refreshId)
      assert.equal(f.driver().refreshId, input.refreshId)
      assert.equal(f.saved().pendingSubmission.refreshed, true)
      events.push('refresh')
      f.replaceDocument()
      f.doc.body.innerHTML = refreshed
      return { ok: true, documentId }
    }
    const result = await run(...args)
    if (result.studioPublic?.includes(targetVideo)) events.push('public')
    return result
  }
  const resume = () => f.cmd('expect', { resume: true, seconds: 1 })
  const { ref } = (await f.cmd('read', { offset: 0 })).page.controls[0]
  assert.equal((await f.cmd('click', { ref, action: 'send' })).submission, 'unknown')
  return { ...f, events, resume }
}

test('Studio reads through a success overlay or stale list once, then requires two fresh public rows', async (t) => {
  for (const overlay of [
    (row) => '<main inert>' + row + '</main>' + publishedDialog,
    (row) =>
      '<main aria-hidden="true">' +
      row +
      '</main><div role="dialog">发布于 2026年12月30日<button>关闭</button></div>',
    (row) => row + publishedDialog.replace(/<a .*?<\/a>/, ''),
    (row) => row,
  ]) {
    const f = await staleStudio(t, overlay, studioRow(targetVideo, '公开'))
    const result = await f.resume()
    assert.equal(result.outcome, 'submitted', JSON.stringify(result))
    assert.equal(result.videoId, targetVideo)
    assert.deepEqual(f.events, ['Publish', 'refresh', 'public', 'public'])
    assert.equal(f.driver().refreshId, undefined)
    assert.doesNotMatch(JSON.stringify(f.saved()), /AbCdEf12345|2026年|观看|channel\//)
    assert.equal((await f.cmd('finish')).kept, false)
  }
})

test('a lost list reload response never repeats and checks the target beyond 40 other rows', async (t) => {
  const rows = Array.from({ length: 45 }, (_, i) => studioRow(String(i).padStart(11, '0'), 'Public'))
  const f = await staleStudio(t, (row) => row, rows.join('') + studioRow(targetVideo, '公开'))
  const run = f.pages.execute
  f.pages.execute = async (...args) => {
    const result = await run(...args)
    if (args[1].mode === 'refreshStudio') throw new Unsafe('unknown')
    return result
  }
  assert.equal((await f.cmd('expect', { resume: true, seconds: 3 })).outcome, 'submitted')
  assert.deepEqual(f.events, ['Publish', 'refresh', 'public', 'public'])
  assert.equal((await f.cmd('finish')).kept, false)
})

test('cancelling a queued Studio refresh revokes its permission and never navigates or republishes', async (t) => {
  const f = await staleStudio(t, (row) => row, studioRow(targetVideo, 'Public'))
  const run = f.pages.execute
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  f.pages.execute = async (...args) => {
    if (args[1].mode === 'refreshStudio') {
      started.resolve(args[1].refreshId)
      await release.promise
      args[2]()
    }
    return run(...args)
  }
  const waiting = f.cmd('expect', { resume: true, seconds: 3 })
  const id = await Promise.race([started.promise, waiting.then(() => null)])
  assert.ok(id)
  assert.equal(f.driver().refreshId, id)
  const cancel = f.cmd('cancel')
  assert.equal(f.driver().refreshId, undefined)
  release.resolve()
  assert.equal((await waiting).code, 'cancelled')
  assert.equal((await cancel).submission, 'unknown')
  assert.equal((await f.cmd('finish')).kept, true)
  assert.deepEqual(f.events, ['Publish'])
  f.doc.body.innerHTML = studioRow(targetVideo, 'Public')
  assert.equal((await f.resume()).outcome, 'submitted')
  assert.equal((await f.cmd('finish')).kept, false)
  assert.deepEqual(f.events, ['Publish', 'public', 'public'])
})

test('a stale Studio list gets only one refresh even across timeout and recovery', async (t) => {
  const f = await staleStudio(
    t,
    (row) => row + publishedDialog,
    studioRow('OtherVid999', 'Public') + studioRow(targetVideo, 'Draft'),
  )
  assert.equal((await f.resume()).submission, 'unknown')
  await f.reconnect()
  assert.equal((await f.resume()).submission, 'unknown')
  assert.deepEqual(f.events, ['Publish', 'refresh'])
  assert.equal((await f.cmd('finish')).kept, true)
  f.doc.body.innerHTML = studioRow(targetVideo, '公开')
  assert.equal((await f.resume()).outcome, 'submitted')
  assert.equal((await f.cmd('finish')).kept, false)
})

test('a date, conflicting ID, unrelated dialog or unsaved editor never grants navigation or success', async (t) => {
  const cases = await Promise.allSettled(
    [
      () => '<output>发布于 2026年12月30日</output>',
      (row) => row + publishedDialog.replace(targetVideo, 'OtherVid999'),
      (row) => row + publishedDialog.replace(targetVideo, 'OtherVid999?unknown=1'),
      (row) => row + publishedDialog.replace(targetVideo, targetVideo + '?v=OtherVid999'),
      (row) =>
        row.replace('</ytcp-video-row>', '<span role="alert">发布失败</span></ytcp-video-row>') +
        publishedDialog,
      () => studioRow(targetVideo, '公开') + publishedDialog.replace('视频已发布', '发布失败'),
      (row) => row + '<div role="dialog"><button>Confirm</button></div>',
      (row) => row + publishedDialog + '<textarea>Unsaved</textarea>',
      (row) => row + publishedDialog + '<div role="progressbar"></div>',
      (row) => row + publishedDialog + '<nav><textarea>Editing</textarea></nav>',
      (row) => row + publishedDialog.replace('关闭', '发布'),
      (row) => row + publishedDialog.replace('<h2>', '<div role="alert">发布失败</div><h2>'),
      (row) => '<main inert>' + row + '</main>',
      (row) => row + studioRow(targetVideo, 'Private') + publishedDialog,
    ].map(async (overlay) => {
      const f = await staleStudio(t, overlay, studioRow(targetVideo, 'Public'))
      assert.equal((await f.resume()).submission, 'unknown')
      assert.deepEqual(f.events, ['Publish'])
      assert.equal((await f.cmd('finish')).kept, true)
    }),
  )
  for (const result of cases) if (result.status === 'rejected') throw result.reason
})

test('navigation before injection spends the ID without leaving a phantom upload or submission', async (t) => {
  for (const op of ['click', 'upload']) {
    const f = await harness(t, op === 'click' ? studioDraft : '<input type="file">', studio)
    const execute = f.pages.execute
    f.pages.execute = (...args) => {
      if (args[1].mode === op) throw new Unsafe('loading')
      return execute(...args)
    }
    const { ref } = (await f.cmd('read', { offset: 0 })).page.controls[0]
    const args = {
      ref,
      action: 'once',
      ...(op === 'upload'
        ? {
            chunk: {
              sequence: 0,
              last: true,
              file: { name: 'test.png', size: 2, modified: 1 },
              data: 'AQI=',
            },
          }
        : {}),
    }
    assert.equal((await f.cmd(op, args)).code, 'loading')
    const status = await f.cmd('status')
    assert.deepEqual([status.submission, status.upload], [undefined, undefined])
    assert.equal((await f.cmd(op, args)).code, 'duplicate')
    assert.equal((await f.cmd('finish')).kept, false)
  }
})

test('Studio direct publish stays unknown and resumes only for the same public video across restart and refresh', async (t) => {
  const f = await harness(t, studioDraft, studio)
  const button = f.doc.querySelector('button')
  point(f.doc, button)
  let clicks = 0
  button.onclick = () => clicks++
  const { ref } = (await f.cmd('read', { offset: 0 })).page.controls[0]
  const click = await f.cmd('click', { ref, action: 'publish' })
  assert.deepEqual([click.ok, click.outcome, click.submission], [false, 'unknown', 'unknown'])
  const recorded = (await f.cmd('status')).lastOperation
  assert.equal(recorded.phase, 'unknown')
  assert.deepEqual(recorded.dispatched, [1])
  assert.doesNotMatch(JSON.stringify(f.saved()), /AbCdEf12345|Publish/)
  await f.reconnect()
  f.replaceDocument()
  f.doc.body.innerHTML =
    studioDraft +
    studioRow('OtherVid999', 'Public') +
    studioRow('AbCdEf12345', 'Draft') +
    '<output>Published<a href="https://youtu.be/AbCdEf12345">Watch</a></output>'
  const resume = () => f.cmd('expect', { resume: true, seconds: 1 })
  const check = await resume()
  assert.deepEqual([check.code, check.submission], ['timeout', 'unknown'])
  assert.equal((await f.batch('another', [['click', 'Publish']])).code, 'unknown')
  assert.equal((await f.cmd('finish')).kept, true)
  const waiting = resume()
  await new Promise(setImmediate)
  f.doc.body.innerHTML = studioRow('AbCdEf12345', '公开')
  f.driver().loaded(2)
  const result = await waiting
  assert.deepEqual(
    [result.ok, result.outcome, result.videoId, result.visibility],
    [true, 'submitted', 'AbCdEf12345', 'public'],
  )
  assert.equal((await f.cmd('status')).submission, undefined)
  assert.equal((await resume()).code, 'stale')
  f.doc.body.innerHTML = studioDraft
  point(f.doc, f.doc.querySelector('button'))
  f.doc.querySelector('button').onclick = () => clicks++
  assert.equal((await f.batch('retry', [['click', 'Publish']])).code, 'duplicate')
  assert.equal(clicks, 1)
  assert.equal((await f.cmd('finish')).kept, false)
})

test('Studio loses the mutation reply, recovers a definite rejection and never repeats the click', async (t) => {
  const f = await harness(t, studioDraft, studio)
  const button = f.doc.querySelector('button')
  point(f.doc, button)
  let clicks = 0
  button.onclick = () => clicks++
  const execute = f.pages.execute
  f.pages.execute = async (...args) => {
    const result = await execute(...args)
    if (args[1].mode === 'click') throw Error('renderer lost after click')
    return result
  }
  const attempt = await f.batch('lost', [
    ['click', 'Publish'],
    ['expect', { submitted: 'Published' }, 1],
  ])
  assert.equal(attempt.submission, 'unknown')
  await f.reconnect()
  assert.equal((await f.batch('other', [['click', 'Publish']])).code, 'unknown')
  f.doc.body.innerHTML = studioRow('AbCdEf12345', 'Draft', '<div role="alert">Publish failed</div>')
  const failed = await f.cmd('expect', { resume: true, seconds: 1 })
  assert.deepEqual([failed.ok, failed.code, failed.outcome], [false, 'submission_failed', 'failed'])
  assert.equal((await f.cmd('status')).submission, undefined)
  assert.equal((await f.cmd('finish')).kept, false)
  assert.equal(clicks, 1)
})

test('Studio does not confirm a public row that rolls back to draft on the next read', async (t) => {
  const f = await harness(t, studioDraft, studio)
  const button = f.doc.querySelector('button')
  point(f.doc, button)
  let clicks = 0
  button.onclick = () => {
    clicks++
    f.doc.body.innerHTML = studioRow('AbCdEf12345', 'Public')
  }
  const execute = f.pages.execute
  f.pages.execute = async (...args) => {
    const result = await execute(...args)
    if (result.studioPublic?.length) f.doc.body.innerHTML = studioRow('AbCdEf12345', 'Draft')
    return result
  }
  const result = await f.batch('publish', [
    ['click', 'Publish'],
    ['expect', { submitted: 'Published' }, 1],
  ])
  assert.deepEqual([result.ok, result.submission, result.code], [false, 'unknown', 'timeout'])
  assert.equal((await f.cmd('finish')).kept, true)
  assert.equal(clicks, 1)
})

const composer = 'https://x.com/compose/post'
const imageActions = `<div data-testid="attachments">
  <div aria-label="Preview"><img alt="Preview" src="blob:https://x.com/sample"></div>
  <button aria-label="Edit"></button><button aria-label="Remove"></button></div>`

async function pendingImage(
  t,
  {
    before = '',
    retain = false,
    expected,
    url = composer,
    name = 'private-image.png',
    renew = false,
    nested = false,
  } = {},
) {
  const f = await harness(
    t,
    `<div role="dialog" data-draft-id="original-draft">
       <input type="file" hidden multiple aria-label="Image">
       <textarea aria-label="Description"></textarea><button>Post</button><output></output>
       ${before}</div>`,
    url,
  )
  const { doc, w } = f
  // jsdom does not decode Web images. Chrome coverage below uses real PNGs.
  Object.defineProperty(w.crypto, 'subtle', { value: crypto.subtle })
  w.createImageBitmap = async (source) => ({
    width: 2,
    height: 1,
    sample: source.sample,
    close() {},
  })
  w.OffscreenCanvas = class {
    getContext() {
      return {
        drawImage(image) {
          this.sample = image.sample
        },
        getImageData() {
          return { data: new Uint8ClampedArray(8).fill(this.sample ?? 42) }
        },
      }
    }
  }
  const root = doc.querySelector('[role=dialog]')
  const file = root.querySelector('input')
  const notice = root.querySelector('output')
  const events = []
  file.onchange = () => {
    events.push('change')
    if (!retain) file.files = []
    if (renew) file.replaceWith(file.cloneNode())
  }
  const send = async (action) => {
    const { page } = await f.cmd('read', { offset: 0 })
    return f.cmd('upload', {
      ref: page.controls.find((c) => c.role === 'file').ref,
      action,
      ...(expected ? { expected: { uploaded: expected } } : {}),
      chunk: {
        sequence: 0,
        last: true,
        file: { name, size: 2, modified: 143 },
        data: 'AQI=',
      },
    })
  }
  const attach = (sample = 42) => {
    root.insertAdjacentHTML(
      'beforeend',
      url === composer
        ? imageActions
        : '<figure><img alt="Image preview" src="blob:https://writing.example.test/sample"><button>Edit image</button><button>Remove image</button></figure>',
    )
    const img = root.lastChild.querySelector('img')
    Object.defineProperties(img, {
      complete: { value: true },
      naturalWidth: { value: 2 },
      naturalHeight: { value: 1 },
      sample: { value: sample },
    })
    return img
  }
  const resume = () => f.cmd('expect', { resume: true, seconds: 1 })
  if (nested) {
    const shell = doc.createElement('div')
    shell.setAttribute('role', 'dialog')
    shell.setAttribute('aria-modal', 'true')
    root.replaceWith(shell)
    shell.append(root)
    point(doc, root)
  }
  if (!retain) assert.equal((await send('image')).upload, 'unknown')
  return { ...f, root, file, events, notice, attach, send, resume }
}

function namedAttachment(f, labels, sample) {
  const img = f.attach(sample)
  const group = img.closest('[data-testid=attachments]') ?? img.parentElement
  const [edit, remove] = group.querySelectorAll('button')
  img.alt = labels[0]
  edit.setAttribute('aria-label', labels[1])
  remove.setAttribute('aria-label', labels[2])
  return { group, img, edit, remove }
}

const namedActions = ['Preview of sample.png', 'Edit sample.png', 'Remove sample.png']
test('attachment checks distinguish text counters from upload activity across editors', async (t) => {
  for (const url of [composer, 'https://writing.example.test/editor']) {
    const name = 'notebook-cover-12.31.png'
    const f = await pendingImage(t, {
      url,
      name,
      before: '<div role="progressbar" aria-label="Character count" aria-valuenow="28"></div>',
    })
    const { group } = namedAttachment(f, ['Preview of ' + name, 'Edit ' + name, 'Remove ' + name])
    group.insertAdjacentHTML('beforeend', '<button>Add description</button>')
    const read = await f.p.run('attachments')
    assert.equal(read.attachment.status, 'preview', url)
    const result = await f.resume()
    assertHeldAttachment(result)
    assert.deepEqual(f.events, ['change'])
    assert.equal((await f.cmd('finish')).kept, true)
  }
})

test('background decoders stay in the painted group and never combine two visible primaries', async (t) => {
  const f = await pendingImage(t, { url: 'https://notes.test/edit' })
  const img = f.attach()
  const group = img.parentElement
  img.src = 'https://notes.test/already-decoded.png'
  const layer = f.doc.createElement('div')
  layer.style.backgroundImage = 'url("' + img.src + '")'
  group.append(layer)
  const probe = async (view) => (await f.p.run('attachments', { sample: true, view })).attachment
  assert.equal((await probe('pair')).status, 'ambiguous')
  const wrap = f.doc.createElement('div')
  img.style.opacity = '0'
  wrap.append(img)
  group.append(wrap)
  assert.equal((await probe('shared')).kind, 'background')
  assert.equal((await probe('shared')).status, 'preview')
  for (const [key, value] of [
    ['data-asset-id', 'other'],
    ['role', 'group'],
    ['data-draft-id', 'neighbour'],
  ]) {
    wrap.setAttribute(key, value)
    const read = await probe(key)
    assert.equal(read.status, 'unavailable', key + JSON.stringify(read))
    wrap.removeAttribute(key)
  }
  assert.equal((await f.cmd('status')).upload, 'unknown')
  assert.deepEqual(f.events, ['change'])
})

test('only the original empty modal wrapper may resolve to its selected child dialog', async (t) => {
  await allVideoChecks(
    [
      'empty',
      'progress',
      'active',
      'failure',
      'editor',
      'second file',
      'changed',
      'gone',
      'text',
      'receipt',
    ].map(async (mode) => {
      const f = await pendingImage(t, {
        name: 'sample.png',
        url: 'https://writer.test/compose',
        renew: true,
        nested: true,
      })
      const { img } = namedAttachment(f, namedActions)
      const shell = f.root.parentElement
      point(f.doc, img)
      if (mode === 'progress') shell.insertAdjacentHTML('beforeend', '<progress></progress>')
      if (mode === 'active') shell.setAttribute('aria-busy', 'true')
      if (mode === 'failure') shell.insertAdjacentHTML('beforeend', '<p role="alert">Upload failed</p>')
      if (mode === 'editor')
        shell.insertAdjacentHTML('beforeend', '<aside role="dialog"><textarea></textarea></aside>')
      if (mode === 'second file') shell.insertAdjacentHTML('beforeend', '<input type="file" hidden>')
      if (mode === 'text') shell.append('Processing 48%')
      if (mode === 'receipt')
        shell.insertAdjacentHTML('beforeend', '<output>Image upload complete</output>')
      if (mode === 'changed') {
        const copy = shell.cloneNode()
        shell.replaceWith(copy)
        copy.append(f.root)
      }
      if (mode === 'gone') shell.replaceWith(f.root)
      const peek = await f.cmd('receipt', { detail: 'attachments' })
      const result = await f.resume()
      if (mode === 'empty') {
        assert.equal(peek.attachmentCheck.scope, 'selection')
        assertHeldAttachment(result)
      } else {
        assert.equal(peek.attachmentCheck.conflict, 'dialog', mode)
        assert.equal(peek.evidence.progress, 'unknown', mode + JSON.stringify(peek))
        assert.equal(result.upload, 'unknown', mode + JSON.stringify(result))
        assert.equal((await f.cmd('finish')).kept, true)
      }
      assert.deepEqual(f.events, ['change'], mode)
    }),
  )
})

test('a selected dialog cannot inherit an attachment, receipt or replacement picker from behind it', async (t) => {
  // Each fixture has its own document, driver and one-second read budget.
  // Run separately so unrelated jsdom work cannot exhaust that budget.
  for (const mode of [
    'own',
    'covered',
    'different dialog',
    'conflicting id',
    'second file',
    'same name twice',
    'different pixels',
    'missing control',
    'background receipt',
    'lost identity',
    'changed picker',
    'busy',
    'late picker',
    'another draft',
  ]) {
    await t.test(mode, async (t) => {
      const f = await pendingImage(t, {
        name: 'sample.png',
        url: 'https://editor.test/new',
        renew: true,
      })
      const background = f.doc.createElement('form')
      background.innerHTML =
        '<input type="file" hidden><output>Image upload complete</output><progress></progress>'
      f.doc.body.append(background)
      const { img, group, edit } = namedAttachment(f, namedActions, mode === 'different pixels' ? 5 : 42)
      group.dataset.assetId = 'one'
      point(f.doc, mode === 'covered' ? background : img)
      if (mode === 'different dialog')
        f.doc.body.insertAdjacentHTML('beforeend', '<section role="dialog"><input type=file></section>')
      if (mode === 'conflicting id')
        background.insertAdjacentHTML('beforeend', '<span data-file-id="one"></span>')
      if (mode === 'second file') f.root.append(f.file.cloneNode())
      if (mode === 'same name twice') namedAttachment(f, namedActions)
      if (mode === 'missing control') edit.setAttribute('aria-label', 'Edit')
      if (mode === 'lost identity') f.root.dataset.currentAccount = 'other'
      if (mode === 'changed picker') f.root.querySelector('input').dispatchEvent(new f.w.Event('change'))
      if (mode === 'busy') group.append(f.doc.createElement('progress'))
      if (mode === 'late picker') f.root.querySelector('input').replaceWith(f.file.cloneNode())
      if (mode === 'another draft') f.root.dataset.draftId = 'other'
      const peek = await f.cmd('receipt', { detail: 'attachments' })
      if (mode === 'own' || mode === 'background receipt') {
        assert.equal(peek.attachmentCheck.scope, 'selection')
        assert.equal(peek.attachmentCheck.receipts, 0)
        assert.equal(peek.attachmentCheck.selection, 'replaced')
        assert.equal(peek.upload, 'unknown')
      }
      if (mode === 'different dialog' || mode === 'covered')
        assert.equal(peek.attachmentCheck.conflict, 'dialog')
      if (mode === 'own') f.notice.textContent = 'Image upload complete'
      const result = await f.resume()
      if (mode === 'own') assert.equal(result.outcome, 'uploaded', JSON.stringify(result))
      else if (mode === 'background receipt') assertHeldAttachment(result)
      else {
        assert.equal(result.upload, 'unknown', mode + JSON.stringify(result))
        assert.equal((await f.cmd('finish')).kept, true)
      }
      assert.deepEqual(f.events, ['change'], mode)
      assert.doesNotMatch(JSON.stringify(f.saved()), /attachmentCheck|sample\.png|original-draft/)
    })
  }
})

test('a visible editing dialog never borrows the attachment from the draft behind it', async (t) => {
  const f = await pendingImage(t, { url: 'https://editor.test/compose' })
  const original = f.attach()
  f.notice.textContent = 'Image upload complete'
  const overlay = f.doc.createElement('div')
  overlay.setAttribute('role', 'dialog')
  overlay.innerHTML =
    '<button aria-label="Image preview"><canvas width="83" height="42"></canvas></button>'
  f.doc.body.append(overlay)
  const read = async () => (await f.p.run('attachments')).attachment
  assert.equal((await read()).status, 'ambiguous')
  const button = overlay.querySelector('button')
  point(f.doc, button)
  button.focus()
  const top = await read()
  assert.deepEqual([top.status, top.kind, top.width, top.height], ['preview', 'canvas', 83, 42])
  assert.equal((await f.resume()).upload, 'unknown')
  point(f.doc, original)
  assert.equal((await read()).status, 'ambiguous')
  overlay.remove()
  assert.equal((await read()).kind, 'image')
  assert.equal((await f.cmd('expect', { resume: true, seconds: 1 }, true)).outcome, 'uploaded')
  assert.deepEqual(f.events, ['change'])
})

test('a known asset ID is scoped to the original file, draft and live task', () => {
  const a = { w: 4, h: 6, digest: 'a'.repeat(64) }
  const b = { ...a, digest: 'b'.repeat(64) }
  const derivative = { ...a, w: 2, h: 3, digest: 'c'.repeat(64) }
  const ref = new AssetReference()
  const same = { pixels: 'different', asset: 'same_id' }
  const unknown = { pixels: 'different' }
  const exact = () => assert.deepEqual(ref.compare('first', a, a), { pixels: 'match' })
  assert.deepEqual(ref.compare('first', a, derivative), unknown)
  exact()
  assert.deepEqual(ref.compare('first', a, derivative), same)
  assert.deepEqual(ref.compare('first', b, derivative), unknown)
  assert.deepEqual(ref.compare('first', a, derivative), unknown)
  exact()
  assert.deepEqual(ref.compare('second', a, derivative), unknown)
  exact()
  assert.deepEqual(ref.compare(undefined, a, derivative), unknown)
  exact()
  ref.clear()
  assert.deepEqual(ref.compare('first', a, derivative), unknown)
})

test('independent controls and their progress meters do not own an attachment transfer', async (t) => {
  for (const widget of [
    '<section role="search"><input type="search"><span role="progressbar" aria-label="Suggestions"></span></section>',
    '<div role="combobox" aria-label="Category" aria-controls="choices" aria-busy="true"></div><div role="listbox" id="choices"></div>',
  ]) {
    const f = await pendingImage(t, { name: 'sample.png', url: 'https://writer.example.test/edit' })
    namedAttachment(f, namedActions)
    f.root.insertAdjacentHTML('beforeend', widget)
    const peek = () => f.p.run('attachments')
    assert.equal((await peek()).attachment.status, 'preview')
    f.notice.textContent = 'Image upload complete'
    const result = await f.cmd('expect', { resume: true, seconds: 1 }, true)
    assert.equal(result.outcome, 'uploaded', JSON.stringify(result))
    assert.deepEqual(f.events, ['change'])
  }
})

test('unbound or attachment-owned meters remain blocking even with independent controls nearby', async (t) => {
  for (const widget of [
    '<section role="search"><input type="search"><div role="progressbar" aria-label="Processing video"></div></section>',
    '<section role="search"><input type="search"><span role="progressbar" id="transfer"></span></section>',
    '<section role="search"><input type="search"><div role="progressbar" aria-controls="media"></div></section>',
    '<div role="combobox" aria-busy="true" aria-controls="media"></div>',
    '<div role="combobox" aria-busy="true" aria-controls="missing"></div>',
    '<section role="search"><input type="search"><img aria-hidden="true"><span role="progressbar"></span></section>',
    '<section role="search"><input type="search" aria-controls="media"><span role="progressbar"></span></section>',
    '<section role="search"><input type="search"><span role="progressbar" aria-describedby="media"></span></section>',
    '<section role="search"><input type="search" id="transfer"><span role="progressbar"></span></section>',
    '<div role="combobox" aria-busy="true" aria-controls="transfer"></div><ul role="listbox" id="transfer"></ul>',
    '<div role="combobox" aria-busy="true" aria-controls="choices"></div><div role="listbox" id="choices"></div><span id="choices"></span>',
    '<section role="search"><input type="search"><span role="progressbar" aria-label="Suggestions"></span><span data-file-id="photo1"></span></section>',
  ]) {
    const f = await pendingImage(t, { name: 'sample.png', url: 'https://editor.example.test/native' })
    const { group } = namedAttachment(f, namedActions)
    group.id = 'media'
    group.setAttribute('aria-describedby', 'transfer')
    f.root.insertAdjacentHTML('beforeend', widget)
    assert.equal((await f.p.run('attachments')).attachment.status, 'busy', widget)
    assert.equal((await f.cmd('status')).upload, 'unknown')
    assert.deepEqual(f.events, ['change'])
  }
})

test('a busy attachment reports the observed obstacle without treating a spinner as verified transfer', async (t) => {
  const f = await pendingImage(t, { name: 'sample.png', url: 'https://writer.example.test/draft' })
  const { group } = namedAttachment(f, namedActions)
  const check = async (reason) => {
    const result = await f.cmd('receipt', { detail: 'attachments' })
    assert.equal(result.attachment.status, 'busy')
    assert.deepEqual(result.issues, ['upload_busy', reason])
    assert.equal(result.upload, 'unknown')
  }
  const spinner = f.doc.createElement('progress')
  f.root.append(spinner)
  await check('progress_unbound')
  group.append(spinner)
  await check('attachment_busy')
  spinner.remove()
  f.root.setAttribute('aria-busy', 'true')
  await check('editor_busy')
  f.root.removeAttribute('aria-busy')
  f.notice.textContent = 'sample.png: Uploading (54%)'
  await check('transfer_active')
  assert.deepEqual(f.events, ['change'])
})

test('an independent search and a counter bound to text are not upload evidence', async (t) => {
  const f = await pendingImage(t, { name: 'sample.png', url: 'https://notes.test/edit' })
  const { group } = namedAttachment(f, namedActions)
  f.root.insertAdjacentHTML(
    'beforeend',
    '<div role="search" aria-busy="true"><input type="search"></div><div id="length" role="progressbar" aria-valuemax="180" aria-valuenow="4"></div>',
  )
  const field = f.root.querySelector('textarea')
  field.setAttribute('aria-describedby', 'length')
  field.maxLength = 180
  field.value = 'Note'
  const length = f.root.querySelector('#length')
  const read = async () => (await f.p.run('attachments')).attachment.status
  assert.equal(await read(), 'preview')
  length.setAttribute('aria-valuenow', '5')
  assert.equal(await read(), 'busy')
  length.setAttribute('aria-valuenow', '4')
  group.append(length)
  assert.equal(await read(), 'busy')
  f.root.append(length)
  f.root.querySelector('[role="search"]').append(group)
  assert.equal(await read(), 'busy')
  f.root.append(group)
  assertHeldAttachment(await f.cmd('expect', { resume: true, seconds: 1 }, true))
  assert.deepEqual(f.events, ['change'])
})

test('explicit media activity, unknown meters and conflicting errors stay unresolved', async (t) => {
  await Promise.all(
    [
      ['unknown', '<div role="progressbar"></div>'],
      ['upload', '<div role="progressbar" aria-label="Upload progress"></div>'],
      ['real meter', '<progress max="100" value="100"></progress>'],
      ['combined', '<div aria-busy="true" role="progressbar" aria-label="Character count"></div>'],
      ['attached meter', '<div role="progressbar" aria-label="Character count"></div>'],
      ['named progress', '<output>sample.png: Uploading (60%)</output>'],
      ['progress in row', '<span>sample.png: Uploading <b>(60%)</b></span>'],
      [
        'description conflict',
        '<div role="progressbar" aria-label="Word count" aria-valuetext="Uploading 40%"></div>',
      ],
      [
        'bound meter',
        '<div role="progressbar" aria-label="Character count" aria-controls="upload"></div>',
      ],
      ['foreign receipt', '<output>other.png: Upload complete</output>'],
      ['row failure', '<span>sample.png: Upload failed</span>'],
      ['failure', '<output>Image upload failed</output>'],
      ['named failure', '<output>sample.png: Upload failed</output>'],
      [
        'hidden media owner',
        '<div role="search" aria-busy="true"><input type="search"><div role="img" aria-label="Media"></div></div>',
      ],
    ].map(async ([label, status]) => {
      const f = await pendingImage(t, { name: 'sample.png', url: 'https://writing.example.test/new' })
      const { group } = namedAttachment(f, namedActions)
      const host = label === 'attached meter' ? group : f.root
      host.insertAdjacentHTML('beforeend', status)
      if (!label.includes('failure')) f.notice.textContent = 'Image upload complete'
      const result = await f.resume()
      assert.equal(result.upload, 'unknown', label + JSON.stringify(result))
      assert.equal((await f.cmd('finish')).kept, true, label)
      assert.equal((await f.send('blocked')).upload, 'unknown')
      assert.deepEqual(f.events, ['change'])
    }),
  )
})

test('a separate attachment group cannot lend a completion, controls or a decoder', async (t) => {
  await Promise.all(
    ['foreign notice', 'duplicate notice', 'wrapped action', 'extra canvas', 'renamed asset'].map(
      async (mode) => {
        const f = await pendingImage(t, {
          name: 'sample.png',
          url: 'https://notes.test/edit',
          expected: 'Image upload complete',
        })
        const { group, remove } = namedAttachment(f, namedActions)
        const other = f.doc.createElement('figure')
        f.root.append(other)
        const notice = '<output>Image upload complete</output>'
        if (mode === 'foreign notice') other.innerHTML = notice
        else f.notice.textContent = 'Image upload complete'
        if (mode === 'duplicate notice') group.insertAdjacentHTML('beforeend', notice)
        if (mode === 'wrapped action') {
          const outer = f.doc.createElement('div')
          outer.dataset.testid = 'attachments'
          outer.append(group, other)
          other.append(remove)
          f.root.append(outer)
        }
        if (mode === 'extra canvas') other.innerHTML = '<canvas aria-label="Preview"></canvas>'
        if (mode === 'renamed asset') group.setAttribute('data-file-name', 'other.png')
        const result = await f.cmd('expect', { resume: true, seconds: 1 }, true)
        assert.equal(result.upload, 'unknown', mode + JSON.stringify(result))
        assert.equal((await f.cmd('finish')).kept, true)
        assert.deepEqual(f.events, ['change'])
      },
    ),
  )
})

test('stable observations bind the actual media, owner, group and resource even for identical pixels', async (t) => {
  // These independent fixtures exercise the same deadline and observation
  // sequence; overlapping their jsdom readers only introduces CPU contention.
  for (const mode of [
    'same',
    'node',
    'src',
    'group',
    'asset',
    'draft',
    'account',
    'document',
    'active meter',
  ]) {
    await t.test(mode, async (t) => {
      const f = await pendingImage(t, {
        name: 'sample.png',
        url: 'https://writing.example.test/editor',
      })
      const { img, group } = namedAttachment(f, namedActions)
      group.setAttribute('data-asset-id', 'first')
      f.notice.textContent = 'Image upload complete'
      const execute = f.pages.execute
      let reads = 0
      f.pages.execute = async (...args) => {
        const result = await execute(...args)
        if (result.verified === 'uploaded' && ++reads === 1) {
          if (mode === 'node') {
            group.remove()
            namedAttachment(f, namedActions)
          }
          if (mode === 'src') img.src = 'blob:https://writing.example.test/changed'
          if (mode === 'asset') group.setAttribute('data-asset-id', 'second')
          if (mode === 'group') {
            const replacement = group.cloneNode(false)
            replacement.append(...group.childNodes)
            group.replaceWith(replacement)
          }
          if (mode === 'draft') f.root.dataset.draftId = 'other'
          if (mode === 'account') f.root.dataset.currentAccount = 'another'
          if (mode === 'document') f.replaceDocument()
          if (mode === 'active meter') f.root.insertAdjacentHTML('beforeend', '<progress></progress>')
        }
        return result
      }
      const observed = await f.cmd('expect', { resume: true, seconds: 1 }, true)
      if (mode === 'same') {
        assert.equal(observed.outcome, 'uploaded', JSON.stringify(observed))
        assert.equal(reads, 2)
      } else {
        assert.ok(reads >= 1, mode)
        assert.equal(observed.upload, 'unknown', mode + JSON.stringify(observed))
        assert.equal((await f.cmd('finish')).kept, true)
      }
      assert.deepEqual(f.events, ['change'])
    })
  }
})

test('an identified image cannot turn into a notice-only upload on the next observation', async (t) => {
  const f = await pendingImage(t, {
    name: 'sample.png',
    retain: true,
    expected: 'Image upload complete',
    url: 'https://notes.test/editor',
  })
  assert.equal((await f.send('initial')).upload, 'unknown')
  const { group } = namedAttachment(f, namedActions)
  f.notice.textContent = 'Image upload complete'
  const execute = f.pages.execute
  let seen = 0
  f.pages.execute = async (...args) => {
    const result = await execute(...args)
    if (result.verified === 'uploaded' && ++seen === 1) group.remove()
    return result
  }
  const result = await f.cmd('expect', { resume: true, seconds: 1 }, true)
  assert.ok(seen > 0, JSON.stringify(result))
  assert.equal(result.upload, 'unknown', JSON.stringify(result))
  assert.deepEqual(f.events, ['change'])
})

test('a fresh file completion is required even when a text counter is the only progress bar', async (t) => {
  const f = await pendingImage(t, { name: 'sample.png', expected: 'Image upload complete' })
  const { group } = namedAttachment(f, namedActions)
  f.root.insertAdjacentHTML(
    'beforeend',
    '<div role="progressbar" aria-label="Characters remaining"></div>',
  )
  assert.equal((await f.resume()).upload, 'unknown')
  f.notice.textContent = 'Image upload complete'
  group.insertAdjacentHTML('beforeend', '<progress max="100" value="80"></progress>')
  const blocked = await f.resume()
  assert.equal(blocked.upload, 'unknown')
  assert.ok(blocked.issues.includes('upload_busy'))
  group.querySelector('progress').remove()
  assert.equal((await f.resume()).outcome, 'uploaded')
  assert.deepEqual(f.events, ['change'])
})

test('visible image labels remain literal when the original upload loses authority', async (t) => {
  const untouched = await harness(t, '<button>Edit sample.png</button><button>Edit other.png</button>')
  const { page } = await untouched.cmd('read', { offset: 0 })
  assert.deepEqual(
    page.controls.map((c) => c.label),
    ['Edit sample.png', 'Edit other.png'],
  )
  const f = await pendingImage(t, { name: 'sample.png' })
  const { img } = namedAttachment(f, namedActions)
  f.file.dispatchEvent(new f.w.Event('input'))
  img.alt = 'other.png'
  const read = await f.cmd('read', { offset: 0 })
  assert.match(JSON.stringify(read.page), /sample\.png/)
  assert.match(JSON.stringify(read.page), /other\.png/)
  assert.equal((await f.resume()).upload, 'unknown')
  assert.equal((await f.cmd('finish')).kept, true)
})

for (const [id, labels, name = 'sample.png'] of [
  ['A', ['Preview', 'Edit', 'Remove']],
  ['B', namedActions],
  ['C', ['Preview of sample.png', 'Edit', 'Remove']],
  ['zh', ['预览：折纸 (1)+.png', '编辑 折纸 (1)+.png', '移除 折纸 (1)+.png'], '折纸 (1)+.png'],
  ['zh-Hant', ['sample.png 的預覽', '編輯：sample.png', '刪除 sample.png']],
]) {
  test(
    'image receipt labels ' + id + ' verify only the original attachment and keep recovery active',
    async (t) => {
      const f = await pendingImage(t, { name })
      namedAttachment(f, labels)
      assert.equal((await f.cmd('finish')).kept, true)
      await f.reconnect()
      const result = await f.resume()
      assertHeldAttachment(result)
      assert.equal(result.selected, 1)
      const readback = await f.cmd('read', { offset: 0 })
      assert.ok(readback.ok)
      assert.ok(!JSON.stringify([result, f.saved()]).includes(name))
      for (const label of labels) assert.ok(JSON.stringify(readback.page).includes(label), label)
      assert.equal((await f.cmd('finish')).kept, true)
      assert.equal((await f.cmd('finish', { closeUnconfirmed: true })).kept, false)
      assert.equal(f.closed(), 1)
      assert.deepEqual(f.events, ['change'])
    },
  )
}

test('named media actions work in a local editor and still require an independent completion', async (t) => {
  const f = await pendingImage(t, { name: 'sample.png', url: 'http://127.0.0.1:8822/editor' })
  const { edit } = namedAttachment(f, namedActions)
  edit.removeAttribute('aria-label')
  edit.textContent = 'Edit sample.png'
  f.notice.textContent = 'Image upload complete'
  assert.equal((await f.resume()).outcome, 'uploaded')
  assert.equal((await f.cmd('finish')).kept, false)
  assert.deepEqual(f.events, ['change'])
})

test('named actions cannot mix editors, images, stale previews or filenames, even with a completion', async (t) => {
  await Promise.all(
    [
      ['wrong edit', ({ edit }) => edit.setAttribute('aria-label', 'Edit other.png')],
      ['wrong case', ({ remove }) => remove.setAttribute('aria-label', 'Remove SAMPLE.png')],
      [
        'wrong preview',
        ({ img }) => {
          img.alt = 'Preview of other.png'
        },
      ],
      [
        'wrong photo label',
        ({ img }) => {
          img.alt = 'Image preview: other.png'
        },
      ],
      [
        'wrong filename alone',
        ({ img }) => {
          img.alt = 'other.png'
        },
      ],
      ['wrong pixels', () => {}],
      [
        'unrelated action',
        ({ remove }) => remove.setAttribute('aria-label', 'Remove sample.png from collection'),
      ],
      [
        'extra named control',
        ({ group }) =>
          group.insertAdjacentHTML('beforeend', '<button aria-label="Edit other.png"></button>'),
      ],
      ['different group', ({ remove }, f) => f.root.append(remove)],
      ['multiple photos', (_, f) => f.attach()],
      ['changed account', (_, f) => f.root.setAttribute('data-current-account', '@other')],
      [
        'changed draft',
        (_, f) => {
          f.root.dataset.draftId = 'other'
        },
      ],
      ['different document', (_, f) => f.replaceDocument()],
      ['changed picker', (_, f) => f.file.dispatchEvent(new f.w.Event('input'))],
      ['progress', ({ group }) => group.setAttribute('aria-busy', 'true')],
    ].map(async ([why, change]) => {
      const f = await pendingImage(t, { name: 'sample.png' })
      change(namedAttachment(f, namedActions, why === 'wrong pixels' ? 13 : 42), f)
      f.notice.textContent = 'Image upload complete'
      const result = await f.resume()
      assert.equal(result.upload, 'unknown', why)
      // Timeout snapshots report exactly what the page showed. They
      // neither establish attachment identity nor enter the stored task.
      if (why === 'wrong edit') assert.ok(JSON.stringify(result.controls).includes('Edit other.png'))
      assert.doesNotMatch(JSON.stringify(f.saved()), /(?:sample|other)\.png/i, why)
      assert.equal((await f.cmd('finish')).kept, true, why)
      assert.deepEqual(f.events, ['change'], why)
    }),
  )
})

test('standard file controls can recover matching images on other sites without website-specific selectors', async (t) => {
  for (const completed of [false, true]) {
    const f = await pendingImage(t, { url: 'https://writing.example.test/editor' })
    f.attach()
    if (completed) {
      f.file.remove()
      f.notice.textContent = 'Image upload complete'
    }
    await f.reconnect()
    const result = await f.resume()
    if (completed) assert.equal(result.outcome, 'uploaded')
    else assertHeldAttachment(result)
    assert.equal((await f.cmd('finish')).kept, !completed)
    assert.deepEqual(f.events, ['change'])
  }
})

test('X checks a consumed PNG against its own preview and separates attachment from upload', async (t) => {
  for (const completed of [false, true]) {
    const f = await pendingImage(t)
    await f.reconnect()
    f.attach()
    if (completed) f.notice.textContent = 'Image upload complete'
    const result = await f.resume()
    if (completed) assert.equal(result.outcome, 'uploaded', JSON.stringify(result))
    else assertHeldAttachment(result)
    assert.equal(result.selected, 1)
    assert.equal(result.submission, undefined)
    assert.equal((await f.cmd('status')).upload, completed ? undefined : 'unknown')
    assert.doesNotMatch(JSON.stringify([result, f.saved()]), /private-image|AQI=|original-draft|blob:/)
    assert.equal((await f.send('other')).code, completed ? 'duplicate_file' : 'unknown')
    point(f.doc, f.root.querySelector('textarea'))
    const edit = await f.batch('edit', [['fill', 'Description', 'Paper']])
    if (completed) assert.equal(edit.outcome, 'committed')
    else assert.equal(edit.code, 'unknown')
    assert.equal((await f.cmd('finish')).kept, !completed)
    assert.deepEqual(f.events, ['change'])
  }
})

test('a failed storage write cannot drop a reservation or make finish race a verification', async (t) => {
  for (const mode of ['submission', 'uploaded', 'rejected']) {
    const sending = mode === 'submission'
    const f = sending ? await ordinaryPost(t) : await pendingImage(t)
    if (sending) f.output.innerHTML = genericReceipt
    else if (mode === 'uploaded') {
      f.attach()
      f.notice.textContent = 'Image upload complete'
    } else f.notice.textContent = 'Upload failed'
    const key = sending ? 'pendingSubmission' : 'pendingUpload'
    const locked = f.saved()[key]
    const seen = Promise.withResolvers()
    const release = Promise.withResolvers()
    const save = f.hooks.save
    f.hooks.save = async (task) => {
      if (task && !task[key]) {
        f.hooks.save = save
        seen.resolve(true)
        await release.promise
        throw new Error('Storage unavailable')
      }
      return save(task)
    }
    const waiting = f.resume()
    assert.ok(await Promise.race([seen.promise, waiting.then(() => false)]))
    const during = f.driver().task[key]
    const finish = f.cmd('finish')
    release.resolve()
    const result = await waiting
    assert.equal(result.ok, false)
    assert.equal((await finish).ok, false)
    assert.equal(f.closed(), 0)
    assert.deepEqual(during, locked, mode)
    assert.deepEqual(f.driver().task[key], locked, mode)
    assert.deepEqual(f.saved()[key], locked, mode)
    await f.reconnect()
    const recovered = await f.resume()
    assert.equal(recovered.outcome, sending ? 'submitted' : mode === 'uploaded' ? 'uploaded' : 'failed')
    assert.equal((await f.cmd('finish')).kept, false)
    if (sending) assert.equal(f.clicks(), 1)
    else assert.deepEqual(f.events, ['change'])
  }
})

test('X with a retained PNG verifies both a fresh requested notice and identical pixels', async (t) => {
  const expected = 'Image upload complete'
  const f = await pendingImage(t, { retain: true, expected })
  f.file.addEventListener('change', () => {
    f.attach()
    f.notice.textContent = expected
  })
  assert.equal((await f.send('image')).outcome, 'uploaded')
  assert.equal((await f.cmd('finish')).kept, false)
  assert.deepEqual(f.events, ['change'])
})

test('a picker that was already invalid does not authorize resending the same selection', async (t) => {
  const f = await pendingImage(t, { retain: true })
  f.file.setAttribute('aria-invalid', 'true')
  assert.equal((await f.send('one')).upload, 'unknown')
  assert.equal((await f.resume()).upload, 'unknown')
  assert.equal((await f.send('again')).code, 'unknown')
  assert.equal((await f.cmd('finish')).kept, true)
  f.file.removeAttribute('aria-invalid')
  f.attach()
  assertHeldAttachment(await f.resume())
  assert.deepEqual(f.events, ['change'])
  assert.equal((await f.cmd('finish')).kept, true)
})

test('X synchronous failure permits an explicit corrected selection and never auto-retries', async (t) => {
  const f = await pendingImage(t, { retain: true })
  f.file.addEventListener('change', () => f.file.setAttribute('aria-invalid', 'true'), { once: true })
  assert.equal((await f.send('image')).code, 'upload_failed')
  assert.deepEqual(f.events, ['change'])
  f.file.removeAttribute('aria-invalid')
  assert.equal((await f.send('corrected')).outcome, 'selected')
  assert.equal((await f.send('repeated')).code, 'duplicate_file')
  assert.deepEqual(f.events, ['change', 'change'])
})

test('X upload failure permits correction without retrying a selection', async (t) => {
  const f = await pendingImage(t)
  f.notice.textContent = 'Image upload failed'
  const result = await f.resume()
  assert.deepEqual([result.outcome, result.code], ['failed', 'upload_failed'])
  assert.equal((await f.cmd('status')).upload, undefined)
  assert.equal((await f.cmd('finish')).kept, false)
  assert.deepEqual(f.events, ['change'])
})

test('neither a notice nor matching dimensions can override stale or mismatched X image identity', async (t) => {
  const cases = await Promise.allSettled(
    [
      ['another image of the same size', (f) => f.attach(55)],
      ['no decoded preview', (f) => f.root.insertAdjacentHTML('beforeend', imageActions)],
      [
        'ambiguous',
        (f) => {
          f.attach()
          f.attach()
        },
      ],
      [
        'missing edit',
        (f) => {
          f.attach()
          f.root.querySelector('[aria-label=Edit]').remove()
        },
      ],
      [
        'busy',
        (f) => {
          f.attach()
          f.root.setAttribute('aria-busy', 'true')
        },
      ],
      [
        'another draft',
        (f) => {
          f.attach()
          f.root.dataset.draftId = 'other'
        },
      ],
      [
        'another account',
        (f) => {
          f.attach()
          f.doc.body.insertAdjacentHTML('beforeend', '<div data-active-account="@other">@other</div>')
        },
      ],
      [
        'changed input',
        (f) => {
          f.attach()
          f.file.dispatchEvent(new f.w.Event('input'))
        },
      ],
      [
        'replaced file',
        (f) => {
          f.attach()
          f.file.files = [new f.w.File(['xx'], 'private-image.png', { lastModified: 143 })]
        },
      ],
      [
        'changed and cleared',
        (f) => {
          f.attach()
          f.file.dispatchEvent(new f.w.Event('change'))
        },
      ],
      [
        'old controls',
        (f) => {
          f.root.querySelector('[data-testid=attachments]').remove()
          f.attach()
        },
        imageActions,
      ],
    ].map(async ([name, change, before]) => {
      const f = await pendingImage(t, { before, expected: 'Image upload complete' })
      change(f)
      f.notice.textContent = 'Image upload complete'
      assert.equal((await f.resume()).upload, 'unknown', name)
      assert.equal((await f.cmd('finish')).kept, true, name)
      assert.equal((await f.send('again')).code, 'unknown', name)
      assert.equal(f.events.length, name === 'changed and cleared' ? 2 : 1)
    }),
  )
  for (const result of cases) if (result.status === 'rejected') throw result.reason
})
const privateLink = '<a href="https://youtu.be/abc01234567">视频链接</a>'
const completion = '<output>上传完毕</output><span>私享</span>' + privateLink

function heldAttachment(result) {
  return (
    result.ok === false &&
    result.outcome === 'unknown' &&
    result.upload === 'unknown' &&
    result.evidence?.attachment === 'confirmed' &&
    result.evidence.writeBlock === 'upload' &&
    result.evidence.processed !== 'confirmed' &&
    result.evidence.readyToSubmit !== 'confirmed' &&
    result.issues?.includes('upload_unconfirmed') === true
  )
}

function assertHeldAttachment(result) {
  assert.ok(heldAttachment(result), JSON.stringify(result))
  assert.equal(result.selected, 1)
  assert.equal(result.submission, undefined)
}

async function pendingClip(
  t,
  url,
  {
    consumed = false,
    before = '',
    caption = '',
    expected,
    modified = 1234,
    limit,
    owner = '',
    shared = false,
  } = {},
) {
  const f = await harness(
    t,
    owner +
      '<div role="dialog" data-draft-id="draft-one"><input type="file" hidden aria-label="Clip">' +
      (shared ? '<figure>' : '') +
      '<textarea aria-label="Description"></textarea><button>Post</button>' +
      before +
      (shared ? '</figure>' : '') +
      '</div>',
    url,
  )
  const draft = f.doc.querySelector('[role=dialog]')
  const picker = draft.querySelector('input')
  draft.querySelector('textarea').value = caption
  if (limit) draft.querySelector('textarea').maxLength = limit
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

async function allVideoChecks(cases) {
  for (const result of await Promise.allSettled(cases))
    if (result.status === 'rejected') throw result.reason
}

const checkedVideo =
  '<div><span>private-clip.mp4</span><span>已保存为私享视频</span>' +
  '<span>检查完毕。未发现任何问题。</span><a href="https://www.youtube.com/shorts/abc01234567">Video link</a></div>'

// The selection and the editor can have different lifetimes. All files,
// accounts, resource identifiers and dispatches in these tests are synthetic.
const clipName = 'private-clip.mp4'
const counter = '<div role="progressbar" aria-valuemin="0" aria-valuemax="320" aria-valuenow="8"></div>'
const readyLine = '<span>private-clip.mp4: 已備妥</span>'
test('media ownership separates an unchanged composer quota from an actual file transfer', async (t) => {
  for (const url of [composer, 'https://write.example.test/editor']) {
    const f = await pendingClip(t, url, {
      consumed: true,
      caption: 'Sea wind',
      before: '<div role="toolbar">' + counter + '</div>',
    })
    attachPreview(f)
    f.draft.insertAdjacentHTML('beforeend', '<span>private-clip.mp4: 處理中</span>')
    const state = f.draft.lastChild
    assert.ok((await f.resume()).issues.includes('video_processing'))
    state.textContent = 'private-clip.mp4: 已備妥'
    const peek = await f.cmd('receipt', { detail: 'attachments' })
    assert.equal(peek.attachment.status, 'preview', JSON.stringify(peek))
    assert.equal(peek.upload, 'unknown')
    const result = await f.cmd('expect', { resume: true, seconds: 1 }, true)
    assertHeldAttachment(result)
    assert.equal((await f.send('second')).code, 'unknown')
    assert.deepEqual(f.events, ['input', 'change'])
  }
})

test('media ownership accepts a split terminal status but not a name, preview or 100 percent alone', async (t) => {
  const f = await pendingClip(t, 'https://write.example.test/new', { consumed: true })
  attachPreview(f)
  f.draft.insertAdjacentHTML(
    'beforeend',
    '<output><span>private-clip.mp4</span>：<strong>Ready</strong></output>',
  )
  assertHeldAttachment(await f.resume())
  assert.deepEqual(f.events, ['input', 'change'])
})

test('media ownership refuses unrelated same-name rows, missing terminals and live or unbound meters', async (t) => {
  await allVideoChecks(
    [
      'foreign',
      'anonymous',
      'not ready',
      'changed meter',
      'replaced meter',
      'related',
      'busy',
      'labelled later',
      'two',
      'failed',
      'swapped',
    ].map(async (mode) => {
      const f = await pendingClip(t, composer, {
        consumed: true,
        caption: 'Sea wind',
        before: '<div role="toolbar">' + counter + '</div>',
      })
      attachPreview(f)
      const meter = f.draft.querySelector('[role=progressbar]')
      if (mode === 'foreign' || mode === 'anonymous') meter.remove()
      if (mode === 'foreign')
        f.draft.insertAdjacentHTML('beforeend', '<figure>' + readyLine + '</figure>')
      else if (mode !== 'anonymous')
        f.draft.insertAdjacentHTML(
          'beforeend',
          mode === 'not ready' ? '<span>private-clip.mp4: 100%</span>' : readyLine,
        )
      if (mode === 'changed meter') meter.setAttribute('aria-valuenow', '7')
      if (mode === 'replaced meter') meter.outerHTML = counter
      if (mode === 'related') {
        meter.id = 'progress'
        f.draft.querySelector('video').setAttribute('aria-describedby', 'progress')
      }
      if (mode === 'busy') meter.setAttribute('aria-busy', 'true')
      if (mode === 'labelled later') meter.setAttribute('title', 'Transferring file')
      if (mode === 'two')
        f.draft.insertAdjacentHTML('beforeend', '<progress value="55" max="100"></progress>')
      if (mode === 'failed')
        f.draft.insertAdjacentHTML('beforeend', '<span>private-clip.mp4: Upload failed</span>')
      if (mode === 'swapped') {
        f.draft.lastChild.textContent = 'private-clip.mp4: Processing'
        assert.equal((await f.resume()).upload, 'unknown')
        f.draft.lastChild.textContent = 'private-clip.mp4: Ready'
        f.draft.querySelector('video').src = 'blob:https://x.com/another'
      }
      const result = await f.cmd('expect', { resume: true, seconds: 1 }, true)
      assert.equal(result.upload, 'unknown', mode + ' ' + JSON.stringify(result))
      assert.equal((await f.send('blocked')).code, 'unknown')
      assert.deepEqual(f.events, ['input', 'change'])
    }),
  )
})

test('an unlabelled media bar can settle only after the same named attachment was seen processing', async (t) => {
  await allVideoChecks(
    [
      'same',
      'unseen',
      'other processing',
      'changed node',
      'editing',
      'different range',
      'bound elsewhere',
      'old player',
      'double',
      'wrong ID',
      'same ID twice',
      'same name twice',
      'counterfeit owner',
      'another bar',
      'failed',
      'owner switched',
    ].map(async (mode) => {
      const f = await pendingClip(t, 'https://desk.example.test/compose', { consumed: true })
      const area = f.doc.createElement('div')
      area.setAttribute('role', 'group')
      area.dataset.assetId = 'movie'
      f.draft.append(area)
      attachPreview({ doc: f.doc, draft: area })
      area.insertAdjacentHTML(
        'beforeend',
        '<output>private-clip.mp4: Processing</output><div role="progressbar" aria-valuemax="100" aria-valuenow="61"></div>',
      )
      const meter = area.lastChild
      const status = area.querySelector('output')
      const observe = () =>
        f.p.run(undefined, {
          mode: 'check',
          view: f.w.__tabnipUpload.view,
          uploadCount: 1,
          resumeUpload: true,
        })
      if (mode === 'other processing') {
        status.textContent = 'private-clip.mp4'
        f.draft.insertAdjacentHTML('beforeend', '<p>Processing</p>')
      }
      if (mode !== 'unseen') assert.ok((await observe()).issues?.includes('video_processing'))
      if (mode === 'other processing') f.draft.lastChild.remove()
      status.textContent = 'private-clip.mp4: Ready'
      meter.setAttribute('aria-valuenow', '100')
      if (mode === 'changed node') meter.replaceWith(meter.cloneNode())
      if (mode === 'editing') meter.setAttribute('aria-valuetext', 'Processing 65%')
      if (mode === 'different range') {
        meter.setAttribute('aria-valuemax', '120')
        meter.setAttribute('aria-valuenow', '120')
      }
      if (mode === 'bound elsewhere') {
        meter.id = 'work'
        f.draft.querySelector('textarea').setAttribute('aria-describedby', 'work')
      }
      if (mode === 'old player') area.querySelector('video').src = 'blob:changed'
      if (mode === 'double') area.append(meter.cloneNode())
      if (mode === 'wrong ID') area.dataset.assetId = 'unrelated'
      if (mode === 'same ID twice')
        f.draft.insertAdjacentHTML('beforeend', '<span data-file-id="movie"></span>')
      if (mode === 'same name twice') area.append(status.cloneNode(true))
      if (mode === 'counterfeit owner') f.draft.append(meter)
      if (mode === 'another bar')
        f.draft.insertAdjacentHTML('beforeend', '<div role="progressbar"></div>')
      if (mode === 'failed') area.insertAdjacentHTML('beforeend', '<p>Processing failed</p>')
      if (mode === 'owner switched') f.draft.dataset.activeAccount = 'other'
      const result = await f.cmd('expect', { resume: true, seconds: mode === 'same' ? 3 : 1 })
      assert.equal(result.upload, 'unknown', JSON.stringify(result))
      assert.equal(heldAttachment(result), mode === 'same', mode + JSON.stringify(result))
      if (mode !== 'same') {
        assert.equal((await f.send('blocked')).code, 'unknown', mode)
      }
      assert.deepEqual(f.events, ['input', 'change'])
    }),
  )
})

test('a quota percentage requires the same original toolbar, field and independent counter', async (t) => {
  await allVideoChecks(
    [
      'own',
      'no limit',
      'numeric only',
      'changed value',
      'replace counter',
      'busy',
      'linked',
      'new meter',
      'upload name',
    ].map(async (mode) => {
      const markup =
        '<div role="toolbar"><div role="progressbar" aria-valuemax="100" aria-valuenow="25"></div><output>24</output></div>'
      const f = await pendingClip(t, composer, {
        consumed: true,
        caption: 'Sea wind',
        limit: mode === 'no limit' ? undefined : 32,
        before: mode === 'new meter' ? '' : markup,
      })
      if (mode === 'new meter') f.draft.insertAdjacentHTML('beforeend', markup)
      const bar = f.draft.querySelector('[role=progressbar]')
      const counter = f.draft.querySelector('output')
      attachPreview(f)
      f.draft.insertAdjacentHTML('beforeend', readyLine)
      if (mode === 'numeric only') counter.remove()
      if (mode === 'replace counter') counter.replaceWith(counter.cloneNode(true))
      if (mode === 'changed value') bar.setAttribute('aria-valuenow', '40')
      if (mode === 'busy') bar.setAttribute('aria-busy', 'true')
      if (mode === 'linked') bar.setAttribute('aria-controls', 'elsewhere')
      if (mode === 'upload name') bar.setAttribute('aria-label', 'Uploading')
      const result = await f.cmd('expect', { resume: true, seconds: mode === 'own' ? 3 : 1 })
      assert.equal(result.upload, 'unknown', JSON.stringify(result))
      assert.equal(heldAttachment(result), mode === 'own', mode + JSON.stringify(result))
      assert.deepEqual(f.events, ['input', 'change'])
    }),
  )
})

test('only a completed meter explicitly linked to the same terminal attachment can settle', async (t) => {
  await allVideoChecks(
    [
      'done',
      'indeterminate',
      'active',
      'another label',
      'aria-busy',
      'processing',
      'title',
      'second',
      'changed asset',
      'wrong size',
    ].map(async (mode) => {
      const f = await pendingClip(t, 'https://movie.example.test/compose', { consumed: true })
      const row = f.doc.createElement('figure')
      row.dataset.assetId = 'one'
      row.dataset.fileName = clipName
      row.dataset.fileSize = '2'
      f.draft.append(row)
      attachPreview({ doc: f.doc, draft: row })
      row.insertAdjacentHTML(
        'beforeend',
        '<output id="caption">private-clip.mp4: Processing</output><div role="progressbar" aria-labelledby="caption" aria-valuemin="0" aria-valuemax="100" aria-valuenow="56"></div>',
      )
      const meter = row.lastChild
      const status = row.querySelector('output')
      assert.equal((await f.resume()).upload, 'unknown')
      status.textContent = 'private-clip.mp4: Ready'
      if (mode !== 'active') meter.setAttribute('aria-valuenow', '100')
      if (mode === 'indeterminate') meter.removeAttribute('aria-valuenow')
      if (mode === 'another label') meter.setAttribute('aria-labelledby', 'elsewhere')
      if (mode === 'aria-busy') meter.setAttribute('aria-busy', 'true')
      if (mode === 'processing') meter.setAttribute('aria-valuetext', 'Processing')
      if (mode === 'title') meter.setAttribute('title', 'Processing')
      if (mode === 'second') f.draft.insertAdjacentHTML('beforeend', '<span role="progressbar"></span>')
      if (mode === 'changed asset') row.dataset.assetId = 'two'
      if (mode === 'wrong size') row.dataset.fileSize = '3'
      const peek = await f.cmd('receipt', { detail: 'attachments' })
      const result = await f.cmd('expect', { resume: true, seconds: 1 }, true)
      if (mode === 'done') {
        assert.equal(peek.attachment.status, 'preview', JSON.stringify(peek))
        assertHeldAttachment(result)
      } else {
        assert.equal(result.upload, 'unknown', mode + ' ' + JSON.stringify(result))
      }
      assert.deepEqual(f.events, ['input', 'change'])
    }),
  )
})

async function pickerTransition(t, url, next, options = {}) {
  const f = await harness(
    t,
    '<header data-current-account="writer">Writer</header><div role="dialog" data-draft-id="work-1"><input type=file aria-label="Clip" hidden></div>' +
      (options.before ?? ''),
    url,
  )
  const picker = f.doc.querySelector('input')
  let selections = 0,
    confirmations = 0
  const run = f.pages.execute
  f.pages.execute = async (...args) => {
    const result = await run(...args)
    if (result.verified === 'uploaded') confirmations++
    return result
  }
  picker.onchange = () => {
    selections++
    picker.files = []
    picker.parentElement.outerHTML =
      '<section role="dialog" data-draft-id="work-1">' + next + '</section>'
    f.w.history.replaceState(null, '', f.w.location.pathname + '?step=details')
  }
  const ref = (await f.cmd('read', { offset: 0 })).page.controls.find((c) => c.role === 'file').ref
  const result = await f.cmd(
    'upload',
    {
      action: 'pick',
      ref,
      chunk: { sequence: 0, last: true, file: { name: clipName, size: 2, modified: 1 }, data: 'AQI=' },
    },
    options.auto === false ? undefined : true,
  )
  return {
    ...f,
    result,
    selections: () => selections,
    confirmations: () => confirmations,
    dialog: f.doc.querySelector('section'),
    resume: () => f.cmd('expect', { resume: true, seconds: 1 }, true),
  }
}
const uploadedRow =
  '<figure data-file-name="private-clip.mp4" data-file-size="2" data-file-id="object-9"><output>Upload complete</output></figure>'
test('picker transition verifies a fresh resource in a replacement editor without selecting again', async (t) => {
  for (const [url, html] of [
    ['https://draft.example.test/workspaces/team/videos', uploadedRow],
    ['https://draft.example.test/workspaces/team/videos', '<form>' + uploadedRow + '</form>'],
    [studio, checkedVideo],
    [
      studio,
      '<div role="form" data-video-id="abc01234567">' +
        checkedVideo.replace('检查完毕。未发现任何问题。', '初步检查完毕未发现问题') +
        '</div>',
    ],
  ]) {
    const f = await pickerTransition(t, url, html)
    assert.equal(f.result.outcome, 'uploaded', JSON.stringify(f.result))
    assert.ok(f.confirmations() >= 2)
    assert.equal(f.selections(), 1)
    assert.doesNotMatch(JSON.stringify(f.saved()), /private-clip|object-9|abc01234567/)
    assert.equal((await f.cmd('finish')).kept, false)
  }
})
test('picker transition cannot migrate between drafts, resources, accounts or documents', async (t) => {
  await allVideoChecks(
    [
      'changed draft',
      'wrong file',
      'other account',
      'two ids',
      'old id',
      'busy',
      'prior row',
      'size',
      'overlay',
      'another document',
      'id swap',
      'name only',
      'two pickers',
      'existing id',
      'declared conflict',
      'different workspace',
      'ambiguous form',
      'another picker',
      'conflicting file ids',
    ].map(async (mode) => {
      const generic =
        mode === 'prior row' ||
        mode === 'size' ||
        mode === 'conflicting file ids' ||
        mode === 'ambiguous form'
      const f = await pickerTransition(
        t,
        generic ? 'https://draft.example.test/workspaces/team/videos' : studio,
        generic ? uploadedRow : checkedVideo,
        {
          auto: false,
          before:
            mode === 'old id'
              ? privateLink
              : mode === 'existing id'
                ? '<span data-video-id="abc01234567">Old</span>'
                : mode === 'prior row'
                  ? uploadedRow
                  : '',
        },
      )
      assert.equal(f.result.upload, 'unknown')
      if (mode === 'changed draft') f.dialog.dataset.draftId = 'work-2'
      if (mode === 'wrong file') f.dialog.querySelector('span').textContent = 'something-else.mp4'
      if (mode === 'other account') f.doc.querySelector('header').dataset.currentAccount = 'other'
      if (mode === 'two ids')
        f.dialog.insertAdjacentHTML('beforeend', '<a href="https://youtu.be/def01234567">Other</a>')
      if (mode === 'busy') f.dialog.insertAdjacentHTML('beforeend', '<progress value="1"></progress>')
      if (mode === 'size') f.dialog.querySelector('figure').dataset.fileSize = '7'
      if (mode === 'overlay')
        f.doc.body.insertAdjacentHTML('beforeend', '<div role="dialog">' + checkedVideo + '</div>')
      if (mode === 'another document') f.replaceDocument()
      if (mode === 'id swap') {
        f.dialog.lastChild.lastChild.previousSibling.textContent = 'Processing'
        assert.equal((await f.resume()).upload, 'unknown')
        f.dialog.innerHTML = checkedVideo.replace('abc01234567', 'def01234567')
      }
      if (mode === 'name only')
        f.dialog.innerHTML = '<span>' + clipName + '</span><output>Upload complete</output>'
      if (mode === 'two pickers')
        f.dialog.insertAdjacentHTML('beforeend', '<input type=file><input type=file>')
      if (mode === 'declared conflict') f.dialog.dataset.videoId = 'def01234567'
      if (mode === 'different workspace') f.w.history.replaceState(null, '', '/channel/other/videos')
      if (mode === 'ambiguous form')
        f.dialog.innerHTML = '<form>' + uploadedRow + '</form><form>Other editor</form>'
      if (mode === 'conflicting file ids')
        f.dialog.querySelector('figure').dataset.assetId = 'other-file'
      if (mode === 'another picker') {
        f.dialog.insertAdjacentHTML('beforeend', '<input type=file>')
        f.dialog.lastElementChild.dispatchEvent(new f.w.Event('input', { bubbles: true }))
        f.dialog.lastElementChild.remove()
      }
      const result = await f.resume()
      assert.equal(result.upload, 'unknown', mode + ' ' + JSON.stringify(result))
      assert.equal((await f.cmd('finish')).kept, true)
      assert.equal(f.selections(), 1)
    }),
  )
})

test('Studio binds completed checks to the selected file and one fresh private video', async (t) => {
  const f = await pendingClip(t, studio, { consumed: true, expected: '上传完毕' })
  f.draft.insertAdjacentHTML('beforeend', checkedVideo)
  const note = f.draft.lastChild
  note.insertAdjacentHTML('beforeend', '<span>正在检查：21% ... 还剩 4 分钟</span>')
  const checking = await f.resume()
  assert.equal(checking.upload, 'unknown')
  assert.ok(checking.issues?.includes('video_processing'))
  note.lastChild.remove()
  const result = await f.resume()
  assert.deepEqual([result.ok, result.outcome, result.submission], [true, 'uploaded', undefined])
  assert.equal((await f.send('again')).code, 'duplicate_file')
  assert.deepEqual(f.events, ['input', 'change'])
  assert.doesNotMatch(JSON.stringify([result, f.saved()]), /private-clip|abc01234567/)
})

test('Studio keeps unrelated, contradictory or previously visible completed checks pending', async (t) => {
  const cases = [
    ['wrong file', checkedVideo.replace('private-clip', 'wrong')],
    ['only saved', checkedVideo.replace('检查完毕。未发现任何问题。', '上传 100%')],
    ['button', checkedVideo.replace('<span>检查完毕。未发现任何问题。</span>', '<button>完成</button>')],
    ['processing', checkedVideo + '<span>处理中，画质最高可为高清 ... 完成</span>'],
    ['new failure', checkedVideo + '<span>视频处理失败</span>'],
    ['contradictory failure', checkedVideo + '<output>上传失败</output>'],
    ['nested processing', checkedVideo + '<div>处理中，画质最高可为高清 <button>完成</button></div>'],
    ['hidden file', checkedVideo.replace('<span>private-', '<span hidden>private-')],
    ['duplicate file', checkedVideo + '<span>private-clip.mp4</span>'],
    ['different account', checkedVideo],
    ['missing private status', checkedVideo.replace('已保存为私享视频', '私享')],
    ['outside dialog', '', '', checkedVideo],
    ['duplicate id', checkedVideo, privateLink],
    ['multiple ids', checkedVideo + '<a href="https://youtu.be/def01234567">Other</a>'],
    ['previous check', checkedVideo, '<span>检查完毕。未发现任何问题。</span>'],
    [
      'unrelated file name',
      checkedVideo.replace('<span>private-clip.mp4</span>', '<aside>private-clip.mp4</aside>'),
    ],
    [
      'editable status',
      checkedVideo.replace(
        '<span>检查完毕。未发现任何问题。</span>',
        '<div contenteditable>检查完毕。未发现任何问题。</div>',
      ),
    ],
    ['different draft', checkedVideo],
  ]
  await allVideoChecks(
    cases.map(async ([name, markup, before = '', outside = '']) => {
      const f = await pendingClip(t, studio, { consumed: true, before })
      f.draft.insertAdjacentHTML('beforeend', markup)
      if (outside) f.doc.body.insertAdjacentHTML('beforeend', outside)
      if (name === 'different draft') f.draft.dataset.draftId = 'other'
      if (name === 'different account') f.draft.dataset.activeAccount = 'changed'
      assert.equal((await f.resume()).upload, 'unknown', name)
      assert.equal((await f.cmd('finish')).kept, true, name)
      assert.equal((await f.send('second')).code, 'unknown', name)
      assert.deepEqual(f.events, ['input', 'change'])
    }),
  )
})

test('Studio cannot trade one pending video ID for a different completed clip', async (t) => {
  const f = await pendingClip(t, studio, { consumed: true })
  f.draft.insertAdjacentHTML(
    'beforeend',
    checkedVideo.replace('检查完毕。未发现任何问题。', '正在检查：7%'),
  )
  assert.equal((await f.resume()).upload, 'unknown')
  f.draft.lastChild.remove()
  f.draft.insertAdjacentHTML('beforeend', checkedVideo.replace('abc01234567', 'def01234567'))
  assert.equal((await f.resume()).upload, 'unknown')
  assert.equal((await f.cmd('finish')).kept, true)
})

test('X video waits for a matching ready line and ignores an unrelated text length meter', async (t) => {
  const f = await pendingClip(t, composer, {
    consumed: true,
    before: '<div role="progressbar" aria-label="Character count" aria-valuenow="22"></div>',
  })
  attachPreview(f)
  f.draft.querySelector('button[aria-label]').setAttribute('aria-label', '移除媒體')
  f.draft.insertAdjacentHTML('beforeend', '<span>private-clip.mp4: 上傳中 (0%)</span>')
  const progress = await f.resume()
  assert.equal(progress.upload, 'unknown')
  assert.ok(progress.issues?.includes('video_processing'))
  f.draft.lastChild.textContent = ''
  assert.equal((await f.resume()).upload, 'unknown')
  f.draft.lastChild.textContent = 'private-clip.mp4: 已備妥'
  const result = await f.resume()
  assertHeldAttachment(result)
  assert.equal(result.submission, undefined)
  assert.equal((await f.send('second')).code, 'unknown')
  assert.deepEqual(f.events, ['input', 'change'])
})

test('X does not accept a stale, wrong or uploading filename with a playable preview', async (t) => {
  const ready = 'private-clip.mp4: 已備妥'
  await allVideoChecks(
    [
      ['other.mp4: 已備妥'],
      ['private-clip.mp4: 上傳中 (0%)'],
      ['private-clip.mp4: 处理中'],
      [ready, '<span>' + ready + '</span>'],
      [ready, '', '<div role="progressbar"></div>'],
      [ready, '', '<span>other.mp4: 已備妥</span>'],
      [ready, '', '<span>private-clip.mp4: 上傳失敗</span>'],
      [ready, '', '<output>上傳失敗</output>'],
      [ready, '', '<div>正在上傳<span>10%</span></div>'],
      [ready, '', '<button aria-label="移除媒體"></button>'],
    ].map(async ([line, before = '', after = '']) => {
      const f = await pendingClip(t, composer, { consumed: true, before })
      attachPreview(f)
      f.draft.insertAdjacentHTML('beforeend', '<span>' + line + '</span>' + after)
      assert.equal((await f.resume()).upload, 'unknown', line)
      assert.equal((await f.cmd('finish')).kept, true)
      assert.deepEqual(f.events, ['input', 'change'])
    }),
  )
})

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

test('automatic verification on independent sites waits for a bound, stable media preview without replay', async (t) => {
  await allVideoChecks(
    [
      'video',
      'audio',
      'row',
      'busy',
      'unrelated',
      'wrong',
      'duplicate',
      'changed',
      'old',
      'removed',
    ].map(async (mode) => {
      const row = mode === 'row' || mode === 'wrong' || mode === 'removed'
      const audio = mode === 'audio'
      const name = row ? 'draft.pdf' : audio ? 'draft.mp3' : 'draft.mp4'
      const f = await harness(
        t,
        '<section role="group"><input type=file aria-label="Add file"><output></output></section>',
        'https://' + mode + '.example.test:8443/editor',
      )
      const picker = f.doc.querySelector('input'),
        draft = f.doc.querySelector('section')
      const events = []
      if (mode === 'old') draft.insertAdjacentHTML('beforeend', '<span>draft.mp4: Ready</span>')
      picker.oninput = () => events.push('input')
      picker.onchange = () => {
        events.push('change')
        picker.files = []
        if (mode === 'removed') picker.remove()
        f.w.setTimeout(() => {
          if (row) {
            draft.insertAdjacentHTML(
              'beforeend',
              '<div data-file-id="new-id" data-file-name="draft.pdf" data-file-size="' +
                (mode === 'wrong' ? 3 : 2) +
                '"><output>Upload complete</output></div>',
            )
            return
          }
          if (audio) {
            const player = f.doc.createElement('audio')
            Object.defineProperties(player, { readyState: { value: 3 }, duration: { value: 2.5 } })
            draft.append(player)
            draft.insertAdjacentHTML('beforeend', '<button>Remove audio</button>')
          } else attachPreview({ ...f, draft })
          const label = f.doc.createElement('span')
          label.textContent = name + ': Ready'
          if (mode === 'unrelated') f.doc.body.append(label)
          else draft.append(label)
          if (mode === 'busy')
            draft.insertAdjacentHTML('beforeend', '<progress max="100" value="100"></progress>')
          if (mode === 'duplicate') attachPreview({ ...f, draft })
        }, 20)
      }
      if (mode === 'changed') {
        const execute = f.pages.execute
        f.pages.execute = async (...args) => {
          const result = await execute(...args)
          if (result.verified === 'attached')
            draft.querySelector('video').src = 'https://example.test/replacement'
          return result
        }
      }
      const { page } = await f.cmd('read', { offset: 0 })
      const args = {
        action: 'upload',
        ref: page.controls.find((c) => c.role === 'file').ref,
        chunk: { sequence: 0, last: true, file: { name, size: 2, modified: 1234 }, data: 'AQI=' },
      }
      const result = await f.cmd('upload', args, true)
      if (['video', 'audio', 'row', 'removed'].includes(mode)) {
        if (row)
          assert.deepEqual(
            [result.ok, result.outcome, result.selected, result.upload],
            [true, 'uploaded', 1, undefined],
            mode + JSON.stringify(result),
          )
        else assertHeldAttachment(result)
        assert.equal(result.steps[0].phase, 'selected')
        assert.equal(result.steps[1].phase, result.outcome)
      } else {
        assert.deepEqual([result.ok, result.outcome, result.upload], [false, 'unknown', 'unknown'], mode)
        assert.equal((await f.cmd('finish')).kept, true)
        assert.equal((await f.cmd('upload', { ...args, action: 'different' }, true)).code, 'unknown')
      }
      assert.deepEqual(events, ['input', 'change'])
    }),
  )
})

test('a declared control change is stable, scoped and never substitutes for an explicit expectation', async (t) => {
  await allVideoChecks(
    [
      'expanded',
      'panel_shown',
      'pressed',
      'navigated',
      'missing',
      'rollback',
      'owner',
      'reparent',
      'replaced',
      'explicit',
    ].map(async (mode) => {
      const f = await harness(
        t,
        '<button type="button">Details</button><section id="details" hidden>More</section>',
      )
      const node = f.doc.querySelector('button'),
        panel = f.doc.querySelector('section')
      point(f.doc, node)
      let events = 0
      if (mode === 'pressed') node.setAttribute('aria-pressed', 'false')
      else if (mode !== 'navigated') {
        if (mode !== 'panel_shown') node.setAttribute('aria-expanded', 'false')
        node.setAttribute('aria-controls', 'details')
      }
      node.onclick = () => {
        events++
        node.setAttribute(mode === 'pressed' ? 'aria-pressed' : 'aria-expanded', 'true')
        if (mode !== 'missing') panel.hidden = false
        if (mode === 'reparent') {
          const other = f.doc.createElement('form')
          other.dataset.draftId = 'other'
          f.doc.body.append(other)
          other.append(node, panel)
        }
        if (mode === 'replaced') node.replaceWith(node.cloneNode(true))
        if (mode === 'owner')
          f.doc.body.insertAdjacentHTML('afterbegin', '<div data-active-account="other">B</div>')
        if (mode === 'rollback')
          f.w.setTimeout(() => {
            panel.hidden = true
          }, 25)
      }
      if (mode === 'navigated') {
        const run = f.pages.execute
        f.pages.execute = async (...args) => {
          const result = await run(...args)
          if (args[1].mode === 'open') {
            events++
            f.w.history.pushState(null, '', '/list')
            result.effectWatch = { destination: f.w.location.href }
          }
          return result
        }
      }
      const steps =
        mode === 'navigated' ? [['open', 'https://example.test/list']] : [['click', 'Details']]
      if (mode === 'explicit') steps.push(['expect', 'Never shown', 1])
      const result = await f.cmd('batch', { batch: 'one', steps }, true)
      if (['expanded', 'panel_shown', 'pressed', 'navigated'].includes(mode)) {
        assert.deepEqual(
          [result.ok, result.outcome, result.steps[0].effect],
          [true, 'ready', mode],
          mode + JSON.stringify(result),
        )
      } else {
        assert.equal(result.ok, false, mode)
        assert.equal(result.steps[0].phase, 'dispatched', mode)
        assert.equal(result.outcome, mode === 'explicit' ? 'timeout' : 'unknown')
      }
      assert.equal(events, 1)
    }),
  )
})

test('generic upload uses the retained File and a new scoped completion if the reply was lost', async (t) => {
  const f = await pendingClip(t, 'https://writing.example.test/editor')
  await f.reconnect()
  f.draft.insertAdjacentHTML('beforeend', '<output>Upload complete</output>')
  assert.equal((await f.resume()).outcome, 'uploaded')
  assert.equal((await f.send('again')).code, 'duplicate_file')
  assert.deepEqual(f.events, ['input', 'change'])
  assert.equal((await f.cmd('finish')).kept, false)
})

test('generic upload cannot trust an orphaned completion after consumption, conflicting notices or account change', async (t) => {
  const cases = await Promise.allSettled(
    ['consumed', 'failed', 'switched', 'busy'].map(async (mode) => {
      const f = await pendingClip(t, 'https://writing.example.test/editor', {
        consumed: mode === 'consumed',
        expected: 'Upload complete',
      })
      f.draft.insertAdjacentHTML('beforeend', '<output>Upload complete</output>')
      if (mode === 'failed') f.draft.insertAdjacentHTML('beforeend', '<output>Upload failed</output>')
      if (mode === 'switched')
        f.doc.body.insertAdjacentHTML('beforeend', '<div data-current-account="other">Other</div>')
      if (mode === 'busy') f.draft.insertAdjacentHTML('beforeend', '<div role="progressbar"></div>')
      assert.equal((await f.resume()).upload, 'unknown', mode)
      assert.equal((await f.cmd('finish')).kept, true, mode)
      assert.deepEqual(f.events, ['input', 'change'])
    }),
  )
  for (const result of cases) if (result.status === 'rejected') throw result.reason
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

test('a reconnected task can verify a local attachment without gaining permission to post', async (t) => {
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
  assertHeldAttachment(result)
  assert.equal((await f.cmd('status')).upload, 'unknown')
  assert.equal(posts, 0)
  const posted = await f.batch('send', [
    ['click', 'Post'],
    ['expect', { submitted: 'Published' }, 1],
  ])
  assert.deepEqual([posted.ok, posted.upload, posts], [false, 'unknown', 0])
  assert.deepEqual(f.events, ['input', 'change'])
  assert.equal((await f.cmd('finish')).kept, true)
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

test('explicit field reads keep visible values regardless of label and reject concealed chip lists', async (t) => {
  const f = await harness(
    t,
    '<label for="a">OTP</label><input id="a" value="code"><label for="b">验证码</label><input id="b" value="private"><section class="chip-editor"><input aria-label="Tags"><ul class="chips" hidden><li class="chip">Draft</li></ul></section>',
  )
  const { page } = await f.cmd('read', { offset: 0 })
  assert.equal(page.controls.length, 3)
  for (const c of page.controls) {
    const r = await f.cmd('receipt', { detail: 'field', ref: c.ref })
    if (c.label !== 'Tags') {
      assert.equal(r.ok, true)
      assert.equal(r.field.value, c.label === 'OTP' ? 'code' : 'private')
      continue
    }
    assert.equal(r.ok, false, c.label)
    assert.equal(r.field.status, 'unavailable', c.label)
    assert.equal(r.field.reason, 'not_visible', c.label)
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

async function controlledSelection(t, variant = '') {
  const header = '<header data-current-account="writer">Writer</header>'
  const media = variant === 'media'
  const old = media
    ? '<figure data-asset-id="asset-new" data-file-name="example.mp4" data-file-size="3"><span>example.mp4: Ready</span><output>Processing complete</output></figure>'
    : '<figure data-asset-id="asset-new" data-file-name="example.txt" data-file-size="3"><output>Processed</output></figure>'
  const account = 'https://editor.example.test/workspaces/books'
  const editor = await harness(
    t,
    header +
      (variant === 'old' ? '<aside>' + old + '</aside>' : '') +
      '<form data-draft-id="chapter"><input type="file"><button type="submit">Publish</button></form>',
    account + '/edit',
  )
  const source = await harness(
    t,
    header +
      '<ul data-draft-id="chapter"><li data-asset-id="asset-new"><output>Processing complete</output></li></ul>',
    account + '/assets',
    false,
  )
  const s = source.driver().task
  let events = 0,
    submits = 0
  editor.hooks.source = (id) => (id === s.id ? source.driver() : undefined)
  const file = editor.doc.querySelector('input')
  editor.doc.querySelector('form').onsubmit = (e) => {
    submits++
    e.preventDefault()
  }
  file.onchange = () => {
    events++
    if (variant !== 'late') file.insertAdjacentHTML('afterend', old)
    if (media) attachPreview({ doc: editor.doc, draft: editor.doc.querySelector('figure') })
    file.files = []
  }
  const ref = (await editor.cmd('read', { offset: 0 })).page.controls.find((c) => c.role === 'file').ref
  const chunk = {
    sequence: 0,
    last: true,
    file: { name: media ? 'example.mp4' : 'example.txt', size: 3, modified: 1 },
    data: 'YWJj',
  }
  const select = await editor.cmd('upload', { ref, chunk, action: 'select-once' })
  assert.equal(select.upload, 'unknown', JSON.stringify(select))
  if (variant === 'late') file.insertAdjacentHTML('afterend', old)
  const check = () =>
    editor.cmd('expectFrom', { resume: true, from: s.id, sourceGrant: s.grant, seconds: 1 }, true)
  t.after(() => assert.deepEqual([events, submits], [1, 0]))
  return { editor, source, check, chunk }
}

test('an independent processing record joins the exact new asset and draft, without sharing raw IDs or issuing a second write', async (t) => {
  const { editor, check, chunk } = await controlledSelection(t)
  const observed = await editor.cmd('expect', { resume: true, seconds: 1 }, true)
  assert.equal(observed.upload, 'unknown', JSON.stringify(observed))
  assert.equal(observed.evidence.reportedReady, 'confirmed')
  assert.equal(observed.evidence.processed, 'unknown')
  assert.equal(observed.evidence.object, 'confirmed')
  const final = await check()
  assert.equal(final.outcome, 'uploaded', JSON.stringify(final))
  assert.equal(final.evidence.processed, 'confirmed')
  assert.equal(final.evidence.readyToSubmit, 'confirmed')
  assert.equal(final.evidence.independent, 'confirmed')
  assert.equal(final.evidence.transport, 'unknown')
  assert.doesNotMatch(
    JSON.stringify([editor.saved(), final]),
    /asset-new|example\.txt|chapter|writer|YWJj/,
  )
  editor.replaceDocument()
  const ref = (await editor.cmd('read', { offset: 0 })).page.controls.find((c) => c.role === 'file').ref
  const repeated = await editor.cmd('upload', {
    ref,
    action: 'new-action',
    chunk: { ...chunk, file: { ...chunk.file, name: 'renamed.txt' } },
  })
  assert.equal(repeated.code, 'duplicate_file', JSON.stringify(repeated))
  assert.equal((await editor.cmd('finish')).kept, false)
})

test('the independent route preserves pending selections on collisions, later failures, incomplete evidence and scope loss', async (t) => {
  await Promise.all(
    [
      'old',
      'late',
      'owner',
      'draft',
      'duplicate',
      'wrong',
      'denied',
      'delayed',
      'busy',
      'replacement',
      'source-navigation',
      'local-failure',
      'interrupted',
    ].map(async (variant) => {
      const { editor, source, check, chunk } = await controlledSelection(t, variant)
      const record = source.doc.querySelector('li')
      if (variant === 'owner') source.doc.querySelector('header').dataset.currentAccount = 'other'
      if (variant === 'draft') record.parentElement.dataset.draftId = 'different'
      if (variant === 'duplicate') record.after(record.cloneNode(true))
      if (variant === 'wrong') record.dataset.assetId = 'other'
      if (variant === 'denied') record.querySelector('output').textContent = 'Processing failed'
      if (variant === 'delayed') record.querySelector('output').textContent = 'Processing'
      if (variant === 'busy')
        editor.doc.querySelector('form').insertAdjacentHTML('beforeend', '<progress></progress>')
      const original = source.pages.execute
      let reads = 0
      source.pages.execute = async (...args) => {
        const r = await original(...args)
        if (++reads === 2) {
          if (variant === 'local-failure')
            editor.doc.querySelector('output').textContent = 'Processing failed'
          if (variant === 'replacement') editor.doc.querySelector('figure').dataset.assetId = 'second'
          if (variant === 'source-navigation') source.replaceDocument()
          if (variant === 'interrupted') await source.driver().interrupt('offline')
        }
        return r
      }
      const result = await check()
      assert.equal(result.upload, 'unknown', variant + JSON.stringify(result))
      assert.notEqual(result.evidence?.processed, 'confirmed', variant)
      assert.equal((await editor.cmd('finish')).kept, true)
      const ref = (await editor.cmd('read', { offset: 0 })).page.controls.find(
        (c) => c.role === 'file',
      ).ref
      assert.equal((await editor.cmd('upload', { chunk, ref, action: 'again' })).upload, 'unknown')
      assert.equal((await editor.cmd('finish', { closeUnconfirmed: true })).unresolved, 'upload')
    }),
  )
})

test('named foreground controls stay distinct from a decoded preview and all unresolved meters stay visible', async (t) => {
  const f = await pendingImage(t, {
    url: 'https://editing.example.test/create',
    name: 'sample.png',
    before: '<div role="progressbar" aria-valuenow="2" aria-valuemax="50"></div>',
  })
  f.root.insertAdjacentHTML(
    'beforeend',
    '<figure><button aria-label="Preview of sample.png"></button><button aria-label="Edit sample.png"></button><button aria-label="Remove sample.png"></button><progress max="10" value="4"></progress></figure>',
  )
  const r = await f.cmd('receipt', { detail: 'attachments' })
  const a = r.attachmentCheck
  assert.equal(a.namedControls, 3, JSON.stringify(r))
  assert.equal(a.previews, 0)
  assert.equal(a.blocked, 2)
  assert.equal(a.meter.history, 'prior')
  assert.equal(a.meter.range, 'numeric')
  assert.equal(a.meter.position, 'partial')
  assert.equal(a.meter.boundary, 'editor')
  assert.equal(a.otherMeters[0].history, 'new')
  assert.equal(a.otherMeters[0].range, 'numeric')
  assert.equal(a.otherMeters[0].boundary, 'declared_attachment')
  assert.equal(a.otherMeters[0].location, 'attachment')
  assert.equal(a.otherMeters[0].type, 'native')
  assert.equal(r.evidence.representation, 'candidate')
  assert.equal(r.evidence.attachment, 'unknown')
  assert.doesNotMatch(JSON.stringify(r), /sample\.png/)
  f.root.insertAdjacentHTML('beforeend', '<progress></progress>'.repeat(12))
  const many = (await f.cmd('receipt', { detail: 'attachments' })).attachmentCheck
  assert.equal(many.blocked, 14)
  assert.equal(many.otherMeters.length, 7)
  assert.equal((await f.resume()).upload, 'unknown')
  assert.deepEqual(f.events, ['change'])
})
test('a generic zero-percent group is diagnostic only, not proof of a text or media meter', async (t) => {
  const f = await pendingImage(t, {
    url: 'https://editing.example.test/create',
    name: 'sample.png',
    before:
      '<div role="group"><textarea aria-label="Caption">Private example</textarea><div role="progressbar" aria-valuenow="0" aria-valuemax="100"></div></div>',
  })
  const r = await f.cmd('receipt', { detail: 'attachments' })
  const m = r.attachmentCheck.meter
  assert.equal(m.boundary, 'group')
  assert.equal(m.range, 'percent')
  assert.equal(m.position, 'minimum')
  assert.equal(m.nearby, 'text')
  assert.equal(r.evidence.progress, 'unbound')
  assert.equal(r.evidence.readyToSubmit, 'unknown')
  assert.doesNotMatch(JSON.stringify(r), /Private example|sample\.png/)
  assert.equal((await f.resume()).upload, 'unknown')
  assert.deepEqual(f.events, ['change'])
})

test('contradictory, ambiguous, stale or editable visibility fields cannot establish a public record', async (t) => {
  await allVideoChecks(
    [
      '<td headers="column" aria-label="Unlisted">Public</td>',
      '<td data-visibility="private">Public</td>',
      '<td headers="column"><button>Public</button></td>',
      '<td headers="column">Public<select><option>Private</option></select></td>',
      '<td headers="column">Public</td><td headers="column">Private</td>',
      '<td headers="column">Public</td><td><progress></progress></td>',
      '<td headers="column">Public</td><td role="alert">No access</td>',
      '<td headers="column">Public</td><td id="column">Private</td>',
      '<td headers="another">Public</td>',
    ].map(async (cell) => {
      const f = await crossPanel(t, false)
      f.source.doc.querySelector('[role=row]').outerHTML =
        '<table><tr><th id="column">Visibility</th></tr><tr data-item-id="chapter-87">' +
        cell +
        '</tr></table>'
      const r = await f.check()
      assert.equal(r.submission, 'unknown', cell + JSON.stringify(r))
      assert.notEqual(r.evidence?.independent, 'confirmed')
      assert.equal((await f.cmd('finish')).kept, true)
      assert.equal(f.clicks(), 1)
    }),
  )
})

test('a bound rejection cannot disappear behind a later success or a weaker fallback', async (t) => {
  const { editor, source, check } = await controlledSelection(t)
  const status = source.doc.querySelector('output')
  status.textContent = 'Processing failed'
  const rejected = await check()
  assert.equal(rejected.evidence.processed, 'rejected')
  assert.equal(editor.saved().pendingUpload.resourceRejected, true)
  status.textContent = 'Processing complete'
  assert.equal((await check()).upload, 'unknown')
  editor.doc.querySelector('output').textContent = 'Upload complete'
  assert.equal((await editor.cmd('expect', { resume: true, seconds: 1 }, true)).upload, 'unknown')
  assert.equal((await editor.cmd('finish')).kept, true)
})
test('a separate check cannot outlive the control round or lose its guard during persistence', async (t) => {
  await Promise.all(
    ['reconnect', 'saving', 'pending'].map(async (mode) => {
      const { editor, source, check } = await controlledSelection(t)
      if (mode === 'reconnect') await editor.reconnect()
      if (mode === 'pending') source.doc.querySelector('output').textContent = 'Processing'
      if (mode === 'saving') {
        const save = editor.hooks.save
        editor.hooks.save = async (state) => {
          await save(state)
          if (state?.lastOperation?.phase === 'uploaded' && !state.pendingUpload)
            await source.driver().interrupt('offline')
        }
      }
      const result = await check()
      assert.notEqual(result.outcome, 'uploaded', mode)
      assert.ok(editor.saved().pendingUpload, mode)
      if (mode === 'saving') {
        assert.equal(result.code, 'stale')
        assert.deepEqual(result.issues, ['source_changed'])
        assert.equal((await editor.cmd('read', { offset: 0 })).ok, true)
      }
      if (mode === 'pending') {
        await editor.reconnect()
        assert.equal(editor.saved().pendingUpload.independentRequired, true)
        assert.notEqual((await check()).outcome, 'uploaded')
      }
      assert.equal((await editor.cmd('finish')).kept, true)
    }),
  )
})

test('an asset cannot borrow a nested completion or ignore another visible failure', async (t) => {
  await Promise.all(
    [
      ['different record', '<ul><li><output>Processing complete</output></li></ul>'],
      ['second draft', '<div data-draft-id="previous"><output>Processing complete</output></div>'],
      ['another form', '<form><output>Processing complete</output></form>'],
      ['contrary status', '<output aria-label="Processing failed">Processing complete</output>'],
      ['late failure', '<output>Processing complete</output><span>Processing failed</span>'],
      ['processing still active', '<output>Processed</output><span>Processing…</span>'],
      ['outside control', '<output for="different">Processing complete</output>'],
      ['bare contradiction', '<output>Processing complete</output>Processing failed'],
      ['named failure', '<output>Processed</output><small>example.txt: Processing failed</small>'],
    ].map(async ([name, html]) => {
      const { editor, source, check } = await controlledSelection(t)
      source.doc.querySelector('li').innerHTML = html
      const result = await check()
      assert.equal(result.upload, 'unknown', name + ' ' + JSON.stringify(result))
      assert.equal((await editor.cmd('finish')).kept, true)
    }),
  )
})

test('a final probe past its deadline cannot confirm an upload or erase the last incomplete diagnosis', async (t) => {
  const { editor } = await controlledSelection(t)
  const probe = editor.pages.execute
  let reads = 0
  let release
  const blocked = new Promise((resolve) => {
    release = resolve
  })
  editor.pages.execute = async (...args) => {
    if (args[1].observeUpload && ++reads > 1) return blocked
    return probe(...args)
  }
  const reply = await editor.cmd('expect', { resume: true, seconds: 1 }, true)
  release({ ok: true, documentId: 'document', verified: 'uploaded' })
  assert.ok(reads > 1)
  assert.equal(reply.upload, 'unknown')
  assert.equal(reply.evidence.reportedReady, 'confirmed')
  assert.equal(reply.evidence.processed, 'unknown')
  assert.equal((await editor.cmd('finish')).kept, true)
})

test('a prior rendered account marker remains bound across a modal, never a hidden new or changed marker', async (t) => {
  for (const [url, owner] of [
    ['https://writer.example.test/editor', '<header data-current-account="writer">Writer</header>'],
    [
      composer,
      '<button data-testid="SideNav_AccountSwitcher_Button"><span><span>@</span><span>writer</span></span></button>',
    ],
  ]) {
    for (const mode of ['same', 'changed', 'replaced', 'duplicate', 'hidden-cold']) {
      const markup =
        mode === 'hidden-cold'
          ? '<div aria-hidden="true">' + owner + '</div>'
          : '<div>' + owner + '</div>'
      const f = await pendingClip(t, url, { consumed: true, owner: markup })
      const marker = f.doc.querySelector(
        '[data-current-account],[data-testid="SideNav_AccountSwitcher_Button"]',
      )
      const wrap = marker.parentElement
      wrap.setAttribute('aria-hidden', 'true')
      f.draft.setAttribute('aria-modal', 'true')
      point(f.doc, f.draft)
      attachPreview(f)
      f.draft.insertAdjacentHTML('beforeend', readyLine)
      if (mode === 'changed') {
        if (marker.hasAttribute('data-current-account')) marker.dataset.currentAccount = 'other'
        else marker.querySelector('span span:last-child').textContent = 'other'
      }
      if (mode === 'replaced') marker.replaceWith(marker.cloneNode(true))
      if (mode === 'duplicate') wrap.append(marker.cloneNode(true))
      const peek = await f.cmd('receipt', { detail: 'attachments' })
      assert.equal(
        peek.attachmentCheck.owner,
        mode === 'same' ? 'same' : mode === 'hidden-cold' ? 'unavailable' : 'changed',
        mode + ' ' + JSON.stringify(peek),
      )
      const result = await f.resume()
      if (mode === 'same') assertHeldAttachment(result)
      else if (mode !== 'hidden-cold') assert.equal(result.upload, 'unknown', JSON.stringify(result))
      assert.deepEqual(f.events, ['input', 'change'])
    }
  }
})

test('a labelled visual preview can own an ARIA-decorative raster, but not hidden, unrelated or mismatching content', async (t) => {
  for (const url of [composer, 'https://writer.example.test/editor']) {
    for (const mode of ['visible', 'hidden', 'avatar', 'pixels']) {
      const f = await pendingImage(t, { name: 'sample.png', url })
      const { img } = namedAttachment(f, namedActions, mode === 'pixels' ? 5 : 42)
      const wrapper = f.doc.createElement('div')
      wrapper.setAttribute('role', 'img')
      wrapper.setAttribute('aria-label', 'Preview of sample.png')
      img.replaceWith(wrapper)
      wrapper.append(img)
      img.setAttribute('aria-hidden', 'true')
      if (mode === 'hidden') img.hidden = true
      if (mode === 'avatar') img.className = 'avatar'
      const result = await f.cmd('expect', { resume: true, seconds: mode === 'visible' ? 3 : 1 })
      assert.equal(result.upload, 'unknown', JSON.stringify(result))
      assert.equal(heldAttachment(result), mode === 'visible', mode + JSON.stringify(result))
      assert.deepEqual(f.events, ['change'])
    }
  }
})

test('a text budget inside a broad media wrapper needs a dedicated toolbar and the same numeric text count', async (t) => {
  for (const mode of ['same', 'changed', 'unlabelled', 'real transfer']) {
    const markup =
      '<div role="toolbar"><div role="progressbar" aria-label="' +
      (mode === 'unlabelled' ? '' : 'Character count') +
      '" aria-valuemax="320" aria-valuenow="8"></div></div>'
    const f = await pendingClip(t, 'https://writer.example.test/compose', {
      consumed: true,
      caption: 'Sea wind',
      limit: 320,
      before: markup,
      shared: true,
    })
    attachPreview(f)
    f.draft.insertAdjacentHTML('beforeend', readyLine)
    if (mode === 'changed')
      f.draft.querySelector('[role=progressbar]').setAttribute('aria-valuenow', '7')
    if (mode === 'real transfer') f.draft.insertAdjacentHTML('beforeend', '<progress></progress>')
    const result = await f.cmd('expect', { resume: true, seconds: mode === 'same' ? 3 : 1 })
    assert.equal(result.upload, 'unknown', JSON.stringify(result))
    assert.equal(heldAttachment(result), mode === 'same', mode + JSON.stringify(result))
    assert.deepEqual(f.events, ['input', 'change'])
  }
})

test('unlinked playback clocks need an exclusive player group and a semantic playback toolbar', async (t) => {
  for (const mode of ['same', 'wrong clock', 'no control', 'real transfer', 'other player']) {
    const f = await pendingClip(t, 'https://writer.example.test/compose', { consumed: true })
    const group = f.doc.createElement('figure')
    f.draft.append(group)
    attachPreview({ doc: f.doc, draft: group })
    group.insertAdjacentHTML(
      'beforeend',
      readyLine +
        '<div role="toolbar"><button>Play</button><div role="progressbar" aria-valuemax="16.5" aria-valuenow="0" aria-valuetext="0:00 / 0:16"></div></div>',
    )
    if (mode === 'wrong clock')
      group.querySelector('[role=progressbar]').setAttribute('aria-valuetext', '0:00 / 0:15')
    if (mode === 'no control') group.querySelector('[role=toolbar] button').remove()
    if (mode === 'real transfer') group.append(f.doc.createElement('progress'))
    if (mode === 'other player') attachPreview({ doc: f.doc, draft: group }, false)
    const result = await f.cmd('expect', { resume: true, seconds: mode === 'same' ? 3 : 1 })
    assert.equal(result.upload, 'unknown', JSON.stringify(result))
    assert.equal(heldAttachment(result), mode === 'same', mode + JSON.stringify(result))
    assert.deepEqual(f.events, ['input', 'change'])
  }
})

test('a workspace context label is not its media transfer status', async (t) => {
  for (const [markup, blocked] of [
    ['<div>正在处理：你的个人资料</div>', false],
    ['<span>Processing: your workspace</span>', false],
    ['<output>Processing: your workspace</output>', true],
    ['<figure><span>正在处理：你的个人资料</span></figure>', true],
    ['<div>Processing: sample.png</div>', true],
    ['<div>Processing: unknown queue</div>', true],
  ]) {
    const f = await pendingImage(t, { name: 'sample.png', url: 'https://editor.example.test/create' })
    namedAttachment(f, namedActions)
    f.root.insertAdjacentHTML('beforeend', markup)
    const result = await f.cmd('expect', { resume: true, seconds: !blocked ? 3 : 1 })
    assert.equal(result.upload, 'unknown', JSON.stringify(result))
    assert.equal(heldAttachment(result), !blocked, markup + JSON.stringify(result))
    assert.deepEqual(f.events, ['change'])
  }
})

test('a verified local attachment never grants a second write or ends recovery', async (t) => {
  const f = await pendingClip(t, 'https://write.example.test/editor', { consumed: true })
  attachPreview(f)
  f.draft.insertAdjacentHTML('beforeend', readyLine)
  const result = await f.resume()
  assert.equal(result.evidence.attachment, 'confirmed')
  assert.equal(result.evidence.processed, 'unknown')
  assert.equal(result.upload, 'unknown')
  assert.equal(result.ok, false)
  assert.ok(f.saved().pendingUpload)
  await f.reconnect()
  assert.equal((await f.cmd('status')).upload, 'unknown')
  assert.equal((await f.send('later')).code, 'unknown')
  assert.equal((await f.cmd('finish')).kept, true)
  assert.deepEqual(f.events, ['input', 'change'])
})

test('a replaced text control can be read once inside its original labelled draft, never reused for writes', async (t) => {
  for (const mode of [
    'remount',
    'passive',
    'duplicate',
    'draft',
    'account',
    'round-trip',
    'label',
    'active',
    'unbound',
    'foreign',
  ]) {
    const f = await harness(
      t,
      '<header data-active-account="owner">owner</header><main data-draft-id="draft-A"><label for="memo">Caption</label><textarea id="memo">old value</textarea></main>',
    )
    const read = await f.cmd('read', { offset: 0 })
    const ref = read.page.controls.find((c) => c.role === 'textbox').ref
    const old = f.doc.querySelector('textarea'),
      replacement = old.cloneNode(true)
    replacement.value = 'new value'
    old.replaceWith(replacement)
    const main = f.doc.querySelector('main'),
      owner = f.doc.querySelector('header')
    if (mode === 'passive' || mode === 'active') {
      const wrapper = f.doc.createElement('div')
      wrapper.setAttribute('role', 'dialog')
      wrapper.setAttribute('aria-modal', String(mode === 'active'))
      replacement.replaceWith(wrapper)
      wrapper.append(replacement)
    }
    if (mode === 'duplicate')
      main.insertAdjacentHTML('beforeend', '<textarea aria-label="Other"></textarea>')
    if (mode === 'draft') main.dataset.draftId = 'draft-B'
    if (mode === 'account' || mode === 'round-trip') owner.dataset.activeAccount = 'second'
    if (mode === 'round-trip') owner.dataset.activeAccount = 'owner'
    if (mode === 'label')
      main.querySelector('label').replaceWith(main.querySelector('label').cloneNode(true))
    if (mode === 'unbound') replacement.removeAttribute('id')
    if (mode === 'foreign') f.doc.body.append(replacement)
    const got = await f.cmd('receipt', { detail: 'field', ref })
    const ok = mode === 'remount' || mode === 'passive'
    if (ok)
      assert.deepEqual(got.field, { status: 'value', value: 'new value' }, mode + JSON.stringify(got))
    else {
      assert.equal(got.code, 'stale', mode + JSON.stringify(got))
      assert.equal(got.field, undefined)
    }
    if (ok) replacement.replaceWith(old)
    const action = await f.cmd('fill', { ref, value: 'forbidden', action: 'write' })
    assert.equal(action.ok, false, mode + JSON.stringify(action))
    assert.equal(old.value, 'old value')
    assert.equal(replacement.value, 'new value')
  }
})

test('linked draft checkbox IDs remain opaque UI handles, separate from media and submission keys', async (t) => {
  const original = 'pick-9007199254740992',
    adjacent = 'pick-9007199254740993'
  const f = await harness(
    t,
    '<header data-active-account="owner">owner</header><main role="dialog"><ul><li><input type="checkbox" id="' +
      original +
      '"><label for="' +
      original +
      '">Choose draft</label><button id="open" aria-controls="sheet" aria-current="true">Edit</button></li></ul><section id="sheet" aria-labelledby="open" data-draft-id="paper"><input type="file" aria-label="Clip"><textarea aria-label="Caption"></textarea></section></main>',
  )
  const picker = f.doc.querySelector('[type=file]')
  let selections = 0
  picker.onchange = () => {
    selections++
    picker.files = []
  }
  const ref = (await f.cmd('read', { offset: 0 })).page.controls.find((c) => c.role === 'file').ref
  const first = await f.cmd('upload', {
    action: 'choose',
    ref,
    chunk: {
      sequence: 0,
      last: true,
      file: { name: 'sample.mp4', modified: 1234, size: 2 },
      data: 'AQI=',
    },
  })
  assert.equal(first.upload, 'unknown', JSON.stringify(first))
  async function check(state) {
    const r = await f.cmd('receipt', { detail: 'attachments' })
    assert.equal(r.attachmentCheck?.draftControl, state, JSON.stringify(r))
    assert.equal(r.upload, 'unknown')
    assert.doesNotMatch(JSON.stringify([r, f.saved()]), /pick-900719925474099/)
    assert.equal(selections, 1)
  }
  await check('continuous')
  const label = f.doc.querySelector('label')
  label.textContent = 'Title changed'
  await check('continuous')
  f.doc.querySelector('[type=checkbox]').id = adjacent
  label.htmlFor = adjacent
  await check('changed')
  f.doc
    .querySelector('li')
    .insertAdjacentHTML('afterend', '<li><span id="' + adjacent + '">Different item</span></li>')
  await check('ambiguous')
})

test('text counts are passive observations even with an unchanged explicit character unit', async (t) => {
  const f = await pendingClip(t, 'https://write.example.test/compose', {
    owner: '<header data-active-account="owner">owner</header>',
    consumed: true,
    caption: 'small',
    limit: 19,
    before:
      '<div role="group"><div role="progressbar" aria-label="5 of 19 characters" aria-valuenow="5" aria-valuemax="19"></div></div>',
  })
  attachPreview(f)
  f.draft.insertAdjacentHTML('beforeend', readyLine)
  const inspect = async () => await f.cmd('receipt', { detail: 'attachments' })
  const peek = await inspect()
  assert.deepEqual(
    peek.attachmentCheck?.indicators,
    [{ owner: 'text', basis: 'unit', scope: 'group', confidence: 'supported', history: 'prior' }],
    JSON.stringify(peek),
  )
  assert.equal(peek.upload, 'unknown')
  const meter = f.draft.querySelector('[role=progressbar]')
  meter.setAttribute('aria-valuenow', '2')
  assert.equal((await inspect()).attachmentCheck.indicators[0].confidence, 'conflict')
  meter.setAttribute('aria-label', 'Uploading file')
  assert.equal((await inspect()).attachmentCheck.indicators[0].owner, 'transfer')
  f.doc.querySelector('header').dataset.activeAccount = 'other'
  assert.equal((await inspect()).attachmentCheck?.indicators, undefined)
  assert.equal((await f.cmd('status')).upload, 'unknown')
  assert.deepEqual(f.events, ['input', 'change'])
})

test('the local-only hold survives save failure, a late rejection and an interrupted round', async (t) => {
  await allVideoChecks(
    ['storage', 'rejection', 'round', 'reload'].map(async (mode) => {
      const f = await pendingImage(t, { url: 'https://edit.example.test/image' })
      f.attach()
      const save = f.hooks.save
      let failed = false
      if (mode === 'storage') {
        f.hooks.save = async (task) => {
          if (task?.pendingUpload?.localAttachment && !failed) {
            failed = true
            throw Error('Reservation storage interrupted')
          }
          return save(task)
        }
      }
      const result = await f.resume()
      if (mode === 'storage') {
        assert.equal(failed, true, JSON.stringify(result))
        assert.equal(result.ok, false)
        assert.ok(f.saved().pendingUpload)
        assert.equal((await f.cmd('finish')).ok, false)
        await f.reconnect()
      } else {
        assertHeldAttachment(result)
        assert.equal(f.saved().pendingUpload.localAttachment, true)
        assert.equal(f.saved().pendingUpload.independentRequired, true)
        if (mode === 'round') await f.reconnect()
        if (mode === 'reload') f.replaceDocument()
        if (mode === 'rejection') {
          f.notice.textContent = 'Upload failed'
          const failure = await f.resume()
          assert.equal(failure.upload, 'unknown', JSON.stringify(failure))
          assert.equal(f.saved().pendingUpload.localVeto, 'rejected')
          assert.equal(failure.evidence.independent, 'unknown')
        }
        f.notice.textContent = 'Image upload complete'
        const late = await f.resume()
        assert.equal(late.upload, 'unknown', mode + JSON.stringify(late))
      }
      assert.equal((await f.cmd('status')).upload, 'unknown', mode)
      assert.equal((await f.send('again')).code, 'unknown', mode)
      assert.equal((await f.cmd('finish')).kept, true, mode)
      assert.deepEqual(f.events, ['change'])
    }),
  )
})

test('a preview reservation is released by stable joined evidence and never by a discarded negative sample', async (t) => {
  await Promise.all(
    ['stable', 'source failure', 'source duplicate', 'owner change'].map(async (mode) => {
      const { editor, source, check } = await controlledSelection(t, 'media')
      const local = await editor.cmd('expect', { resume: true, seconds: 2 }, true)
      assertHeldAttachment(local)
      assert.ok(editor.saved().pendingUpload.resourceDigest, JSON.stringify(local))
      const list = source.doc.querySelector('li')
      const render = source.pages.execute
      let reads = 0
      source.pages.execute = async (...args) => {
        reads++
        // The third read seals the second pair, after the editor has been
        // checked again. The following pair would otherwise look consistent.
        if (reads === 3) {
          if (mode === 'source failure') list.querySelector('output').textContent = 'Processing failed'
          if (mode === 'source duplicate') list.after(list.cloneNode(true))
        }
        const row = await render(...args)
        if (reads === 3) {
          list.querySelector('output').textContent = 'Processing complete'
          list.nextElementSibling?.remove()
        }
        if (mode === 'owner change' && reads === 1)
          editor.doc.querySelector('header').dataset.currentAccount = 'another'
        return row
      }
      const result = await check()
      if (mode === 'stable') {
        assert.equal(result.outcome, 'uploaded', JSON.stringify(result))
        assert.equal(result.evidence.independent, 'confirmed')
        assert.equal(result.evidence.processed, 'confirmed')
        assert.equal(editor.saved().pendingUpload, undefined)
        assert.equal((await editor.cmd('finish')).kept, false)
      } else {
        assert.equal(result.upload, 'unknown', mode + JSON.stringify(result))
        const hold = editor.saved().pendingUpload
        if (mode === 'owner change') {
          assert.equal(hold.localVeto, 'conflict')
          editor.doc.querySelector('header').dataset.currentAccount = 'writer'
        } else {
          assert.ok(reads >= 3)
          assert.equal(mode === 'source failure' ? hold.resourceRejected : hold.resourceConflict, true)
        }
        assert.equal((await check()).upload, 'unknown')
        assert.equal((await editor.cmd('finish')).kept, true)
      }
    }),
  )
})
