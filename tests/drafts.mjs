import assert from 'node:assert/strict'
import { assertHeldAttachment, finishPending } from './attachment-hold.mjs'
import { copyFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

// All origins and image responses are routed locally in the isolated profile.
// The simulated site stores its own draft so a reload discards all DOM evidence.
const studio = 'https://studio.youtube.com/channel/recovery/videos/upload'
const videoId = 'AbCdEf12345'
const cachedList = 'https://studio.youtube.com/channel/fixture/videos/short?filter=%5B%5D'
const overlay = String.raw`<!doctype html><meta charset="utf-8">
<style>ytcp-video-row{display:block}</style>
<main><ytcp-video-row><a href="/video/AbCdEf12345/edit">Video</a>
<span class="tablecell-visibility">草稿</span></ytcp-video-row></main>
<div role="dialog" data-video-id="AbCdEf12345"><button id="send">发布</button></div>
<dialog>发布于 2026年12月30日
<button onclick="sessionStorage.actions++">关闭</button></dialog>
<script>
const editor = document.querySelector('[role=dialog]')
if(sessionStorage.actions){
  editor.remove()
  document.querySelector('span').textContent='公开'
}else{
  sessionStorage.actions=0
  document.getElementById('send').onclick=()=>{
    sessionStorage.actions++
    editor.remove()
    document.querySelector('main').inert=true
    document.querySelector('dialog').showModal()
  }
}
</script>`

const post = 'https://x.com/compose/post'
const photo = String.raw`<!doctype html><meta charset="utf-8">
<div role="dialog">
  <textarea aria-label="Description"></textarea>
  <input type="file" multiple hidden aria-label="Media">
  <output></output>
  <button onclick="window.posts++">Post</button>
</div>
<script>
window.changes=window.posts=0
document.querySelector('input').onchange=({target})=>{
  window.changes++
  const original=URL.createObjectURL(target.files[0])
  target.value=''
  target.parentNode.insertAdjacentHTML('beforeend',
   '<div data-testid="attachments"><img alt="Preview"><button aria-label="Edit">Edit</button><button aria-label="Remove">Remove</button></div>')
  const img=document.querySelector('img')
  window.restore=()=>img.src=original
  if(location.search==='?wrong=1'||window.onePixel){
    const other=document.createElement('canvas')
    other.width=other.height=16
    img.src=window.onePixel || other.toDataURL()
    document.querySelector('output').textContent='Image upload complete'
  }else{
    window.restore()
    if(location.search==='?complete=1'){
      const wrapper=document.createElement('div')
      wrapper.dataset.testid='tweetPhoto'
      img.replaceWith(wrapper)
      wrapper.append(img)
      wrapper.style.backgroundImage='url("'+original+'")'
      img.style.opacity=0
      document.querySelector('output').textContent='Image upload complete'
    }
  }
}
</script>`
const movie = String.raw`<!doctype html><meta charset="utf-8">
<style>ytcp-chip,ytcp-video-row,ytcp-free-text-chip-bar{display:block}input,textarea,button,select{padding:5px;margin:4px}</style>
<ytcp-video-row><a href="/video/OtherVid999/edit">Related</a><span class="tablecell-visibility">Public</span></ytcp-video-row>
<ytcp-video-row><a href="/video/AbCdEf12345/edit">Saved draft</a><span id="state" class="tablecell-visibility">Draft</span></ytcp-video-row>
<button id="restore">Resume draft</button>
<div role="dialog" data-video-id="AbCdEf12345" hidden>
  <a id="video-url" href="https://youtu.be/AbCdEf12345">Video link</a>
  <input aria-label="Title" id="title"><textarea aria-label="Description" id="description"></textarea>
  <ytcp-free-text-chip-bar><input aria-label="Tags" id="tags"></ytcp-free-text-chip-bar>
  <select id="related" aria-label="Related video"><option>None</option><option>Related</option></select>
  <a href="https://youtu.be/OtherVid999">Related video</a>
  <label><input type="radio" aria-label="Public" id="audience">Public</label><button id="publish">Publish</button>
</div><output></output>
<script>
const root=document.querySelector('[role=dialog]')
const saved=JSON.parse(sessionStorage.movie || '{"title":"Old title","description":"","tags":[]}')
const get=id=>document.getElementById(id)
const chip=value=>{
  const el=document.createElement('ytcp-chip')
  el.textContent=value
  get('tags').parentNode.append(el)
}
get('restore').onclick=()=>{
  root.hidden=false
  get('restore').hidden=true
  get('title').value=saved.title
  get('description').value=saved.description
  saved.tags.forEach(chip)
}
get('tags').onkeydown=e=>{
  if(e.key!==','||!e.target.value)return
  e.preventDefault()
  chip(e.target.value)
  e.target.value=''
}
get('publish').onclick=()=>{
  sessionStorage.clicks=Number(sessionStorage.clicks||0)+1
  sessionStorage.movie=JSON.stringify({
    title:get('title').value,description:get('description').value,
    tags:Array.from(document.querySelectorAll('ytcp-chip'),el=>el.textContent),
    related:get('related').value,public:get('audience').checked
  })
  document.querySelector('output').innerHTML='Video published<a href="https://youtu.be/AbCdEf12345">Watch</a>'
}
if(sessionStorage.clicks)get('restore').click()
</script>`

const pin = 'https://www.pinterest.com/pin-creation-tool/?draft=recovery'
const id = 'abcdef0123456789abcdef0123456789'
const cdn = 'https://i.pinimg.com/originals/ab/cd/ef/' + id + '.png?sig=private'
const form = String.raw`<!doctype html><meta charset="utf-8">
<main data-test-id="pin-draft" data-draft-id="saved-draft" data-current-account="account-one">
  <input type="file" hidden accept="image/*" aria-label="Image">
  <input name="title" value="Paper lake">
  <textarea name="description">Fold a boat

Set it afloat</textarea>
  <textarea name="alt_text">A blue boat</textarea>
  <input type="url" name="destination_url" value="https://example.test/?token=private">
  <button data-test-id="board-dropdown-select-button">Art</button>
  <input type="checkbox" id="ai-disclosure-switch" checked>
  <input type="checkbox" id="ai-disclosure-switch-synthetic-performer" disabled>
  <output></output>
</main>
<script>
const root=document.querySelector('main'), output=root.querySelector('output')
function render() {
  if(!sessionStorage.uploads)return
  root.insertAdjacentHTML('beforeend','<div data-test-id="story-pin-media"><picture><img src="${cdn}"></picture></div>')
  output.textContent=sessionStorage.receipt || 'Draft saved'
}
root.querySelector('input').onchange=e=>{
  sessionStorage.uploads=Number(sessionStorage.uploads||0)+1
  e.target.value=''
  render()
}
render()
</script>`

async function localizedImages({ ctx, scenario, html, out }) {
  const png = join(out, 'sample.png')
  await copyFile('extension/static/icons/32.png', png)
  // Same file, same consumed input and same attachment container. Change
  // only the accessible labels. Each task has exactly one selection.
  for (const [mode, labels] of [
    ['A', ['Preview', 'Edit', 'Remove']],
    ['B', ['Preview of sample.png', 'Edit sample.png', 'Remove sample.png']],
    ['C', ['Preview of sample.png', 'Edit', 'Remove']],
    ['zh', ['预览：sample.png', '编辑 sample.png', '移除 sample.png']],
    ['conflict', ['Preview of sample.png', 'Edit sample.png', 'Remove other.png']],
  ]) {
    const url = mode === 'zh' ? post + '?localized=1' : 'http://127.0.0.1:8080/attach/' + mode
    await ctx.route(url, html(photo))
    await scenario('image-labels-' + mode, url, async ({ page, cli }) => {
      await page.evaluate((labels) => {
        document.querySelector('input').addEventListener('change', () => {
          document.querySelector('img').alt = labels[0]
          document.querySelector('[aria-label=Edit]').setAttribute('aria-label', labels[1])
          document.querySelector('[aria-label=Remove]').setAttribute('aria-label', labels[2])
        })
      }, labels)
      const [picker] = (await cli('refs', 'file')).controls
      const first = await cli('upload', picker.ref, 'photo', png)
      if (mode === 'conflict') {
        assert.equal(first.upload, 'unknown')
        assert.equal((await cli('finish')).kept, true)
        const uncertain = await cli('expect', '--resume', '1')
        assert.equal(uncertain.upload, 'unknown')
        assert.doesNotMatch(JSON.stringify(uncertain), /blob:/)
        const current = JSON.stringify((await cli('read')).page)
        assert.ok(current.includes('Edit sample.png') && current.includes('Remove other.png'))
        assert.equal((await cli('finish')).kept, true)
        await page.locator('[aria-label="Remove other.png"]').evaluate((el) => {
          el.setAttribute('aria-label', 'Remove sample.png')
        })
      }
      const result = mode === 'conflict' ? await cli('expect', '--resume', '3') : first
      assertHeldAttachment(result)
      assert.equal(result.selected, 1)
      assert.doesNotMatch(JSON.stringify(result), /sample\.png|blob:/)
      const snapshot = JSON.stringify((await cli('read')).page)
      assert.doesNotMatch(snapshot, /blob:/)
      for (const label of labels)
        assert.ok(snapshot.includes(label.replace('other.png', 'sample.png')), label)
      assert.deepEqual(
        await page.evaluate(() => {
          const img = document.querySelector('img')
          return [
            img.naturalWidth,
            img.naturalHeight,
            document.querySelector('input').files.length,
            window.changes,
            window.posts,
          ]
        }),
        [32, 32, 0, 1, 0],
      )
      await finishPending(cli)
    })
  }
}

// Recreate three lost selection acknowledgements through the real CLI. Only
// the disposable browser sees these routes and each input must change once.
async function lateMedia({ ctx, scenario, html, out }) {
  const split = pin.replace('recovery', 'pixels')
  await ctx.route(
    split,
    html(
      form.replace(
        "e.target.value=''\n  render()",
        `const original=URL.createObjectURL(e.target.files[0])
     e.target.value=''
     e.target.remove()
     root.insertAdjacentHTML('beforeend','<button aria-label="为创建 Pin 图上传的图片"><img alt=""></button><button>编辑 Pin 图</button>')
     root.querySelector('img').src=original
     output.textContent='更改已保存！'`,
      ),
    ),
  )
  await scenario('pin-pixels', split, async ({ page, cli }) => {
    const file = join(out, 'portrait.png')
    const png = await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = 1000
      canvas.height = 1500
      const g = canvas.getContext('2d')
      g.fillStyle = '#17327d'
      g.fillRect(0, 0, 1000, 1500)
      g.fillStyle = '#3294ec'
      g.fillRect(999, 1499, 1, 1)
      return canvas.toDataURL().split(',')[1]
    })
    await writeFile(file, Buffer.from(png, 'base64'))
    const [picker] = (await cli('refs', 'file')).controls
    const pending = await cli('upload', picker.ref, 'once', file)
    assert.equal(pending.upload, 'unknown')
    assert.deepEqual(pending.issues, ['upload_picker_removed', 'pin_pixels_match', 'upload_unconfirmed'])
    assert.match(pending.message, /expect TASK --resume/)
    const inspection = await cli('pin', '--timing')
    assert.deepEqual(
      inspection.pin?.asset,
      { status: 'preview', width: 1000, height: 1500 },
      JSON.stringify(inspection),
    )
    assert.ok(inspection.issues?.includes('pin_pixels_match'), JSON.stringify(inspection))
    assert.equal(inspection.upload, 'unknown')
    const comparison = await cli('attachments', '--match', file)
    assert.equal(comparison.attachment?.pixels, 'match', JSON.stringify(comparison))
    assert.equal(comparison.upload, 'unknown')
    assert.equal((await cli('expect', '--resume', '1')).upload, 'unknown')
    assert.equal((await cli('finish')).kept, true)
    await page.locator('output').evaluate((el) => (el.textContent = '图片上传完成！'))
    const restored = await cli('expect', '--resume', '3')
    assert.equal(restored.outcome, 'uploaded', JSON.stringify(restored))
    assert.equal(await page.evaluate(() => sessionStorage.uploads), '1')
  })
  const checks = studio + '?state=checked'
  const studioClip = join(out, 'receipt.mp4')
  await writeFile(studioClip, Buffer.alloc(525000, 29))
  const body = `<!doctype html><meta charset="utf-8">
    <span data-active-account="sample">@sample</span>
    <div role="dialog" data-draft-id="draft">
      <input type="file" hidden aria-label="Clip"><textarea aria-label="Description"></textarea>
      <button onclick="window.posts++">Post</button><section></section>
    </div><script>
      window.posts=window.changes=0
      document.querySelector('input').onchange=({target})=>{
        window.changes++
        const file=target.files[0], area=document.querySelector('section')
        target.value=''
        if(file.type==='video/mp4'){
          area.innerHTML='<span>'+file.name+'</span><span>已保存为私享视频</span><span id="state">正在检查：21% ... 还剩 4 分钟</span><a href="https://www.youtube.com/shorts/AbCdEf12345">视频链接</a>'
        }else{
          area.innerHTML='<video muted preload="metadata"></video><button aria-label="移除媒體">移除媒體</button><span id="state">'+file.name+': 上傳中 (0%)</span><div role="progressbar" aria-label="Character count"></div>'
          area.querySelector('video').src=URL.createObjectURL(file)
        }
      }
    </script>`
  for (const [name, url, file, finalText, phase] of [
    ['studio-finished-checks', checks, studioClip, '检查完毕。未发现任何问题。', 'uploaded'],
    [
      'x-ready-caption',
      post + '?state=ready',
      join('tests', 'fixtures', 'portrait.webm'),
      'portrait.webm: 已備妥',
      'attached',
    ],
  ]) {
    await ctx.route(url, html(body))
    await scenario(name, url, async ({ cli, page }) => {
      const [picker] = (await cli('refs', 'file')).controls
      const lost = await cli(
        'upload',
        picker.ref,
        'once',
        ...(url === checks ? ['--expect', '上传完毕'] : []),
        file,
      )
      assert.equal(lost.upload, 'unknown', name + ' ' + JSON.stringify(lost))
      assert.deepEqual(lost.issues, ['upload_picker_cleared', 'video_processing'])
      assert.match(lost.message, /expect TASK --resume/)
      const waiting = await cli('expect', '--resume', '1')
      assert.equal(waiting.upload, 'unknown')
      assert.ok(waiting.issues?.includes('video_processing'), JSON.stringify(waiting))
      assert.equal((await cli('finish')).kept, true)
      if (phase === 'attached') {
        const [media] = (await cli('media')).media
        assert.deepEqual([media.width, media.height, media.duration], [1080, 1920, 16.5])
        assert.ok(
          await page
            .locator('section button')
            .evaluate((el) => el.getBoundingClientRect().top > innerHeight),
        )
      }
      await page.locator('#state').evaluate((el, label) => (el.textContent = label), finalText)
      const restored = await cli('expect', '--resume', '3')
      if (phase === 'attached') assertHeldAttachment(restored)
      else
        assert.deepEqual(
          [restored.outcome, restored.submission],
          [phase, undefined],
          JSON.stringify(restored),
        )
      const fresh = (await cli('refs', 'file')).controls[0]
      assert.equal(
        (await cli('upload', fresh.ref, 'repeat', file)).code,
        phase === 'attached' ? 'unknown' : 'duplicate_file',
      )
      assert.deepEqual(await page.evaluate(() => [window.changes, window.posts, scrollY]), [1, 0, 0])
      if (phase === 'attached') await finishPending(cli)
    })
  }
  console.log('Late Pin, Studio and X receipts passed with one selection per task and no submissions')
}

