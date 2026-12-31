import assert from 'node:assert/strict'
import test from 'node:test'
import { fixture, editorFixture } from './receipt-fixture.mjs'

test('X receipts use the current permalink and visible same-origin candidates only', (t) => {
  const { run, window } = fixture(
    t,
    'https://x.com/my_account/status/1234567890123456789?s=20&t=share-secret',
    '<article>Mirror soles · Final post</article><a href="/my_account/status/1234567890123456789">Published</a>' +
      '<a href="/i/web/status/42">View</a><span>https://x.com/me/status/3</span>' +
      '<a href="https://twitter.com/me/status/99">Other origin</a>' +
      '<a href="https://x.com:9443/me/status/100">Other port</a>' +
      '<a href="/me/status/4#private">Private</a><a href="/me/status/5?token=abc">Signed</a>' +
      '<a href="/me/status/6" data-offscreen>Elsewhere</a>' +
      '<a href="/messages/7">Private</a><span>https://x.com@x.com/me/status/8</span>',
  )
  const read = run(undefined, { mode: 'read' })
  const view = window.__tabnipView
  assert.match(read.page.text, /Mirror soles · Final post/)
  assert.ok(read.page.text.includes('https://x.com/me/status/3'))
  assert.doesNotMatch(JSON.stringify(read.page), /1234567890123456789|share-secret/)
  assert.deepEqual(structuredClone(run('links')), {
    ok: true,
    currentUrl: 'https://x.com/my_account/status/1234567890123456789',
    urls: [
      'https://x.com/my_account/status/1234567890123456789',
      'https://x.com/i/web/status/42',
      'https://x.com/me/status/3',
    ],
  })
  assert.equal(window.__tabnipView, view)
  assert.equal(window.location.search, '?s=20&t=share-secret')
})

test('Pinterest identifies the open Pin separately from visible candidates and strips sharing data', async (t) => {
  const pin = 'https://www.pinterest.com/pin/1234567890123456789/'
  const { run, window, document } = fixture(t, pin + '?sent=1&sender=secret&utm_source=copy')
  const current = { ok: true, currentUrl: pin, urls: [pin] }
  assert.deepEqual(structuredClone(run('links')), current)
  document.body.innerHTML =
    '<a href="/pin/1234567890123456789">Same Pin</a>' +
    '<a href="/pin/42/?utm_medium=share">Suggested Pin</a>' +
    '<a href="/pin/43/" data-offscreen>Offscreen</a><a hidden href="/pin/44/">Hidden</a>' +
    '<div contenteditable>https://www.pinterest.com/pin/45/</div>'
  assert.deepEqual(structuredClone(run('links')), {
    ...current,
    urls: [pin, 'https://www.pinterest.com/pin/42/'],
  })
  assert.equal(run('links', { origin: 'https://pinterest.com' }).code, 'scope')
  window.chrome = { runtime: { sendMessage: async () => false } }
  assert.equal((await run('links', { checkOwnership: true })).code, 'scope')
})

test('Pinterest never infers the current Pin from an editor, recommendation or unsafe URL', (t) => {
  const { run, document } = fixture(
    t,
    'https://pinterest.com/pin/123/edit/',
    '<a href="/pin/456/">Suggested Pin</a>',
  )
  assert.deepEqual(structuredClone(run('links')), { ok: true, urls: ['https://pinterest.com/pin/456/'] })
  document.body.innerHTML =
    '<a href="/pin-builder/?pin_id=456">Draft</a><a href="/pin/456/edit/">Edit</a>' +
    '<a href="/pin/456/?token=private">Private</a><a href="/pin/456/#fragment">Fragment</a>' +
    '<a href="/pin/01/">Invalid</a><a href="/pin/456abc/">Invalid</a>' +
    '<a href="/pin/123456789012345678901/">Too long</a>' +
    '<a href="https://www.pinterest.com/pin/456/">Other origin</a>' +
    '<a href="https://user:pass@pinterest.com/pin/456/">Credentials</a>' +
    '<a href="https://pinterest.com:8443/pin/456/">Wrong port</a>' +
    '<a href="https://pinterest.com.invalid/pin/456/">Lookalike</a>'
  assert.deepEqual(structuredClone(run('links')), { ok: false, code: 'no_public_link' })
  for (const url of [
    'https://www.pinterest.com/pin/123/?invite_code=secret',
    'https://www.pinterest.com.invalid/pin/123/',
    'https://evilpinterest.com/pin/123/',
    'https://www.pinterest.com:8443/pin/123/',
    'http://www.pinterest.com/pin/123/',
  ])
    assert.equal(fixture(t, url).run('links').code, 'no_public_link')
})

const pinUrl = 'https://www.pinterest.com/pin/42/'
const pinDetail = `
  <main data-test-id="closeup-lego-container">
    <div data-test-id="closeup-title"><div data-test-id="pinTitle"><h1>Paper lake</h1></div></div>
    <button data-test-id="board-dropdown-select-button">Viewer's save location</button>
    <img alt="Generic image label">
    <div contenteditable="true" aria-label="Comment">Unsent comment</div>
  </main>
  <aside><a href="/pin/51/">Suggested Pin</a>
    <div data-test-id="pin-description">Another Pin's description</div>
  </aside>`
const disclosureId = 'edit-pin-ai-disclosure-switch-idea'
const draftBlocks = (...lines) =>
  lines
    .map(
      (line, i) =>
        `<div data-block="true" data-offset-key="b${i}-0-0"><span data-text="true">${line || '<br>'}</span></div>`,
    )
    .join('')
