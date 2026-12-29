import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'

// The browser suite blocks external DNS and aborts unhandled requests.
// Use the production URL shapes only to exercise the real origin checks.
const create = 'https://www.pinterest.com/pin-creation-tool/'
const edit = 'https://www.pinterest.com/pin/42/'
const reject = 'https://www.pinterest.com/pin-builder/'
const editor = String.raw`<!doctype html><meta charset="utf-8">
<style>input,textarea,button,[contenteditable]{display:block;padding:6px;margin:4px;min-width:150px;min-height:22px} [hidden]{display:none}</style>
<main data-test-id="pin-draft" aria-busy="true"></main>
<script>
const root=document.querySelector('main')
const stats=window.stats={uploads:0,edits:0,saves:0,opens:0,events:[]}
const rejecting=location.pathname==='/pin-builder/'
localStorage.removeItem('fixture')
if(rejecting)root.textContent='Opening editor'
 // One native multiline insertion may emit input, insertParagraph and
 // another input. Count the driver's edit attempts and model writes apart.
 root.addEventListener('beforeinput',e=>{if(!e.isTrusted)stats.edits++})
 root.addEventListener('input',e=>stats.events.push([e.target.id,e.inputType]))
let timer
function mount(){
 root.innerHTML='<input type="file" hidden aria-label="上传文件"><button id="more" aria-controls="options" aria-expanded="false">更多选项</button>'+
 '<label>标题<input id="name"></label>'+
 '<div data-test-id="comment-editor"><div id="copy" contenteditable="true" role="textbox" aria-label="为你的 Pin 图编写描述"></div></div>'+
 '<input type="url" placeholder="添加链接">'+
 '<section id="options" hidden><label for="alt">替代文本</label><textarea id="alt"></textarea></section>'+
 '<button data-test-id="board-dropdown-select-button">Paper art</button>'+
 '<button type="button" role="switch" id="ai-disclosure-switch" aria-checked="true">标记为 AI 修改</button>'+
 '<input id="ai-disclosure-switch-synthetic-performer" disabled type="checkbox">'+
 '<output role="status"></output><button id="reopen">Open saved editor</button>'
 root.removeAttribute('aria-busy')
 const status=root.querySelector('output')
 root.querySelector('[type=file]').onchange=e=>{
   stats.uploads++
   const file=e.target.files[0]
   status.textContent='Uploading'
   setTimeout(()=>{
     if(file && file.size && file.type==='image/png')status.textContent='Image ready'
     else e.target.setAttribute('aria-invalid','true')
   },60)
 }
 root.querySelector('#more').onclick=e=>{
   e.target.setAttribute('aria-expanded','true')
   root.querySelector('#options').hidden=false
 }
 const title=root.querySelector('#name'),description=root.querySelector('#copy'),alt=root.querySelector('#alt')
 // Controlled input: the application observes the input event separately
 // from the DOM property. A rejected value rolls back on blur.
 const value=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')
 let tracked=''
 Object.defineProperty(title,'value',{get(){return value.get.call(this)},set(v){tracked=v;value.set.call(this,v)}})
 const model={title:'',description:'',altText:''}
 function change(){
   model.title=tracked
   model.description=description.innerText
   model.altText=alt.value
   status.textContent='Saving'
   clearTimeout(timer)
   if(rejecting||!model.altText)return
   const start=performance.now()
   timer=setTimeout(()=>{
     localStorage.setItem('fixture',JSON.stringify(model))
     stats.saves++
     stats.saveMs=performance.now()-start
     status.textContent='更改已保存'
   },130)
 }
 title.oninput=()=>{if(title.value!==tracked){tracked=title.value;change()}}
 title.onblur=()=>{if(tracked==='rollback')setTimeout(()=>{title.value='old'},0)}
 description.oninput=alt.oninput=change
 root.querySelector('#reopen').onclick=()=>{
   stats.opens++
   const saved=JSON.parse(localStorage.getItem('fixture'))
   history.pushState({},'','/pin/42/')
   root.replaceChildren()
   const d=document.createElement('div')
   d.role='dialog'
   d.setAttribute('aria-label','编辑 Pin 图')
   d.innerHTML='<input id="TitleField"><div data-test-id="story-pin-description"><div data-test-id="comment-editor"><div id="DescriptionField" role="textbox" aria-label="为你的 Pin 图编写描述" contenteditable="true"></div></div></div><input type="url" id="WebsiteField"><textarea id="AltTextField"></textarea>'+
   '<button data-test-id="edit-board">Paper art</button><input type="checkbox" id="ai-disclosure-switch" checked>'+
   '<input type="checkbox" id="ai-disclosure-switch-synthetic-performer" disabled><span>Reopened editor</span>'
   d.querySelector('#TitleField').value=saved.title
   d.querySelector('#DescriptionField').innerText=saved.description
   d.querySelector('#AltTextField').value=saved.altText
   root.append(d)
 }
 if(rejecting){
   title.value='Original'
   description.textContent='Description'
   alt.value='Alt'
   root.querySelector('#more').click()
 }
 stats.usableMs=performance.now()
}
setTimeout(mount,rejecting?350:120)
</script>`
const actions = String.raw`<!doctype html><meta charset="utf-8">
<header data-active-account>@first</header><button id="switch">Switch</button>
<ul role="listbox"><li aria-current="true">@second</li></ul>
<button id="share">Share</button><div role="status"></div>
<a href="/posts/88">Suggested</a>
<script>
const s=window.stats={clicks:0,switches:0}
document.querySelector('#switch').onclick=()=>{
 s.switches++
 history.pushState({},'','/second')
 setTimeout(()=>{
  const header=document.createElement('header')
  header.setAttribute('data-active-account','')
  header.textContent='@second'
  document.querySelector('header').replaceWith(header)
 },90)
}
document.querySelector('#share').onclick=()=>{
 s.clicks++
 const output=document.querySelector('[role=status]')
 output.textContent='Published'
 if(location.pathname==='/second')setTimeout(()=>{output.innerHTML='<span>Published</span><a href="/posts/9">View</a>'},60)
}
</script>`

