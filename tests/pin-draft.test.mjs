import assert from 'node:assert/strict'
import test from 'node:test'
import { draft, html, image, assetId } from './pin-draft.mjs'

test('a saved single Pin image can be outside the button and still have a canonical asset and intrinsic size', (t) => {
  for (const marker of ['story-pin-media', 'pin-draft-media', '']) {
    const f = draft(t)
    f.picker.remove()
    f.root.insertAdjacentHTML(
      'beforeend',
      `<div data-test-id="${marker}"><picture></picture></div><button aria-label="编辑图片"></button>`,
    )
    const img = f.preview(image.replace('originals', '736x'))
    f.root.querySelector('picture').append(img)
    f.output.textContent = 'Draft saved'
    const unrelated = f.preview(image.replace('6789.png', '6788.png'))
    unrelated.parentElement.setAttribute('data-test-id', 'user-avatar')
    assert.deepEqual(f.pin().asset, { status: 'preview', id: assetId, width: 1200, height: 1600 })
    assert.doesNotMatch(JSON.stringify(f.pin()), /pinimg|sig=|private/)
  }
})

test('Pin follows the actual srcset selection inside one unmarked editor and ignores outside pictures', (t) => {
  const f = draft(t, html.replace(/<main[^>]*>/, '<main>'))
  f.picker.remove()
  const img = f.preview('https://example.test/placeholder')
  Object.defineProperty(img, 'currentSrc', { value: image.replace('originals', '736x') })
  f.root.append(img)
  const other = f.preview(image.replace('6789.png', '6788.png'))
  f.doc.body.append(other)
  assert.deepEqual(f.pin().asset, { status: 'preview', id: assetId, width: 1200, height: 1600 })
  f.root.querySelector('[name=description]').remove()
  assert.equal(f.pin().asset.status, 'unknown')
})

test('Pin waits for a saved media region and rejects conflicting receipts or progress', (t) => {
  const f = draft(t)
  f.root.insertAdjacentHTML('beforeend', '<div data-test-id="story-pin-media"></div>')
  f.output.textContent = 'Draft saved'
  assert.equal(f.run('pin').assetLoading, true)
  f.preview()
  f.output.textContent = 'Upload complete'
  f.root.insertAdjacentHTML('beforeend', '<div role="alert">Upload failed</div>')
  assert.deepEqual(f.pin().asset, { status: 'unknown' })
  f.root.lastChild.replaceWith(f.doc.createElement('progress'))
  assert.deepEqual(f.pin().asset, { status: 'unknown' })
})

test('a plain CDN image in an unrelated area or a second media candidate cannot become a Pin receipt', (t) => {
  for (const marker of ['recommendations', 'board-cover', 'user-avatar', 'comment-list', 'pinrep']) {
    const f = draft(t)
    const img = f.preview()
    img.parentElement.setAttribute('data-test-id', marker)
    assert.equal(f.pin().asset.status, 'unknown', marker)
  }
  const f = draft(t)
  f.preview()
  const other = f.preview(image.replace('6789.png', '6788.png'))
  f.root.append(other)
  assert.equal(f.pin().asset.status, 'unknown')
})

test('a restored Pin draft reports one loaded image and every editable field without leaking a URL', (t) => {
  const f = draft(t)
  f.preview()
  f.preview(image, f.root.appendChild(f.doc.createElement('aside')))
  f.output.textContent = '上传完成'
  const pin = f.pin()
  assert.deepEqual(pin.asset, { status: 'uploaded', id: assetId, width: 1200, height: 1600 })
  assert.equal(pin.view, 'create')
  assert.equal(pin.title.value, 'Paper boat')
  assert.equal(pin.description.value, 'Fold one\n\nFold two')
  assert.equal(pin.altText.value, 'Blue boat')
  assert.equal(pin.destination.status, 'present')
  assert.equal(pin.board.value, 'Art')
  assert.equal(pin.aiDisclosure.value, true)
  assert.equal(pin.syntheticPerformer.disabled, true)
  assert.doesNotMatch(JSON.stringify(pin), /private|https:|sig=/)
  assert.doesNotMatch(JSON.stringify(f.refs('b')), /private|Paper boat|Fold one|Blue boat|abcdef/)
})

