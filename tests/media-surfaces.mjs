import { assertHeldAttachment, finishPending } from './attachment-hold.mjs'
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

  for (const kind of ['image', 'background']) {
    const address = origin + '/renditions/' + kind
    const original = 'data:image/png;base64,' + png
    const element =
      kind === 'image'
        ? '<img alt="Image preview" src="' + original + '">'
        : '<span role="img" aria-label="Uploaded image" style="display:block;width:120px;height:180px;background-image:url(' +
          original +
          ')"></span>'
    const other =
      kind === 'image'
        ? '<section role="search"><input type="search"><div role="progressbar" aria-label="Suggestions"></div></section>'
        : '<button role="combobox" aria-controls="choices" aria-busy="true">Category</button><ul id="choices" role="listbox"></ul>'
    await local(
      address,
      '<main data-draft-id="draft-one" data-current-account="writer"><input type="file" hidden><textarea></textarea><figure data-asset-id="original-object" data-file-name="' +
        name +
        '">' +
        element +
        '</figure>' +
        other +
        '<output>Changes saved</output></main><script>window.writes=0;for(const type of ["input","change","click"])document.addEventListener(type,()=>writes++)</script>',
    )
    const task = await start(address)
    const compare = () => task.cli('attachments', '--match', path)
    const change = async (page) => {
      await page.evaluate(async () => {
        const node = document.querySelector('figure').firstElementChild
        const canvas = document.createElement('canvas')
        canvas.width = 1000
        canvas.height = 1500
        const g = canvas.getContext('2d')
        g.fillStyle = '#2359ac'
        g.fillRect(0, 0, 1000, 1500)
        const url = canvas.toDataURL()
        if (node.tagName === 'IMG') {
          node.src = url
          await node.decode()
        } else node.style.backgroundImage = 'url("' + url + '")'
      })
    }
    const conflict = (r, known) => {
      assert.equal(r.ok, false, JSON.stringify(r))
      assert.equal(r.code, 'unconfirmed')
      assert.equal(r.attachment.pixels, 'different')
      assert.equal(r.attachment.asset, known ? 'same_id' : undefined)
      assert.equal(r.attachment.width, 1000)
      assert.equal(r.attachment.height, 1500)
      assert.equal(r.upload, undefined)
      assert.doesNotMatch(JSON.stringify(r), /original-object|draft-one|assetKey|base64/)
      if (known) assert.match(r.message, /asset ID|素材编号/)
    }
    await change(task.page)
    conflict(await compare(), false)
    await task.page.reload()
    const exact = await compare()
    assert.equal(exact.attachment?.pixels, 'match', JSON.stringify(exact))
    await task.page.reload()
    await change(task.page)
    conflict(await compare(), true)
    await task.page.locator('main').evaluate((el) => (el.dataset.activeAccount = 'conflicting'))
    const ambiguousOwner = await compare()
    assert.equal(ambiguousOwner.code, 'stale', JSON.stringify(ambiguousOwner))
    assert.equal(ambiguousOwner.attachment, undefined)
    await task.page.locator('main').evaluate((el) => el.removeAttribute('data-active-account'))
    await task.page.evaluate((kind) => {
      if (kind === 'image') document.querySelector('main').dataset.currentAccount = 'another'
      else document.querySelector('figure').dataset.assetId = 'other-object'
    }, kind)
    conflict(await compare(), false)
    await task.page.reload()
    assert.equal((await compare()).attachment.pixels, 'match')
    await change(task.page)
    await task.page.evaluate((kind) => {
      if (kind === 'image') document.querySelector('main').dataset.draftId = 'draft-two'
      else
        document
          .querySelector('main')
          .insertAdjacentHTML('beforeend', '<span data-asset-id="original-object">Other item</span>')
    }, kind)
    conflict(await compare(), false)
    assert.equal(await task.page.evaluate(() => writes), 0)
    assert.equal((await task.cli('finish')).kept, false)
    const fresh = await start(address)
    await change(fresh.page)
    conflict(await fresh.cli('attachments', '--match', path), false)
    assert.equal((await fresh.cli('finish')).kept, false)
  }
  console.log(
    'Independent image and background IDs survived same-draft reload only after exact proof. One altered pixel stayed different. No writes.',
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
        layer +
          '<button>编辑 Pin 图</button><output>更改已保存！</output>' +
          '<section role="search"><input type="search"><div role="progressbar" aria-label="Search results" style="height:4px"></div></section>',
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
  await restored.page.locator('main').evaluate((el) => el.append(document.createElement('progress')))
  const unbound = await restored.cli('attachments')
  assert.deepEqual(unbound.issues, ['upload_busy', 'progress_unbound'], JSON.stringify(unbound))
  const unboundDraft = await restored.cli('pin', '--timing')
  assert.deepEqual(unboundDraft.issues, unbound.issues, JSON.stringify(unboundDraft))
  assert.equal(unboundDraft.pin?.asset.status, 'unknown')
  await restored.page.locator('progress').evaluate((el) => el.remove())
  await restored.page.evaluate((layer) => {
    const dialog = document.createElement('dialog')
    dialog.innerHTML =
      layer +
      '<button role="combobox" aria-controls="options" aria-busy="true">Category</button><ul id="options" role="listbox"></ul>' +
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
      assert.ok(result.issues.includes('attachment_busy'), JSON.stringify(result))
      assert.equal((await run('finish')).kept, true)
      const fast = await run('attachments')
      assert.deepEqual(fast.issues, ['upload_busy', 'attachment_busy'])
      const waiting = await run('attachments', '--match', path)
      assert.equal(waiting.upload, 'unknown', JSON.stringify(waiting))
      assert.deepEqual(waiting.attachment, { status: 'busy', pixels: 'unavailable' })
      assert.deepEqual(waiting.issues, fast.issues)
      assert.match(waiting.message, /processing|处理/)
      await target.page.locator('figure').evaluate((el) => el.removeAttribute('aria-busy'))
      const comparison = await run('attachments', '--match', path)
      assert.equal(comparison.attachment.pixels, 'match')
      assert.equal(comparison.upload, 'unknown')
      await target.page.locator('output').evaluate((el) => (el.textContent = 'Image upload complete'))
      assert.equal((await run('expect', '--resume', '3')).outcome, 'uploaded')
    } else {
      assertHeldAttachment(result)
      assert.equal(result.submission, undefined)
    }
    const pixels = await run('attachments', '--match', path)
    assert.equal(pixels.attachment?.pixels, 'match', JSON.stringify(pixels))
    assert.deepEqual(await target.page.evaluate(() => [changes, posts]), [1, 0])
    if (mode === 'busy') assert.equal((await run('finish')).kept, false)
    else await finishPending(run)
  }
  console.log(
    'One selection per editor, delayed image and background attachment, real busy and independent completion passed',
  )
  await selectionCases(local, start, origin, path)
}

