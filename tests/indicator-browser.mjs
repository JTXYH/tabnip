// Exercise the paired link, Chrome extension and native host together.
// Only inline documents in a network-isolated, disposable browser are used.
import assert from 'node:assert/strict'
import { finishPending } from './attachment-hold.mjs'

const phrase = 'a'.repeat(232)
const text = (value = phrase, max = 280, id = 'note') =>
  `<textarea id="${id}" maxlength="${max}" aria-label="Note">${value}</textarea>`
const rich = (value) =>
  `<div id="note" contenteditable="true" role="textbox" aria-label="Note">${value}</div>`
const meter = (
  attr = 'aria-label',
  count = 232,
  max = 280,
  unit = count + ' of ' + max + ' characters',
  extra = '',
) =>
  `<div role="progressbar" aria-valuenow="${count}" aria-valuemax="${max}" ${attr}="${unit}" ${extra}></div>`
const spinner = '<div role="progressbar" aria-valuenow="0"></div>'
const playback =
  '<div role="toolbar"><button type="button">Play</button><div role="progressbar" aria-valuenow="0" aria-valuemax="16.5" aria-valuetext="0:00 / 0:16"></div></div>'
const label = '<span id="descriptor">232 of 280 characters</span>'
const weighted = rich('A short note with https://example.invalid/fixture')
const count = '文'.repeat(76)

// Each of these looked safe to a classifier which removes a suspected text
// counter before verification. Supporting a classification must not serve as
// a release signal, even on two consecutive reads with an exact filename.
const observations = [
  { name: 'inline-text', inline: true },
  { name: 'dialog-valuetext', field: rich(phrase), bars: meter('aria-valuetext') },
  { name: 'label-reference', bars: label + meter('aria-labelledby', 232, 280, 'descriptor') },
  {
    name: 'description-reference',
    inline: true,
    bars: label + meter('aria-describedby', 232, 280, 'descriptor'),
  },
  {
    name: 'chinese-text',
    field: text(count),
    bars: meter('aria-label', 76, 280, '已用 76 / 280 个字符'),
  },
  {
    name: 'traditional-text',
    field: rich(count),
    bars: meter('aria-valuetext', 76, 280, '76 / 280 字元'),
  },
  { name: 'other-limit', field: text('123456789', 510), bars: meter('aria-label', 9, 510) },
  { name: 'zero-explicit', field: text(''), bars: meter('aria-label', 0) },
  {
    name: 'weighted-with-proof',
    field: weighted,
    bars: meter() + '<output for="note">48 characters remaining</output>',
    basis: 'remaining',
  },
  { name: 'counter-and-clock', extra: playback },
  { name: 'outside-spinner', outside: spinner },
  { name: 'closed-spinner', bars: meter() + '<section hidden>' + spinner + '</section>' },
  { name: 'counter-and-dormant-playback', extra: playback.replace('Play', '播放') },
  {
    name: 'valid-independent-small-limit',
    field: text('abcdefghi', 32),
    bars: meter('aria-label', 9, 32),
  },
  { name: 'emoji-explicit-code-points', field: rich('a🐈b'), bars: meter('aria-label', 3, 200) },
]
const controls = [
  { name: 'unlabelled-zero', bars: spinner, field: text('') },
  {
    name: 'unlabelled-value',
    bars: '<div role="progressbar" aria-valuenow="76"></div>',
    field: rich(count),
  },
  { name: 'conflict', bars: meter('aria-label', 231, 280, '232 of 280 characters') },
  { name: 'weighted-no-proof', field: weighted },
  { name: 'duplicate-id', bars: label + label + meter('aria-labelledby', 232, 280, 'descriptor') },
  { name: 'other-editor', field: text() + text(phrase, 280, 'another') },
  {
    name: 'transfer-label',
    bars: meter('aria-label', 232, 280, '232 of 280 characters', 'aria-description="Uploading"'),
  },
  { name: 'real-transfer', extra: '<progress value="5" max="80"></progress>' },
  { name: 'replaced-meter', replace: true },
  { name: 'missing-owner', anonymous: true },
  { name: 'competing-account', switchOwner: true },
  { name: 'document-replaced', refresh: true },
  { name: 'late-error', reject: true },
]
function synthetic({
  inline = false,
  field = text(),
  bars = meter(),
  extra = '',
  outside = '',
  anonymous = false,
  replace = false,
}) {
  const form =
    '<input aria-label="Choose" type="file" hidden accept="video/*"><div role="group">' +
    field +
    bars +
    '</div><figure></figure><button type="button" onclick="sessionStorage[location.pathname+&quot;-posts&quot;]=String(++window.posts)">Publish</button>'
  return (
    '<style>[role=progressbar]{height:4px;width:40px}video{width:90px}</style>' +
    (anonymous ? '' : '<header data-active-account="author">Editor</header>') +
    (inline
      ? '<main><form>' + form + '</form></main>'
      : '<section role="dialog" aria-modal="true">' + form + '</section>') +
    outside +
    `<script>
    // Preserve counts across a reload of this one synthetic document.
    window.posts=Number(sessionStorage[location.pathname+'-posts']||0)
    window.selections=Number(sessionStorage[location.pathname]||0)
    document.querySelector('input[type=file]').onchange=({target})=>{
      const file=target.files[0]
      sessionStorage[location.pathname]=String(++selections)
      target.value=''
      const group=document.querySelector('figure')
      group.innerHTML='<video muted preload="metadata"></video><button type="button">Remove video</button><output><span>'+file.name+'</span>：<strong>處理中</strong></output>'+${JSON.stringify(extra)}
      const player=group.querySelector('video')
      player.onloadedmetadata=()=>{group.querySelector('strong').textContent='已備妥'}
      player.src=URL.createObjectURL(file)
      if(${replace}){
        const bar=document.querySelector('[role=progressbar]')
        bar.replaceWith(bar.cloneNode(true))
      }
    }
  </script>`
  )
}

