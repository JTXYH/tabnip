import assert from 'node:assert/strict'
import test from 'node:test'
import { draft, html, image, assetId } from './pin-draft.mjs'

const pinLabels = [
  ['为创建 Pin 图上传的图片', '上传图片', '编辑 Pin 图', '更改已保存'],
  ['Image uploaded for Pin creation', 'Upload image', 'Edit Pin', 'Changes saved'],
  ['為建立 Pin 圖上傳的圖片', '上傳圖片', '編輯 Pin 圖', '變更已儲存'],
]
const savedAsset = { status: 'preview', width: 1200, height: 1600, id: assetId }
const identified = (t) => draft(t, html.replace('<main ', '<main data-active-account="original" '))

function designPicture(f, [label, upload, edit, saved], mode = 'image', root = f.root) {
  const img = f.preview(image, root)
  const button = img.parentElement
  button.setAttribute('aria-label', mode === 'edit' ? edit : upload)
  if (mode === 'image') img.alt = label
  if (mode === 'control') button.setAttribute('aria-label', label)
  if (mode === 'container') {
    const container = f.doc.createElement('div')
    container.setAttribute('role', 'img')
    container.setAttribute('aria-label', label)
    button.append(container)
    container.append(img)
  }
  root.insertAdjacentHTML(
    'beforeend',
    '<button aria-label="' + (mode === 'edit' ? upload : edit) + '"></button>',
  )
  f.output.textContent = saved
  return img
}

test('Pin decodes a split creation preview without borrowing a confirmation from a different form', (t) => {
  const f = draft(
    t,
    html
      .replace(/<main[^>]*>/, '<main>')
      .replace('<input name="title"', '<form><input name="title"')
      .replace('</main>', '</form></main>'),
  )
  f.picker.remove()
  const img = f.preview()
  img.parentElement.setAttribute('aria-label', pinLabels[0][0])
  f.output.textContent = '图片上传完成'
  assert.deepEqual(f.pin().asset, savedAsset)
  f.root.insertAdjacentHTML(
    'beforeend',
    '<form><input name="title" value="other"><textarea name="description"></textarea></form>',
  )
  assert.equal(f.pin().asset.status, 'unknown')
})

test('Pin diagnostics distinguish a named button from a decoded preview and an ambiguous selection', (t) => {
  const f = draft(t)
  f.root.insertAdjacentHTML('beforeend', '<button aria-label="为创建 Pin 图上传的图片"></button>')
  f.output.textContent = '更改已保存！'
  const check = () => structuredClone(f.run('pin', { timing: true }))
  assert.deepEqual(check().pin.asset, { status: 'unknown' })
  assert.deepEqual(check().issues, ['pin_preview_unreadable'])
  f.preview()
  f.preview()
  assert.deepEqual(check().issues, ['pin_media_ambiguous'])
})

function pixelPin(t) {
  const f = identified(t)
  const w = f.doc.defaultView
  w.createImageBitmap = async () => ({ width: 1200, height: 1600, close() {} })
  w.OffscreenCanvas = class {
    getContext() {
      return {
        drawImage(img) {
          this.img = img
        },
        getImageData() {
          return { data: new Uint8ClampedArray([this.img.pixel ?? 7]) }
        },
      }
    }
  }
  f.picker.onchange = () => {
    f.picker.files = []
  }
  const preview = () => {
    const img = f.preview('blob:https://www.pinterest.com/example')
    img.parentElement.setAttribute('aria-label', pinLabels[0][0])
    return img
  }
  return { ...f, w, preview }
}

test('Pin compares the actual selection with its decoded preview and waits for a fresh independent receipt', async (t) => {
  const f = pixelPin(t)
  assert.equal((await f.select()).code, 'unknown')
  const img = f.preview()
  f.output.textContent = '更改已保存！'
  const r = await f.run('pin', { timing: true, pinView: 'a', resumeUpload: true, uploadCount: 1 })
  assert.deepEqual(structuredClone(r.pin.asset), { status: 'preview', width: 1200, height: 1600 })
  assert.ok(r.issues.includes('pin_pixels_match'))
  assert.equal((await f.resume()).verified, undefined)
  f.output.textContent = '图片上传完成！'
  img.pixel = 8
  assert.equal((await f.resume()).verified, undefined)
  img.pixel = 7
  assert.equal((await f.resume()).verified, undefined)
  f.output.textContent = ''
  await f.resume()
  f.output.textContent = '图片上传完成！'
  assert.equal((await f.resume()).verified, 'uploaded')
  assert.equal((await f.select('b')).code, 'duplicate_file')
})