const pinEdit = `
  <div role="dialog">
    <input id="TitleField" value="Paper lake">
    <div data-test-id="story-pin-description">
      <div contenteditable="true" role="textbox">${draftBlocks('')}</div>
    </div>
    <input id="WebsiteField" type="url" placeholder="Add your link">
    <div data-test-id="edit-board"><div role="button">Paper art</div></div>
    <textarea id="AltTextField">A folded blue boat</textarea>
    <input type="checkbox" style="opacity:0" id="${disclosureId}">
    <label for="${disclosureId}">AI disclosure</label>
    <input type="checkbox" style="opacity:0" id="${disclosureId}-synthetic-performer" disabled>
    <label for="${disclosureId}-synthetic-performer">Synthetic performer</label>
    <button>Save</button>
  </div>`

function pinFixture(t, html = pinDetail + pinEdit, url = pinUrl) {
  return editorFixture(t, html, url)
}

test('Pin detail, live editor and reopened detail report separate evidence for the same URL', (t) => {
  const { run, document, window } = pinFixture(t, pinDetail)
  const missing = { status: 'unavailable', reason: 'not_exposed' }
  const detail = {
    ok: true,
    currentUrl: pinUrl,
    pin: {
      view: 'detail',
      title: { status: 'value', value: 'Paper lake' },
      description: missing,
      board: missing,
      altText: missing,
      destination: missing,
      aiDisclosure: missing,
      syntheticPerformer: missing,
    },
  }
  assert.deepEqual(structuredClone(run('pin')), detail)
  document.body.insertAdjacentHTML('beforeend', pinEdit)
  const events = []
  for (const type of ['click', 'change', 'input', 'submit'])
    document.addEventListener(type, () => events.push(type))
  document.getElementById(disclosureId).checked = true
  assert.deepEqual(structuredClone(run('pin')), {
    ok: true,
    currentUrl: pinUrl,
    pin: {
      view: 'edit',
      title: detail.pin.title,
      description: { status: 'empty' },
      board: { status: 'value', value: 'Paper art' },
      altText: { status: 'value', value: 'A folded blue boat' },
      destination: { status: 'empty' },
      aiDisclosure: { status: 'value', value: true, disabled: false },
      syntheticPerformer: { status: 'value', value: false, disabled: true },
    },
  })
  const dialog = document.querySelector('[role="dialog"]')
  dialog.querySelector('[contenteditable]').innerHTML = draftBlocks('Two folds', '', 'One boat')
  dialog.querySelector('#AltTextField').value = 'Updated boat'
  const read = run(undefined, { mode: 'read' })
  const refs = window.__tabnipView
  const edited = run('pin').pin
  assert.equal(edited.description.value, 'Two folds\n\nOne boat')
  assert.equal(edited.altText.value, 'Updated boat')
  assert.doesNotMatch(JSON.stringify(read), /Two folds|Updated boat/)
  assert.equal(window.__tabnipView, refs)
  dialog.remove()
  assert.deepEqual(structuredClone(run('pin')), detail)
  document
    .querySelector('main')
    .insertAdjacentHTML('beforeend', '<div data-test-id="pin-description">Published copy</div>')
  assert.equal(run('pin').pin.description.value, 'Published copy')
  assert.deepEqual(events, [])
})

test('A collapsed or partially hidden Pin description cannot confirm the full text', (t) => {
  const { run, document } = pinFixture(t, pinDetail)
  document
    .querySelector('main')
    .insertAdjacentHTML('beforeend', '<div data-test-id="truncated-description">Two folds…</div>')
  assert.equal(run('pin').pin.description.reason, 'collapsed')
  const summary = document.querySelector('[data-test-id="truncated-description"]')
  summary.dataset.testId = 'pin-description'
  summary.innerHTML = 'Two folds<span style="opacity:0">hidden note</span>'
  assert.deepEqual(structuredClone(run('pin').pin.description), {
    status: 'unavailable',
    reason: 'not_visible',
  })
})

test('Pin receipts preserve form values while native password controls stay unsupported', (t) => {
  const { run, document } = pinFixture(t)
  document.querySelector('#TitleField').value = 'writer@example.invalid'
  document.querySelector('[role="dialog"] [contenteditable]').innerHTML = draftBlocks('token=private')
  document.querySelector('#AltTextField').value = '验证码：123456'
  document.querySelector('[data-test-id="edit-board"] [role="button"]').textContent = 'secret=hidden'
  document.querySelector('#WebsiteField').value = 'https://example.invalid/?key=private'
  const result = structuredClone(run('pin'))
  for (const [key, value] of Object.entries({
    title: 'writer@example.invalid',
    description: 'token=private',
    altText: '验证码：123456',
    board: 'secret=hidden',
    destination: 'https://example.invalid/?key=private',
  }))
    assert.deepEqual(result.pin[key], { status: 'value', value })
  const title = document.getElementById('TitleField')
  title.value = 'not for display'
  title.name = 'password'
  assert.equal(run('pin').pin.title.value, title.value)
  title.removeAttribute('name')
  title.type = 'password'
  assert.equal(run('pin').pin.title.reason, 'unsupported')
  assert.doesNotMatch(JSON.stringify(run('pin')), /not for display/)
})