export async function indicatorScenarios({ local, start, clip }) {
  const summary = { supported: 0, controls: 0, selections: 0, blocked: 0, submissions: 0 }
  const startMs = performance.now()
  for (const item of [...observations, ...controls]) {
    const { name } = item
    const path = 'https://indicators.example.test/' + name
    await local(path, synthetic(item))
    const { cli, observation, page } = await start(path, true)
    const ref = observation.page.controls.find((c) => c.role === 'file').ref
    const at = performance.now()
    const selection = await cli('upload', ref, 'only', clip)
    assert.equal(selection.upload, 'unknown', name + JSON.stringify(selection))
    await page.waitForFunction(() => document.querySelector('strong')?.textContent === '已備妥')
    if (item.switchOwner)
      await page.locator('header').evaluate((el) => (el.dataset.activeAccount = 'other'))
    if (item.reject)
      await page.locator('strong').evaluate((el) => (el.textContent = 'Processing failed'))
    if (item.refresh) await page.reload()
    const reads = []
    for (let repeat = 0; repeat < 2; repeat++) {
      const receipt = await cli('attachments')
      const check = receipt.attachmentCheck
      assert.equal(receipt.upload, 'unknown', name + JSON.stringify(receipt))
      const indicators = check?.indicators ?? []
      const supported = indicators.filter((i) => i.owner === 'text' && i.confidence === 'supported')
      if (observations.includes(item)) {
        assert.equal(check?.video, 'ready', name + JSON.stringify(receipt))
        assert.equal(supported.length, 1, name + JSON.stringify(check))
        assert.equal(supported[0].history, 'prior')
        assert.equal(supported[0].basis, item.basis ?? 'unit')
        if (item.extra)
          assert.ok(
            indicators.some((i) => i.owner === 'playback'),
            name + JSON.stringify(check),
          )
      } else if (!item.reject && !item.extra)
        assert.equal(supported.length, 0, name + JSON.stringify(check))
      if (name === 'real-transfer') assert.ok(check?.blocked > 0, name + JSON.stringify(check))
      if (name === 'transfer-label') {
        assert.equal(indicators[0]?.owner, 'transfer')
        assert.equal(indicators[0]?.confidence, 'conflict')
      }
      if (name === 'conflict') assert.equal(indicators[0]?.confidence, 'conflict')
      if (name === 'replaced-meter') assert.equal(indicators[0]?.confidence, 'hint')
      reads.push(indicators)
    }
    assert.deepEqual(reads[0], reads[1], name)
    const review = await cli('expect', '--resume', '1')
    assert.equal(review.upload, 'unknown', name + JSON.stringify(review))
    assert.notEqual(review.evidence?.readyToSubmit, 'confirmed')
    assert.equal((await cli('status')).upload, 'unknown')
    const publish = (await cli('refs', 'Publish')).controls.find((c) => c.label === 'Publish')
    assert.ok(publish, name)
    const attempt = await cli('click', publish.ref, 'blocked')
    assert.equal(attempt.ok, false, name + JSON.stringify(attempt))
    assert.equal(attempt.code, 'unknown', name + JSON.stringify(attempt))
    const counts = await page.evaluate(() => [window.selections, window.posts])
    assert.deepEqual(counts, [1, 0], name)
    summary[observations.includes(item) ? 'supported' : 'controls']++
    summary.selections += counts[0]
    summary.submissions += counts[1]
    summary.blocked++
    console.log(
      'meter',
      JSON.stringify({
        name,
        ms: Math.round(performance.now() - at),
        guard: attempt.code,
        issues: review.issues,
        indicators: reads[0],
        counts,
      }),
    )
    await finishPending(cli)
  }
  assert.equal(summary.supported, 15)
  console.log(
    'meter totals',
    JSON.stringify({ ...summary, ms: Math.round(performance.now() - startMs) }),
  )
}

