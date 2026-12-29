import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

// Routed locally by the disposable Chrome test. No data is posted.
const origin = 'http://127.0.0.1:8080'
const html = `<!doctype html><meta charset="utf-8">
<style>ytcp-free-text-chip-bar, ytcp-chip {display:block} input,button{padding:8px}</style>
<input aria-label="Title"><p id="echo"></p>
<ytcp-free-text-chip-bar><input aria-label="标签"><span data-tag-count>0/500</span></ytcp-free-text-chip-bar>
<section><label>Tags<input id="entry"></label><div id="chips"></div><p id="keys"></p></section>
<button id="create">Pin 图</button><button id="preview">Preview</button>
<button id="refresh">Refresh</button>
<p id="result"></p>
<a href="/posts/89?token=never-return-this">Private</a>
<script>
const title=document.querySelector("input"), tags=document.querySelector("[aria-label=标签]")
title.oninput=()=>echo.textContent=title.value
const bar=tags.parentNode, counter=bar.querySelector('span')
tags.onkeydown=e=>{
  if(![',','Enter'].includes(e.key)||!tags.value) return
  e.preventDefault()
  const chip=document.createElement('ytcp-chip')
  chip.textContent=tags.value
  tags.value=''
  setTimeout(()=>{bar.append(chip);counter.textContent=bar.querySelectorAll('ytcp-chip').length+'/500'},30)
}
let clicks=0
const entry=document.querySelector('#entry'), chips=document.querySelector('#chips')
const attempts=[]
entry.onkeydown=e=>{
  if(![',','Enter'].includes(e.key)||!entry.value) return
  e.preventDefault()
  const text=entry.value
  entry.value=''
  attempts.push(text)
  document.querySelector('#keys').textContent='Keys: '+attempts.join(' / ')
  if(text==='uncertain') return
  const chip=document.createElement('span')
  chip.textContent=text
  chips.append(chip)
}
create.onclick=()=>{
  result.textContent='Created '+(++clicks)
  const a=document.createElement('a')
  a.href='/posts/42'
  a.textContent='View'
  result.append(a)
}
preview.onclick=()=>setTimeout(()=>result.textContent='Preview ready',70)
refresh.onclick=()=>result.textContent='Refreshed'
</script>`

export async function publishingChecks({ ctx, e, click, until, popupOpen }) {
  const url = origin + '/editor'
  await ctx.route(url, (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }))
  await popupOpen()
  const { task, state } = await e.cli(['start', url, 'Check publish results', '--interact'])
  assert.equal(state, 'approval')
  await until(`!!document.querySelector('.tile[data-task="${task}"] [data-op=approve]:enabled')`)
  await click('approve', task)
  const cli = (op, ...parts) => e.cli([op, task, ...parts])
  const batch = (id, steps) => e.cli(['batch', task, id], JSON.stringify(steps))
  assert.equal((await cli('wait', '10')).state, 'running')
  assert.ok((await cli('read')).ok)
  assert.equal((await cli('links')).code, 'no_public_link')
  assert.equal((await cli('media')).code, 'no_media')
  const fields = await batch('tags', [
    ['fill', 'Title', 'Mirror soles'],
    ['fill', '标签', 'mirror soles,snackturn,puzzlegame,'],
    ['read', 'both'],
  ])
  assert.ok(fields.ok, JSON.stringify(fields))
  assert.deepEqual(fields.committed, ['mirror soles', 'snackturn', 'puzzlegame'])
  assert.match(fields.text, /Mirror soles/)
  assert.match(fields.text, /3\/500/)
  const tagField = (await cli('read')).page.controls.find((c) => c.label === '标签')
  const more = await e.cli(['fill', task, tagField.ref, 'enter', 'enter'], 'demo')
  assert.deepEqual(more.committed, ['demo'])
  const fillTags = async (id, key, value) => {
    const { ref } = (await cli('read')).page.controls.find((c) => c.label === 'Tags')
    return e.cli(['fill', task, ref, id, key], value)
  }
  const parts = ['mirror soles', 'snackturn', 'puzzlegame']
  const receipt = await fillTags('three', 'comma', parts.join(',') + ',')
  assert.ok(receipt.ok, JSON.stringify(receipt))
  assert.deepEqual(receipt.committed, parts)
  const partial = await batch('partial', [
    ['fill', 'Tags', 'snackturn,unique,uncertain,later,', 'comma'],
    ['click', 'Pin 图'],
  ])
  assert.equal(partial.code, 'unconfirmed', JSON.stringify(partial))
  assert.deepEqual(partial.committed, ['snackturn', 'unique'])
  assert.deepEqual(partial.unconfirmed, ['uncertain'])
  assert.deepEqual(partial.uncommitted, ['later'])
  const resume = await fillTags('resume', 'enter', 'unique,later')
  assert.deepEqual(resume.committed, ['unique', 'later'])
  const check = await cli('read')
  assert.match(
    check.page.text,
    /Keys: mirror soles \/ snackturn \/ puzzlegame \/ unique \/ uncertain \/ later/,
  )
  assert.doesNotMatch(check.page.text, /Created/)
  const ready = await batch('ready', [['click', 'Preview'], ['expect', 'Preview ready', 3], ['read']])
  assert.equal(ready.code, 'ready')
  const plan = [
    ['click', 'Pin 图'],
    ['expect', '上传文件', 1],
    ['read', 'both'],
  ]
  const timeout = await batch('posted', plan)
  assert.equal(timeout.code, 'timeout', JSON.stringify(timeout))
  assert.equal(timeout.unmatched, '上传文件')
  assert.equal(timeout.state, 'running')
  assert.equal(timeout.done, 1)
  assert.equal(timeout.at, 2)
  assert.deepEqual(timeout.dispatched, [1])
  assert.match(timeout.text, /Created 1/)
  assert.equal((await batch('posted', plan)).code, 'duplicate')
  assert.deepEqual((await cli('links')).urls, [origin + '/posts/42'])
  assert.doesNotMatch(JSON.stringify(await cli('read')), /never-return-this|\/posts\//)
  for (const action of ['cancel', 'finish']) {
    const wait = batch(action, [
      ['click', 'Refresh'],
      ['expect', 'Never', 10],
      ['click', 'Pin 图'],
    ])
    for (let i = 0; i < 50 && (await cli('status')).state !== 'verify'; i++) await delay(25)
    const read = await cli('read')
    assert.equal(read.state, 'verify')
    assert.match(read.page.text, /Refreshed/)
    assert.ok((await cli('snapshot', 'both')).ok)
    assert.equal((await batch('blocked', [['click', 'Pin 图']])).code, 'busy')
    const end = await cli(action)
    assert.ok(end.ok, JSON.stringify(end))
    assert.equal((await wait).code, 'cancelled')
    if (action === 'cancel') assert.equal((await cli('read')).state, 'running')
    else assert.equal(end.kept, false)
  }
  console.log('Background form, chip commits, public link, verification and safe close passed')
}