test('Pin receipts distinguish hidden, loading and ambiguous fields and require a visible switch label', (t) => {
  const { run, document } = pinFixture(t)
  const dialog = document.querySelector('[role="dialog"]')
  dialog.querySelector('#WebsiteField').hidden = true
  dialog.querySelector('#AltTextField').setAttribute('aria-busy', 'true')
  dialog.querySelector('label').hidden = true
  const description = dialog.querySelector('[data-test-id="story-pin-description"]')
  dialog.append(description.cloneNode(true))
  const { pin } = run('pin')
  assert.equal(pin.destination.reason, 'not_visible')
  assert.equal(pin.altText.reason, 'loading')
  assert.equal(pin.description.reason, 'ambiguous')
  assert.equal(pin.aiDisclosure.reason, 'not_visible')
  assert.equal(pin.syntheticPerformer.disabled, true)
  document.body.append(dialog.cloneNode(true))
  assert.equal(run('pin').code, 'pin_ambiguous')
})

test('Pin ARIA switches expose their live state and invalidate an old action reference on change', (t) => {
  const { run, document } = pinFixture(
    t,
    '<div role="dialog"><input id="TitleField">' +
      '<button role="switch" id="ai-disclosure-switch" aria-checked="false">AI</button>' +
      '<button id="ai-disclosure-switch-synthetic-performer" aria-pressed="true">Voice</button></div>',
  )
  const read = run(undefined, { mode: 'read' }).page
  const control = read.controls.find((c) => c.label === 'AI')
  assert.equal(control.checked, false)
  assert.equal(run('pin').pin.syntheticPerformer.value, true)
  const button = document.querySelector('[role=switch]')
  button.setAttribute('aria-checked', 'true')
  assert.equal(run('pin').pin.aiDisclosure.value, true)
  assert.equal(run(undefined, { mode: 'click', ref: control.ref }).code, 'stale')
  button.setAttribute('aria-checked', 'mixed')
  assert.equal(run('pin').pin.aiDisclosure.reason, 'unsupported')
})

test('Pin creation fields cannot establish a public URL, even with a visible suggested Pin', (t) => {
  const { run } = pinFixture(
    t,
    `<section data-test-id="pin-draft">
      <input id="pin-draft-title-a" value="New boat">
      <div data-test-id="pin-draft-description"><textarea>Draft only</textarea></div>
      <input id="pin-draft-link-a" type="text">
      <button data-test-id="story-pin-show-more-options-dropdown" aria-expanded="false">More</button>
    </section><a href="/pin/51/">Suggested Pin</a>`,
    'https://www.pinterest.com/pin-creation-tool/',
  )
  const result = run('pin')
  assert.equal(result.pin.view, 'create')
  assert.equal(result.currentUrl, undefined)
  assert.equal(result.pin.title.value, 'New boat')
  assert.equal(result.pin.description.value, 'Draft only')
  assert.equal(result.pin.altText.reason, 'collapsed')
  assert.equal(result.pin.destination.status, 'empty')
})

test('Pin fields require an authorized current Pin or creation page in the active task', async (t) => {
  const { run, window } = pinFixture(t)
  assert.equal(run('pin', { origin: 'https://pinterest.com' }).code, 'scope')
  assert.equal(run('pin', { deadline: Date.now() - 1 }).code, 'stale')
  window.chrome = { runtime: { sendMessage: async () => false } }
  assert.deepEqual(structuredClone(await run('pin', { checkOwnership: true })), {
    ok: false,
    code: 'scope',
  })
  for (const url of [
    'https://www.pinterest.com.invalid/pin/42/',
    'https://www.pinterest.com:8443/pin/42/',
    'https://www.pinterest.com/',
    pinUrl + '?invite_code=private',
  ])
    assert.equal(pinFixture(t, pinEdit, url).run('pin').code, 'not_pin')
})

test('Studio receipts accept explicit video links without constructing one from a draft ID', (t) => {
  const { run, document } = fixture(
    t,
    'https://studio.youtube.com/video/abc01234567/edit',
    '<a href="https://www.youtube.com/watch?v=abc01234567&feature=share">Watch</a>' +
      '<div>https://youtu.be/abc01234567?si=secret</div>' +
      '<input readonly id="share-url" value="https://www.youtube.com/shorts/XYZ_9876-54">' +
      '<section></section>',
  )
  const shadow = document.querySelector('section').attachShadow({ mode: 'open' })
  const a = document.createElement('a')
  a.href = 'https://www.youtube.com/live/abc01234567?t=22'
  shadow.append(a)
  assert.deepEqual(structuredClone(run('links')), {
    ok: true,
    urls: [
      'https://www.youtube.com/watch?v=abc01234567',
      'https://youtu.be/abc01234567',
      'https://www.youtube.com/shorts/XYZ_9876-54',
      'https://www.youtube.com/live/abc01234567',
    ],
  })
  document.body.replaceChildren()
  assert.deepEqual(structuredClone(run('links')), { ok: false, code: 'no_public_link' })
})

test('sensitive URLs, lookalikes, unrelated fields, editors and hidden links never become receipts', (t) => {
  const link = 'https://youtu.be/abc01234567'
  const { run } = fixture(
    t,
    'https://www.youtube.com/watch?v=abc01234567&token=secret',
    '<input readonly value="' +
      link +
      '"><input id="share-url" value="' +
      link +
      '">' +
      '<input readonly type="password" aria-label="Video link" value="' +
      link +
      '">' +
      '<div contenteditable>' +
      link +
      '</div><textarea>' +
      link +
      '</textarea>' +
      '<div hidden>' +
      link +
      '</div><div style="display:none">' +
      link +
      '</div>' +
      '<a href="' +
      link +
      '" aria-hidden="true">Secret</a>' +
      '<a href="' +
      link +
      '?auth=secret">Token</a><a href="' +
      link +
      '#secret">Fragment</a>' +
      '<a href="https://user:pass@youtu.be/abc01234567">Credentials</a>' +
      '<a href="https://youtu.be.invalid/abc01234567">Lookalike</a>' +
      '<a href="https://youtu.be:8080/abc01234567">Wrong port</a>' +
      '<a href="http://youtu.be/abc01234567">Wrong scheme</a>' +
      '<a href="https://youtu.be/secret/../abc01234567">Unsafe normalization</a>' +
      '<a href="/watch?v=abc01234567&v=12345678901">Duplicate IDs</a>' +
      '<a href="/watch?v=abc01234567&%74oken=secret">Encoded token</a>' +
      '<a href="https://studio.youtube.com/video/abc01234567/edit">Preview</a>' +
      '<a href="https://x.com/creator/status/42">Other platform</a>',
  )
  assert.deepEqual(structuredClone(run('links')), { ok: false, code: 'no_public_link' })
})