export async function stabilityChecks({ ctx, e, popupOpen, click, until, out }) {
  const rounds = Number(process.env.TABNIP_STABILITY_LOOPS || 1)
  assert.ok(Number.isInteger(rounds) && rounds >= 1 && rounds <= 100)
  const origin = 'http://127.0.0.1:8080'
  const events = [],
    samples = []
  const rejected = join(out, 'rejected-upload.txt')
  await writeFile(rejected, 'This synthetic file is not an image.')
  const image = resolve('extension/static/icons/16.png')
  const initial = (await e.cli(['doctor'])).taskCount
  const html = (body) => (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body })
  await ctx.route(create, html(editor))
  await ctx.route(reject, html(editor))
  for (const path of ['/action', '/uncertain']) await ctx.route(origin + path, html(actions))
  const slow = origin + '/pending'
  async function scenario(url, run) {
    const scenario =
      url === slow
        ? 'loading'
        : url === create
          ? 'editor'
          : url === reject
            ? 'rejection'
            : url.endsWith('/action')
              ? 'confirmed'
              : 'uncertain'
    const log = async (op, fn) => {
      const start = performance.now()
      const r = await fn()
      const elapsed = performance.now() - start
      events.push({
        scenario,
        op,
        ms: elapsed,
        ok: r.ok,
        state: r.state,
        code: r.code,
        outcome: r.outcome,
        submission: r.submission,
        alreadyFinished: r.alreadyFinished,
        steps: r.steps?.map((s) => s.phase),
      })
      return r
    }
    await popupOpen()
    const { task, state } = await log('start', () =>
      e.cli(['start', url, 'Check local editor', ...(url === slow ? [] : ['--interact'])]),
    )
    assert.equal(state, 'approval')
    const cli = (op, ...args) => log(op, () => e.cli([op, task, ...args]))
    const batch = (id, steps) => log('batch', () => e.cli(['batch', task, id], JSON.stringify(steps)))
    await until(
      '!!document.querySelector(\'.tile[data-task="' + task + '"] [data-op=approve]:enabled\')',
    )
    await click('approve', task)
    assert.equal((await cli('wait', '10')).state, 'running')
    try {
      if (url === slow) return await run({ cli })
      const observation = await cli('read')
      assert.ok(observation.ok, JSON.stringify(observation))
      const page = ctx.pages().find((p) => p.url() === url)
      assert.ok(page)
      await run({ page, cli, batch })
    } finally {
      const finished = await cli('finish')
      assert.equal(finished.kept, false, JSON.stringify(finished))
      if (url === slow) {
        const again = await cli('finish')
        assert.deepEqual(again, { ok: true, kept: false, alreadyFinished: true })
      }
      assert.equal((await e.cli(['doctor'])).taskCount, initial)
      assert.ok(!ctx.pages().some((p) => [url, edit, origin + '/second'].includes(p.url())))
    }
  }
  for (let i = 0; i < rounds; i++) {
    // Leave a real top-frame request pending. A DOM read or a wait
    // for navigation would hang here. No response headers are delivered.
    const waiting = Promise.withResolvers()
    const release = Promise.withResolvers()
    const hold = async (route) => {
      waiting.resolve()
      await release.promise
      await route.abort().catch(() => {})
    }
    const before = new Set(ctx.pages())
    await ctx.route(slow, hold)
    try {
      await scenario(slow, async ({ cli }) => {
        const timeout = setTimeout(() => waiting.reject(new Error('missing navigation')), 5000)
        try {
          await waiting.promise
        } finally {
          clearTimeout(timeout)
        }
        assert.equal((await cli('status')).state, 'running')
      })
      assert.equal(ctx.pages().length, before.size)
      assert.ok(ctx.pages().every((page) => before.has(page)))
    } finally {
      release.resolve()
      await ctx.unroute(slow, hold)
    }
    await scenario(create, async ({ cli, batch, page }) => {
      const data = ['纸船 · ' + i, 'Paper lake\nTwo folds', 'Blue boat on a lake']
      const controls = ['标题', '为你的 Pin 图编写描述', '替代文本']
      const fields = controls.map((control, j) => ({ control, value: data[j] }))
      const [picker] = (await cli('refs', 'file')).controls
      assert.ok(picker?.ref)
      const upload = await cli('upload', picker.ref, 'image', '--expect', 'Image ready', image)
      assert.equal(upload.outcome, 'uploaded', JSON.stringify(upload))
      const collapsed = await cli('pin', '--timing')
      assert.equal(collapsed.pin.altText.reason, 'collapsed')
      assert.equal(collapsed.ok, false)
      const expand = await batch('expand', [
        ['click', '更多选项'],
        ['expect', { control: '替代文本', role: 'textbox' }, 3],
      ])
      assert.equal(expand.outcome, 'ready', JSON.stringify(expand))
      const saved = await batch('draft', [
        ...fields.map(({ control, value }) => ['fill', control, value]),
        ['expect', { saved: '更改已保存', fields }, 3],
      ])
      assert.equal(saved.outcome, 'saved', JSON.stringify(saved))
      const saveObservedMs = events.at(-1).ms
      const status = await cli('status')
      assert.equal(status.lastOperation.phase, 'saved')
      const cliMs = events.at(-1).ms
      const refs = await cli('refs', 'textbox')
      const receipt = await cli('pin', '--timing')
      const fieldReadMs = events.at(-1).ms
      assert.equal(receipt.pin.view, 'create')
      assert.equal(receipt.ok, true, JSON.stringify(receipt))
      for (const { control, value } of fields) {
        const field = await cli('field', refs.controls.find((c) => c.label === control).ref)
        assert.equal(field.field.value, value)
      }
      const stats = await page.evaluate(() => window.stats)
      assert.deepEqual([stats.uploads, stats.edits, stats.saves], [1, 3, 1], JSON.stringify(stats))
      assert.deepEqual([...new Set(stats.events.map(([id]) => id))], ['', 'name', 'copy', 'alt'])
      assert.equal(stats.events.filter(([id]) => id === 'name').length, 1)
      assert.equal(stats.events.filter(([id]) => id === 'alt').length, 1)
      assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('fixture'))), {
        title: data[0],
        description: data[1],
        altText: data[2],
      })
      const reopen = await batch('reopen', [
        ['click', 'Open saved editor'],
        ['expect', 'Reopened editor', 3],
      ])
      assert.equal(reopen.outcome, 'ready', JSON.stringify(reopen))
      const after = await cli('pin')
      assert.equal(after.currentUrl, edit)
      assert.equal(after.pin.view, 'edit')
      assert.equal(after.ok, true, JSON.stringify(after))
      const description = (await cli('refs', controls[1])).controls.filter(
        (c) => c.inDialog && c.role === 'textbox',
      )
      assert.equal(description.length, 1)
      assert.equal((await cli('field', description[0].ref)).field.value, after.pin.description.value)
      for (const r of [receipt, after]) {
        assert.deepEqual(
          ['title', 'description', 'altText'].map((k) => r.pin[k].value),
          data,
        )
        assert.equal(r.pin.destination.status, 'empty')
        assert.equal(r.pin.aiDisclosure.value, true)
        assert.equal(r.pin.syntheticPerformer.disabled, true)
      }
      samples.push({
        cliMs,
        usableMs: stats.usableMs,
        fieldReadMs,
        probeMs: receipt.timing.probeMs,
        saveMs: stats.saveMs,
        saveObservedMs,
      })
    })
    // A shell may be readable long before the form is usable. The app
    // itself rejects this selection and rolls an edit back on the next tick.
    await scenario(reject, async ({ cli, batch, page }) => {
      const mounted = await cli('pin', '--timing')
      assert.equal(mounted.ok, true, JSON.stringify(mounted))
      assert.equal(mounted.pin.title.value, 'Original')
      assert.ok(mounted.timing.probes >= 1)
      const [picker] = (await cli('refs', 'file')).controls
      const failed = await cli('upload', picker.ref, 'reject', '--expect', 'Image ready', rejected)
      assert.equal(failed.code, 'upload_failed', JSON.stringify(failed))
      assert.equal(failed.ok, false)
      const rollback = await batch('rejectEdit', [
        ['fill', '标题', 'rollback'],
        ['click', 'Open saved editor'],
      ])
      assert.equal(rollback.ok, false, JSON.stringify(rollback))
      assert.equal(rollback.code, 'unconfirmed')
      assert.equal(rollback.at, 1)
      assert.equal((await cli('pin')).pin.title.value, 'old')
      const stats = await page.evaluate(() => window.stats)
      assert.deepEqual([stats.uploads, stats.edits, stats.opens, stats.saves], [1, 1, 0, 0])
    })
    for (const success of [true, false]) {
      await scenario(origin + (success ? '/action' : '/uncertain'), async ({ cli, batch, page }) => {
        if (success) {
          const switched = await batch('switch', [
            ['click', 'Switch'],
            ['expect', { account: '@second' }, 3],
          ])
          assert.equal(switched.outcome, 'ready', JSON.stringify(switched))
        }
        const plan = [
          ['click', 'Share'],
          ['expect', { submitted: 'Published' }, success ? 3 : 1],
        ]
        const attempt = batch('once', plan)
        if (!success) {
          let state
          const until = performance.now() + 3000
          do {
            state = await cli('status')
            if (state.state === 'verify') break
            await new Promise((resolve) => setTimeout(resolve, 25))
          } while (performance.now() < until)
          assert.equal(state.state, 'verify')
          assert.equal(state.lastOperation.phase, 'dispatched')
          assert.ok((await cli('read')).ok)
        }
        const result = await attempt
        assert.equal(result.ok, success, JSON.stringify(result))
        assert.equal(result.submission, success ? 'submitted' : 'unknown')
        if (success) assert.deepEqual(result.urls, [origin + '/posts/9'])
        else {
          assert.equal(result.outcome, 'timeout')
          assert.equal((await cli('status')).lastOperation.phase, 'timeout')
          const keep = await cli('finish')
          assert.deepEqual([keep.ok, keep.kept, keep.submission], [false, true, 'unknown'])
          assert.equal((await batch('another', [['click', 'Share']])).ok, false)
          assert.ok((await cli('read')).ok)
          // Deliver proof only after observing timeout. Reading it must
          // never send another publish action, even under a different ID.
          await page.evaluate(() => {
            document.querySelector('[role=status]').innerHTML = 'Published<a href="/posts/99">View</a>'
          })
          const resumed = await cli('expect', '--resume', '2')
          assert.equal(resumed.outcome, 'submitted', JSON.stringify(resumed))
          assert.deepEqual(resumed.urls, [origin + '/posts/99'])
          const after = await cli('status')
          assert.equal(after.submission, undefined)
          assert.equal(after.lastOperation.done, 2)
          assert.deepEqual(after.lastOperation.dispatched, [1])
        }
        assert.equal((await batch('once', plan)).code, 'duplicate')
        assert.deepEqual(await page.evaluate(() => window.stats), {
          clicks: 1,
          switches: Number(success),
        })
      })
    }
  }
  await writeFile(
    join(out, 'stability.json'),
    JSON.stringify({ rounds, events, samples, format: 1 }, null, 2),
  )
  console.log('Verified editor, autosave, upload, SPA and submission checks in isolated Chrome', rounds)
}
