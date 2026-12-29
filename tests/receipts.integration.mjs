import test from 'node:test'
import assert from 'node:assert/strict'
import { session } from './receipt-fixture.mjs'

test('Studio link to YouTube reads and closes on the canonical origin, an external redirect only allows disposal', async (t) => {
  const s = await session(t)
  const studio = 'https://studio.youtube.com'
  const www = 'https://www.youtube.com'
  const path = '/shorts/abc01234567'
  const bare = 'https://youtube.com' + path
  const editor = await s.start(studio + '/video/abc01234567/edit')
  editor.body.innerHTML = '<a href="' + bare + '">Public</a>'
  const [url] = (await s.cmd('links')).urls
  assert.equal(url, www + path)
  await s.cmd('finish')
  for (const source of [bare, url]) {
    const doc = await s.start(source)
    assert.equal(s.opened.at(-1), url)
    doc.body.innerHTML = '<h1>Short video</h1><video></video>'
    const player = doc.querySelector('video')
    for (const [key, value] of Object.entries({
      currentTime: 1,
      duration: 4,
      videoWidth: 720,
      videoHeight: 1280,
      readyState: 4,
    }))
      Object.defineProperty(player, key, { value })
    assert.equal((await s.cmd('read')).page.text, 'Short video')
    assert.equal((await s.cmd('links')).currentUrl, url)
    assert.equal((await s.cmd('media')).media[0].width, 720)
    assert.equal((await s.cmd('finish')).kept, false)
    assert.deepEqual(s.closed.at(-1), [s.opened.length + 1, www, false])
  }
  await s.start('https://outside.test/page')
  await s.driver.interrupt('scope')
  for (const op of ['read', 'links', 'media']) {
    const denied = await s.cmd(op)
    assert.equal(denied.reason, 'scope')
    assert.match(denied.message, /finish TASK/)
  }
  assert.equal((await s.cmd('finish')).kept, false)
  assert.deepEqual(s.closed.at(-1), [s.opened.length + 1, 'https://outside.test', true])
})

test('Pin detail, focused controls and disclosure selection round-trip through the native host', async (t) => {
  const s = await session(t)
  const url = 'https://www.pinterest.com/pin/42/'
  const doc = await s.start(url, true)
  doc.body.innerHTML =
    `<div aria-busy="true"><div data-grid-item><div data-test-id="closeup-body">
 <main data-test-id="closeup-lego-container">
 <div data-test-id="pinTitle"><h1>Paper lake</h1></div>
 <strong>描述</strong><div><span>Folding a boat</span><button aria-expanded="false">查看更多</button></div>
 <button aria-label="选择收藏位置：Paper art">Paper art</button>
 <div data-grid-item><div data-test-id="pin-description">Other Pin</div></div>
 </main></div></div></div>` + '<button>Unrelated</button>'.repeat(90)
  const detail = await s.cmd('pin')
  assert.equal(detail.timing, undefined)
  const timed = await s.cmd('pin', '--timing')
  assert.deepEqual(timed.pin, detail.pin)
  assert.equal(timed.timing.probes, 1)
  assert.equal(timed.timing.navigation.state, 'complete')
  assert.ok(timed.timing.navigation.observedMs >= 0)
  assert.doesNotMatch(JSON.stringify(timed.timing), /https|Paper|boat|picker/)
  assert.equal(detail.currentUrl, url)
  assert.equal(detail.pin.title.value, 'Paper lake')
  assert.equal(detail.pin.board.source, 'save_picker')
  assert.equal(detail.pin.description.source, 'page_text')
  assert.equal(detail.pin.description.value, 'Folding a boat')
  assert.equal((await s.cmd('find', 'folding')).text, 'Folding a boat')
  doc.body.insertAdjacentHTML(
    'beforeend',
    `<div role="dialog">
 <input id="TitleField" value="Paper lake">
 <textarea id="DescriptionField">Folding a boat</textarea>
 <div data-test-id="edit-board"><button>Paper art</button></div>
 <input type="url" id="WebsiteField">
 <input type="checkbox" style="opacity:0" id="ai-disclosure-switch">
 <label for="ai-disclosure-switch">标记为 AI 修改</label>
 <input type="checkbox" style="opacity:0" id="ai-disclosure-switch-synthetic-performer" disabled>
 <label for="ai-disclosure-switch-synthetic-performer">声音</label></div>`,
  )
  const parent = doc.getElementById('ai-disclosure-switch')
  doc.elementFromPoint = () => parent.labels[0]
  const before = await s.cmd('pin')
  assert.equal(before.pin.view, 'edit')
  assert.equal(before.pin.description.value, detail.pin.description.value)
  assert.equal(before.pin.board.value, detail.pin.board.value)
  assert.equal(before.pin.destination.status, 'empty')
  assert.equal(before.pin.syntheticPerformer.disabled, true)
  assert.deepEqual((await s.cmd('refs', 'syntheticPerformer')).controls, [])
  const found = await s.cmd('refs', 'aiDisclosure')
  assert.equal(found.controls.length, 1)
  assert.equal(found.controls[0].inDialog, true)
  assert.equal(found.more, undefined)
  const [{ ref, checked, role, pinField }] = found.controls
  assert.ok(ref)
  assert.deepEqual([checked, role, pinField], [false, 'checkbox', 'aiDisclosure'])
  assert.equal((await s.select(ref, 'disclose1')).ok, true)
  assert.equal((await s.select(ref, 'disclose2')).code, 'stale')
  assert.equal((await s.cmd('pin')).pin.aiDisclosure.value, true)
  assert.equal((await s.cmd('refs', 'aiDisclosure')).controls[0].checked, true)
  assert.equal((await s.cmd('finish')).kept, false)
})