test('local publications are origin-bound and require the same authorization as a read', async (t) => {
  const { run, window } = fixture(
    t,
    'http://127.0.0.1:8090/test',
    '<a href="/posts/33">Public</a><a href="http://127.0.0.1:8091/posts/44">Different port</a>' +
      '<a href="/posts/55?key=secret">Private</a><a href="/private/secret">Private</a>',
  )
  assert.deepEqual(structuredClone(run('links')), { ok: true, urls: ['http://127.0.0.1:8090/posts/33'] })
  assert.equal(run('links', { origin: 'http://127.0.0.1:8091' }).code, 'scope')
  assert.equal(run('links', { deadline: Date.now() - 1 }).code, 'stale')
  assert.equal(run('clipboard').code, 'scope')
  window.chrome = { runtime: { sendMessage: async () => false } }
  assert.equal((await run('links', { checkOwnership: true })).code, 'scope')
  const foreign = fixture(
    t,
    'https://x.com.invalid/posts/33',
    '<a href="https://x.com/me/status/3"></a>',
  )
  assert.equal(foreign.run('links').code, 'no_public_link')
})

test('media receipts expose playback values and intrinsic dimensions, never streaming URLs', (t) => {
  const { run, document } = fixture(
    t,
    'https://www.youtube.com/watch?v=abc01234567',
    '<video src="/private.mp4?token=secret"></video><audio controls></audio>',
  )
  const video = document.querySelector('video')
  const audio = document.querySelector('audio')
  assert.deepEqual(structuredClone(run('media')), { ok: false, code: 'media_unavailable' })
  let paused = false
  let duration = Infinity
  Object.defineProperties(video, {
    readyState: { value: 4 },
    duration: { get: () => duration },
    currentTime: { value: 7.25 },
    videoWidth: { value: 1920 },
    videoHeight: { value: 1080 },
    paused: { get: () => paused },
  })
  assert.equal(run('media').code, 'media_unavailable')
  duration = 31.5
  assert.deepEqual(structuredClone(run('media')), {
    ok: true,
    media: [
      { kind: 'video', currentTime: 7.25, duration, width: 1920, height: 1080, paused, ended: false },
    ],
  })
  paused = true
  assert.equal(run('media').media[0].paused, true)
  video.hidden = true
  Object.defineProperties(audio, {
    readyState: { value: 1 },
    duration: { value: 15 },
    currentTime: { value: 15 },
    ended: { value: true },
  })
  assert.deepEqual(structuredClone(run('media')), {
    ok: true,
    media: [{ kind: 'audio', currentTime: 15, duration: 15, paused: true, ended: true }],
  })
  audio.setAttribute('data-offscreen', '')
  assert.deepEqual(structuredClone(run('media')), { ok: false, code: 'no_media' })
})

test('bare YouTube receipts use the official www permalink without inventing an ID', (t) => {
  const { run } = fixture(
    t,
    'https://studio.youtube.com/video/abc01234567/edit',
    '<a href="https://youtube.com/shorts/abc01234567?si=sample">Short</a>' +
      '<a href="https://www.youtube.com/shorts/abc01234567">Same</a>' +
      '<a href="https://youtube.com/watch?v=abc01234567&amp;t=1">Watch</a>' +
      '<a href="https://youtube.com/live/abc01234567">Stream</a>' +
      '<a href="https://youtube.com.invalid/shorts/abc01234567">Other</a>' +
      '<a href="https://youtube.com:8443/shorts/abc01234567">Port</a>' +
      '<a href="https://youtube.com/shorts/abc01234567?extra=value">Extra</a>',
  )
  const urls = [
    'https://www.youtube.com/shorts/abc01234567',
    'https://www.youtube.com/watch?v=abc01234567',
    'https://www.youtube.com/live/abc01234567',
  ]
  assert.deepEqual(structuredClone(run('links')), { ok: true, urls })
  for (const host of ['youtube.com', 'www.youtube.com']) {
    const page = fixture(t, 'https://' + host + '/shorts/abc01234567')
    assert.deepEqual(structuredClone(page.run('links')), {
      ok: true,
      urls: [urls[0]],
      currentUrl: urls[0],
    })
  }
})