test('a picker, a button, a local preview and a draft notice cannot confirm a server upload', (t) => {
  const f = draft(t)
  f.root.insertAdjacentHTML('beforeend', '<button>Uploaded image</button>')
  f.output.textContent = 'Draft saved'
  assert.equal(f.pin().asset.status, 'unknown')
  const img = f.preview('blob:https://www.pinterest.com/private')
  f.output.textContent = 'Upload complete'
  assert.deepEqual(f.pin().asset, { status: 'preview', width: 1200, height: 1600 })
  img.src = image.replace('i.pinimg.com', 'i.pinimg.com.example.org')
  assert.equal(f.pin().asset.id, undefined)
  img.src = image
  f.output.textContent = 'Draft saved'
  assert.equal(f.pin().asset.status, 'preview')
  f.preview()
  assert.equal(f.pin().asset.status, 'unknown')
})

test('a consumed image can recover exactly once from delayed evidence and cannot be selected again', async (t) => {
  const f = draft(t)
  let changes = 0
  f.picker.onchange = () => {
    changes++
    f.picker.files = []
  }
  assert.equal((await f.select()).code, 'unknown')
  f.preview()
  assert.equal((await f.resume()).verified, undefined)
  f.output.textContent = 'Upload complete'
  assert.equal((await f.resume()).verified, 'uploaded')
  assert.equal((await f.select('b')).code, 'duplicate_file')
  assert.equal(changes, 1)
})

test('an already selected file and an occupied anonymous draft both prevent a second upload', async (t) => {
  const f = draft(t)
  let changes = 0
  f.picker.onchange = () => changes++
  assert.equal((await f.select()).ok, true)
  assert.equal((await f.select('other')).code, 'duplicate_file')
  f.picker.files = []
  assert.equal((await f.select('delayed')).code, 'duplicate_file')
  assert.equal(changes, 1)
  const restored = draft(t)
  restored.root.removeAttribute('data-draft-id')
  restored.preview()
  assert.equal((await restored.preflight()).code, 'duplicate_file')
})

test('an ambiguous or still loading single-image draft cannot accept a second selection', async (t) => {
  for (const kind of ['two', 'progress', 'restoring', 'conflict']) {
    const f = draft(t)
    if (kind === 'two') {
      f.preview()
      f.preview()
    }
    if (kind === 'progress') f.root.insertAdjacentHTML('beforeend', '<progress></progress>')
    if (kind === 'restoring')
      f.root.insertAdjacentHTML('beforeend', '<div data-test-id="media-preview"></div>')
    if (kind === 'conflict') {
      f.output.textContent = 'Upload failed'
      f.root.insertAdjacentHTML('beforeend', '<div role="alert">Upload complete</div>')
    }
    assert.equal((await f.preflight()).code, 'stale', kind)
    assert.equal(f.picker.files.length, 0)
  }
})

test('Pin --expect requires a new image as well as the requested notice for a single image picker', async (t) => {
  const expected = { uploaded: 'Upload complete' }
  const f = draft(t)
  const check = () => f.run(undefined, { mode: 'check', uploadCount: 1, expected })
  assert.ok((await f.preflight(expected)).ok)
  assert.ok((await f.select('a', expected)).ok)
  f.output.textContent = expected.uploaded
  assert.equal(check().verified, undefined)
  const img = f.preview('blob:https://www.pinterest.com/private')
  assert.equal(check().verified, undefined)
  img.src = image
  f.output.textContent = '上传完成'
  assert.equal(check().verified, undefined)
  f.output.textContent = expected.uploaded
  assert.equal(check().verified, 'uploaded')
  const legacy = draft(t, html.replace('accept="image/*"', ''))
  assert.ok((await legacy.select('a', { uploaded: 'Image ready' })).ok)
  legacy.output.textContent = 'Image ready'
  assert.equal(legacy.run(undefined, { mode: 'check', uploadCount: 1 }).verified, 'uploaded')
})

test('Pin replacement or recovery from a previous error requires a fresh image identifier', async (t) => {
  const f = draft(t)
  f.picker.setAttribute('aria-label', 'Replace image')
  const old = f.preview()
  f.picker.onchange = () => (f.picker.files = [])
  assert.equal((await f.select()).code, 'unknown')
  f.output.textContent = 'Upload complete'
  assert.equal((await f.resume()).verified, undefined)
  old.src = image.replace('6789.png', '6780.png')
  assert.equal((await f.resume()).verified, 'uploaded')
  const failed = draft(t)
  failed.output.textContent = '图片上传失败'
  failed.picker.onchange = () => (failed.picker.files = [])
  assert.equal((await failed.select()).code, 'unknown')
  failed.preview()
  failed.output.textContent = 'Upload complete'
  assert.equal((await failed.resume()).verified, 'uploaded')
})

