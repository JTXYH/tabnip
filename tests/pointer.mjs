import assert from 'node:assert/strict'

// Two icon-only triggers. As in a terminal chooser, the entry listens on
// the text inside a tree row. No click on the enclosing row can select it.
const html = `<!doctype html><meta charset="utf-8">
<style>
body{margin:80px}button{padding:10px}svg{width:24px;height:24px}
[role=treeitem]{width:340px;padding:10px}a{display:block;width:110px;cursor:pointer}
.part{display:inline-block;position:relative}
#mask{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:10px;height:10px;background:grey}
</style>
<button id="plain">Refresh</button>
<button id="glyph"><svg viewBox="0 0 24 24">
  <path d="M11 3H13V11H21V13H13V21H11V13H3V11H11Z"/>
</svg></button>
<button id="named"><svg viewBox="0 0 24 24"><title>Plus</title>
  <path d="M3 12H21M12 3V21" stroke="black"/>
</svg></button>
<div id="choices">
  <button id="details" type="button">Details</button>
  <button id="inspect" type="button">Inspect</button>
  <span class="part"><button id="expand" type="button">Expand</button><span id="mask"></span></span>
  <a id="help" href="/help">Help</a>
  <button type="button">Send</button><button type="button">Publish</button>
  <form><button type="submit">Apply</button></form>
</div>
<section hidden>
  <button>新建连接</button>
  <div role="treeitem" tabindex="-1"><a>Fixture host</a></div>
</section>
<ul role="menu">
  <li role="menuitem" id="terminal" tabindex="-1"><i><svg><path d="M2 2L12 12L2 22"/></svg></i><span>终端</span></li>
  <li role="menuitem" id="database" tabindex="-1"><i><svg><circle r="6" cx="12" cy="12"/></svg></i><span>数据库</span></li>
</ul>
<p></p>
<script>
const events=window.events=[], menu=document.querySelector('section'), result=document.querySelector('p')
for(const item of document.querySelectorAll('[role=menuitem]')){
  item.addEventListener('click',e=>{
    events.push([item.id,e.isTrusted])
    result.textContent='Selected '+item.id
  })
}
document.querySelector('#plain').onclick=e=>{
  events.push(['plain',e.isTrusted])
  result.textContent='Refreshed'
}
for(const id of ['glyph','named']){
  const trigger=document.getElementById(id)
  trigger.addEventListener('mouseenter',e=>{
    events.push([id,e.isTrusted])
    if(e.isTrusted)menu.hidden=false
  })
  trigger.onclick=()=>events.push(['unexpected click'])
}
menu.querySelector('a').addEventListener('click',e=>{
  events.push(['host',e.isTrusted])
  if(!e.isTrusted)return
  menu.hidden=true
  result.textContent='Host selected'
})
document.getElementById('choices').addEventListener('click',e=>{
  e.preventDefault()
  events.push([e.target.id||e.target.textContent,e.isTrusted])
  if(e.isTrusted)result.textContent='Opened '+e.target.id
})
</script>`