test('Pin detail matches the editor in a localized layout with a busy surrounding feed', (t) => {
  const body = 'A folded invitation with warm paper, deep blue ink and a fine border. '.repeat(5).trim()
  const name = 'Paper art'
  const detail = `<div aria-busy="true" data-test-id="closeup-body">
    <button aria-label="选择收藏位置：${name}"><span>${name}</span></button>
    ${pinDetail.replace(
      '</main>',
      `<section><div><span>描述</span></div><p>${body}</p>
      <button>查看更多</button></section></main>`,
    )}
    <div data-test-id="recommendations"><span>描述</span><p>Wrong Pin</p>
      <button aria-label="选择收藏位置：Other">Other</button></div></div>`
  const { document, run } = pinFixture(t, detail)
  const read = run(undefined, { mode: 'read' }).page
  assert.ok(read.text.includes(body) && read.text.includes(name))
  const pin = structuredClone(run('pin').pin)
  assert.equal(pin.title.value, 'Paper lake')
  assert.deepEqual(pin.description, { status: 'value', value: body, source: 'page_text' })
  assert.deepEqual(pin.board, { status: 'value', value: name, source: 'save_picker' })
  document.body.insertAdjacentHTML('beforeend', pinEdit)
  document.querySelector('[role=dialog] [contenteditable]').innerHTML = draftBlocks(body)
  const saved = structuredClone(run('pin').pin)
  assert.equal(saved.description.value, pin.description.value)
  assert.equal(saved.description.source, undefined)
  assert.equal(saved.board.value, pin.board.value)
  assert.equal(saved.board.source, undefined)
  assert.equal(saved.destination.status, 'empty')
  document.querySelector('[role=dialog]').remove()
  const area = document.querySelector('main')
  area.insertAdjacentHTML('beforeend', '<a data-test-id="pin-board-name">Original board</a>')
  assert.deepEqual(structuredClone(run('pin').pin.board), { status: 'value', value: 'Original board' })
})

test('An outer grid may own the open Pin, but nested grid cards and comments cannot supply its fields', (t) => {
  const body = 'Warm paper and ink. '.repeat(17).trim()
  const other = `<div data-test-id="pinTitle"><h1>Suggested title</h1></div>
    <div data-test-id="pin-description">Suggested copy</div>
    <strong>描述</strong><p>Other paragraph</p>
    <button aria-label="选择收藏位置：Other">Other</button>`
  const html = `<div aria-busy="true"><div data-grid-item><div data-test-id="closeup-body">
    <div data-test-id="closeup-lego-container">
      <button aria-expanded="false" aria-label="选择收藏位置：Paper art"><div>Paper art</div></button>
      <div data-test-id="pinTitle"><h1>Paper lake</h1></div>
      <div><strong>描述</strong><div class="copy"><div><span><span>${body}</span></span></div>
        <div role="button" aria-expanded="false"><div>查看更多</div></div></div></div>
      <div data-grid-item>${other}</div><div data-test-id="comment-list">${other}</div>
    </div></div></div><div data-grid-item>${other}</div></div>`
  const { document, run } = pinFixture(t, html)
  const read = run(undefined, { mode: 'read' }).page
  const pin = structuredClone(run('pin').pin)
  for (const [key, value] of [
    ['title', 'Paper lake'],
    ['description', body],
    ['board', 'Paper art'],
  ]) {
    assert.ok(read.text.includes(value))
    assert.equal(pin[key].value, value)
  }
  assert.equal(pin.description.source, 'page_text')
  assert.equal(pin.board.source, 'save_picker')
  const paragraph = document.querySelector('.copy span span')
  paragraph.textContent = 'Partial words…'
  assert.equal(run('pin').pin.description.reason, 'collapsed')
  paragraph.textContent = 'Still hidden'
  paragraph.setAttribute('aria-expanded', 'false')
  assert.equal(run('pin').pin.description.reason, 'collapsed')
  document.querySelector('.copy').parentElement.remove()
  document.querySelector('button').remove()
  const missing = run('pin').pin
  assert.equal(missing.description.reason, 'not_exposed')
  assert.equal(missing.board.reason, 'not_exposed')
})

test('An editor board loader is separate from a missing board or blank destination', (t) => {
  const { run, document } = pinFixture(t, pinEdit)
  const picker = document.querySelector('[data-test-id="edit-board"]')
  picker.innerHTML = '<div role="progressbar">Loading</div>'
  assert.equal(run('pin').pin.board.reason, 'loading')
  picker.innerHTML = '<button aria-busy="true">Temporary label</button>'
  assert.equal(run('pin').pin.board.reason, 'loading')
  picker.innerHTML = '<span hidden role="progressbar"></span><button>Paper art</button>'
  assert.equal(run('pin').pin.board.value, 'Paper art')
  picker.remove()
  assert.equal(run('pin').pin.board.reason, 'not_exposed')
  assert.equal(run('pin').pin.destination.status, 'empty')
})

test('Pin description and board fallbacks reject ambiguous, incomplete or unrelated evidence', (t) => {
  const { document, run } = pinFixture(t, pinDetail)
  const area = document.querySelector('main')
  const fields = document.createElement('section')
  area.append(fields)
  const read = () => structuredClone(run('pin').pin)
  fields.innerHTML = '<span>Description:</span><p>Example user@example.invalid</p>'
  assert.equal(read().description.value, 'Example user@example.invalid')
  for (const [html, reason] of [
    ['<div hidden>Hidden words</div>', 'not_visible'],
    ['<div>Visible <span style="opacity:0">secret note</span></div>', 'not_visible'],
    ['<p aria-busy="true">Loading</p>', 'loading'],
    ['<p>A partial paragraph…</p>', 'collapsed'],
    ['<div aria-expanded="false">Unfinished</div>', 'collapsed'],
    ['<h2>Board</h2>', 'not_exposed'],
    ['<section data-test-id="comment-list">Other text</section>', 'not_exposed'],
    ['<div data-grid-item>Related text</div>', 'not_exposed'],
    ['<div><div data-grid-item>Nested card</div></div>', 'not_exposed'],
    ['<div>Text<button aria-expanded="false">Unrelated</button></div>', 'collapsed'],
    ['<div>Text<button aria-expanded="false">More</button>More text</div>', 'ambiguous'],
    ['<p>First</p><span>描述</span><p>Second</p>', 'ambiguous'],
  ]) {
    fields.innerHTML = '<span>Description:</span>' + html
    assert.deepEqual(read().description, { status: 'unavailable', reason }, html)
  }
  fields.innerHTML = '<button aria-label="选择收藏位置：Wrong board">Visible</button>'
  assert.equal(read().board.reason, 'not_exposed')
  fields.innerHTML = '<button aria-label="Choose a board: Paper">Paper</button>'
  assert.equal(read().board.value, 'Paper')
  fields.append(fields.firstElementChild.cloneNode(true))
  assert.equal(read().board.reason, 'ambiguous')
})

