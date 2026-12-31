import assert from 'node:assert/strict'
import test from 'node:test'
import { editorFixture } from './receipt-fixture.mjs'

const origin = 'https://studio.youtube.com'
const list = origin + '/channel/demo/videos/upload'
const video = 'AbCdEf12345'
const other = 'OtherVid999'
const expected = { submitted: 'Video published' }
const dialog = (info) =>
  `<div role="dialog" data-draft-id="saved-draft">${info}
  <a href="https://youtu.be/${other}">Related video</a>
  <label><input type="radio" checked>Public</label>
  <button>Publish</button></div>`
const videoLink = `<a id="video-url" href="https://youtu.be/${video}?si=private">Video link</a>`
const row = (id, status) =>
  `<ytcp-video-row><a href="/video/${id}/edit">Title</a>
  <div class="tablecell-visibility"><span>${status}</span></div></ytcp-video-row>`
function draft(t, html, url = list) {
  const { document, run } = editorFixture(t, html, url)
  const button = document.querySelector('button')
  document.elementFromPoint = () => button
  const { page } = run(undefined, { mode: 'read', refs: true, expected })
  const { ref } = page.controls.find((c) => c.label === 'Publish')
  return {
    document,
    button,
    inspect: () => run(undefined, { mode: 'check', inspect: true, submission: true, ref }),
    click: (id) => run(undefined, { mode: 'click', submission: true, studioVideoId: id, ref, expected }),
    check: () => check(run),
  }
}

function check(run) {
  return structuredClone(run(undefined, { mode: 'check', submission: true, expected }))
}

test('Studio binds the restored video before dispatch and checks publication after a new document', (t) => {
  const d = draft(t, dialog(videoLink) + row(video, '草稿') + '<output>Video published</output>')
  let clicks = 0
  d.button.onclick = () => {
    clicks++
    d.document.body.insertAdjacentHTML(
      'beforeend',
      `<output>Video published<a href="https://youtu.be/${other}">Watch</a></output>` +
        row(other, '公开'),
    )
  }
  const before = d.inspect()
  assert.deepEqual(structuredClone(before), {
    ok: true,
    studioVideoId: video,
    binding: { kind: 'video', id: video, scope: JSON.stringify([null, null, '/channel/demo']) },
  })
  assert.equal(d.click(before.studioVideoId).ok, true)
  assert.deepEqual(d.check(), { ok: true, studioPublic: [other] })
  d.document.querySelector('output a').href = 'https://youtu.be/' + video
  assert.deepEqual(d.check(), { ok: true, studioPublic: [other] })
  const refreshed = editorFixture(t, row(video, '公开'), list)
  assert.deepEqual(check(refreshed.run), { ok: true, studioPublic: [video] })
  const resumed = refreshed.run(undefined, { mode: 'check', submission: true })
  assert.deepEqual(structuredClone(resumed), { ok: true, studioPublic: [video] })
  assert.equal(clicks, 1)
})

test('a reused Studio dialog cannot redirect a saved Publish ref to a different video', (t) => {
  const d = draft(t, dialog(videoLink))
  let clicks = 0
  d.button.onclick = () => clicks++
  d.document.querySelector('#video-url').href = 'https://youtu.be/' + other
  assert.equal(d.inspect().code, 'stale')
  assert.equal(d.click(other).code, 'stale')
  assert.equal(clicks, 0)
})

test('only an explicit publishing failure on the same draft row can release a reservation', (t) => {
  const error = '<div role="alert">Publish failed</div>'
  const failed = (id, status) =>
    row(id, status).replace('</ytcp-video-row>', error + '</ytcp-video-row>')
  const d = draft(t, dialog(videoLink) + row(video, 'Draft') + error)
  assert.equal(d.inspect().studioVideoId, video)
  assert.deepEqual(d.check(), { ok: true, studioPublic: [] })
  d.document.body.innerHTML += failed(other, '草稿')
  assert.deepEqual(d.check(), { ok: true, studioPublic: [], studioFailed: [other] })
  d.document.body.innerHTML = failed(video, 'Public')
  assert.deepEqual(d.check(), { ok: true, studioPublic: [] })
  d.document.body.innerHTML = failed(video, '草稿')
  assert.deepEqual(d.check(), { ok: true, studioPublic: [], studioFailed: [video] })
  const stale = draft(t, dialog(videoLink) + failed(video, 'Draft'))
  assert.equal(stale.inspect().code, 'stale')
})