export async function draftChecks({ ctx, scenario, html, image, out }) {
  await lateMedia({ ctx, scenario, html, out })
  await localizedImages({ ctx, scenario, html, out })
  await ctx.route(studio, html(movie))
  await ctx.route(pin, html(form))
  const changedCdn = cdn.replace('6789.png', '6788.png')
  for (const url of [cdn, changedCdn])
    await ctx.route(url, (route) => route.fulfill({ contentType: 'image/png', path: image }))
  const restored = pin.replace('recovery', 'restored')
  await ctx.route(restored, html(form.replace(/<main[^>]*>/, '<main>')))
  await scenario('pin-design', restored, async ({ page, cli }) => {
    await page.evaluate((src) => {
      document.querySelector('output').textContent = '更改已保存'
      document.querySelector('main').insertAdjacentHTML('beforeend', '<button>编辑 Pin 图</button>')
      setTimeout(() => {
        const button = document.createElement('button')
        button.setAttribute('aria-label', '上传图片')
        const image = new Image()
        image.alt = '为创建 Pin 图上传的图片'
        image.src = src
        button.append(image)
        document.querySelector('main').append(button)
      }, 1450)
    }, cdn)
    const result = await cli('pin', '--timing')
    assert.ok(result.ok && result.timing.probes >= 2, JSON.stringify(result))
    assert.deepEqual(result.pin.asset, { status: 'preview', id, width: 16, height: 16 })
    await page.evaluate(() => {
      const dialog = document.createElement('dialog')
      dialog.setAttribute('aria-label', 'Edit Pin')
      dialog.innerHTML =
        '<div role="img" aria-label="Image uploaded for Pin creation"></div><output>Changes saved</output><button>Layer 1</button><button>Layer 2</button><button>Layer 3</button>'
      const img = document.querySelector('img')
      img.removeAttribute('alt')
      dialog.firstChild.append(img)
      document.querySelector('output').textContent = 'Upload complete'
      document.body.append(dialog)
      dialog.showModal()
    })
    const design = await cli('pin', '--timing')
    assert.equal(design.ok, false)
    assert.deepEqual(design.pin?.asset, result.pin.asset, JSON.stringify(design))
    assert.equal(design.pin.title.status, 'unavailable')
    assert.doesNotMatch(JSON.stringify(design), /pinimg|sig=|Paper lake|private/)
    assert.equal(await page.evaluate(() => sessionStorage.uploads ?? '0'), '0')
  })
  const later = pin.replace('recovery', 'later')
  await ctx.route(later, html(form))
  await scenario('pin-late-picture', later, async ({ page, cli }) => {
    await page.evaluate((src) => {
      const region = document.createElement('div')
      region.dataset.testId = 'story-pin-media'
      document.querySelector('output').textContent = 'Draft saved'
      setTimeout(() => {
        const picture = document.createElement('picture')
        const source = document.createElement('source')
        source.srcset = src
        picture.append(source, document.createElement('img'))
        region.append(picture)
        document.querySelector('main').append(region)
      }, 1450)
    }, cdn)
    const result = await cli('pin', '--timing')
    assert.ok(result.ok && result.timing.probes >= 2, JSON.stringify(result))
    assert.deepEqual(result.pin.asset, { status: 'preview', id, width: 16, height: 16 })
    assert.doesNotMatch(JSON.stringify(result), /saved-draft|pinimg|sig=/)
  })
  const generic = 'https://writing.example.test:8443/articles/3571/edit'
  await ctx.route(
    generic,
    html(
      photo.replace('data-testid="attachments"', 'role="group"') +
        `<script>document.querySelector('button').onclick=()=>{
      window.posts++
      document.querySelector('output').innerHTML='Published<a href="/articles/3571" rel="bookmark">View</a>'
    }</script>`,
    ),
  )
  await scenario('ordinary-editor', generic, async ({ page, cli, batch }) => {
    const [picker] = (await cli('refs', 'file')).controls
    const attached = await cli('upload', picker.ref, 'once', image)
    assertHeldAttachment(attached)
    assert.equal((await cli('expect', '--resume', '1')).upload, 'unknown')
    assert.equal((await batch('blocked', [['click', 'Post']])).code, 'unknown')
    assert.deepEqual(await page.evaluate(() => [window.changes, window.posts]), [1, 0])
    await finishPending(cli)
  })
  // Exercise the submission contract on its own existing draft. A
  // preview-only upload must never be used to get into this path.
  await scenario('ordinary-submission', generic, async ({ page, batch }) => {
    const result = await batch('send', [
      ['click', 'Post'],
      ['expect', { submitted: 'Published' }, 3],
    ])
    assert.deepEqual(
      [result.ok, result.sameDraft, result.outcome],
      [true, true, 'submitted'],
      JSON.stringify(result),
    )
    assert.doesNotMatch(JSON.stringify(result), /articles|"3571"|blob:/)
    assert.equal((await batch('other', [['click', 'Post']])).code, 'duplicate')
    assert.deepEqual(await page.evaluate(() => [window.changes, window.posts]), [0, 1])
    await page.reload()
    assert.equal((await batch('refreshed', [['click', 'Post']])).code, 'duplicate')
    assert.deepEqual(await page.evaluate(() => [window.changes, window.posts]), [0, 0])
  })
  const anonymous = post + '?editor=anonymous'
  await ctx.route(
    anonymous,
    html(`<!doctype html><meta charset="utf-8">
      <form><button formmethod="post">Envoyer</button></form>
      <div role="dialog"><button>Post</button><output></output></div>
      <script>
        window.calls = []
        document.querySelector('form').onsubmit=e=>{ e.preventDefault(); calls.push('form') }
        document.querySelector('div button').onclick=()=>{
          calls.push('post')
          document.querySelector('output').innerHTML='Published<a href="/owner/status/325">View</a>'
        }
      </script>`),
  )
  await scenario('anonymous-post', anonymous, async ({ page, cli, batch }) => {
    const weaker = await batch('weak', [
      ['click', 'Envoyer'],
      ['expect', { account: '@new' }, 1],
    ])
    assert.equal(weaker.code, 'blocked', JSON.stringify(weaker))
    const sent = await batch('once', [
      ['click', 'Post'],
      ['expect', { submitted: 'Published' }, 3],
    ])
    assert.equal(sent.outcome, 'submitted', JSON.stringify(sent))
    await page.locator('output').evaluate((el) => el.remove())
    assert.equal((await batch('other', [['click', 'Post']])).code, 'duplicate')
    assert.equal((await cli('status')).submission, undefined)
    assert.deepEqual(await page.evaluate(() => window.calls), ['post'])
  })
  const requests = []
  await ctx.route(cachedList, (route) => {
    requests.push(route.request().method())
    return html(overlay)(route)
  })
  await scenario('studio-overlay', cachedList, async ({ page, cli }) => {
    const [publish] = (await cli('refs', '发布')).controls
    const sent = await cli('click', publish.ref, 'once')
    assert.equal(sent.submission, 'unknown')
    assert.ok(await page.locator('dialog').isVisible())
    assert.equal((await cli('finish')).kept, true)
    const result = await cli('expect', '--resume', '5')
    assert.deepEqual(
      [result.outcome, result.videoId, result.visibility],
      ['submitted', videoId, 'public'],
      JSON.stringify(result),
    )
    assert.equal((await cli('status')).submission, undefined)
    assert.equal(await page.evaluate(() => sessionStorage.actions), '1')
    assert.deepEqual(requests, ['GET', 'GET'])
  })
  for (const mode of ['image', 'wrong', 'complete', 'large']) {
    const url = post + (mode === 'image' ? '' : '?' + mode + '=1')
    await ctx.route(url, html(photo))
    await scenario('x-' + mode, url, async ({ page, cli, batch }) => {
      let file = image
      if (mode === 'large') {
        // Four tiles, identical except for the very last pixel. A thumbnail,
        // one sampled tile or the dimensions alone would give a false match.
        const source = await page.evaluate(() => {
          const canvas = document.createElement('canvas')
          canvas.width = 1051
          canvas.height = 1079
          const pixels = canvas.getContext('2d')
          pixels.fillStyle = '#174e81'
          pixels.fillRect(0, 0, canvas.width, canvas.height)
          const png = canvas.toDataURL()
          pixels.fillStyle = '#174e82'
          pixels.fillRect(canvas.width - 1, canvas.height - 1, 1, 1)
          window.onePixel = canvas.toDataURL()
          return png.split(',')[1]
        })
        file = join(out, 'tile-check.png')
        await writeFile(file, Buffer.from(source, 'base64'))
      }
      const send = async (id) => {
        const [picker] = (await cli('refs', 'file')).controls
        return cli('upload', picker.ref, id, file)
      }
      const first = await send('photo')
      if (mode === 'wrong' || mode === 'large') {
        assert.equal(first.upload, 'unknown')
        assert.equal((await cli('finish')).kept, true)
        const rejected = await cli('expect', '--resume', '1')
        assert.equal(rejected.upload, 'unknown', JSON.stringify(rejected))
        assert.equal((await send('another')).code, 'unknown')
        await page.evaluate(() => window.restore())
      }
      const result = mode === 'wrong' || mode === 'large' ? await cli('expect', '--resume', '3') : first
      if (mode === 'complete') {
        assert.deepEqual(
          [result.ok, result.outcome, result.selected, result.submission],
          [true, 'uploaded', 1, undefined],
          JSON.stringify(result),
        )
        assert.equal((await send('duplicate')).code, 'duplicate_file')
        assert.equal((await batch('edit', [['fill', 'Description', 'Paper lake']])).outcome, 'committed')
      } else {
        assertHeldAttachment(result)
        assert.equal((await send('duplicate')).code, 'unknown')
        assert.equal((await batch('edit', [['fill', 'Description', 'Paper lake']])).code, 'unknown')
        assert.deepEqual(await page.evaluate(() => [window.changes, window.posts]), [1, 0])
        await finishPending(cli)
        return
      }
      assert.deepEqual(await page.evaluate(() => [window.changes, window.posts]), [1, 0])
    })
  }
  await scenario('saved-studio', studio, async ({ page, cli, batch }) => {
    const tags = ['boat', 'water', 'fold', 'paper', 'art', 'lake', 'sailing']
    const title = 'Paper boat'
    const description = 'Fold it\nSet it afloat'
    const edits = await batch('restore', [
      ['click', 'Resume draft'],
      ['expect', { control: 'Title', role: 'textbox' }, 3],
      ['fill', 'Title', title],
      ['fill', 'Description', description],
      ['fill', 'Tags', tags.join(',') + ',', 'comma'],
      ['select', 'Related video', 'Related'],
      ['select', 'Public', 'checked'],
    ])
    assert.ok(edits.ok, JSON.stringify(edits))
    assert.deepEqual(edits.committed, tags)
    const [publish] = (await cli('refs', 'Publish')).controls
    const sent = await cli('click', publish.ref, 'send')
    assert.deepEqual([sent.ok, sent.outcome, sent.submission], [false, 'unknown', 'unknown'])
    const op = (await cli('status')).lastOperation
    assert.equal(op.phase, 'unknown')
    assert.deepEqual(op.dispatched, [1])
    assert.deepEqual(await page.evaluate(() => JSON.parse(sessionStorage.movie)), {
      title,
      description,
      tags,
      related: 'Related',
      public: true,
    })
    // The watch URL already existed, and only the related video is public.
    const pending = await cli('expect', '--resume', '1')
    assert.deepEqual([pending.code, pending.submission], ['timeout', 'unknown'])
    assert.equal(await page.locator('#state').textContent(), 'Draft')
    assert.equal((await cli('finish')).kept, true)
    await page.reload()
    assert.equal((await batch('resend', [['click', 'Publish']])).code, 'unknown')
    const resume = cli('expect', '--resume', '3')
    await page.evaluate(() =>
      setTimeout(() => (document.querySelector('#state').textContent = 'Public'), 200),
    )
    const confirmed = await resume
    assert.deepEqual(
      [confirmed.ok, confirmed.outcome, confirmed.videoId, confirmed.visibility],
      [true, 'submitted', videoId, 'public'],
      JSON.stringify(confirmed),
    )
    assert.equal((await cli('status')).submission, undefined)
    await page.reload()
    assert.equal((await batch('again', [['click', 'Publish']])).code, 'duplicate')
    assert.equal(await page.evaluate(() => sessionStorage.clicks), '1')
  })

  await scenario('saved-pin', pin, async ({ page, cli }) => {
    const send = async (action) => {
      const [picker] = (await cli('refs', 'file')).controls
      return cli('upload', picker.ref, action, image)
    }
    const sent = await send('image')
    assert.equal(sent.upload, 'unknown', JSON.stringify(sent))
    const preview = await cli('pin')
    assert.equal(preview.ok, true, JSON.stringify(preview))
    assert.equal(preview.pin.asset.status, 'preview')
    assert.equal(preview.pin.asset.id, id)
    assert.equal((await send('other')).code, 'unknown')
    await page.evaluate(() => (sessionStorage.receipt = 'Upload complete'))
    await page.reload()
    const restored = await cli('pin')
    assert.ok(restored.ok, JSON.stringify(restored))
    const { asset, title, description, altText, destination, board, aiDisclosure, syntheticPerformer } =
      restored.pin
    assert.deepEqual([asset.status, asset.id], ['uploaded', id])
    assert.deepEqual([asset.width, asset.height], [16, 16])
    assert.deepEqual(
      [
        title.value,
        description.value,
        altText.value,
        destination.value,
        board.value,
        aiDisclosure.value,
        syntheticPerformer.value,
        syntheticPerformer.disabled,
      ],
      [
        'Paper lake',
        'Fold a boat\n\nSet it afloat',
        'A blue boat',
        'https://example.test/?token=private',
        'Art',
        true,
        false,
        true,
      ],
    )
    assert.doesNotMatch(
      JSON.stringify(restored),
      /private-draft|pinimg|saved-draft|pinObject|pinAssetDigest|pinDraft|account-one/,
    )
    assert.equal(restored.upload, 'unknown')
    await page.locator('main img').evaluate(async (img, src) => {
      img.src = src
      await img.decode()
    }, changedCdn)
    assert.equal((await cli('pin')).pin.asset.status, 'preview')
    assert.equal((await cli('expect', '--resume', '1')).upload, 'unknown')
    assert.equal((await cli('finish')).kept, true)
    await page.reload()
    await page.locator('main').evaluate((el) => (el.dataset.draftId = 'another-draft'))
    assert.equal((await cli('pin')).pin.asset.status, 'preview')
    assert.equal((await cli('expect', '--resume', '1')).upload, 'unknown')
    await page.reload()
    const confirmed = await cli('expect', '--resume', '3')
    assert.equal(confirmed.outcome, 'uploaded', JSON.stringify(confirmed))
    assert.equal((await cli('status')).upload, undefined)
    assert.equal((await send('again')).code, 'duplicate_file')
    assert.equal(await page.evaluate(() => sessionStorage.uploads), '1')
  })
  console.log('Verified restored Studio and Pin drafts, delayed receipts, reload and duplicate guards')
}