test('a newly assigned draft must own the original pixels, unique asset and a fresh completion', async (t) => {
  for (const mode of [
    'same root',
    'empty ID',
    'late ID',
    'replaced editor',
    'mixed picker',
    'mixed exact type',
    'mixed no asset',
    'mixed loose receipt',
    'mixed wrong type',
    'mixed multiple',
    'mixed no type',
    'mixed video only',
    'mixed unrelated draft',
    'derived',
    'one sample',
    'old draft',
    'old asset',
    'duplicate id',
    'duplicate draft',
    'same size',
    'same file twice',
    'account',
    'moved',
    'live',
    'busy landmark',
    'unrelated receipt',
    'missing completion',
    'failed',
    'missing owner',
    'different asset',
    'changed source',
    'missing identity',
  ]) {
    const f = pixelPin(t)
    let changes = 0
    let root = f.root
    if (mode === 'empty ID') root.dataset.draftId = ''
    else root.removeAttribute('data-draft-id')
    root.setAttribute('role', 'form')
    if (mode.startsWith('mixed')) f.picker.accept = 'image/*,video/*'
    if (mode === 'mixed exact type') f.picker.accept = 'video/*, image/png'
    if (mode === 'mixed wrong type') f.picker.accept = 'image/jpeg,video/*'
    if (mode === 'mixed multiple') f.picker.multiple = true
    if (mode === 'mixed no type') f.picker.removeAttribute('accept')
    if (mode === 'mixed video only') f.picker.accept = 'video/*'
    if (mode === 'missing owner') root.removeAttribute('data-active-account')
    if (mode === 'old draft' || mode === 'old asset') {
      const history = f.doc.createElement('aside')
      history.innerHTML =
        '<span data-draft-id="' +
        (mode === 'old draft' ? 'new' : 'other') +
        '" data-asset-id="' +
        (mode === 'old asset' ? 'selected' : 'older') +
        '">Saved</span>'
      f.doc.body.append(history)
    }
    f.picker.onchange = () => {
      changes++
      f.picker.files = []
      f.picker.remove()
      if (mode === 'replaced editor') {
        const next = root.cloneNode(true)
        root.replaceWith(next)
        root = next
      }
      if (mode !== 'late ID') root.dataset.draftId = 'new'
      f.w.history.replaceState({}, '', '/pin-creation-tool/?draft=new')
    }
    assert.equal((await f.select()).code, 'unknown', mode)
    f.doc.querySelector('aside')?.remove()
    if (mode === 'late ID') {
      assert.equal((await f.resume()).verified, undefined)
      root.dataset.draftId = 'new'
    }
    const img = f.preview()
    const area = f.doc.createElement('figure')
    if (mode !== 'missing identity' && mode !== 'mixed no asset') area.dataset.assetId = 'selected'
    const control = img.parentElement
    area.append(control)
    root.append(area)
    const out = root.querySelector('output')
    area.append(out)
    out.textContent = 'Changes saved'
    if (mode === 'same size') img.pixel = 55
    if (mode === 'duplicate id')
      root.insertAdjacentHTML('beforeend', '<span data-asset-id="selected">Other</span>')
    if (mode === 'duplicate draft')
      f.doc.body.insertAdjacentHTML('beforeend', '<aside data-draft-id="new">Other</aside>')
    if (mode === 'same file twice') {
      const second = f.preview()
      area.append(second.parentElement)
    }
    assert.equal((await f.resume()).verified, undefined, mode)
    if (mode !== 'one sample') assert.equal((await f.resume()).verified, undefined, mode)
    if (['derived', 'one sample', 'missing identity', 'different asset'].includes(mode)) img.pixel = 9
    if (mode === 'different asset') area.dataset.assetId = 'different'
    if (mode === 'account') root.dataset.activeAccount = 'other'
    if (mode === 'moved' || mode === 'mixed unrelated draft') root.dataset.draftId = 'different'
    if (mode === 'mixed loose receipt') root.append(out)
    if (mode === 'live') area.insertAdjacentHTML('beforeend', '<progress value="1" max="2"></progress>')
    if (mode === 'busy landmark')
      area.insertAdjacentHTML('beforeend', '<div role="complementary"><p>Uploading 48%</p></div>')
    if (mode === 'failed')
      area.insertAdjacentHTML('beforeend', '<p role="alert">Image upload failed</p>')
    if (mode === 'unrelated receipt') {
      const other = f.doc.createElement('figure')
      other.append(out)
      root.append(other)
    }
    if (mode !== 'missing completion') out.textContent = 'Image upload complete'
    const reading = f.resume()
    if (mode === 'changed source') img.src = 'blob:https://www.pinterest.com/other'
    const first = await reading
    const expected = [
      'same root',
      'empty ID',
      'late ID',
      'replaced editor',
      'mixed picker',
      'mixed exact type',
      'derived',
    ].includes(mode)
      ? 'uploaded'
      : undefined
    assert.equal(first.verified, expected, mode + ' ' + JSON.stringify(first))
    if (expected) {
      assert.equal(first.rebound, true)
      assert.equal((await f.resume()).verified, expected)
    }
    assert.equal(changes, 1, mode)
  }
})

