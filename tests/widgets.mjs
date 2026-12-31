import assert from 'node:assert/strict'

// No network terminal, account, rule change, OS clipboard or save button.
// The fixtures consume exactly the same key/paste events as model-based apps.
const html =
  '<!doctype html><meta charset="utf-8"><title>Editor fixtures</title>' +
  '<style>.CodeMirror,section,.xterm-screen{width:640px;position:relative}.CodeMirror,section{margin:22px 0}.CodeMirror{height:78px;border:1px solid}.CodeMirror textarea,.xterm-helper-textarea{position:absolute;opacity:0;width:1px;height:1px}.xterm-screen{height:112px}.xterm-rows{white-space:pre;font:18px monospace;height:112px}</style>' +
  '<div class="CodeMirror" aria-label="Expression"><textarea></textarea><div class="CodeMirror-code"><pre class="CodeMirror-line">old private draft</pre></div></div>' +
  '<section data-session-id="first"><div class="xterm"><div class="xterm-viewport"></div><div class="xterm-screen">' +
  '<div class="xterm-helpers"><textarea class="xterm-helper-textarea" aria-label="Local console"></textarea></div>' +
  '<div class="xterm-rows" aria-hidden="true"><div>HELLO WORLD</div><div>密码=hidden</div><div id="output">$ </div></div></div></div></section>' +
  '<input aria-label="Ordinary" value="unchanged"><script>(' +
  String(simulate) +
  ')()</script>'