test('CLI reads live create fields and a verified save, preserving input privacy and unknown dispatch', async (t) => {
  const s = await session(t)
  const doc = await s.start('https://www.pinterest.com/pin-creation-tool/', true)
  doc.body.innerHTML =
    '<form><input aria-label="标题"><div role="textbox" contenteditable aria-label="为你的 Pin 图编写描述"></div><input type="url" aria-label="链接"><textarea aria-label="替代文本"></textarea><button type="button">Preview</button><output role="status"></output></form>'
  const field = doc.querySelector('input')
  const alt = doc.querySelector('textarea')
  const rich = doc.querySelector('[contenteditable]')
  const output = doc.querySelector('output')
  const data = ['Paper lake', 'Folding a boat\n\nFirst page', 'A paper boat at dusk']
  const editors = [field, rich, alt]
  for (const [index, el] of editors.entries())
    el.getBoundingClientRect = () => ({ left: 10, right: 50, top: index * 60, bottom: index * 60 + 40 })
  doc.elementFromPoint = (_, y) => editors[Math.floor(y / 60)]
  const refs = await s.cmd('refs', 'textbox')
  assert.equal(refs.controls.length, 4)
  assert.deepEqual((await s.cmd('field', refs.controls[0].ref)).field, { status: 'empty' })
  const model = {}
  field.oninput = () => {
    model.title = field.value
  }
  rich.oninput = () => {
    model.description = rich.textContent
  }
  alt.oninput = () => {
    model.altText = alt.value
    setTimeout(() => (output.textContent = '更改已保存'), 35)
  }
  const fields = ['标题', '为你的 Pin 图编写描述', '替代文本'].map((control, i) => ({
    control,
    value: data[i],
  }))
  const steps = [
    ...fields.map((c) => ['fill', c.control, c.value]),
    ['expect', { saved: '更改已保存', fields }, 2],
  ]
  const done = await s.batch('draft', steps)
  assert.equal(done.outcome, 'saved', JSON.stringify(done))
  assert.equal(done.ok, true)
  assert.deepEqual(
    done.steps.map((s) => s.phase),
    ['committed', 'committed', 'committed', 'saved'],
  )
  assert.deepEqual(Object.values(model), data)
  assert.doesNotMatch(JSON.stringify(done), /Paper lake|Folding a boat|dusk/)
  assert.equal((await s.cmd('field', refs.controls[0].ref)).code, 'stale')
  const receipt = await s.cmd('pin', '--timing')
  assert.equal(receipt.pin.view, 'create')
  assert.equal(receipt.pin.destination.status, 'empty')
  assert.equal(receipt.timing.navigation.state, 'complete')
  for (const k of ['title', 'description', 'altText']) assert.equal(receipt.pin[k].value, model[k])
  const next = await s.cmd('refs', 'textbox')
  assert.equal((await s.cmd('field', next.controls[1].ref)).field.value, model.description)
  doc.elementFromPoint = () => doc.querySelector('button')
  const unknown = await s.batch('noack', [
    ['click', 'Preview'],
    ['read', 'controls'],
  ])
  assert.equal(unknown.code, 'dispatched')
  assert.equal(unknown.outcome, 'unknown')
  assert.equal(unknown.ok, false)
  assert.equal((await s.cmd('status')).lastOperation.phase, 'dispatched')
  assert.equal((await s.cmd('finish')).kept, false)
})