test('Pin pixel recovery stops on a changed editor, image, ownership or unreadable pixels', async (t) => {
  for (const mode of [
    'account',
    'draft',
    'late-url',
    'new-picker',
    'blocked',
    'different',
    'busy',
    'ambiguous',
    'stale-completion',
    'source-swap',
    'reselected',
    'multiple',
    'prior-file',
  ]) {
    const f = pixelPin(t)
    if (mode === 'multiple') f.picker.multiple = true
    if (mode === 'prior-file') f.picker.files = [new f.w.File(['prior'], 'prior.png')]
    if (mode === 'stale-completion') {
      f.output.textContent = 'Upload complete'
      assert.equal((await f.select()).code, 'stale')
      continue
    }
    assert.equal((await f.select()).code, 'unknown')
    const img = f.preview()
    f.output.textContent = 'Upload complete'
    if (mode === 'account') f.root.dataset.activeAccount = 'other'
    if (mode === 'draft') f.root.dataset.draftId = 'other'
    if (mode === 'late-url') f.w.history.pushState({}, '', '/pin-creation-tool/?draft=another')
    if (mode === 'new-picker') f.picker.replaceWith(f.picker.cloneNode())
    if (mode === 'blocked') f.w.OffscreenCanvas = undefined
    if (mode === 'different') img.pixel = 0
    if (mode === 'busy') img.setAttribute('aria-busy', 'true')
    if (mode === 'ambiguous') f.preview()
    if (mode === 'reselected') f.picker.dispatchEvent(new f.w.Event('change'))
    const check = f.resume()
    if (mode === 'source-swap') img.src = 'blob:https://www.pinterest.com/replacement'
    assert.equal((await check).verified, undefined, mode)
  }
})

test('Pin creation reads the decoded upload inside localized controls without upgrading a save to an upload', (t) => {
  for (const labels of pinLabels) {
    for (const mode of ['image', 'control', 'container', 'picker', 'edit']) {
      const f = draft(t)
      f.picker.remove()
      const img = designPicture(f, labels, mode)
      const other = f.preview(image.replace('6789.png', '6788.png'))
      other.parentElement.setAttribute('data-test-id', 'related-recommendations')
      assert.deepEqual(f.pin().asset, savedAsset, labels[0] + '/' + mode)
      assert.doesNotMatch(JSON.stringify(f.pin()), /pinimg|sig=|private-draft/)
      img.src = 'blob:https://www.pinterest.com/some-id'
      f.output.textContent = 'Image upload complete'
      assert.deepEqual(f.pin().asset, { status: 'preview', width: 1200, height: 1600 })
    }
  }
})

