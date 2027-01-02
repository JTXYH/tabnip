// Only synthetic pages served through the disposable test context. The
// source and target use separate permissions and the installed CLI link.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { assertReservation } from './attachment-hold.mjs'

export const restartEditor = 'https://evidence.example.test/workspaces/projects/restart-clip'

export async function evidenceScenarios({ local, start, dir, worker }) {
  const results = []
  const origin = 'https://evidence.example.test/workspaces/projects/'
  const member = '<header data-active-account="test-owner">Test</header>'
  const actions = '<button type="submit" onclick="window.posts++;return false">Publish</button>'
  const field = '<input aria-label="Choose" type="file" hidden>'
  const init = '<script>window.selections=0;window.posts=0;window.other=0</script>'
  const measure = async (name, run) => {
    const before = performance.now()
    const reply = await run()
    const record = {
      name,
      ms: Math.round(performance.now() - before),
      code: reply.code,
      outcome: reply.outcome,
      upload: reply.upload,
      submission: reply.submission,
      issues: reply.issues,
      attachment: reply.attachment,
      check: reply.attachmentCheck,
      evidence: reply.evidence,
    }
    results.push(record)
    console.log('observation', JSON.stringify(record))
    return reply
  }
  const select = async (t, kind, path, notice) => {
    const controls = (await t.cli('refs', 'file')).controls
    const picker = controls.find((c) => c.label === 'Choose')
    assert.ok(picker)
    if (kind.startsWith('modal')) {
      assert.equal(picker.inDialog, true)
      assert.equal(controls.length, 2)
    }
    return measure(kind, () =>
      t.cli('upload', picker.ref, 'only', ...(notice ? ['--expect', notice] : []), path),
    )
  }
  const close = async (t, selected = 1, posts = 0) => {
    assert.deepEqual(await t.page.evaluate(() => [selections, posts, other]), [selected, posts, 0])
    const result = await t.cli('finish')
    if (result.kept) {
      assert.ok(result.upload === 'unknown' || result.submission === 'unknown')
      const closed = await t.cli('finish', '--close-unconfirmed')
      assert.equal(closed.kept, false, JSON.stringify(closed))
      assert.equal(closed.unresolved, result.upload ? 'upload' : 'submission')
    } else assert.equal(result.kept, false)
  }
  const cover = join(dir, 'sample.png')
  const gallery = origin + 'library'
  await local(gallery, member + init + '<canvas width="1000" height="1500"></canvas>')
  const untouched = await start(gallery)
  const pixels = await untouched.page.evaluate(() => {
    const canvas = document.querySelector('canvas')
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#653ef2'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = '#ef3342'
    ctx.fillRect(998, 1499, 1, 1)
    return canvas.toDataURL().split(',')[1]
  })
  await writeFile(cover, Buffer.from(pixels, 'base64'))
  const clip = resolve('tests/fixtures/portrait.webm')
  for (const kind of ['video', 'video-unbound', 'video-active', 'modal', 'modal-other', 'scaled']) {
    const movie = kind.startsWith('video')
    const modal = kind.startsWith('modal')
    const url = origin + kind
    const back = modal
      ? '<form><input type="file" hidden aria-label="Other"><textarea>Background</textarea><progress></progress></form>'
      : ''
    const related = kind === 'video-unbound' || kind === 'modal-other' ? '' : 'aria-controls="caption"'
    const quota =
      kind === 'scaled'
        ? ''
        : '<div role="progressbar" ' +
          related +
          ' aria-valuemax="80" aria-valuenow="3" style="height:4px"></div>'
    await local(
      url,
      init +
        member +
        back +
        '<section role="dialog">' +
        field +
        '<textarea maxlength="80" id="caption">abc</textarea>' +
        quota +
        '<figure></figure>' +
        actions +
        '</section>' +
        `<script>
        const dialog=document.querySelector('section')
        const picker=dialog.querySelector('input')
        const second=document.querySelector('form input')
        if(second) second.onchange=()=>other++
        picker.onchange=async()=>{
          selections++
          const file=picker.files[0],src=URL.createObjectURL(file),group=dialog.querySelector('figure')
          picker.value=''
          if(${movie}){
            group.innerHTML='<button>Remove video</button><video id="play" muted style="width:80px" preload="metadata"></video><output>'+file.name+': 處理中</output><div role="progressbar" aria-controls="play" style="height:4px"></div>'
            const player=group.querySelector('video')
            player.onloadedmetadata=()=>{
              const meter=group.querySelector('[role=progressbar]')
              meter.setAttribute('aria-valuenow','0')
              meter.setAttribute('aria-valuemax',String(player.duration))
              meter.setAttribute('aria-valuetext','0:00 / 0:'+String(Math.floor(player.duration)).padStart(2,'0'))
              group.querySelector('output').textContent=file.name+'：已備妥'
              if('${kind}'==='video-active') group.insertAdjacentHTML('beforeend','<progress value="3" max="10"></progress>')
            }
            player.src=src
          }else if(${modal}){
            group.innerHTML='<button aria-label="Preview of '+file.name+'"><img role="presentation" width="90"></button><button aria-label="Edit '+file.name+'"></button><button aria-label="Remove '+file.name+'"></button><button>Add description</button>'
            group.querySelector('img').src=src
            picker.remove()
          }else{
            const img=new Image()
            img.src=src
            await img.decode()
            const canvas=document.createElement('canvas')
            canvas.width=736
            canvas.height=1104
            canvas.getContext('2d').drawImage(img,0,0,736,1104)
            group.innerHTML='<button aria-label="Image preview" style="width:100px;height:150px"></button><button>Edit</button><output>Changes saved</output>'
            group.querySelector('button').style.backgroundImage='url("'+canvas.toDataURL()+'")'
          }
        }
      </script>`,
    )
    const target = await start(url, true)
    await select(target, kind, movie ? clip : cover)
    await measure(kind + '-read', () =>
      movie ? target.cli('attachments') : target.cli('attachments', '--match', cover),
    )
    await close(target)
  }
  await close(untouched, 0)
  const path = join(dir, 'source.txt')
  await writeFile(path, 'abc')
  const original = origin + 'source'
  await local(
    original,
    member +
      init +
      '<form data-draft-id="test-draft">' +
      field +
      actions +
      '</form>' +
      `<script>
      document.querySelector('input').onchange=e=>{
        selections++
        const file=e.target.files[0]
        e.target.value=''
        e.target.insertAdjacentHTML('afterend','<figure data-asset-id="new-item" data-file-name="'+file.name+'" data-file-size="'+file.size+'"><output>Processed</output></figure>')
      }
    </script>`,
  )
  const target = await start(original, true)
  await select(target, 'file', path)
  const listing = origin + 'results'
  await local(
    listing,
    member +
      init +
      '<ul data-draft-id="test-draft"><li data-asset-id="new-item"><output>Processing</output></li></ul>',
  )
  const source = await start(listing)
  const recheck = () => target.cli('expect', '--resume', '--from', source.task, '1')
  await measure('file-pending', recheck)
  await source.page.locator('output').evaluate((node) => (node.textContent = 'Processing complete'))
  await measure('file-complete', recheck)
  await close(source, 0)
  await close(target)

  // Three fixture requests (two simultaneous pieces and an unrelated update).
  // Even a complete set of 2xx replies neither establishes processing nor
  // binds the resource to the selected image. No file data leaves this page.
  for (const mode of ['joined', 'rejected', 'different']) {
    const edit = origin + mode + '-editor',
      resultsPage = origin + mode + '-results'
    const calls = ['piece-a', 'piece-b', 'autosave'].map((n) => origin + mode + '-' + n)
    for (const url of calls) await local(url, '<p>ok</p>')
    await local(
      edit,
      init +
        member +
        '<form><input type="file" hidden aria-label="Background"></form>' +
        '<section role="dialog" data-draft-id="review">' +
        field +
        actions +
        '</section>' +
        `<script>
       const file=document.querySelector('section input')
       window.replies=[]
       file.onchange=async()=>{
         selections++
         const data=file.files[0],group=document.createElement('figure')
         group.dataset.fileId='object-7'
         group.dataset.fileName=data.name
         group.dataset.fileSize=data.size
         group.innerHTML='<button aria-label="Preview of '+data.name+'"><img role="presentation" width="90"></button><button aria-label="Edit '+data.name+'"></button><button aria-label="Remove '+data.name+'"></button><output>Processing</output>'
         const preview=group.querySelector('img')
         preview.src=URL.createObjectURL(data)
         file.replaceWith(group)
         const pending=Promise.all(${JSON.stringify(calls)}.map(async url=>{replies.push((await fetch(url)).status)}))
         await preview.decode()
         if('${mode}'==='different'){
           const canvas=document.createElement('canvas')
           canvas.width=preview.naturalWidth
           canvas.height=preview.naturalHeight
           const graphic=canvas.getContext('2d')
           graphic.drawImage(preview,0,0)
           graphic.fillRect(0,0,1,1)
           preview.src=canvas.toDataURL()
           await preview.decode()
         }
         await pending
         group.querySelector('output').textContent='Processed'
       }
     </script>`,
    )
    await local(
      resultsPage,
      member +
        init +
        '<table data-draft-id="review"><tbody><tr data-file-id="object-7"><td role="status">' +
        (mode === 'rejected' ? 'Processing failed' : 'Processing complete') +
        '</td></tr></tbody></table>',
    )
    const page = await start(edit, true)
    await select(page, mode, cover, 'Processed')
    assert.deepEqual(await page.page.evaluate(() => window.replies), [200, 200, 200])
    const separate = await start(resultsPage)
    await measure(mode + '-review', () =>
      page.cli('expect', '--resume', '--from', separate.task, mode === 'joined' ? '6' : '3'),
    )
    await close(separate, 0)
    await close(page)
  }
  // A local-only hold needs the same independent result as an explicit
  // processing notice. An invalid caption keeps the form unavailable.
  const clipEditor =
    member +
    init +
    '<form data-draft-id="media">' +
    field +
    '<textarea aria-label="Title" required></textarea>' +
    actions +
    '</form>' +
    `<script>
       const pick=document.querySelector('input')
       pick.onchange=()=>{
        selections++
        const data=pick.files[0],group=document.createElement('figure')
        group.dataset.assetId='object-9'
        group.dataset.fileName=data.name
        group.dataset.fileSize=data.size
        group.innerHTML='<button type="button">Remove video</button><video muted width="80" preload="metadata"></video><span>'+data.name+': Processing</span><output>Processing</output>'
        const player=group.querySelector('video')
        pick.replaceWith(group)
        player.onloadedmetadata=()=>{
          group.querySelector('span').textContent=data.name+'：已備妥'
          group.querySelector('output').textContent='Processing complete'
        }
        player.src=URL.createObjectURL(data)
       }
      </script>`
  if (worker) await local(restartEditor, clipEditor)
  for (const which of ['clip', 'local-clip']) {
    const url = origin + which + '-edit',
      index = origin + which + '-library'
    await local(url, clipEditor)
    await local(
      index,
      member +
        init +
        '<div role="list" data-draft-id="media"><div role="listitem" data-asset-id="object-9"><output>处理完成</output></div></div>',
    )
    const edit = await start(url, true)
    const choice = await select(edit, which, clip, which === 'clip' ? 'Processing complete' : undefined)
    if (which === 'local-clip') {
      assert.equal(choice.evidence?.attachment, 'confirmed', JSON.stringify(choice))
      assert.equal(choice.evidence?.writeBlock, 'upload')
      // The same page and the same ready message still cannot clear it.
      const alone = await edit.cli('expect', '--resume', '1')
      assert.equal(alone.upload, 'unknown', JSON.stringify(alone))
      assert.equal((await edit.cli('status')).upload, 'unknown')
      if (worker) {
        await assertReservation(worker, edit.task, true)
        const mutable = await start(index, true)
        const denied = await edit.cli('expect', '--resume', '--from', mutable.task, '1')
        assert.equal(denied.code, 'stale', JSON.stringify(denied))
        assert.deepEqual(denied.issues, ['source_readonly_required'])
        await assertReservation(worker, edit.task, true)
        await close(mutable, 0)
      }
    }
    const separate = await start(index)
    const release = await measure(which + '-review', () =>
      edit.cli('expect', '--resume', '--from', separate.task, '5'),
    )
    assert.equal(release.outcome, 'uploaded', JSON.stringify(release))
    assert.equal(release.evidence.processed, 'confirmed')
    assert.equal(release.evidence.independent, 'confirmed')
    assert.equal(release.evidence.readyToSubmit, 'unknown')
    assert.equal(release.evidence.writeBlock, undefined)
    assert.equal((await edit.cli('status')).upload, undefined)
    if (worker && which === 'local-clip') {
      await assertReservation(worker, edit.task, false)
      console.log(
        'Stored hold survived an interactive source. Only a separate read-only result released it.',
      )
    }
    await close(separate, 0)
    await close(edit)
  }
  // A local confirmation overlay stays open during both independent reads.
  // These fixture buttons only mutate this page; no form leaves the browser.
  for (const kind of ['video', 'item']) {
    const id = kind === 'video' ? 'AbCdEf12345' : 'article-local'
    const type = 'data-' + kind + '-id="' + id + '"'
    const prefix = kind === 'item' ? origin : 'https://studio.youtube.com/channel/synthetic/'
    const editor = prefix + 'edit'
    const list = prefix + 'results'
    const done =
      kind === 'video'
        ? '<h2>发布于 2027年1月1日</h2><div role="dialog"><input readonly value="https://youtu.be/' +
          id +
          '"></div>'
        : '<div role="dialog"><output>Published</output></div>'
    await local(
      editor,
      init +
        member +
        '<form ' +
        type +
        '><button type="button">Publish</button></form>' +
        '<dialog ' +
        type +
        '>' +
        done +
        '<button>Close</button></dialog>' +
        '<script>document.querySelector("form button").onclick=()=>{posts++;document.querySelector("form").remove();document.querySelector("dialog").showModal()}</script>',
    )
    const owner = await start(editor, true)
    const publish = owner.observation.page.controls.find((c) => c.label === 'Publish')
    await measure(kind + '-dispatch', () => owner.cli('click', publish.ref, 'once'))
    const native = kind === 'item'
    const row = native
      ? '<table><thead><tr><th id="access">Visibility</th></tr></thead><tbody><tr ' +
        type +
        '><td headers="access">Private</td></tr></tbody></table>'
      : '<div role="grid"><div role="row"><div role="columnheader" id="access">可见性</div></div><div role="row" ' +
        type +
        '><span role="gridcell" aria-labelledby="access">不公开</span></div></div>'
    await local(list, init + member + row)
    const read = await start(list)
    const verify = () => owner.cli('expect', '--resume', '--from', read.task, '1')
    await measure(kind + '-private', verify)
    await read.page.locator('td,[role="gridcell"]').evaluate((el) => (el.textContent = 'Public'))
    await measure(kind + '-public', verify)
    assert.equal(await owner.page.locator('dialog[open]').count(), 1)
    await close(read, 0)
    await close(owner, 0, 1)
  }
  return results
}

