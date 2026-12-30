import { editorFixture } from './receipt-fixture.mjs'
import { executeUpload } from '../dist/extension/upload.js'

export const url = 'https://www.pinterest.com/pin-creation-tool/?draft=private'
export const assetId = 'abcdef0123456789abcdef0123456789'
export const image = 'https://i.pinimg.com/originals/ab/cd/ef/' + assetId + '.png?sig=private'
export const html = `<main data-test-id="pin-draft" data-draft-id="private-draft">
<input type="file" accept="image/*" hidden aria-label="Image">
<input name="title" value="Paper boat">
<textarea name="description">Fold one

Fold two</textarea>
<textarea name="alt_text">Blue boat</textarea>
<input type="url" name="destination_url" value="https://example.test/?key=private">
<button data-test-id="board-dropdown-select-button">Art</button>
<input type="checkbox" id="ai-disclosure-switch" checked>
<input type="checkbox" id="ai-disclosure-switch-synthetic-performer" disabled>
<output></output>
</main>`

export function draft(t, markup = html) {
  const { document: doc, window, run } = editorFixture(t, markup, url)
  const root = doc.querySelector('main')
  const picker = root.querySelector('input[type=file]')
  const output = root.querySelector('output')
  const pin = () => structuredClone(run('pin').pin)
  // jsdom has no image decoder or DataTransfer.
  const preview = (src = image, parent = root) => {
    const button = doc.createElement('button')
    button.setAttribute('aria-label', '已上传的图片')
    const img = doc.createElement('img')
    img.src = src
    Object.defineProperties(img, {
      complete: { value: true },
      naturalWidth: { value: 1200 },
      naturalHeight: { value: 1600 },
    })
    button.append(img)
    parent.append(button)
    return img
  }
  window.DataTransfer = class {
    files = []
    items = { add: (file) => this.files.push(file) }
  }
  Object.defineProperty(window.crypto, 'subtle', { value: crypto.subtle })
  Object.defineProperty(picker, 'files', { writable: true, value: picker.files })
  const upload = window.eval('(' + executeUpload.toString() + ')')
  const check = { mode: 'check', uploadCount: 1 }
  const refs = (view) => run(undefined, { mode: 'read', view, refs: true }).page.controls
  const ref = (view) => refs(view).find((c) => c.role === 'file').ref
  const preflight = (expected) => run(undefined, { ...check, ref: ref('a'), inspect: true, expected })
  const resume = (pinDraft) => run(undefined, { ...check, resumeUpload: true, pinDraft })
  const select = (view = 'a', expected) =>
    upload({
      origin: window.location.origin,
      mode: 'upload',
      ref: ref(view),
      view,
      expected,
      upload: {
        sequence: 0,
        last: true,
        file: { name: 'private.png', size: 2, modified: 12 },
        data: 'AQI=',
      },
    })
  return { doc, root, picker, output, preview, pin, refs, preflight, resume, select, run, upload }
}