test('a Pin design dialog reports its own image without reading form values or success from behind it', (t) => {
  for (const labels of pinLabels) {
    const f = draft(t)
    f.doc.body.insertAdjacentHTML(
      'beforeend',
      '<div role="dialog" aria-label="' +
        labels[2] +
        '"><button>图层 1</button><button>图层 2</button><button>图层 3</button><output></output></div>',
    )
    const dialog = f.doc.querySelector('[role=dialog]')
    const img = designPicture(f, labels, 'container', dialog)
    dialog.querySelector('output').textContent = labels[3]
    f.output.textContent = 'Upload complete'
    f.preview(image.replace('6789.png', '6788.png'))
    const pin = f.pin()
    assert.deepEqual(pin?.asset, savedAsset)
    assert.equal(pin.title.status, 'unavailable')
    assert.equal(pin.description.status, 'unavailable')
    assert.doesNotMatch(JSON.stringify(pin), /private|pinimg|Paper boat|Fold one/)
    const other = f.preview(image.replace('6789.png', '6788.png'), dialog)
    other.alt = labels[0]
    assert.equal(f.pin().asset.status, 'unknown')
    other.remove()
    img.closest('[role=img]').setAttribute('aria-busy', 'true')
    assert.equal(f.pin().asset.status, 'unknown')
  }
})

test('layer buttons and thumbnails cannot replace the original Pin design image', (t) => {
  const f = draft(t)
  for (const layer of ['图层 1', 'Layer 2', '圖層 3']) {
    const img = f.preview(image.replace('6789.png', '6787.png'))
    img.alt = pinLabels[0][0]
    img.parentElement.setAttribute('aria-label', layer)
  }
  f.output.textContent = 'Upload complete'
  assert.equal(f.pin().asset.status, 'unknown')
  designPicture(f, pinLabels[0])
  assert.deepEqual(f.pin().asset, savedAsset)
})

test('an unmarked CDN picture and a generic upload message do not settle a selection', async (t) => {
  const f = draft(t)
  f.picker.onchange = () => (f.picker.files = [])
  assert.equal((await f.select()).code, 'unknown')
  const img = f.preview()
  f.root.append(img)
  f.output.textContent = 'Upload complete'
  assert.deepEqual(f.pin().asset, savedAsset)
  assert.equal((await f.resume()).verified, undefined)
})

test('a pending Pin preview cannot be exchanged for another canonical object before completion', async (t) => {
  for (const observe of ['pin', 'resume']) {
    const f = draft(t)
    f.picker.onchange = () => (f.picker.files = [])
    assert.equal((await f.select()).code, 'unknown')
    const img = designPicture(f, pinLabels[0])
    if (observe === 'pin') assert.deepEqual(f.pin().asset, savedAsset)
    else assert.equal((await f.resume()).verified, undefined)
    img.src = image.replace('6789.png', '6780.png')
    f.output.textContent = 'Upload complete'
    assert.equal((await f.resume()).verified, undefined)
    assert.notEqual(f.pin().asset.status, 'uploaded')
    img.src = image.replace('originals', '736x')
    assert.equal((await f.resume()).verified, 'uploaded')
  }
})

test('a late saved image also prevents a selection without a cross-document account binding', async (t) => {
  const f = draft(t)
  assert.equal((await f.preflight()).pinDraft, undefined)
  designPicture(f, pinLabels[0])
  assert.equal((await f.select()).code, 'stale')
  assert.equal(f.picker.files.length, 0)
})

test('a replaced File cannot bind the visible Pin object to a different selection', async (t) => {
  const f = identified(t)
  assert.ok((await f.preflight()).pinDraft)
  assert.ok((await f.select()).ok)
  const original = f.picker.files
  f.picker.files = [new f.doc.defaultView.File(['xx'], 'private.png', { lastModified: 12 })]
  const img = designPicture(f, pinLabels[0])
  f.output.textContent = 'Upload complete'
  const read = f.run('pin')
  assert.equal(read.pinObject, undefined)
  assert.equal(read.pin.asset.status, 'preview')
  assert.equal((await f.resume()).verified, undefined)
  f.picker.files = original
  img.src = image.replace('6789.png', '6782.png')
  assert.equal((await f.resume()).verified, 'uploaded')
})