test('Studio preflight rejects unknown, ambiguous and already public videos', (t) => {
  for (const html of [
    dialog(''),
    dialog(`<div hidden>${videoLink}</div>`),
    dialog(`<input readonly id="video-url" value="https://youtu.be/${video}?token=secret">`),
    dialog(`${videoLink}<input readonly id="share-url" value="https://youtu.be/${other}">`),
    dialog(videoLink) + row(video, 'Public'),
    dialog(videoLink) + '<main inert>' + row(video, '公开') + '</main>',
    dialog(videoLink) + '<main aria-hidden="true">' + row(video, 'Public') + '</main>',
    dialog(videoLink) +
      row(video, 'Draft').replace('<ytcp-video-row>', '<ytcp-video-row data-video-id="' + other + '">'),
  ]) {
    const d = draft(t, html)
    assert.equal(d.inspect().code, 'stale')
  }
  const edited = draft(t, dialog(''), origin + '/video/' + video + '/edit')
  assert.equal(edited.inspect().studioVideoId, video)
  const restored = draft(t, dialog('').replace('<div ', '<div data-video-id="' + video + '" '))
  assert.equal(restored.inspect().studioVideoId, video)
  const linked = draft(t, dialog('<a href="https://youtu.be/' + video + '">视频链接</a>'))
  assert.equal(linked.inspect().studioVideoId, video)
  const mismatch = draft(t, dialog(videoLink), origin + '/video/' + other + '/edit')
  assert.equal(mismatch.inspect().code, 'stale')
})

test('Studio rechecks identity and public state after focus and before the only click', (t) => {
  for (const change of [
    (doc) => (doc.querySelector('#video-url').href = 'https://youtu.be/' + other),
    (doc) => doc.body.insertAdjacentHTML('beforeend', row(video, 'Public')),
  ]) {
    const d = draft(t, dialog(videoLink))
    const { studioVideoId } = d.inspect()
    assert.equal(studioVideoId, video)
    d.button.onfocus = () => change(d.document)
    let clicks = 0
    d.button.onclick = () => clicks++
    assert.equal(d.click(studioVideoId).code, 'stale')
    assert.equal(clicks, 0)
  }
})

test('an expired Studio observation cannot return a row before finishing the dialog scan', (t) => {
  const { run, document, window } = editorFixture(
    t,
    row(video, 'Public') + '<div role="dialog"><span>Publish failed</span></div>',
    list,
  )
  let now = 1
  window.Date.now = () => now
  const dialog = document.querySelector('[role=dialog]')
  const children = dialog.childNodes
  Object.defineProperty(dialog, 'childNodes', {
    get() {
      now = 3
      return children
    },
  })
  const result = run(undefined, { mode: 'check', submission: true, expected, deadline: 2 })
  assert.equal(now, 3)
  assert.deepEqual(structuredClone(result), { ok: false, code: 'stale' })
})

test('Studio can distinguish the status text from its adjacent menu toggle', (t) => {
  const { run, document } = editorFixture(t, '', list)
  const text = '<span id="visibility-text">公开</span>'
  const menu = '<button aria-label="Visibility options"><svg></svg></button>'
  document.body.innerHTML = row(video, text + menu)
  assert.deepEqual(check(run), { ok: true, studioPublic: [video] })
  for (const ambiguous of [
    'Draft' + text + menu,
    '<button>' + text + '</button>',
    '<div role="radio">' + text + '</div>',
  ]) {
    document.body.innerHTML = row(video, ambiguous)
    assert.deepEqual(check(run), { ok: true, studioPublic: [] })
  }
})

test('Studio ignores publish options, stale prompts, hidden or conflicting visibility and foreign rows', (t) => {
  const { run, document } = editorFixture(t, '', list)
  const published = row(video, 'Public')
  for (const html of [
    dialog(published),
    `<output>Video published${published}</output>`,
    `<form>${published}</form>`,
    `<aside>${published}</aside>`,
    `<div aria-busy="true">${published}</div>`,
    `<div hidden>${published}</div>`,
    row(video, '<label><input type="radio" checked>Public</label>'),
    row(video, '<button>Public</button>'),
    row(video, '<span hidden>Public</span>'),
    row(video, 'Unlisted'),
    row(video, 'Not public'),
    row(video, 'Scheduled'),
    row(video, 'Private'),
    row(video, '草稿') + published,
    published.replace('/video/', 'https://studio.youtube.com.invalid/video/'),
    published.replace('<ytcp-video-row>', `<ytcp-video-row data-video-id="${other}">`),
  ]) {
    document.body.innerHTML = html
    assert.deepEqual(check(run), { ok: true, studioPublic: [] }, html)
  }
  document.body.innerHTML = `<ytcp-video-row data-video-id="${video}"></ytcp-video-row>`
  const root = document.body.firstChild.attachShadow({ mode: 'open' })
  root.innerHTML = '<div id="visibility">公開</div>'
  assert.deepEqual(check(run), { ok: true, studioPublic: [video] })
})