function simulate() {
  const sink = document.querySelector('.CodeMirror textarea'),
    layer = document.querySelector('.CodeMirror-code')
  const log = (window.events = [])
  let selected = false
  sink.onkeydown = (e) => {
    if (e.metaKey && e.key === 'a') {
      selected = true
      e.preventDefault()
    }
  }
  sink.onpaste = (e) => {
    e.preventDefault()
    if (!selected) return
    selected = false
    log.push('paste')
    const value = e.clipboardData.getData('text/plain')
    setTimeout(() => {
      layer.replaceChildren(
        ...value.split('\n').map((text) => {
          const el = document.createElement('pre')
          el.className = 'CodeMirror-line'
          el.textContent = text
          return el
        }),
      )
    }, 25)
  }
  const term = document.querySelector('.xterm-helper-textarea'),
    out = document.querySelector('#output')
  term.onpaste = (e) => {
    e.preventDefault()
    const value = e.clipboardData.getData('text/plain')
    log.push(value)
    out.textContent += '' + value
    term.value = ''
  }
  term.onkeydown = (e) => {
    if (e.key !== 'Enter' || e.keyCode !== 13) return
    e.preventDefault()
    log.push(e.key)
    out.textContent = 'RESULT OK 42'
    term.value = ''
  }
}
export async function widgetChecks({ ctx, e, popupOpen, until, click }) {
  const url = 'https://mirror.test/widgets'
  await ctx.route(url, (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: html }))
  await popupOpen()
  const { task, state } = await e.cli(['start', url, 'Verify local widgets', '--interact'])
  assert.equal(state, 'approval')
  await until('!!document.querySelector(\'.tile[data-task="' + task + '"] [data-op=approve]:enabled\')')
  await click('approve', task)
  const cli = (op, ...args) => e.cli([op, task, ...args])
  const brief = (op, ...args) => e.cli(['--brief', op, task, ...args])
  const fill = (ref, id, value) => e.cli(['fill', task, ref, id], value)
  const events = () => page.evaluate(() => window.events)
  assert.equal((await cli('wait', '10')).state, 'running')
  const view = await brief('read')
  assert.equal(view.ok, true)
  const page = ctx.pages().find((p) => p.url() === url)
  assert.ok(page)
  assert.doesNotMatch(JSON.stringify(view), /HELLO|private draft|hidden/)
  assert.equal(view.page.controls.filter(([r]) => r === 'terminal').length, 1)
  const expr = view.page.controls.find(([, label]) => label === 'Expression')[2]
  const value = '(http.request.method eq "GET") and\n(http.request.uri.path eq "/a?x&y")'
  assert.equal((await fill(expr, 'expr', value)).outcome, 'committed')
  const textboxes = (await brief('refs', 'textbox')).controls
  assert.equal(textboxes.length, 2)
  assert.equal((await cli('field', textboxes.find(([, l]) => l === 'Expression')[2])).field.value, value)
  assert.equal((await cli('enter', textboxes.find(([, l]) => l === 'Ordinary')[2], 'form')).ok, false)
  const ready = await brief('terminal')
  assert.equal(ready.terminal.source, 'rows')
  assert.ok(ready.terminal.text.includes('HELLO WORLD\n密码=hidden'))
  assert.doesNotMatch(JSON.stringify(ready), /private draft|terminalFrame/)
  assert.ok(ready.ref)
  assert.equal((await cli('field', ready.ref)).ok, false)
  assert.equal((await fill(ready.ref, 'lines', 'one\ntwo')).ok, false)
  assert.deepEqual(await events(), ['paste'])
  const sent = await fill(ready.ref, 'single', 'CHECK-ONLY')
  assert.deepEqual([sent.ok, sent.code, sent.outcome], [false, 'dispatched', 'unknown'])
  assert.equal((await cli('enter', ready.ref, 'expired')).code, 'stale')
  const echo = await cli('terminal')
  assert.match(echo.terminal.text, /CHECK-ONLY/)
  const key = await brief('enter', echo.ref, 'enter1')
  assert.deepEqual([key.ok, key.code, key.outcome], [false, 'dispatched', 'unknown'])
  assert.equal((await cli('enter', echo.ref, 'enter1')).code, 'duplicate')
  assert.equal(await page.locator('.xterm-helper-textarea').inputValue(), '')
  assert.match((await cli('terminal')).terminal.text, /RESULT OK 42/)
  assert.deepEqual(await events(), ['paste', 'CHECK-ONLY', 'Enter'])
  assert.doesNotMatch(JSON.stringify(await cli('read')), /RESULT OK|CHECK-ONLY/)
  await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 640
    canvas.height = 112
    canvas.className = 'xterm-text-layer'
    const g = canvas.getContext('2d')
    g.fillStyle = 'black'
    g.fillRect(0, 0, 640, 112)
    g.fillStyle = 'white'
    g.font = '26px Menlo, monospace'
    g.fillText('HELLO WORLD', 24, 40)
    g.fillText('RESULT OK 42', 24, 85)
    document.querySelector('.xterm-rows').replaceWith(canvas)
  })
  const canvas = await cli('terminal')
  assert.equal(canvas.terminal?.source, 'ocr', JSON.stringify(canvas))
  assert.match(canvas.terminal.text, /HELLO WORLD/)
  assert.match(canvas.terminal.text, /RESULT OK 42/)
  assert.doesNotMatch(JSON.stringify(canvas), /bits|terminalFrame/)
  await page.evaluate(() => {
    document
      .querySelector('.xterm')
      .insertAdjacentHTML(
        'beforeend',
        '<div class="xterm-accessibility"><div role="list" class="xterm-accessibility-tree"><div role="listitem">&nbsp;</div></div></div>',
      )
  })
  const ref = (await cli('refs', 'terminal')).controls[0].ref
  const later = cli('terminal', ref)
  await page.waitForTimeout(140)
  await page.locator('[role=listitem]').evaluate((el) => (el.textContent = '中文输出 42'))
  assert.deepEqual((await later).terminal, {
    source: 'accessibility',
    text: '中文输出 42',
    truncated: false,
  })
  await page.evaluate(() => {
    const el = document.querySelector('section')
    const other = el.cloneNode(true)
    other.dataset.sessionId = 'second'
    el.after(other)
  })
  assert.equal((await cli('terminal')).code, 'ambiguous')
  assert.deepEqual(await events(), ['paste', 'CHECK-ONLY', 'Enter'])
  // The same model in a fresh JS realm still exposes one editor, no sink
  // contents and no terminal input. Keep the task shield in place.
  await page.evaluate(async (source) => {
    const frame = document.createElement('iframe')
    frame.width = 720
    frame.height = 420
    frame.srcdoc = source
    const loaded = new Promise((resolve) => {
      frame.onload = resolve
    })
    document.body.replaceChildren(frame)
    await loaded
  }, html)
  const framed = await cli('read')
  assert.doesNotMatch(JSON.stringify(framed), /private draft|HELLO WORLD|terminal|Local console/)
  const expression = async () => (await cli('refs', 'Expression')).controls[0].ref
  assert.equal((await fill(await expression(), 'frameexpr', value)).outcome, 'committed')
  assert.equal((await cli('field', await expression())).field.value, value)
  assert.deepEqual(await page.locator('iframe').evaluate((el) => el.contentWindow.events), ['paste'])
  assert.equal((await cli('finish')).kept, false)
  console.log(
    'Editor model, private terminal rows, focused Enter, duplicate protection, canvas OCR and brief replies passed',
  )
}