test('Pin disclosure resolves before paging, selects idempotently and survives a simulated save/reopen', async (t) => {
  const { run, document, window } = pinFixture(
    t,
    pinDetail + '<button>Other</button>'.repeat(65) + pinEdit,
  )
  const input = document.getElementById(disclosureId)
  const child = document.getElementById(disclosureId + '-synthetic-performer')
  const label = input.labels[0]
  label.textContent = '标记为 AI 修改'
  const refs = (filter = 'aiDisclosure') =>
    run(undefined, { mode: 'read', refs: true, filter, controlsOnly: true }).page
  const read = run(undefined, { mode: 'read', offset: 40 }).page.controls
  assert.equal(read.find((c) => c.pinField === 'aiDisclosure').checked, false)
  assert.ok(!read.some((c) => c.pinField === 'syntheticPerformer'))
  assert.equal(refs('syntheticPerformer').controls.length, 0)
  const page = refs()
  assert.equal(page.next, undefined)
  assert.equal(page.controls.length, 1)
  const [control] = page.controls
  assert.equal(control.label, label.textContent)
  assert.equal(control.role, 'checkbox')
  assert.equal(control.pinField, 'aiDisclosure')
  assert.equal(control.checked, false)
  assert.deepEqual([...control.options], ['checked', 'unchecked'])
  const log = []
  input.addEventListener('change', () => log.push('change'))
  child.addEventListener('click', () => log.push('child'))
  document.elementFromPoint = () => label
  window.chrome = { runtime: { sendMessage: async () => true } }
  const select = (ref) => run(undefined, { mode: 'select', ref, value: 'checked', checkOwnership: true })
  assert.equal(run('pin').pin.aiDisclosure.value, false)
  assert.equal((await select(control.ref)).ok, true)
  assert.equal((await select(control.ref)).code, 'stale')
  assert.equal(input.checked, true)
  assert.equal(run('pin').pin.aiDisclosure.value, true)
  const updated = refs().controls[0]
  assert.equal(updated.checked, true)
  assert.equal((await select(updated.ref)).ok, true)
  assert.equal(child.checked, false)
  assert.deepEqual(log, ['change'])
  // A local test editor persists the actual input state on Save. Rebuild
  // the dialog from that saved value, without borrowing the previous node.
  const save = document.querySelector('[role=dialog] button')
  let saved
  save.addEventListener('click', () => {
    saved = input.checked
    save.closest('[role=dialog]').remove()
  })
  document.elementFromPoint = () => save
  const saveRef = refs('save').controls.find((c) => c.label === 'Save').ref
  assert.equal(run(undefined, { mode: 'click', ref: saveRef }).ok, true)
  assert.equal(run('pin').pin.view, 'detail')
  document.body.insertAdjacentHTML('beforeend', pinEdit)
  document.getElementById(disclosureId).checked = saved
  const reopened = run('pin').pin
  assert.equal(reopened.aiDisclosure.value, true)
  assert.equal(reopened.syntheticPerformer.disabled, true)
  assert.equal(refs().controls[0].checked, true)
})

test('Pin disclosure rejects a changed label, disabled state, another page and covered targets', (t) => {
  const { run, document } = pinFixture(t)
  const input = document.getElementById(disclosureId)
  const get = () =>
    run(undefined, { mode: 'read', refs: true, filter: 'aiDisclosure', controlsOnly: true }).page
      .controls[0]
  const select = (ref) => run(undefined, { mode: 'select', value: 'checked', ref })
  const label = input.labels[0]
  document.elementFromPoint = () => document.querySelector('[role=dialog] button')
  assert.equal(select(get().ref).code, 'blocked')
  label.innerHTML = '<a href="/pin/51/">Other link</a>'
  document.elementFromPoint = () => label.firstChild
  assert.equal(select(get().ref).code, 'blocked')
  label.textContent = 'AI disclosure'
  let before = get()
  label.replaceWith(label.cloneNode(true))
  document.elementFromPoint = () => input.labels[0]
  assert.equal(select(before.ref).code, 'stale')
  before = get()
  input.disabled = true
  assert.equal(select(before.ref).code, 'stale')
  assert.equal(get(), undefined)
  input.disabled = false
  input.labels[0].hidden = true
  assert.equal(get(), undefined)
  input.labels[0].hidden = false
  input.addEventListener('focus', () => input.setAttribute('aria-disabled', 'true'), { once: true })
  assert.equal(select(get().ref).code, 'stale')
  assert.equal(input.checked, false)
  assert.equal(get(), undefined)
  input.removeAttribute('aria-disabled')
  document.body.append(input.labels[0])
  assert.equal(get(), undefined)
  for (const url of [
    'https://example.org/pin/42/',
    'https://www.pinterest.com/',
    pinUrl + '?token=private',
  ]) {
    const foreign = pinFixture(t, pinEdit, url)
    assert.ok(!foreign.run(undefined, { mode: 'read' }).page.controls.some((c) => c.role === 'checkbox'))
  }
})