export async function pointerChecks({ ctx, worker, e, click, until, popupOpen }) {
  const url = 'https://mirror.test/terminal'
  await ctx.route(url, (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }))
  await popupOpen()
  const { task, state, inputHint } = await e.cli(['start', url, 'Check hover menus', '--interact'])
  assert.equal(state, 'approval')
  assert.match(inputHint, /auto.*--cdp.*hover.*expect/)
  await until(`!!document.querySelector('.tile[data-task="${task}"] [data-op=approve]:enabled')`)
  await click('approve', task)
  const cli = (op, ...args) => e.cli([op, task, ...args])
  const batch = (id, steps) => e.cli(['batch', task, id], JSON.stringify(steps))
  assert.equal((await cli('wait', '10')).state, 'running')
  const initial = await cli('read')
  assert.ok(initial.ok)
  assert.equal(initial.inputHint, undefined)
  const page = ctx.pages().find((p) => p.url() === url)
  assert.ok(page)

  // Playwright itself attaches to the page. Record only this extension's
  // successful API calls, without replacing Chrome's actual implementation.
  const tab = await worker.evaluate(async (url) => {
    const [target] = await chrome.tabs.query({ url })
    const probe = (globalThis.pointerProbe = { log: [] })
    for (const method of ['attach', 'detach']) {
      const original = (probe[method] = chrome.debugger[method])
      chrome.debugger[method] = async (...args) => {
        const result = await original.apply(chrome.debugger, args)
        probe.log.push([method, args[0].tabId])
        return result
      }
    }
    return target.id
  }, url)
  const session = [
    ['attach', tab],
    ['detach', tab],
  ]
  const calls = () => worker.evaluate(() => globalThis.pointerProbe.log.splice(0))
  const events = () => page.evaluate(() => window.events.splice(0))
  try {
    const terminal = await batch('terminal', [
      ['click', '终端'],
      ['expect', 'Selected terminal', 3],
    ])
    assert.equal(terminal.code, 'ready', JSON.stringify(terminal))
    assert.equal(terminal.steps[0].inputMode, 'dom')
    assert.deepEqual(await calls(), [])
    assert.deepEqual(await events(), [['terminal', false]])

    const database = await batch('database', [
      ['click', '数据库', 'cdp'],
      ['expect', 'Selected database', 3],
    ])
    assert.equal(database.code, 'ready', JSON.stringify(database))
    assert.equal(database.steps[0].inputMode, 'cdp')
    assert.ok(!database.steps[0].fallback)
    assert.deepEqual(await calls(), session)
    assert.deepEqual(await events(), [['database', true]])

    const plain = await batch('plain', [
      ['click', 'Refresh'],
      ['expect', 'Refreshed', 3],
    ])
    assert.equal(plain.code, 'ready', JSON.stringify(plain))
    assert.equal(plain.steps[0].inputMode, 'dom')
    const glyph = (await cli('read')).page.controls.find((c) => c.label === '+')
    assert.ok(glyph)
    assert.deepEqual(await calls(), [])

    const moved = await cli('hover', glyph.ref, 'glyph')
    assert.equal(moved.code, 'dispatched', JSON.stringify(moved))
    assert.deepEqual(await calls(), session)
    assert.equal((await cli('expect', '新建连接', '3')).code, 'ready')
    const selected = await batch('pick', [
      ['click', 'Fixture host'],
      ['expect', 'Host selected', 3],
    ])
    assert.equal(selected.code, 'ready', JSON.stringify(selected))
    assert.deepEqual(await calls(), session)

    const plan = [
      ['hover', 'Plus'],
      ['expect', '新建连接', 3],
    ]
    const opened = await batch('reopen', plan)
    assert.equal(opened.code, 'ready', JSON.stringify(opened))
    assert.deepEqual(await calls(), session)
    assert.equal((await batch('reopen', plan)).code, 'duplicate')
    assert.deepEqual(await calls(), [])
    assert.deepEqual(await events(), [
      ['plain', false],
      ['glyph', true],
      ['host', true],
      ['named', true],
    ])

    // A forced action must go directly to CDP, never through a trial DOM click.
    const details = (await cli('read')).page.controls.find((c) => c.label === 'Details')
    const forced = await cli('click', details.ref, 'direct', '--cdp')
    assert.equal(forced.code, 'dispatched', JSON.stringify(forced))
    assert.equal(forced.inputMode, 'cdp')
    assert.ok(!forced.fallback)
    assert.deepEqual(await calls(), session)
    assert.equal((await cli('expect', 'Opened details', '3')).code, 'ready')
    const link = await batch('link', [
      ['click', 'Help', 'cdp'],
      ['expect', 'Opened help', 3],
    ])
    assert.equal(link.code, 'ready', JSON.stringify(link))
    assert.equal(link.steps[0].inputMode, 'cdp')
    assert.ok(!link.steps[0].fallback)
    assert.deepEqual(await calls(), session)
    assert.deepEqual(await events(), [
      ['details', true],
      ['help', true],
    ])

    // The center is covered but other points still hit the original control.
    // A single action should recover before dispatch, never click the mask.
    assert.equal(
      await page.evaluate(() => {
        const b = document.getElementById('expand').getBoundingClientRect()
        return document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2).id
      }),
      'mask',
    )
    const partial = await batch('partial', [
      ['click', 'Expand'],
      ['expect', 'Opened expand', 3],
    ])
    assert.equal(partial.code, 'ready', JSON.stringify(partial))
    assert.equal(partial.steps[0].inputMode, 'cdp')
    assert.equal(partial.steps[0].fallback, true)
    assert.deepEqual(await calls(), session)
    assert.deepEqual(await events(), [['expand', true]])

    // A timeout alone cannot authorize a second click. Verify the old state,
    // then authorize a fresh action on this same trusted-input-only button.
    const ignored = await batch('first', [
      ['click', 'Inspect'],
      ['expect', 'Opened inspect', 1],
    ])
    assert.equal(ignored.code, 'timeout', JSON.stringify(ignored))
    assert.equal(ignored.steps[0].inputMode, 'dom')
    assert.deepEqual(await calls(), [])
    assert.deepEqual(await events(), [['inspect', false]])
    const fresh = await cli('read')
    assert.match(fresh.page.text, /Opened expand/)
    const ref = fresh.page.controls.find((c) => c.label === 'Inspect').ref
    const recovered = await cli('click', ref, 'second')
    assert.equal(recovered.code, 'dispatched', JSON.stringify(recovered))
    assert.equal(recovered.inputMode, 'cdp')
    assert.equal(recovered.fallback, true)
    assert.equal((await cli('expect', 'Opened inspect', '3')).code, 'ready')
    assert.deepEqual(await calls(), session)
    assert.deepEqual(await events(), [['inspect', true]])

    for (const label of ['Apply', 'Send', 'Publish']) {
      const denied = await batch('deny' + label, [['click', label, 'cdp']])
      assert.equal(denied.code, 'blocked', JSON.stringify(denied))
    }
    const proof = await batch('proof', [
      ['click', 'Details', 'cdp'],
      ['expect', { account: 'Other account' }, 1],
    ])
    assert.ok(!proof.ok && !proof.dispatched, JSON.stringify(proof))
    assert.deepEqual(await calls(), [])
    assert.deepEqual(await events(), [])
  } finally {
    await worker.evaluate(() => {
      const { attach, detach } = globalThis.pointerProbe
      Object.assign(chrome.debugger, { attach, detach })
      delete globalThis.pointerProbe
    })
    assert.equal((await cli('finish')).kept, false)
  }
  console.log('Trusted hover, explicit CDP, safe fallback, no replay and debugger release passed')
}
