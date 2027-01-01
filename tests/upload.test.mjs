import assert from 'node:assert/strict'
import test from 'node:test'
import { Script } from 'node:vm'
import { JSDOM } from 'jsdom'
import { execute } from '../dist/extension/page.js'
import { executeUpload, isUploadChunk } from '../dist/extension/upload.js'

const origin = 'https://studio.test'
const file = (name, size) => ({ name, size, modified: 1700000000123 })

function fixture(t, html = '<input type="file" hidden aria-label="Clip">') {
  const dom = new JSDOM('<!doctype html><body>' + html, {
    url: origin + '/studio',
    runScripts: 'outside-only',
  })
  const { window: w } = dom
  t.after(() => w.close())
  const d = w.document
  const target = d.querySelector('input[type="file"]')
  // jsdom supplies File and Blob but lacks DataTransfer and only accepts
  // internal FileLists in the platform setter. Shim those two surfaces.
  w.DataTransfer = class {
    files = []
    items = {
      add: (item) => {
        assert.ok(item instanceof w.File)
        this.files.push(item)
      },
    }
  }
  for (const picker of d.querySelectorAll('input[type="file"]')) {
    Object.defineProperty(picker, 'files', { writable: true, value: picker.files })
  }

  const events = []
  for (const name of ['input', 'change']) {
    d.body.addEventListener(name, (e) => {
      events.push([e.type, e.target === target, e.target.files.length])
    })
  }
  let allowed = true
  w.chrome = {
    runtime: {
      sendMessage: async (request) => {
        assert.equal(JSON.stringify(request), '{"op":"task-access"}')
        return allowed
      },
    },
  }
  const inject = (fn) => new Script('(' + fn.toString() + ')').runInContext(dom.getInternalVMContext())
  const read = inject(execute)
  const upload = inject(executeUpload)
  const inspect = (view) => read({ mode: 'read', view, origin, viewport: true }).page
  const page = inspect('view1')
  const ref = page.controls.find((c) => c.role === 'file').ref
  const send = (chunk, overrides = {}) => {
    assert.ok(isUploadChunk(chunk))
    const input = {
      mode: 'upload',
      origin,
      view: page.view,
      ref,
      upload: chunk,
      checkOwnership: true,
      ...overrides,
    }
    return upload(JSON.parse(JSON.stringify(input)))
  }
  return {
    w,
    d,
    page,
    target,
    events,
    send,
    inspect,
    takeOver: () => {
      allowed = false
    },
  }
}

test('upload envelopes start with file metadata and carry no local path', () => {
  const start = { sequence: 0, data: '', last: true, file: file('投稿.mp4', 0) }
  assert.ok(isUploadChunk(start))
  assert.ok(isUploadChunk({ sequence: 1, data: '', last: true }))
  for (const invalid of [
    null,
    {},
    { ...start, sequence: -1 },
    { ...start, sequence: 1.5 },
    { ...start, last: 'yes' },
    { ...start, data: [] },
    { ...start, file: undefined },
    { ...start, file: file('../local/private.mp4', 0) },
    { ...start, file: file('', 0) },
    { ...start, file: file('clip.mp4', -1) },
    { ...start, file: { ...start.file, modified: 1.5 } },
  ])
    assert.equal(isUploadChunk(invalid), false)
})