test('an anonymous editor reused in place cannot transfer upload evidence to another draft', async (t) => {
  const f = draft(t, html.replace('data-draft-id="private-draft"', 'id="draft-one"'))
  f.picker.onchange = () => (f.picker.files = [])
  assert.equal((await f.select()).code, 'unknown')
  f.root.id = 'draft-two'
  f.preview()
  f.output.textContent = 'Upload complete'
  assert.equal((await f.resume()).verified, undefined)
  f.picker.setAttribute('aria-invalid', 'true')
  assert.equal((await f.resume()).code, undefined)
})

test('a failed Pin upload is distinct from a stale failure, including after the picker is cleared', async (t) => {
  const f = draft(t)
  f.picker.onchange = () => (f.picker.files = [])
  assert.equal((await f.select()).code, 'unknown')
  f.output.textContent = '图片上传失败'
  assert.equal((await f.resume()).code, 'upload_failed')
  assert.equal(f.pin().asset.status, 'failed')
  f.output.textContent = ''
  assert.equal((await f.select('retry')).code, 'unknown')
  const old = draft(t)
  old.output.textContent = '图片上传失败'
  await old.select()
  assert.equal((await old.resume()).code, undefined)
})

test('a draft can consume the whole picker but another picker or form cannot settle that upload', async (t) => {
  const f = draft(t)
  f.picker.onchange = () => f.picker.remove()
  assert.equal((await f.select()).code, 'unknown')
  f.preview()
  f.output.textContent = 'Upload complete'
  f.root.append(f.picker.cloneNode())
  assert.equal((await f.resume()).verified, undefined)
  f.root.lastChild.remove()
  const form = f.doc.createElement('form')
  f.root.append(form)
  form.append(f.output)
  assert.equal((await f.resume()).verified, undefined)
  f.root.append(f.output)
  assert.equal((await f.resume()).verified, 'uploaded')
})

test('only an empty identified single image picker gets a reload binding, rechecked before dispatch', async (t) => {
  for (const attr of ['multiple', 'accept="video/*"', 'accept="image/*,video/*"', '']) {
    const f = draft(t, html.replace('accept="image/*"', attr))
    assert.equal((await f.preflight()).pinDraft, undefined)
  }
  const unbound = draft(t)
  unbound.root.removeAttribute('data-draft-id')
  assert.equal((await unbound.preflight()).pinDraft, undefined)
  const f = draft(t)
  const key = (await f.preflight()).pinDraft
  assert.ok(key)
  f.preview()
  assert.equal((await f.select()).code, 'stale')
  assert.equal(f.picker.files.length, 0)
  f.picker.setAttribute('aria-label', 'Replace image')
  const replace = await f.preflight()
  assert.equal(replace.ok, true)
  assert.equal(replace.pinDraft, undefined)
})

test('refresh binds a fresh upload to one original Pin draft and rejects old or mismatched evidence', async (t) => {
  const first = draft(t)
  const { pinDraft } = await first.preflight()
  assert.match(pinDraft, /^[0-9a-f]{64}$/)
  assert.equal((await first.select()).ok, true)
  first.picker.dispatchEvent(new first.doc.defaultView.Event('change'))
  first.preview()
  first.output.textContent = 'Upload complete'
  assert.equal((await first.resume(pinDraft)).verified, undefined)
  const restored = draft(t)
  restored.preview()
  restored.output.textContent = 'Upload complete'
  for (const id of ['other', '']) {
    restored.root.dataset.draftId = id
    assert.equal((await restored.resume(pinDraft)).verified, undefined)
  }
  restored.root.dataset.draftId = 'private-draft'
  const result = await restored.resume(pinDraft)
  assert.equal(result.verified, 'uploaded')
  assert.equal(result.pinDraft, pinDraft)
  assert.equal((await restored.preflight()).code, 'duplicate_file')
  const stale = draft(t)
  stale.output.textContent = 'Upload complete'
  assert.equal((await stale.preflight({ uploaded: 'Upload complete' })).code, 'stale')
  assert.equal((await stale.preflight()).pinDraft, undefined)
  const failed = draft(t)
  failed.output.textContent = 'Upload failed'
  assert.equal((await failed.resume(pinDraft)).code, 'upload_failed')
})
