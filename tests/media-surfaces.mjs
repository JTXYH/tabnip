import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { html as draft } from './pin-draft.mjs'

// All URLs are intercepted inside the disposable browser. No live account or post.
export async function mediaSurfaces({ ctx, local, start, dir }) {
  const origin = 'https://editor.example.test'
  const name = 'notebook-cover-12.31.png'
  const path = join(dir, name)
  const url = origin + '/gallery'
  const labels = '<button aria-label="Uploaded image" id="main"><span class="picture"></span></button>'
  await local(
    url,
    `
    <style>.picture{display:block;width:160px;height:240px;background-size:cover}</style>
    <main data-draft-id="a"><input type="file" hidden><textarea></textarea>
      ${labels}<button>Edit</button><output>Changes saved</output></main>
    <script>window.activity=0;for(const type of ['click','change','input'])document.addEventListener(type,()=>activity++)</script>`,
  )
  const first = await start(url)
  const { page, cli } = first
  const png = await page.evaluate(async () => {
    const c = document.createElement('canvas')
    c.width = 1000
    c.height = 1500
    const g = c.getContext('2d')
    g.fillStyle = '#2359ac'
    g.fillRect(0, 0, c.width, c.height)
    g.fillStyle = '#be420f'
    g.fillRect(999, 1499, 1, 1)
    const blob = await new Promise((done) => c.toBlob(done))
    window.src = URL.createObjectURL(blob)
    document.querySelector('.picture').style.backgroundImage = 'url("' + src + '")'
    return c.toDataURL().split(',')[1]
  })
  await writeFile(path, Buffer.from(png, 'base64'))
  const check = () => cli('attachments', '--match', path)
  const match = async (kind = 'background') => {
    const result = await check()
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.deepEqual(result.attachment, {
      status: 'preview',
      kind,
      width: 1000,
      height: 1500,
      pixels: 'match',
    })
    assert.doesNotMatch(JSON.stringify(result), /blob:|base64|notebook-cover|digest|image\.png/)
  }
  await match()
  const observation = await cli('attachments')
  assert.deepEqual(observation.attachment, {
    status: 'preview',
    kind: 'background',
    width: 1000,
    height: 1500,
  })
  await page.evaluate(() => {
    const main = document.querySelector('main')
    main.insertAdjacentHTML(
      'beforeend',
      '<div role="progressbar" aria-label="Character count"></div><button aria-label="Layer 1"><img alt="Preview"></button><button aria-label="图层 2"><canvas></canvas></button><img class="avatar" alt="Profile"><canvas aria-hidden="true"></canvas>',
    )
    for (const img of main.querySelectorAll('img')) img.src = src
  })
  await match()
  await page.evaluate(() => {
    document.querySelector('main').append(document.getElementById('main').cloneNode(true))
  })
  const two = await check()
  assert.deepEqual(two.attachment, { status: 'ambiguous', pixels: 'unavailable' }, JSON.stringify(two))
  assert.match(two.message, /uniquely|唯一/)
  await page.evaluate(() => {
    const main = document.querySelector('main')
    main.lastElementChild.remove()
    main.insertAdjacentHTML('beforeend', '<img alt="Another photo">')
    main.lastElementChild.src = src
  })
  assert.equal((await check()).attachment?.status, 'ambiguous')
  await page.evaluate(() => {
    document.querySelector('main').lastElementChild.remove()
    const dlg = document.createElement('dialog')
    dlg.innerHTML =
      '<button aria-label="预览"><span class="picture"></span></button><button aria-label="图层 1"><img alt="Preview"></button><output>3/10</output>'
    dlg.querySelector('img').src = src
    dlg.querySelector('.picture').style.backgroundImage = 'url("' + src + '")'
    document.body.append(dlg)
    dlg.showModal()
  })
  await match()
  await page.evaluate(() => document.querySelector('dialog').remove())
  await page.evaluate(() => {
    const panel = document.createElement('section')
    panel.setAttribute('role', 'dialog')
    panel.style.cssText = 'position:fixed;inset:10px;z-index:10;background:white'
    panel.innerHTML =
      '<button aria-label="Image preview"><canvas width="83" height="42"></canvas></button>'
    document.body.append(panel)
  })
  assert.equal((await check()).attachment?.status, 'ambiguous')
  await page.evaluate(() => document.querySelector('section button').focus())
  const active = await cli('attachments')
  assert.deepEqual(
    active.attachment,
    { status: 'preview', kind: 'canvas', width: 83, height: 42 },
    JSON.stringify(active),
  )
  assert.equal((await check()).attachment?.pixels, 'different')
  await page.evaluate(() => document.querySelector('section').remove())
  await match()
  let requests = 0
  await ctx.route(origin + '/image.png', (route) => {
    requests++
    return route.fulfill({ contentType: 'image/png', body: Buffer.from(png, 'base64') })
  })
  await page.evaluate(() => {
    const box = document.querySelector('.picture')
    box.style.backgroundImage = 'url("/image.png")'
    return new Promise((r) => requestAnimationFrame(() => r()))
  })
  await page.waitForFunction(() =>
    performance.getEntriesByType('resource').some((e) => e.name.endsWith('/image.png')),
  )
  const count = requests
  const missing = await check()
  assert.deepEqual(
    missing.attachment,
    { status: 'unavailable', kind: 'background', pixels: 'unavailable' },
    JSON.stringify(missing),
  )
  assert.match(missing.message, /background preview|背景图/)
  assert.equal(requests, count)
  await page.evaluate(async () => {
    const img = new Image()
    img.src = '/image.png'
    img.style.opacity = '0'
    const wrap = document.createElement('div')
    wrap.append(img)
    document.querySelector('#main').append(wrap)
    await img.decode()
  })
  const prior = requests
  await match()
  assert.equal(requests, prior)
  await page.evaluate(() =>
    document.querySelector('#main img').parentElement.setAttribute('data-asset-id', 'other'),
  )
  const foreign = await check()
  assert.equal(foreign.attachment?.status, 'unavailable', JSON.stringify(foreign))
  await page.evaluate(() =>
    document.querySelector('#main img').parentElement.removeAttribute('data-asset-id'),
  )
  await match()
  assert.equal(requests, prior)
  await page.evaluate(() => (document.querySelector('#main img').src = src))
  assert.equal((await check()).ok, false)
  assert.equal(await page.evaluate(() => window.activity), 0)
  assert.equal((await cli('finish')).kept, false)
  console.log(
    'CSS blob, labelled layers, duplicate rejection and a same-editor decoder passed without new network requests',
  )

  // Exercise the existing structured receipt against the same CSS surface.
  // All draft data is synthetic. A restored preview has no upload authority.
  const saved = 'https://www.pinterest.com/pin-creation-tool/?draft=local-layer'
  const layer = '<button aria-label="为创建 Pin 图上传的图片"><span class="paper"></span></button>'
  await local(
    saved,
    '<style>.paper{display:block;width:120px;height:180px;background-image:url("data:image/png;base64,' +
      png +
      '")}</style>' +
      draft.replace(
        '<output></output>',
        layer + '<button>编辑 Pin 图</button><output>更改已保存！</output>',
      ),
  )
  const restored = await start(saved)
  const verifyDraft = async () => {
    const receipt = await restored.cli('pin', '--timing')
    assert.deepEqual(
      receipt.pin?.asset,
      { status: 'preview', width: 1000, height: 1500 },
      JSON.stringify(receipt),
    )
    assert.equal(receipt.issues, undefined)
    const image = await restored.cli('attachments', '--match', path)
    assert.equal(image.attachment?.pixels, 'match', JSON.stringify(image))
    assert.equal(image.upload, undefined)
  }
  await verifyDraft()
  await restored.page.reload()
  await verifyDraft()
  await restored.page.evaluate((layer) => {
    const dialog = document.createElement('dialog')
    dialog.innerHTML =
      layer +
      '<button aria-label="图层 1"><canvas></canvas></button><output>3/10</output><output>更改已保存！</output>'
    document.body.append(dialog)
    dialog.showModal()
  }, layer)
  await verifyDraft()
  await restored.page.evaluate(
    (layer) => document.querySelector('dialog').insertAdjacentHTML('beforeend', layer),
    layer,
  )
  const conflict = await restored.cli('pin', '--timing')
  assert.equal(conflict.pin?.asset.status, 'unknown', JSON.stringify(conflict))
  assert.ok(conflict.issues.includes('pin_media_ambiguous'))
  assert.equal((await restored.cli('finish')).kept, false)
  console.log(
    'Restored draft and design modal shared the pixel reader without crediting an old save as an upload',
  )

  const delayed = saved + '-delayed'
  await local(
    delayed,
    draft.replace('<main ', '<main data-current-account="fixture" ') +
      `<script>
      window.changes=window.posts=0
      document.querySelector('input[type=file]').onchange=({target})=>{
        changes++
        const src=URL.createObjectURL(target.files[0])
        target.value=''
        document.querySelector('main').insertAdjacentHTML('beforeend','${layer}<button onclick="window.posts++">Publish</button>')
        const paper=document.querySelector('.paper')
        paper.style.cssText='display:block;width:120px;height:180px'
        paper.style.backgroundImage='url("'+src+'")'
        document.querySelector('output').textContent='Changes saved'
      }
    </script>`,
  )
  const live = await start(delayed, true)
  const input = live.observation.page.controls.find((c) => c.role === 'file')
  const pending = await live.cli('upload', input.ref, 'only', path)
  assert.equal(pending.upload, 'unknown', JSON.stringify(pending))
  const preview = await live.cli('pin', '--timing')
  assert.deepEqual(
    preview.pin?.asset,
    { status: 'preview', width: 1000, height: 1500 },
    JSON.stringify(preview),
  )
  assert.ok(preview.issues?.includes('pin_pixels_match'), JSON.stringify(preview))
  const picture = await live.cli('attachments', '--match', path)
  assert.equal(picture.attachment?.pixels, 'match', JSON.stringify(picture))
  assert.equal(picture.upload, 'unknown')
  assert.equal((await live.cli('finish')).kept, true)
  await live.page.locator('output').evaluate((el) => (el.textContent = 'Image upload complete'))
  const complete = await live.cli('expect', '--resume', '3')
  assert.equal(complete.outcome, 'uploaded', JSON.stringify(complete))
  assert.deepEqual(await live.page.evaluate(() => [changes, posts]), [1, 0])
  assert.equal((await live.cli('finish')).kept, false)
  console.log(
    'A CSS-only draft without an asset ID waited for independent completion after a precise match',
  )

  for (const mode of ['image', 'background', 'plain', 'busy']) {
    const action = origin + '/upload/' + mode
    await local(
      action,
      `<div role="dialog" data-draft-id="first"><input type="file" aria-label="Media" hidden>
    <textarea>Description</textarea><button onclick="window.posts++">Post</button>
    <div role="progressbar" aria-label="Character count"></div><output></output>
    <script>window.changes=window.posts=0
    document.querySelector('input').onchange=e=>{
      changes++
      const file=e.target.files[0]
      e.target.value=''
      const group=document.createElement('${mode === 'plain' ? 'section' : 'figure'}')
      group.setAttribute('aria-busy','true')
      group.innerHTML='<button aria-label="Edit '+file.name+'"></button><button aria-label="Remove '+file.name+'"></button><button>Add description</button>'
      const surface=document.createElement('${mode === 'background' ? 'div' : 'img'}')
      surface.setAttribute('aria-label','Preview of '+file.name)
      surface.style.cssText='display:block;width:140px;height:210px'
      const src=URL.createObjectURL(file)
      if(surface.tagName==='IMG')surface.src=src
      else surface.style.backgroundImage='url("'+src+'")'
      group.prepend(surface)
      document.querySelector('[role=dialog]').append(group)
      if('${mode}'!=='busy')setTimeout(()=>group.removeAttribute('aria-busy'),300)
    }</script></div>`,
    )
    const target = await start(action, true)
    const run = target.cli
    const picker = target.observation.page.controls.find((c) => c.role === 'file')
    const result = await run('upload', picker.ref, 'first', path)
    if (mode === 'busy') {
      assert.equal(result.upload, 'unknown', JSON.stringify(result))
      assert.ok(result.issues.includes('upload_busy'))
      assert.equal((await run('finish')).kept, true)
      const waiting = await run('attachments', '--match', path)
      assert.equal(waiting.upload, 'unknown', JSON.stringify(waiting))
      assert.deepEqual(waiting.attachment, { status: 'busy', pixels: 'unavailable' })
      assert.match(waiting.message, /processing|处理/)
      await target.page.locator('figure').evaluate((el) => el.removeAttribute('aria-busy'))
      const comparison = await run('attachments', '--match', path)
      assert.equal(comparison.attachment.pixels, 'match')
      assert.equal(comparison.upload, 'unknown')
      await target.page.locator('output').evaluate((el) => (el.textContent = 'Image upload complete'))
      assert.equal((await run('expect', '--resume', '3')).outcome, 'uploaded')
    } else {
      assert.equal(result.outcome, 'attached', JSON.stringify(result))
      assert.equal(result.submission, undefined)
    }
    const pixels = await run('attachments', '--match', path)
    assert.equal(pixels.attachment?.pixels, 'match', JSON.stringify(pixels))
    assert.deepEqual(await target.page.evaluate(() => [changes, posts]), [1, 0])
    assert.equal((await run('finish')).kept, false)
  }
  console.log(
    'One selection per editor, delayed image and background attachment, real busy and independent completion passed',
  )
}