test('a hidden picker receives binary chunks once with the original name and modification time', async (t) => {
  const f = fixture(t)
  const bytes = Buffer.from(Array.from({ length: 65539 }, (_, i) => i % 256))
  const info = file('演示.MP4', bytes.length)
  const chunks = [bytes.subarray(0, 16384), bytes.subarray(16384, 65536), bytes.subarray(65536)]
  for (const [sequence, part] of chunks.entries()) {
    const last = sequence === chunks.length - 1
    const result = await f.send({
      sequence,
      data: part.toString('base64'),
      last,
      ...(sequence === 0 ? { file: info } : {}),
    })
    assert.equal(JSON.stringify(result), '{"ok":true}')
    if (!last) {
      assert.equal(f.target.files.length, 0)
      assert.deepEqual(f.events, [])
    }
  }
  assert.deepEqual(f.events, [
    ['input', true, 1],
    ['change', true, 1],
  ])
  const [received] = f.target.files
  assert.equal(received.name, info.name)
  assert.equal(received.type, 'video/mp4')
  assert.equal(received.lastModified, info.modified)
  assert.deepEqual(Buffer.from(await received.arrayBuffer()), bytes)
  assert.equal(
    (await f.send({ sequence: 0, data: '', last: true, file: file('again', 0) })).code,
    'stale',
  )
  assert.equal(f.events.length, 2)
  assert.doesNotMatch(JSON.stringify(f.inspect('next')), /演示|MP4/)
})

test('multiple files include empty and unknown formats and dispatch together on the final chunk', async (t) => {
  const f = fixture(t, '<div hidden><input type="file" multiple></div>')
  assert.ok((await f.send({ sequence: 0, data: '', file: file('empty.txt', 0), last: false })).ok)
  assert.ok(
    (
      await f.send({
        sequence: 1,
        data: '/w==',
        file: { ...file('附件.unknown', 2), modified: null },
        last: false,
      })
    ).ok,
  )
  assert.equal(f.target.files.length, 0)
  assert.deepEqual(f.events, [])
  assert.ok((await f.send({ sequence: 2, data: 'AA==', last: true })).ok)
  assert.deepEqual(f.events, [
    ['input', true, 2],
    ['change', true, 2],
  ])
  const [first, second] = f.target.files
  assert.equal(first.name, 'empty.txt')
  assert.equal(first.size, 0)
  assert.equal(first.type, 'text/plain')
  assert.equal(second.name, '附件.unknown')
  assert.equal(second.type, '')
  assert.deepEqual(Buffer.from(await second.arrayBuffer()), Buffer.from([255, 0]))
})

test('a single-file picker never receives a partial multi-file list', async (t) => {
  const f = fixture(t)
  assert.ok((await f.send({ sequence: 0, data: '', file: file('a', 0), last: false })).ok)
  assert.equal((await f.send({ sequence: 1, data: '', file: file('b', 0), last: true })).code, 'blocked')
  assert.equal(f.target.files.length, 0)
  assert.deepEqual(f.events, [])
})

const firstPart = { sequence: 0, file: file('image.png', 2), data: 'AQ==', last: false }
const lastPart = { sequence: 1, data: 'Ag==', last: true }

test('a missing, misordered, malformed or incorrectly sized part cannot dispatch a file', async (t) => {
  const f = fixture(t)
  assert.equal((await f.send(lastPart)).code, 'stale')
  for (const invalid of [
    { ...lastPart, sequence: 3 },
    { ...lastPart, data: '!' },
    { ...lastPart, data: '' },
    { ...lastPart, data: 'AgM=' },
    { ...lastPart, file: file('other', 1) },
  ]) {
    assert.ok((await f.send(firstPart)).ok)
    assert.equal((await f.send(invalid)).code, 'stale')
    assert.equal(f.target.files.length, 0)
    assert.deepEqual(f.events, [])
  }
})