test('Pin disclosure detects rollback and lost control, never retries a toggle', async (t) => {
  const { run, window, document } = pinFixture(t)
  const input = document.getElementById(disclosureId)
  let clicks = 0,
    access = true
  document.elementFromPoint = () => input
  window.chrome = { runtime: { sendMessage: async () => access } }
  input.addEventListener('click', () => {
    clicks++
    queueMicrotask(() => {
      input.checked = false
    })
  })
  const attempt = () => {
    const ref = run(undefined, { mode: 'read' }).page.controls.find(
      (c) => c.pinField === 'aiDisclosure',
    ).ref
    return run(undefined, { mode: 'select', ref, value: 'checked', checkOwnership: true })
  }
  assert.equal((await attempt()).code, 'unconfirmed')
  input.addEventListener('click', () => {
    access = false
  })
  assert.equal((await attempt()).code, 'scope')
  assert.equal(clicks, 2)
})

test('Pin ARIA disclosure accepts an explicit checked state and never activates a disabled child', (t) => {
  const { run, document } = pinFixture(
    t,
    `<div role="dialog"><input id="TitleField">
   <button type="button" role="switch" id="ai-disclosure-switch" aria-checked="false">AI</button>
   <button id="ai-disclosure-switch-synthetic-performer" aria-disabled="true" aria-pressed="false">Voice</button></div>`,
  )
  const button = document.querySelector('[role=switch]')
  button.onclick = () => button.setAttribute('aria-checked', 'true')
  document.elementFromPoint = () => button
  const controls = run(undefined, { mode: 'read' }).page.controls.filter((c) => c.pinField)
  assert.equal(controls.length, 1)
  assert.equal(run(undefined, { mode: 'select', ref: controls[0].ref, value: 'checked' }).ok, true)
  assert.equal(run('pin').pin.aiDisclosure.value, true)
  assert.equal(run('pin').pin.syntheticPerformer.disabled, true)
})

test('Pin details separate readable clamped text and a nested more button from explicit truncation', (t) => {
  const { run, document } = pinFixture(t, pinDetail)
  const section = document.createElement('section')
  document.querySelector('main').append(section)
  section.innerHTML = '<h2>描述</h2><div><span>Readable paragraph.</span><button>查看更多</button></div>'
  const value = () => structuredClone(run('pin').pin.description)
  assert.deepEqual(value(), { status: 'value', value: 'Readable paragraph.', source: 'page_text' })
  section.querySelector('button').textContent = 'Another action'
  assert.equal(value().reason, 'collapsed')
  section.querySelector('button').remove()
  const paragraph = section.querySelector('div')
  Object.defineProperty(paragraph, 'scrollHeight', { value: 130 })
  assert.equal(value().source, 'page_text')
  paragraph.setAttribute('aria-expanded', 'false')
  assert.equal(value().reason, 'collapsed')
  paragraph.removeAttribute('aria-expanded')
  paragraph.innerHTML = '<textarea>Unsent value</textarea>'
  assert.equal(value().reason, 'unsupported')
  section.innerHTML = '<h2>描述</h2>'
  section.insertAdjacentHTML('afterend', '<p>Unrelated</p>')
  assert.equal(value().reason, 'not_exposed')
})

test('Pin disclosure ignores a busy feed, rejects ambiguous choices and respects its own busy state', (t) => {
  const { run, document } = pinFixture(t, '<main aria-busy="true">' + pinEdit + '</main>')
  const refs = () => run(undefined, { mode: 'read', filter: 'aiDisclosure', refs: true }).page.controls
  assert.equal(refs().length, 1)
  const input = document.getElementById(disclosureId)
  input.setAttribute('aria-busy', 'true')
  assert.equal(refs().length, 0)
  assert.equal(run('pin').pin.aiDisclosure.reason, 'loading')
  input.removeAttribute('aria-busy')
  const label = input.labels[0]
  label.setAttribute('aria-disabled', 'true')
  assert.equal(refs().length, 0)
  assert.equal(run('pin').pin.aiDisclosure.disabled, true)
  label.removeAttribute('aria-disabled')
  label.insertAdjacentHTML(
    'afterend',
    '<button role="switch" aria-checked="true" id="ai-disclosure-switch-other">Other</button>',
  )
  assert.equal(refs().length, 0)
  assert.equal(run('pin').pin.aiDisclosure.reason, 'ambiguous')
})

test('Pin detail reads a direct heading and the labelled picker without swallowing another section', (t) => {
  const { run, document } = pinFixture(t, pinDetail)
  const root = document.querySelector('main')
  root.insertAdjacentHTML(
    'beforeend',
    '<section>描述<span>Grouped text.</span><button>查看更多</button></section>' +
      '<div role="combobox" aria-label="选择收藏位置：Paper"><span>Paper</span></div>',
  )
  const fields = () => run('pin').pin
  assert.equal(fields().description.value, 'Grouped text.')
  assert.equal(fields().board.value, 'Paper')
  root.querySelector('section').innerHTML = '<span>描述</span><button>写评论</button>'
  assert.equal(fields().description.reason, 'not_exposed')
  root.querySelector('section').innerHTML = '描述'
  root.querySelector('section').insertAdjacentHTML('afterend', '<p>Another section</p>')
  assert.equal(fields().description.reason, 'not_exposed')
})