test('a labelled design canvas can identify its decoded picture but never a saved layer alone', (t) => {
  const f = draft(t)
  f.doc.body.insertAdjacentHTML(
    'beforeend',
    '<div role="dialog"><span id="caption">为创建 Pin 图上传的图片</span><div role="img" aria-labelledby="caption"></div><output>更改已保存</output></div>',
  )
  const canvas = f.doc.querySelector('[role=img]')
  const img = f.preview(image, canvas)
  canvas.append(img)
  assert.deepEqual(f.pin()?.asset, savedAsset)
  img.remove()
  assert.equal(f.pin()?.asset.status, 'unknown')
})

test('Pin design label is not itself a picture, upload confirmation, or authority to accept unrelated images', (t) => {
  const f = draft(t)
  f.root.insertAdjacentHTML(
    'beforeend',
    '<button aria-label="上传图片"></button><button>编辑 Pin 图</button><div role="img" aria-label="为创建 Pin 图上传的图片"></div>',
  )
  f.output.textContent = '更改已保存'
  assert.equal(f.pin().asset.status, 'unknown')
  const img = f.preview()
  img.parentElement.setAttribute('aria-label', 'Upload image from other board')
  img.alt = '为创建 Pin 图上传的图片推荐'
  assert.equal(f.pin().asset.status, 'unknown')
  img.alt = pinLabels[0][0]
  for (const marker of [
    'layer-thumbnail',
    'recommendations',
    'user-avatar',
    'related-pins',
    'board-cover',
    'comment-list',
  ]) {
    img.parentElement.setAttribute('data-test-id', marker)
    assert.equal(f.pin().asset.status, 'unknown', marker)
  }
})

test('localized Pin media requires the same draft, new canonical object and separate completion after reload', async (t) => {
  const f = draft(t)
  f.root.setAttribute('data-current-account', 'original')
  const { pinDraft } = await f.preflight()
  assert.ok(pinDraft)
  f.picker.onchange = () => (f.picker.files = [])
  assert.equal((await f.select()).code, 'unknown')
  const next = draft(t)
  next.root.setAttribute('data-current-account', 'original')
  designPicture(next, pinLabels[0])
  assert.deepEqual(next.pin().asset, savedAsset)
  assert.equal((await next.resume(pinDraft)).verified, undefined)
  next.output.textContent = '图片上传完成'
  next.root.setAttribute('data-current-account', 'changed')
  assert.equal((await next.resume(pinDraft)).verified, undefined)
  next.root.setAttribute('data-current-account', 'original')
  next.root.dataset.draftId = 'changed'
  assert.equal((await next.resume(pinDraft)).verified, undefined)
  next.root.dataset.draftId = 'private-draft'
  assert.equal((await next.resume(pinDraft)).verified, 'uploaded')
})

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
    assert.doesNotMatch(JSON.stringify(f.pin()), /pinimg|sig=|private-draft/)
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

test('a restored Pin draft reports one loaded image and every editable field, including the exact destination', (t) => {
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
  assert.deepEqual(pin.destination, { status: 'value', value: 'https://example.test/?key=private' })
  assert.equal(pin.board.value, 'Art')
  assert.equal(pin.aiDisclosure.value, true)
  assert.equal(pin.syntheticPerformer.disabled, true)
  assert.doesNotMatch(JSON.stringify(pin), /private-draft|pinimg|sig=/)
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
  assert.equal((await unbound.preflight()).pinDraft, undefined)
  unbound.root.removeAttribute('data-draft-id')
  assert.equal((await unbound.preflight()).pinDraft, undefined)
  const f = identified(t)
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
  const first = identified(t)
  const { pinDraft } = await first.preflight()
  assert.match(pinDraft, /^[0-9a-f]{64}$/)
  assert.equal((await first.select()).ok, true)
  first.picker.dispatchEvent(new first.doc.defaultView.Event('change'))
  first.preview()
  first.output.textContent = 'Upload complete'
  assert.equal((await first.resume(pinDraft)).verified, undefined)
  const restored = identified(t)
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
  const failed = identified(t)
  failed.output.textContent = 'Upload failed'
  assert.equal((await failed.resume(pinDraft)).code, 'upload_failed')
})