// The paired CLI must keep ownership when the site consumes a picker,
// replaces it in a dialog or assigns the first ID to an empty editor.
async function selectionCases(local, start, origin, art) {
  const sceneClip = join(process.cwd(), 'tests/fixtures/portrait.webm')
  for (const shape of ['toolbar', 'card', 'popup', 'sheet', 'nested', 'canvas', 'mixed', 'draft']) {
    const movie = shape === 'toolbar' || shape === 'card'
    const nested = shape === 'nested'
    const popup = shape === 'popup' || shape === 'sheet' || nested
    const pin = shape === 'canvas' || shape === 'mixed'
    const address =
      (pin
        ? 'https://www.pinterest.com/pin-creation-tool/'
        : shape === 'popup' || shape === 'toolbar'
          ? 'https://x.com/compose/post'
          : origin + '/editor') +
      '?fixture=' +
      shape
    const dialog = movie || popup
    const opening =
      (nested ? '<div role="dialog" aria-modal="true"><div>' : '') +
      (dialog ? '<section role="dialog">' : '<main role="form">')
    const closing = (dialog ? '</section>' : '</main>') + (nested ? '</div></div>' : '')
    const heading = '<header data-active-account="@writer">@writer</header>'
    const other = popup
      ? '<form><input type=file hidden aria-label="Background"><textarea>Background</textarea><progress></progress><output>Image upload complete</output></form>'
      : ''
    const accept = shape === 'mixed' ? 'image/*,video/*' : shape === 'draft' ? '.png,video/*' : 'image/*'
    const input =
      '<input type=file hidden aria-label="Choose file"' +
      (movie ? '' : ' accept="' + accept + '"') +
      '>'
    const caption =
      shape === 'toolbar'
        ? '<textarea maxlength="32">Sea wind</textarea><div role="toolbar"><div role="progressbar" aria-valuenow="25" aria-valuemax="100" style="height:6px"></div><output>24</output></div>'
        : '<input name="title" aria-label="Title"><textarea name="description" aria-label="Description">Sea wind</textarea>'
    await local(
      address,
      heading +
        other +
        opening +
        caption +
        input +
        '<div id="slot"></div><button type=button onclick="window.posts++">Publish</button>' +
        closing +
        `<script>
        window.changes=window.posts=window.other=0
        const pick=document.querySelector('[aria-label="Choose file"]')
        const root=pick.parentElement, slot=document.querySelector('#slot')
        const back=document.querySelector('form input')
        if(back) back.onchange=()=>other++
        pick.onchange=()=>{
          changes++
          const file=pick.files[0], src=URL.createObjectURL(file)
          pick.value=''
          if(${movie}){
            slot.innerHTML='<button>Remove video</button><video muted preload="metadata" style="width:70px"></video><output>'+file.name+'：<strong>處理中</strong></output>'
            if('${shape}'==='card'){
              slot.setAttribute('role','group')
              slot.innerHTML+='<div role="progressbar" aria-valuenow="70" aria-valuemax="100" style="height:4px"></div>'
            }
            slot.querySelector('video').src=src
            return
          }
          if('${shape}'==='popup'||${nested}) pick.remove()
          else if('${shape}'==='sheet') pick.replaceWith(pick.cloneNode())
          else {
            pick.remove()
            root.dataset.draftId='fresh'
            history.replaceState(null,'',location.pathname+'?draft=fresh')
            root.insertAdjacentHTML('beforeend','<div role="complementary"><ul><li data-draft-id="archived"><span role="status">正在上传 12%</span><progress max="100" value="12"></progress></li></ul></div>')
          }
          slot.dataset.assetId='new-object'
          const name=file.name
          if(${pin}){
            slot.innerHTML='<button aria-label="为创建 Pin 图上传的图片"><span style="display:block;width:120px;height:180px"></span></button><button>编辑 Pin 图</button>'
            slot.querySelector('span').style.backgroundImage='url("'+src+'")'
          }else{
            slot.innerHTML='<img width=110 alt="Preview of '+name+'"><button aria-label="Edit '+name+'"></button><button aria-label="Remove '+name+'"></button><button>Add description</button>'
            slot.querySelector('img').src=src
          }
          slot.insertAdjacentHTML('beforeend','<output>更改已保存！</output>')
        }
      </script>`,
    )
    const t = await start(address, true)
    const controls = (await t.cli('refs', 'file')).controls
    const picker = controls.find((c) => c.label === 'Choose file')
    assert.ok(picker, JSON.stringify(controls))
    if (popup) {
      assert.equal(controls.length, nested ? 1 : 2)
      assert.equal(picker.inDialog, true)
    }
    const measure = async (...args) => {
      const start = performance.now()
      const r = await t.cli(...args)
      console.log(
        shape,
        args[0],
        Math.round(performance.now() - start) + 'ms',
        r.outcome,
        r.issues ?? [],
      )
      assert.equal(r.submission, undefined)
      assert.doesNotMatch(
        JSON.stringify(r.attachmentCheck ?? {}),
        /@writer|blob:|\.png|\.webm|new-object/,
      )
      return r
    }
    const first = await measure('upload', picker.ref, 'one', movie ? sceneClip : art)
    if (movie) {
      assert.equal(first.upload, 'unknown', JSON.stringify(first))
      assert.ok(first.issues.includes('video_processing'))
      await t.page.locator('strong').evaluate((el) => (el.textContent = '已備妥'))
    }
    if (shape === 'card') {
      const active = await measure('expect', '--resume', '1')
      assert.equal(active.upload, 'unknown')
      const held = await measure('attachments')
      assert.equal(held.attachmentCheck.blocked, 1)
      assert.equal(held.attachmentCheck.meter.location, 'attachment')
      assert.equal(held.attachmentCheck.meter.value, 'incomplete')
      await t.page
        .locator('[role=progressbar]')
        .evaluate((el) => el.setAttribute('aria-valuenow', '100'))
    }
    const preview = await measure('attachments', ...(movie ? [] : ['--match', art]))
    assert.equal(preview.attachment?.status, 'preview', JSON.stringify(preview))
    if (movie) {
      assert.equal(preview.attachmentCheck.video, 'ready')
      assert.equal(preview.attachmentCheck[shape === 'toolbar' ? 'quotas' : 'terminal'], 1)
      assert.equal(preview.upload, 'unknown')
    } else {
      assert.equal(preview.attachment.pixels, 'match')
      if (popup) {
        assert.equal(preview.attachmentCheck.scope, 'selection')
        assert.equal(preview.attachmentCheck.selection, shape === 'sheet' ? 'replaced' : 'removed')
        assertHeldAttachment(first)
      } else {
        assert.equal(first.upload, 'unknown')
        assert.equal(preview.upload, 'unknown')
        assert.equal(preview.attachmentCheck.draft, 'new')
        assert.equal(preview.attachmentCheck.receipts, 0)
        if (pin) {
          const check = await measure('pin', '--timing')
          assert.equal(check.pin.asset.status, 'preview')
          assert.equal(check.upload, 'unknown')
        }
        // A genuine moving signal in the same slot wins over an apparent
        // success, even though the still image can already be compared.
        await t.page.locator('#slot').evaluate((el) => {
          el.querySelector('output').textContent = 'Image upload complete'
          const transfer = document.createElement('p')
          transfer.id = 'transfer'
          transfer.textContent = 'Processing 48%'
          el.append(transfer)
        })
        const busy = await measure('attachments', '--match', art)
        assert.equal(busy.ok, false)
        assert.equal(busy.upload, 'unknown')
        assert.equal(busy.attachment.status, 'busy')
        assert.equal(busy.attachment.pixels, 'match')
        assert.equal(busy.attachmentCheck.activity, 'text')
        const blocked = await measure('expect', '--resume', '1')
        assert.equal(blocked.upload, 'unknown')
        assert.ok(blocked.issues.includes('transfer_active'))
        assert.equal((await t.cli('finish')).kept, true)
        await t.page.locator('#transfer').evaluate((el) => el.remove())
        if (!pin) {
          // A one-pixel change is not an exact match. A derivative may
          // inherit only the ID learned from two earlier exact reads.
          await t.page.locator('#slot img').evaluate(async (el) => {
            const c = document.createElement('canvas')
            c.width = el.naturalWidth
            c.height = el.naturalHeight
            const g = c.getContext('2d')
            g.drawImage(el, 0, 0)
            g.fillStyle = '#fff'
            g.fillRect(0, 0, 1, 1)
            el.src = URL.createObjectURL(await new Promise((done) => c.toBlob(done)))
            await el.decode()
          })
          const converted = await measure('attachments', '--match', art)
          assert.equal(converted.attachment.pixels, 'different')
          assert.equal(converted.attachment.asset, 'same_id')
          assert.equal(converted.upload, 'unknown')
          assert.equal(converted.ok, false)
        }
      }
    }
    const result =
      first.ok || first.evidence?.attachment === 'confirmed'
        ? first
        : await measure('expect', '--resume', '2')
    if (dialog) assertHeldAttachment(result)
    else assert.equal(result.outcome, 'uploaded', JSON.stringify(result))
    const counts = await t.page.evaluate(() => [changes, posts, other])
    assert.deepEqual(counts, [1, 0, 0])
    if (dialog) await finishPending(t.cli)
    else assert.equal((await t.cli('finish')).kept, false)
  }
  console.log(
    'Eight editor transitions, exactly eight selections, zero submissions or background changes.',
  )
}