export function checkEvidence(results) {
  const seen = Object.fromEntries(results.map((r) => [r.name, r]))
  assert.equal(results.length, 31)
  assert.equal(seen.clip.upload, 'unknown')
  assert.equal(seen['clip-review'].outcome, 'uploaded', JSON.stringify(seen['clip-review']))
  assert.equal(seen['clip-review'].evidence.processed, 'confirmed')
  assert.equal(seen['clip-review'].evidence.representation, 'candidate')
  assert.equal(seen['clip-review'].evidence.readyToSubmit, 'unknown')
  for (const mode of ['joined', 'rejected', 'different']) {
    assert.equal(seen[mode].upload, 'unknown', mode)
    const review = seen[mode + '-review']
    assert.equal(review.evidence?.transport, 'unknown', JSON.stringify(review))
  }
  assert.equal(seen['joined-review'].outcome, 'uploaded', JSON.stringify(seen['joined-review']))
  assert.equal(seen['joined-review'].evidence.representation, 'exact_pixels')
  assert.equal(seen['joined-review'].evidence.independent, 'confirmed')
  assert.equal(seen['rejected-review'].upload, 'unknown')
  assert.equal(seen['rejected-review'].evidence.independent, 'rejected')
  assert.equal(seen['different-review'].upload, 'unknown')
  assert.equal(seen['different-review'].evidence.representation, 'different')
  for (const name of ['video', 'modal']) {
    const record = seen[name]
    assert.equal(record.outcome, 'unknown', JSON.stringify(record))
    assert.equal(record.upload, 'unknown')
    assert.equal(record.evidence.writeBlock, 'upload')
    assert.equal(record.evidence.attachment, 'confirmed')
    assert.equal(record.evidence.progress, 'independent')
    assert.equal(record.evidence.readyToSubmit, 'unknown')
    assert.equal(record.evidence.processed, 'unknown')
    assert.equal(record.evidence.transport, 'unknown')
  }
  assert.equal(seen['video-read'].check.playback, 1)
  assert.equal(seen['video-read'].check.quotas, 1)
  assert.equal(seen['video-read'].check.independent, 2)
  assert.equal(seen['modal-read'].attachment.pixels, 'match')
  assert.equal(seen.modal.evidence.representation, 'exact_pixels')
  for (const name of [
    'video-unbound',
    'video-active',
    'modal-other',
    'scaled',
    'file',
    'file-pending',
  ]) {
    assert.equal(seen[name].upload, 'unknown', name)
    assert.notEqual(seen[name].evidence.readyToSubmit, 'confirmed', name)
  }
  assert.equal(seen['video-unbound-read'].check.blocked, 1)
  assert.equal(seen['video-active-read'].check.meter.type, 'native')
  assert.equal(seen['modal-other-read'].attachment.pixels, 'match')
  assert.equal(seen['scaled-read'].evidence.representation, 'different')
  assert.deepEqual(
    [seen['scaled-read'].attachment.width, seen['scaled-read'].attachment.height],
    [736, 1104],
  )
  assert.equal(seen['file-pending'].evidence.independent, 'pending')
  assert.equal(seen['file-complete'].outcome, 'uploaded')
  assert.equal(seen['file-complete'].evidence.processed, 'confirmed')
  assert.equal(seen['file-complete'].evidence.independent, 'confirmed')
  for (const prefix of ['item', 'video']) {
    assert.equal(seen[prefix + '-dispatch'].submission, 'unknown')
    assert.equal(seen[prefix + '-dispatch'].evidence.acknowledgement, 'confirmed')
    assert.equal(seen[prefix + '-private'].submission, 'unknown')
    assert.equal(seen[prefix + '-private'].evidence.publicRecord, 'conflict')
    assert.equal(seen[prefix + '-public'].outcome, 'submitted')
    assert.equal(seen[prefix + '-public'].evidence.independent, 'confirmed')
  }
  assert.doesNotMatch(
    JSON.stringify(results),
    /sample\.png|source\.txt|test-owner|asset-new|AbCdEf12345|article-local/,
  )
}
