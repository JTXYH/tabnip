import { assertHeldAttachment, assertReservation, finishPending } from './attachment-hold.mjs'
// Use the paired CLI and the real extension. Only synthetic pages and files.
import assert from 'node:assert/strict'
import { cp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { environment } from './native.mjs'
import { disposableSession, restartTestWorker } from './disposable-session.mjs'
import { popup } from './popup.mjs'
import { muteNotifications, waitForConnection } from './settings.mjs'
import { evidenceScenarios, checkEvidence, restartEditor } from './evidence-browser.mjs'
import { mediaSurfaces } from './media-surfaces.mjs'
import { indicatorScenarios, bindingScenarios } from './indicator-browser.mjs'
import { actionEditor } from './stability.mjs'

assert.equal(process.env.TABNIP_ISOLATED_TEST, '1')
assert.equal(process.platform, 'darwin')
const e = await environment()
let ctx
try {
  const ext = join(e.dir, 'extension')
  await cp(resolve('dist/extension'), ext, { recursive: true })
  ctx = await e.browser(ext)
  let worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker', { timeout: 8000 }))
  await muteNotifications(worker)
  const id = new URL(worker.url()).host
  assert.equal((await e.cli(['install', id, '--link'])).linked, true)
  const exe = join(e.dir, '.local/bin/tabnip')
  const run = (args, data = '') => e.cli(args, data, exe)
  const origin = 'https://workbench.test:8443'
  const { daily, group, unchanged, firstRead } = await disposableSession(ctx, worker, origin)
  const ui = await popup(ctx, worker, e.dir)
  await ui.open()
  await ui.until('!!document.getElementById("connect")')
  await ui.click('connect')
  await ui.until('!!document.getElementById("confirmPair")')
  await ui.click('confirmPair')
  await ui.until('document.body.dataset.phase==="idle"')
  assert.equal((await run(['doctor'])).automatic, true)
  const local = (url, body) =>
    ctx.route(url, (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8">' + body }),
    )
  async function start(url, write = false) {
    const state = await run(['start', url, 'Local recovery check', ...(write ? ['--interact'] : [])])
    assert.equal(state.state, 'running', JSON.stringify(state))
    const { task } = state
    const cli = (op, ...args) => run([op, task, ...args])
    const batch = (id, plan) => run(['batch', task, id], JSON.stringify(plan))
    const observation = await firstRead(url, () => cli('read'))
    const page = ctx.pages().find((p) => p.url() === url)
    assert.ok(page)
    return { cli, batch, task, page, observation }
  }
  const url = origin + '/edit'
  const gallery = 'https://gallery.test/preview'
  await local(
    url,
    `<h1>Editor</h1>
    <button id="toggle" aria-expanded="false" aria-controls="options">Details</button>
    <details><summary>Delivery</summary><p>Pickup or post</p></details>
    <section hidden id="options"><input aria-label="Title"><select aria-label="Priority"><option>Low</option><option>High</option></select></section>
    <output></output>
    <button id="send">Publish</button>
    <script>
    window.events=[]
    const panel=document.querySelector('section'),field=document.querySelector('input')
    const toggle=document.getElementById('toggle')
    toggle.onclick=()=>{
      events.push('clicked')
      setTimeout(()=>{
        panel.hidden=false
        toggle.setAttribute('aria-expanded','true')
      },80)
    }
    field.oninput=()=>{
      events.push('edit')
      const value=field.value
      field.value=''
      field.setAttribute('aria-busy','true')
      setTimeout(()=>{field.value=value;field.removeAttribute('aria-busy')},140)
    }
    document.querySelector('select').onchange=()=>events.push('select')
    document.getElementById('send').onclick=()=>{
      events.push('post')
      document.querySelector('output').textContent='Saved'
    }
    </script>`,
  )
  await local(
    gallery,
    `<div data-draft-id="123"><h1>Draft</h1>
    <input type="file" hidden aria-label="Attachment">
    <button aria-label="Uploaded image"><canvas width="1100" height="1200"></canvas></button>
    <button>Edit</button></div><script>
      window.edits=0
      document.addEventListener('change',()=>edits++)
      document.addEventListener('input',()=>edits++)
      document.addEventListener('click',()=>edits++)
    </script>`,
  )
  const first = await start(url, true)
  const other = await start(gallery)
  const { cli, page } = first
  const trigger = first.observation.page.controls.find((c) => c.label === 'Details')
  // The same control becomes available after a temporary blocking layer.
  await page.evaluate(() => {
    const cover = document.createElement('div')
    cover.style.cssText = 'position:fixed;inset:0;background:white;z-index:50'
    document.body.append(cover)
    setTimeout(() => cover.remove(), 275)
  })
  const ready = await cli('click', trigger.ref, 'details')
  assert.deepEqual(
    [ready.ok, ready.outcome, ready.effect],
    [true, 'ready', 'expanded'],
    JSON.stringify(ready),
  )
  assert.equal((await cli('click', trigger.ref, 'details')).code, 'duplicate')
  const edit = await first.batch('values', [
    ['fill', 'Title', 'Lake'],
    ['select', 'Priority', 'High'],
  ])
  assert.equal(edit.outcome, 'committed', JSON.stringify(edit))
  const title = (await cli('refs', 'Title')).controls[0]
  assert.equal((await cli('field', title.ref)).field.value, 'Lake')
  await page.evaluate(() =>
    setTimeout(
      () =>
        document
          .querySelector('output')
          .insertAdjacentHTML(
            'afterend',
            '<button aria-pressed="false" onclick="this.setAttribute(\'aria-pressed\',\'true\')">Later</button>',
          ),
      190,
    ),
  )
  const deferred = await first.batch('late', [['click', 'Later']])
  assert.equal(deferred.steps?.[0].effect, 'pressed', JSON.stringify(deferred))
  for (const change of ['expanded', 'collapsed']) {
    const summary = await first.batch('native-' + change, [['click', 'Delivery']])
    assert.equal(summary.steps?.[0].effect, change, JSON.stringify(summary))
    assert.equal(await page.locator('details').evaluate((el) => el.open), change === 'expanded')
  }
  console.log(
    'Delayed control lookup, occlusion, targeted disclosure and asynchronous field settlement passed',
  )

  // Non-compressible synthetic pixels force a multi-frame native stream.
  const png = await other.page.evaluate(() => {
    const canvas = document.querySelector('canvas'),
      g = canvas.getContext('2d')
    const image = g.createImageData(canvas.width, canvas.height)
    let seed = 41
    for (let i = 0; i < image.data.length; i += 4) {
      seed = (1664525 * seed + 1013904223) >>> 0
      image.data[i] = seed & 255
      image.data[i + 1] = (seed >>> 8) & 255
      image.data[i + 2] = (seed >>> 16) & 255
      image.data[i + 3] = 255
    }
    g.putImageData(image, 0, 0)
    return canvas.toDataURL().split(',')[1]
  })
  const path = join(e.dir, 'original.png')
  assert.ok(png.length > 1050000)
  await writeFile(path, Buffer.from(png, 'base64'))
  const inspect = () => other.cli('attachments', '--match', path)
  const result = await inspect()
  assert.deepEqual(
    result.attachment,
    { status: 'preview', kind: 'canvas', width: 1100, height: 1200, pixels: 'match' },
    JSON.stringify(result),
  )
  assert.ok(result.ok)
  assert.doesNotMatch(JSON.stringify(result), /digest|base64|original.png|blob:|selected/)
  await other.page.evaluate(() => {
    const ctx = document.querySelector('canvas').getContext('2d')
    ctx.fillStyle = '#ca0024'
    ctx.fillRect(1099, 1199, 1, 1)
  })
  const changed = await inspect()
  assert.deepEqual(
    [changed.ok, changed.attachment?.pixels],
    [false, 'different'],
    JSON.stringify(changed),
  )
  await other.page.evaluate(() => {
    document.querySelector('canvas').remove()
    document.querySelector('button').style.backgroundImage = 'url("data:image/png;base64,AAAA")'
  })
  const background = await other.cli('attachments')
  assert.deepEqual(
    background.attachment,
    { status: 'unavailable', kind: 'background' },
    JSON.stringify(background),
  )
  assert.equal((await inspect()).ok, false)
  const embedded = await other.page.evaluate(() => {
    const sample = document.createElement('canvas')
    sample.width = 256
    sample.height = 300
    const g = sample.getContext('2d')
    g.fillStyle = '#325bcc'
    g.fillRect(0, 0, 256, 300)
    const uri = sample.toDataURL()
    document.querySelector('button').style.backgroundImage = 'url("' + uri + '")'
    return uri.split(',')[1]
  })
  await writeFile(path, Buffer.from(embedded, 'base64'))
  const dataImage = await inspect()
  assert.deepEqual(
    dataImage.attachment,
    { status: 'preview', kind: 'background', width: 256, height: 300, pixels: 'match' },
    JSON.stringify(dataImage),
  )
  await other.page.evaluate(() =>
    document.querySelector('button').style.removeProperty('background-image'),
  )
  const buttonOnly = await other.cli('attachments')
  assert.deepEqual(
    buttonOnly.attachment,
    { status: 'unavailable', kind: 'control' },
    JSON.stringify(buttonOnly),
  )
  assert.deepEqual(
    await other.page.evaluate(() => [edits, document.querySelector('input').files.length]),
    [0, 0],
  )
  console.log(
    'Read-only local comparison matched a multi-frame image and detected one changed pixel. No input or file choice.',
  )
  const publish = (await cli('refs', 'Publish')).controls[0]
  assert.equal((await cli('click', publish.ref, 'once')).submission, 'unknown')
  const groups = () => worker.evaluate(async () => (await chrome.tabGroups.query({})).map((g) => g.id))
  const beforeClose = await groups()
  assert.equal(beforeClose.length, 3)
  assert.ok(beforeClose.includes(group))
  assert.equal((await cli('finish')).kept, true)
  assert.deepEqual(await groups(), beforeClose)
  assert.equal((await cli('click', publish.ref, 'newid')).ok, false)
  assert.deepEqual(await page.evaluate(() => events), ['clicked', 'edit', 'select', 'post'])
  const closed = await cli('finish', '--close-unconfirmed')
  assert.deepEqual(closed, { ok: true, kept: false, unresolved: 'submission' })
  assert.deepEqual(await cli('finish'), { ...closed, alreadyFinished: true })
  assert.equal(page.isClosed(), true)
  assert.equal((await groups()).length, 2)
  assert.ok(!other.page.isClosed() && !daily.isClosed())
  assert.equal((await other.cli('read')).ok, true)
  assert.equal((await other.cli('finish')).kept, false)
  assert.deepEqual(await groups(), [group])
  const end = await run(['doctor'])
  assert.equal(end.taskCount, 0)
  assert.equal(end.prepared, false)
  await unchanged()
  console.log(
    'Explicit close kept the unresolved receipt, isolated another task and closed only the empty workspace',
  )
  await local(origin + '/next', '<h1>Next document</h1><a href="/end">Continue</a>')
  await local(origin + '/end', '<h1>End</h1>')
  const next = await start(url, true)
  const opened = await next.cli('open', next.observation.page.view, 'second', origin + '/next')
  assert.equal(opened.effect, 'navigated', JSON.stringify(opened))
  const link = await next.batch('link', [
    ['click', 'Continue'],
    ['read', 'text'],
  ])
  assert.equal(link.steps?.[0].effect, 'navigated', JSON.stringify(link))
  assert.equal(link.text, 'End')
  assert.equal((await next.cli('finish')).kept, false)
  console.log('Automatic workspace restoration and exact same-origin navigation passed')
  for (const mode of ['single', 'batch', 'pointer']) {
    const accountPage = origin + '/account/' + mode
    const destination = accountPage + '-result'
    const menu =
      mode === 'batch'
        ? '<div role="menu"><button role="menuitem" data-account="next">@next</button></div>'
        : '<section role="menu"><button data-account="@next">@next</button></section>'
    await local(
      accountPage,
      '<header data-current-account>@previous</header>' +
        menu +
        '<script>sessionStorage.changes=0;document.querySelector("button").onclick=()=>{sessionStorage.changes++;setTimeout(()=>location.href="' +
        destination +
        '",100)}</script>',
    )
    await local(
      destination,
      '<header data-current-account aria-busy="true">@previous</header><script>setTimeout(()=>{document.querySelector("header").outerHTML="<header data-current-account=next>@next</header>"},350)</script>',
    )
    const target = await start(accountPage, true)
    const ref = target.observation.page.controls.find((c) => c.label === '@next').ref
    const sent =
      mode === 'batch'
        ? await target.batch('account', [['click', '@next']])
        : await target.cli('click', ref, 'account', ...(mode === 'pointer' ? ['--cdp'] : []))
    assert.equal(sent.code, 'dispatched', JSON.stringify(sent))
    const done = await target.cli('expect', '--resume', '5')
    assert.equal(done.outcome, 'ready', JSON.stringify(done))
    assert.equal(target.page.url(), destination)
    assert.equal(await target.page.locator('header').innerText(), '@next')
    assert.equal(await target.page.evaluate(() => sessionStorage.changes), '1')
    assert.equal((await target.cli('expect', '--resume', '1')).code, 'stale')
    assert.equal((await target.cli('finish')).kept, false)
  }
  console.log(
    'Single, one-step batch and explicit pointer account choices each navigated once and waited for the new identity',
  )

  const ambiguous = origin + '/account/ambiguous'
  await local(
    ambiguous,
    '<header data-current-account>@first</header><div role="menu"><button data-account="@second">@second</button></div>' +
      '<script>window.switches=0;document.querySelector("button").onclick=()=>{switches++;document.querySelector("header").insertAdjacentHTML("afterend","<span data-active-account>@second</span>")}</script>',
  )
  const conflict = await start(ambiguous, true)
  const choose = conflict.observation.page.controls.find((c) => c.label === '@second')
  assert.equal((await conflict.cli('click', choose.ref, 'switch')).code, 'dispatched')
  const blocked = await conflict.cli('expect', '--resume', '1')
  assert.equal(blocked.code, 'timeout', JSON.stringify(blocked))
  assert.ok(blocked.issues.includes('identity_conflict'), JSON.stringify(blocked))
  assert.match(blocked.message, /identified uniquely|账号信息有冲突/)
  await conflict.page.locator('header').evaluate((el) => el.remove())
  assert.equal((await conflict.cli('expect', '--resume', '2')).outcome, 'ready')
  assert.equal(await conflict.page.evaluate(() => switches), 1)
  assert.equal((await conflict.cli('finish')).kept, false)
  console.log(
    'Conflicting active accounts stayed unresolved until a second read-only check; one click total',
  )

  await mediaSurfaces({ ctx, local, start, dir: e.dir })
  checkEvidence(await evidenceScenarios({ local, start, dir: e.dir, worker }))
  // One real file selection per disposable page. Nothing leaves the synthetic
  // editor. A second, independent progressbar stays in the toolbar throughout.
  const clip = resolve('tests/fixtures/portrait.webm')
  await bindingScenarios({ local, start, clip })
  await indicatorScenarios({ local, start, clip })
  // Run the same editor as the stability benchmark, withholding only the
  // terminal status. A decoded player and Remove button alone are not proof.
  const pendingClipUrl = 'https://x.com/action'
  await local(pendingClipUrl, actionEditor)
  const waiting = await start(pendingClipUrl, true)
  await waiting.page.evaluate(() => {
    window.holdReceipt = true
  })
  const picker = waiting.observation.page.controls.find((c) => c.role === 'file')
  const previewOnly = await waiting.cli('upload', picker.ref, 'once', clip)
  assert.equal(previewOnly.upload, 'unknown', JSON.stringify(previewOnly))
  const [decoded] = (await waiting.cli('media')).media
  assert.deepEqual([decoded.width, decoded.height, decoded.duration], [1080, 1920, 16.5])
  assert.equal((await waiting.cli('expect', '--resume', '1')).upload, 'unknown')
  assert.equal((await waiting.cli('finish')).kept, true)
  await waiting.page.evaluate(() => window.reportReady())
  const late = await waiting.cli('expect', '--resume', '3')
  assertHeldAttachment(late)
  assert.equal(late.submission, undefined)
  assert.deepEqual(await waiting.page.evaluate(() => window.stats), {
    selections: 1,
    clicks: 0,
    switches: 0,
  })
  await finishPending(waiting.cli)
  console.log(
    'Unlabelled preview remained pending until a named ready status. One selection, zero submissions.',
  )
  for (const rich of [false, true]) {
    const path = (rich ? 'https://note.example.test' : origin) + '/compose/clip'
    const field = rich
      ? '<div role="textbox" contenteditable="true">Sea wind</div>'
      : '<textarea>Sea wind</textarea>'
    await local(
      path,
      '<section role="dialog" data-draft-id="doc-37">' +
        field +
        '<input hidden type=file aria-label="Add clip"><figure></figure>' +
        '<div role="toolbar"><div role="progressbar" aria-valuemin="0" aria-valuemax="320" aria-valuenow="8" style="height:4px"></div></div>' +
        '<button onclick="window.posts++">Publish</button></section>' +
        `<script>
        window.changes=window.posts=0
        document.querySelector('input').onchange=({target})=>{
          changes++
          const file=target.files[0]
          target.value=''
          const group=document.querySelector('figure')
          group.innerHTML='<video muted preload="metadata" style="width:90px"></video>'+
            '<button>Remove video</button><output><span>'+file.name+'</span>：<strong>處理中</strong></output>'+
            '<progress max="100" value="70"></progress>'
          group.querySelector('video').src=URL.createObjectURL(file)
        }
      </script>`,
    )
    const f = await start(path, true)
    const ref = f.observation.page.controls.find((c) => c.role === 'file').ref
    const pending = await f.cli('upload', ref, 'only', clip)
    assert.equal(pending.upload, 'unknown', JSON.stringify(pending))
    assert.ok(pending.issues.includes('video_processing'), JSON.stringify(pending))
    await f.page
      .locator('strong')
      .evaluate((node, text) => (node.textContent = text), rich ? 'Ready' : '已備妥')
    const busy = await f.cli('expect', '--resume', '1')
    assert.equal(busy.upload, 'unknown', JSON.stringify(busy))
    assert.ok(busy.issues.includes('attachment_busy'), JSON.stringify(busy))
    await f.page.locator('progress').evaluate((el) => el.remove())
    const peek = await f.cli('attachments')
    assert.equal(peek.attachment.status, 'preview', JSON.stringify(peek))
    assert.equal(peek.upload, 'unknown')
    const confirmed = await f.cli('expect', '--resume', '3')
    assertHeldAttachment(confirmed)
    assert.deepEqual(await f.page.evaluate(() => [changes, posts]), [1, 0])
    await finishPending(f.cli)
  }
  console.log(
    'Independent text quotas with native and rich editors did not mask a real progressbar. One selection, zero submissions per page.',
  )

  for (const structured of [true, false]) {
    const path = structured
      ? origin + '/workspaces/team/material'
      : 'https://studio.youtube.com/channel/demo/videos/upload'
    const initial = structured ? ' data-draft-id="work-1"' : ''
    const row = structured
      ? '<figure data-file-id="clip-9"><output>Processing</output></figure>'
      : '<span>portrait.webm</span><span>已儲存為私人影片</span><output>檢查中</output><a href="https://youtu.be/AbCdEf12345">Video link</a>'
    await local(
      path,
      '<header data-current-account="author">Author</header><div role="dialog"' +
        initial +
        '><input type="file" hidden aria-label="Clip"></div>' +
        `<script>
       window.changes=window.posts=0
       document.querySelector('input').onchange=({target})=>{
         changes++
         const file=target.files[0]
         target.value=''
         history.replaceState(null,'',location.pathname+'?details')
         const dialog=document.createElement('section')
         dialog.setAttribute('role','dialog')
         dialog.innerHTML='${row}<input type=file hidden aria-label="Another file"><button onclick="window.posts++">Publish</button>'
         const record=dialog.querySelector('figure')
         if(record) {
           dialog.dataset.draftId='work-1'
           record.dataset.fileName=file.name
           record.dataset.fileSize=file.size
         }
         target.parentNode.replaceWith(dialog)
         setTimeout(()=>dialog.querySelector('output').textContent=record?'Upload complete':'檢查完畢。未發現任何問題。',250)
       }
      </script>`,
    )
    const f = await start(path, true)
    const ref = f.observation.page.controls.find((c) => c.role === 'file').ref
    const result = await f.cli('upload', ref, 'only', clip)
    assert.equal(result.outcome, 'uploaded', JSON.stringify(result))
    assert.equal((await f.cli('expect', '--resume', '1')).code, 'stale')
    assert.deepEqual(await f.page.evaluate(() => [changes, posts]), [1, 0])
    assert.equal((await f.cli('finish')).kept, false)
  }
  console.log(
    'One selected clip followed its new draft editor to a delayed server receipt on two independent origins.',
  )

  for (const entry of ['click', 'batch']) {
    const path = origin + '/feedback/' + entry
    await local(
      path,
      '<div data-active-account="original">Account</div>' +
        '<form data-item-id="message-36"><button type="button">Publish</button><output data-item-id="message-36"></output></form>' +
        '<div id="rows"></div><script>window.count=0;document.querySelector("button").onclick=()=>{count++;' +
        'setTimeout(()=>{document.querySelector("output").textContent="Published";' +
        'document.getElementById("rows").innerHTML=\'<div role="row" data-item-id="message-36"><span data-visibility>Public</span></div>\'},175)}</script>',
    )
    const editor = await start(path, true)
    const button = editor.observation.page.controls.find((c) => c.label === 'Publish')
    const done =
      entry === 'click'
        ? await editor.cli('click', button.ref, 'one')
        : await editor.batch('one', [
            ['click', 'Publish'],
            ['read', 'text'],
          ])
    assert.deepEqual(
      [done.ok, done.outcome, done.publicRow, done.sameDraft, done.submission],
      [true, 'submitted', true, true, 'submitted'],
      JSON.stringify(done),
    )
    assert.deepEqual(done.dispatched, [1])
    const again = await editor.cli('click', (await editor.cli('refs', 'Publish')).controls[0].ref, 'two')
    assert.equal(again.ok, false, JSON.stringify(again))
    assert.equal(await editor.page.evaluate(() => count), 1)
    assert.equal((await editor.cli('finish')).kept, false)
  }
  console.log(
    'Direct and batched publish clicks detected their own delayed receipts without an explicit expectation or a second write',
  )
  for (const kind of ['item', 'video']) {
    const site = kind === 'video' ? 'https://studio.youtube.com' : origin
    const id = kind === 'video' ? 'AbCdEf12345' : 'batch-908'
    const edit = site + (kind === 'video' ? '/channel/abc/videos/upload' : '/entries')
    const list = site + (kind === 'video' ? '/channel/abc/library' : '/library')
    const marker = '<div data-active-account="account-one">One</div>'
    const editor =
      kind === 'video'
        ? '<div role="dialog" data-video-id="' + id + '"><button>Publish</button></div>'
        : '<form data-item-id="' + id + '"><button type="button">Publish</button></form>'
    // A fresh final dialog stays open. It must not be dismissed, reloaded,
    // or treated as public just because it displays a date.
    const confirmation =
      kind === 'video'
        ? '<dialog>发布于 2026年12月31日<a href="https://www.youtube.com/shorts/' +
          id +
          '">View</a><button>Close</button></dialog>'
        : '<dialog><output data-item-id="' + id + '">Published</output><button>Close</button></dialog>'
    await local(
      edit,
      marker +
        editor +
        confirmation +
        `<script>
      window.dispatches=0
      document.querySelector('button').onclick=e=>{
        dispatches++
        e.currentTarget.parentElement.remove()
        document.querySelector('dialog').showModal()
      }
    </script>`,
    )
    const row =
      '<div role="row" data-' + kind + '-id="' + id + '"><span data-visibility>Public</span></div>'
    await local(list, marker.replace('account-one', 'account-two') + row)
    const source = await start(list)
    const target = await start(edit, true)
    const button = target.observation.page.controls.find((c) => c.label === 'Publish')
    const sent = await target.cli('click', button.ref, 'only')
    assert.equal(sent.submission, 'unknown', JSON.stringify(sent))
    assert.ok(sent.issues?.includes('public_row_missing'), JSON.stringify(sent))
    assert.match(sent.message, /--from READ_TASK/)
    const verify = (task = source.task) => target.cli('expect', '--resume', '--from', task, '1')
    const bad = await verify()
    assert.equal(bad.submission, 'unknown', JSON.stringify(bad))
    assert.ok(bad.issues?.includes('public_row_missing'), JSON.stringify(bad))
    const wrongPort = 'https://workbench.test:9443/list'
    await local(wrongPort, marker + row)
    const cross = await start(wrongPort)
    assert.equal((await verify(cross.task)).ok, false)
    assert.equal((await cross.cli('finish')).kept, false)
    await target.page.locator('dialog').evaluate((el) => {
      el.dataset.tracked = 'yes'
    })
    await source.page.evaluate(() => {
      document.querySelector('[data-active-account]').dataset.activeAccount = 'account-one'
      const row = document.querySelector('[role=row]')
      row.after(row.cloneNode(true))
    })
    assert.equal((await verify()).submission, 'unknown')
    await source.page
      .locator('[role=row]')
      .last()
      .evaluate((el) => el.remove())
    // Re-render the acknowledgement as a static chain with the identity
    // on the outside and details inside. Keep the original modal open.
    await target.page.locator('dialog').evaluate(
      (el, { kind, id }) => {
        el.setAttribute('data-' + kind + '-id', id)
        el.innerHTML =
          kind === 'video'
            ? '<h2>发布于 2027年1月1日</h2><div role="dialog"><input readonly value="https://youtu.be/' +
              id +
              '"><button>Close</button></div>'
            : '<div role="dialog"><output>Published</output><button>Close</button></div>'
      },
      { kind, id },
    )
    const acknowledged = await verify()
    assert.deepEqual(
      [acknowledged.outcome, acknowledged.publicRow, acknowledged.submission],
      ['submitted', true, 'submitted'],
      JSON.stringify(acknowledged),
    )
    if (kind === 'video')
      assert.deepEqual([acknowledged.visibility, acknowledged.videoId], ['public', id])
    else assert.equal(acknowledged.sameDraft, true)
    assert.deepEqual(
      await target.page.evaluate(() => [
        dispatches,
        document.querySelector('dialog[open]').dataset.tracked,
      ]),
      [1, 'yes'],
    )
    assert.equal((await source.cli('finish')).kept, false)
    assert.equal((await target.cli('finish')).kept, false)
    console.log(
      'Two independent public observations with the same owner and ' +
        kind +
        ' ID passed. Modal preserved.',
    )
  }
  // Stop only the test extension's worker. This loses its in-memory Driver
  // and native connection, while preserving the profile's session storage.
  const held = await start(restartEditor, true)
  const originalPicker = held.observation.page.controls.find((c) => c.role === 'file')
  assertHeldAttachment(await held.cli('upload', originalPicker.ref, 'before-restart', clip))
  await assertReservation(worker, held.task, true)
  worker = await restartTestWorker(ctx, worker)
  await muteNotifications(worker)
  await waitForConnection(e)
  const recovered = await held.cli('status')
  assert.equal(recovered.state, 'paused', JSON.stringify(recovered))
  assert.equal(recovered.upload, 'unknown')
  await assertReservation(worker, held.task, true)

  // Return control through the actual popup. Neither a new control round
  // nor a previously observed ready message counts as a processing receipt.
  const controls = await popup(ctx, worker, e.dir)
  await controls.open(undefined, true)
  await controls.until('!!document.querySelector("[data-op=take]:enabled")')
  await controls.click('take', held.task)
  for (let n = 0; n < 50 && (await held.cli('status')).state !== 'human'; n++)
    await held.page.waitForTimeout(50)
  assert.equal((await held.cli('status')).state, 'human')
  await controls.open(undefined, true)
  await controls.until('!!document.querySelector("[data-op=give]:enabled")')
  const resume = held.cli('wait', '15')
  await controls.click('give', held.task)
  assert.equal((await resume).state, 'running')
  assert.equal((await held.cli('expect', '--resume', '1')).upload, 'unknown')
  const send = (await held.cli('refs', 'Publish')).controls.find((c) => c.label === 'Publish')
  assert.equal((await held.cli('click', send.ref, 'forbidden')).code, 'unknown')
  await assertReservation(worker, held.task, true)
  assert.deepEqual(await held.page.evaluate(() => [selections, posts]), [1, 0])
  await finishPending(held.cli)
  console.log('Worker restart and handoff preserved the hold. One selection and zero submissions.')

  await unchanged(worker)
  assert.equal((await run(['doctor'])).taskCount, 0)
  assert.deepEqual(await groups(), [group])
  console.log('Original tab, group and unsaved value preserved after all recovery cases.')
} finally {
  await ctx?.close()
  await e.close()
}