test('changing the target, view, document, deadline or owner invalidates the in-flight upload', async (t) => {
  for (const [name, change, code = 'stale'] of [
    ['another ref', (f) => ({ ref: f.page.controls[1].ref })],
    [
      'replaced',
      (f) => {
        f.target.replaceWith(f.target.cloneNode())
      },
    ],
    [
      'disabled',
      (f) => {
        f.target.disabled = true
      },
    ],
    [
      'type',
      (f) => {
        f.target.type = 'text'
      },
    ],
    [
      'caption',
      (f) => {
        f.target.setAttribute('aria-label', 'Changed')
      },
    ],
    [
      'another view',
      (f) => {
        f.inspect('view2')
      },
    ],
    [
      'navigation',
      (f) => {
        f.w.history.replaceState({}, '', '/elsewhere')
      },
    ],
    ['another origin', () => ({ origin: 'https://elsewhere.test' }), 'scope'],
    ['deadline', () => ({ deadline: 0 })],
    ['takeover', (f) => f.takeOver(), 'scope'],
  ]) {
    await t.test(name, async (t) => {
      const f = fixture(
        t,
        '<input type="file" style="display:none" aria-label="Asset"><input type="file" hidden>',
      )
      assert.ok((await f.send(firstPart)).ok)
      const result = await f.send(lastPart, change(f))
      assert.equal(result.code, code)
      assert.deepEqual(f.events, [])
      assert.equal(f.d.querySelector('input:last-of-type').files.length, 0)
    })
  }
})

test('selection is verified after change, never inferred from event dispatch or an ignored file', async (t) => {
  for (const failure of ['clear', 'replace', 'invalid', 'other draft', 'takeover', 'none']) {
    const f = fixture(t)
    f.target.onchange = () => {
      if (failure === 'clear')
        f.w.setTimeout(() => {
          f.target.files = []
        }, 0)
      if (failure === 'replace') f.target.replaceWith(f.target.cloneNode())
      if (failure === 'invalid') f.target.setAttribute('aria-invalid', 'true')
      if (failure === 'other draft') {
        f.target.setAttribute('data-draft-id', 'other')
        f.target.setAttribute('aria-invalid', 'true')
      }
      if (failure === 'takeover') f.takeOver()
    }
    const result = await f.send({ sequence: 0, data: 'AQ==', last: true, file: file('demo.png', 1) })
    assert.equal(result.ok, failure === 'none', failure)
    if (failure === 'clear') assert.deepEqual(Array.from(result.issues), ['upload_picker_cleared'])
    if (failure === 'replace') assert.deepEqual(Array.from(result.issues), ['upload_picker_removed'])
    if (failure === 'other draft')
      assert.deepEqual(Array.from(result.issues), ['upload_context_changed'])
    if (failure === 'takeover') assert.equal(result.issues, undefined)
    if (failure === 'none') assert.equal(f.target.files.length, 1)
    else
      assert.equal(
        result.code,
        failure === 'takeover' ? 'scope' : failure === 'invalid' ? 'upload_failed' : 'unknown',
      )
    assert.equal(f.events.length, 2)
    assert.doesNotMatch(JSON.stringify(result), /demo|png|AQ==/)
  }
})

test('an input handler cannot replace the source or smuggle a second picker into a receipt', async (t) => {
  for (const swap of ['identical', 'nested', 'other', 'clear']) {
    const f = fixture(t, '<input type="file" hidden><input type="file" hidden>')
    let changes = 0
    f.target.onchange = () => {
      changes++
    }
    f.target.oninput = () => {
      if (swap === 'identical')
        f.target.files = [new f.w.File(['a'], 'same.txt', { lastModified: 1700000000123 })]
      else if (swap === 'clear') f.target.files = []
      else
        (swap === 'other' ? f.d.querySelector('input:last-child') : f.target).dispatchEvent(
          new f.w.Event('change', { bubbles: true }),
        )
    }
    const chunk = { sequence: 0, data: 'YQ==', last: true, file: file('same.txt', 1) }
    const reply = await f.send(chunk)
    assert.equal(reply.code, 'unknown', swap)
    assert.equal(
      reply.issues[0],
      swap === 'clear' ? 'upload_picker_cleared' : 'upload_file_changed',
      swap,
    )
    assert.equal(changes, swap === 'nested' ? 1 : 0)
    assert.equal((await f.send(chunk)).code, 'stale')
    assert.equal(f.w.__tabnipUpload, undefined)
  }
})
