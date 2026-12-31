import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { Driver } from '../dist/extension/driver.js'
import { paired } from './native.mjs'
import { draft, url, assetId, image } from './pin-draft.mjs'

// Production CLI, host and extension with a new document and a fresh
// driver after selection. The simulated picker consumes the file once.
for (const outcome of ['uploaded', 'failed']) {
  test('Pin CLI confirms ' + outcome + ' after refresh and restart', async (t) => {
    const rejected = outcome === 'failed'
    const host = await paired(t)
    let peer = host
    const file = join(host.dir, 'private.png')
    await writeFile(file, Buffer.from([1, 2]))
    let page, saved, task, documentId
    let selections = 0
    function restore(id) {
      documentId = id
      page = draft(t)
      page.root.setAttribute('data-active-account', 'original-account')
      page.picker.onchange = () => {
        selections++
        page.picker.files = []
      }
    }
    restore('original')
    const pages = {
      async begin() {
        return { tab: 2, anchor: 1, win: 1, group: 2 }
      },
      async execute(_, input, guard) {
        guard()
        const result =
          input.mode === 'upload' ? await page.upload(input) : await page.run(input.detail, input)
        return { ...structuredClone(result), documentId }
      },
      async show() {},
      async minimize() {},
      async check() {},
      async close() {},
    }
    const hooks = {
      access: () => 'auto',
      changed() {},
      notify() {},
      async save(state) {
        saved = structuredClone(state)
        assert.doesNotMatch(
          JSON.stringify(saved ?? {}),
          /private|Paper boat|abcdef0123|AQI=|original-account/,
        )
      },
    }
    let driver = new Driver(pages, hooks, '0.0.1')
    t.after(() => driver.interrupt('expired'))
    async function cmd(op, ...args) {
      const sent = host.cli([op, ...(task ? [task] : []), ...args])
      for (let i = 0; i < (op === 'wait' ? 2 : 1); i++) {
        const req = await peer.receive()
        peer.reply(req, await driver.dispatch(req))
      }
      return sent
    }
    task = (await cmd('start', url, 'Check draft', '--interact')).task
    const upload = async (id) => cmd('upload', (await cmd('refs', 'file')).controls[0].ref, id, file)
    assert.equal((await upload('image')).upload, 'unknown')
    page.preview()
    assert.equal((await cmd('pin')).pin.asset.id, assetId)
    assert.equal((await upload('another')).code, 'unknown')
    assert.equal((await cmd('finish')).kept, true)
    const state = structuredClone(saved)
    assert.match(state.pendingUpload.pinAssetDigest, /^[a-f0-9]{64}$/)
    await host.stop()
    await driver.interrupt('expired')
    peer = await host.start(host.profile, host.proof)
    assert.equal((await peer.receive()).paired, true)
    driver = new Driver(pages, hooks, '0.0.1')
    restore('restored')
    await driver.recover(state)
    for (const op of ['take', 'give']) await driver.intent({ op, task, round: driver.task.round })
    assert.equal((await cmd('wait')).state, 'running')
    const photo = page.preview()
    const read = await cmd('pin')
    assert.equal(read.ok, true, JSON.stringify(read))
    assert.equal(read.pin.asset.id, assetId)
    assert.equal(read.pin.asset.status, 'preview')
    assert.equal(read.pin.description.value, 'Fold one\n\nFold two')
    assert.equal(read.pin.altText.value, 'Blue boat')
    assert.deepEqual(read.pin.destination, {
      status: 'value',
      value: 'https://example.test/?key=private',
    })
    assert.doesNotMatch(
      JSON.stringify(read),
      /private-draft|private\.png|sig=|pinDraft|pinObject|pinAssetDigest|original-account/,
    )
    assert.equal((await cmd('status')).upload, 'unknown')
    page.output.textContent = rejected ? '图片上传失败' : 'Upload complete'
    page.root.setAttribute('data-active-account', 'different-account')
    assert.equal((await cmd('pin')).pin.asset.status, rejected ? 'unknown' : 'preview')
    assert.equal((await cmd('expect', '--resume', '1')).upload, 'unknown')
    page.root.setAttribute('data-active-account', 'original-account')
    page.root.dataset.draftId = 'other-draft'
    assert.equal((await cmd('pin')).pin.asset.status, rejected ? 'unknown' : 'preview')
    page.root.dataset.draftId = 'private-draft'
    assert.equal((await cmd('pin')).pin.asset.status, outcome)
    photo.src = image.replace('6789.png', '6781.png')
    assert.equal((await cmd('pin')).pin.asset.status, rejected ? 'unknown' : 'preview')
    assert.equal((await cmd('expect', '--resume', '1')).upload, 'unknown')
    assert.equal((await cmd('finish')).kept, true)
    photo.src = image
    const result = await cmd('expect', '--resume', '1')
    assert.equal(result.outcome, outcome, JSON.stringify(result))
    if (rejected) assert.equal(result.code, 'upload_failed')
    else assert.equal((await upload('duplicate')).code, 'duplicate_file')
    assert.equal((await cmd('status')).upload, undefined)
    assert.equal((await cmd('finish')).kept, false)
    assert.equal(selections, 1)
  })
}