export async function bindingScenarios({ local, start, clip }) {
  // Two adjacent decimal strings collide if converted to JS numbers.
  const path = 'https://indicators.example.test/drafts'
  const key = '9007199254740992',
    next = '9007199254740993'
  await local(
    path,
    `
 <header data-active-account="author">Author</header>
 <section role="dialog">
   <ul><li>
    <input type="checkbox" id="choose-${key}"><label for="choose-${key}">Select</label>
    <button aria-current="true" aria-controls="panel" id="open">Current draft</button>
   </li></ul>
   <main data-draft-id="draft-one" aria-labelledby="open" id="panel">
     <label for="message">Caption</label><textarea id="message">Initial</textarea>
     <input type="file" hidden aria-label="Clip">
   </main>
 </section>
 <script>
 window.events=[]
 document.addEventListener('click',()=>events.push('click'))
 document.addEventListener('input',e=>{if(e.target.type!=='file')events.push('input')})
 document.querySelector('[type=file]').onchange=e=>{events.push('selection');e.target.value=''}
 </script>`,
  )
  const { cli, page, observation } = await start(path, true)
  const original = observation.page.controls.find((c) => c.role === 'textbox').ref
  await page.locator('textarea').evaluate((el) => {
    const next = el.cloneNode()
    next.value = 'Updated'
    el.replaceWith(next)
  })
  const updated = await cli('field', original)
  assert.equal(updated.field?.value, 'Updated', JSON.stringify(updated))
  assert.equal((await cli('click', original, 'old')).ok, false)
  const active = (await cli('refs', 'textbox')).controls[0].ref
  await page.locator('textarea').evaluate((el) => {
    el.replaceWith(el.cloneNode())
    document
      .querySelector('main')
      .insertAdjacentHTML('beforeend', '<textarea aria-label="Other"></textarea>')
  })
  const blocked = await cli('field', active)
  assert.equal(blocked.code, 'stale', JSON.stringify(blocked))
  await page.locator('textarea[aria-label=Other]').evaluate((el) => el.remove())
  const picker = (await cli('refs', 'file')).controls[0]
  const selection = await cli('upload', picker.ref, 'only', clip)
  assert.equal(selection.upload, 'unknown')
  async function state(expected) {
    const r = await cli('attachments')
    assert.equal(r.attachmentCheck?.draftControl, expected, JSON.stringify(r))
    assert.equal(r.upload, 'unknown')
    assert.notEqual(r.evidence?.object, 'confirmed')
    assert.doesNotMatch(JSON.stringify(r), /900719925474099[23]/)
  }
  await state('continuous')
  await page.locator('li label').evaluate((el) => {
    el.textContent = 'Revised'
  })
  await state('continuous')
  await page.locator('li').evaluate((row, id) => {
    row.querySelector('input').id = id
    row.querySelector('label').htmlFor = id
  }, 'choose-' + next)
  await state('changed')
  await page.locator('ul').evaluate((el) => el.append(el.firstElementChild.cloneNode(true)))
  await state('ambiguous')
  assert.deepEqual(await page.evaluate(() => events), ['selection'])
  await finishPending(cli)
  console.log(
    'Read-only field replacement and opaque draft handles passed. One selection, zero field writes or clicks.',
  )
}