test('Pin switch labels cannot supply an alternate action on a disabled or enabled input', (t) => {
  const { document, run } = pinFixture(t)
  for (const label of document.querySelectorAll('label')) {
    label.tabIndex = 0
    label.setAttribute('role', 'button')
  }
  const actions = () =>
    run(undefined, { mode: 'read' }).page.controls.filter((c) => /disclosure|performer/i.test(c.label))
  let controls = actions()
  assert.equal(controls.length, 1)
  assert.equal(controls[0].pinField, 'aiDisclosure')
  const input = document.getElementById(disclosureId)
  document.elementFromPoint = () => input.labels[0]
  assert.equal(run(undefined, { mode: 'select', ref: controls[0].ref, value: 'checked' }).ok, true)
  input.disabled = true
  assert.equal(actions().length, 0)
})

test('focused refs flag dialog controls without copying nearby text or following them to another dialog', (t) => {
  const { document, run } = pinFixture(
    t,
    '<button>Save</button><div role="dialog"><p>Private context</p><button>Save</button></div><dialog open></dialog>',
    'https://example.test/',
  )
  const refs = () =>
    run(undefined, { mode: 'read', refs: true, controlsOnly: true, filter: 'save' }).page.controls
  const controls = refs()
  assert.equal(controls.length, 2)
  assert.equal(controls[0].inDialog, undefined)
  assert.equal(controls[1].inDialog, true)
  assert.doesNotMatch(JSON.stringify(controls), /Private context/)
  const button = document.querySelector('[role="dialog"] button')
  let clicks = 0
  button.onclick = () => clicks++
  document.elementFromPoint = () => button
  document.querySelector('dialog').append(button)
  assert.equal(run(undefined, { mode: 'click', ref: controls[1].ref }).code, 'stale')
  const moved = refs().find((c) => c.inDialog)
  button.addEventListener('focus', () => document.body.append(button), { once: true })
  assert.equal(run(undefined, { mode: 'click', ref: moved.ref }).code, 'stale')
  assert.equal(clicks, 0)
})

test('only a complete public Pin is readable during parsing, with optional numeric milestones', async (t) => {
  const { run, document, window } = pinFixture(t, pinDetail)
  Object.defineProperty(document, 'readyState', { get: () => 'loading' })
  window.chrome = { runtime: { sendMessage: async () => true } }
  let sampled = 0
  window.performance.getEntriesByType = (type) => {
    sampled++
    assert.equal(type, 'navigation')
    return [
      {
        name: 'https://private.test/ignored',
        responseStart: 12.3,
        responseEnd: 14.9,
        domInteractive: 0,
        domContentLoadedEventEnd: 0,
        loadEventEnd: 0,
        serverTiming: ['secret'],
      },
    ]
  }
  window.performance.getEntriesByName = (name, type) => {
    assert.deepEqual([name, type], ['first-contentful-paint', 'paint'])
    return [{ startTime: 17.1 }]
  }
  const owned = { checkOwnership: true }
  const pending = await run('pin', owned)
  assert.equal(pending.parsing, true)
  assert.equal(pending.pin, undefined)
  assert.equal(pending.navigation, undefined)
  assert.equal(sampled, 0)
  assert.equal((await run('links', owned)).code, 'loading')
  assert.equal((await run(undefined, { ...owned, mode: 'read' })).code, 'loading')
  assert.equal((await run(undefined, { ...owned, mode: 'check' })).code, 'loading')
  const main = document.querySelector('main')
  main.insertAdjacentHTML(
    'beforeend',
    '<div data-test-id="pin-description">Folding a boat</div><div data-test-id="pin-board-name">Paper art</div>',
  )
  const early = await run('pin', { ...owned, timing: true })
  assert.equal(early.pin.view, 'detail')
  assert.equal(early.pin.description.value, 'Folding a boat')
  assert.equal(early.pin.board.value, 'Paper art')
  assert.equal(early.currentUrl, pinUrl)
  const { observedMs, ...milestones } = early.navigation
  assert.ok(Number.isInteger(observedMs))
  assert.deepEqual(milestones, {
    state: 'loading',
    responseStartMs: 12,
    responseEndMs: 15,
    firstContentfulPaintMs: 17,
  })
  assert.equal(window.__tabnipView, undefined)
  assert.equal((await run('pin', owned)).navigation, undefined)
  assert.equal(sampled, 1)
  main.querySelector('[data-test-id="pin-description"]').hidden = true
  assert.equal((await run('pin', owned)).pin, undefined)
  main.querySelector('[data-test-id="pin-description"]').hidden = false
  document.body.insertAdjacentHTML('beforeend', pinEdit)
  assert.equal((await run('pin', owned)).pin, undefined)
  window.chrome.runtime.sendMessage = async () => false
  assert.deepEqual(structuredClone(await run('pin', { ...owned, timing: true })), {
    ok: false,
    code: 'scope',
  })
  assert.equal(sampled, 1)
})

test('a still-parsing editor, unsafe URL or missing body never yields early Pin data or timing', async (t) => {
  for (const url of [
    pinUrl + '?secret=private',
    'https://www.pinterest.com/pin-creation-tool/',
    'https://example.org/pin/42/',
  ]) {
    const { run, window, document } = pinFixture(t, pinEdit, url)
    Object.defineProperty(document, 'readyState', { value: 'loading' })
    window.chrome = { runtime: { sendMessage: async () => true } }
    const check = () => run('pin', { checkOwnership: true, timing: true })
    assert.deepEqual(structuredClone(await check()), { ok: false, code: 'loading' })
    document.body.remove()
    assert.deepEqual(structuredClone(await check()), { ok: false, code: 'loading' })
  }
})
