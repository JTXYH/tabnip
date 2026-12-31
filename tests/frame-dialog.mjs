import assert from 'node:assert/strict'

// Only the disposable test profile sees these routes. The body editor inherits
// its origin from the parent, while the modal loads a second document later.
const html = `<!doctype html><meta charset="utf-8">
<style>iframe{display:block;width:480px;height:110px}dialog iframe{height:250px}</style>
<h1>Draft workspace</h1><input aria-label="Page title"><button id="open">Markup</button>
<input type="file" hidden><button></button>
<iframe title="Article body"></iframe>
<iframe sandbox srcdoc="<button>Forbidden sandbox</button>"></iframe>
<iframe src="https://catalog.test/foreign-frame"></iframe>
<div role="dialog" aria-modal="true" hidden><button>Wrong dialog</button></div>
<dialog><section></section></dialog>
<script>
  const editor = document.querySelector('iframe').contentDocument.body
  editor.contentEditable = 'true'
  editor.style.minHeight = '80px'
  editor.textContent = 'Private paragraph'
  const modal = document.querySelector('dialog')
  document.getElementById('open').onclick = () => {
    modal.showModal()
    setTimeout(() => {
      const frame = document.createElement('iframe')
      frame.src = '/markup-editor'
      modal.querySelector('section').replaceChildren(frame)
    }, 50)
  }
  window.insertText = text => {
    editor.innerText = text
    modal.close()
  }
</script>`

const panel = `<!doctype html><meta charset="utf-8">
<h2>Wiki markup</h2><textarea aria-label="Source" rows="4" cols="48"></textarea>
<p>Preview: <output></output></p>
<button id="insert">Insert</button><button id="cancel">Cancel</button>
<input type="password" aria-label="Forbidden password">
<script>
  const field = document.querySelector('textarea')
  field.oninput = () => document.querySelector('output').textContent = field.value.split('\\n')[0]
  document.getElementById('insert').onclick = () => parent.insertText(field.value)
  document.getElementById('cancel').onclick = () => parent.document.querySelector('dialog').close()
</script>`

export async function frameDialogChecks({ ctx, e, click, until, popupOpen }) {
  const url = 'https://mirror.test/article'
  for (const [path, body] of [
    [url, html],
    ['https://mirror.test/markup-editor', panel],
    ['https://catalog.test/foreign-frame', '<button>Forbidden origin</button>'],
  ])
    await ctx.route(path, (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body }))
  await popupOpen()
  const { task, state } = await e.cli(['start', url, 'Check framed editors', '--interact'])
  assert.equal(state, 'approval')
  await until(`!!document.querySelector('.tile[data-task="${task}"] [data-op=approve]:enabled')`)
  await click('approve', task)
  const cli = (op, ...args) => e.cli([op, task, ...args])
  const ref = async (label) => {
    const result = await cli('refs', label)
    assert.equal(result.controls?.length, 1, JSON.stringify(result))
    assert.equal(result.controls[0].label, label)
    return result.controls[0].ref
  }
  const fill = async (label, id, value) => {
    const result = await e.cli(['fill', task, await ref(label), id], value)
    assert.equal(result.outcome, 'committed', JSON.stringify(result))
    assert.equal((await cli('field', await ref(label))).field?.value, value)
  }
  assert.equal((await cli('wait', '10')).state, 'running')
  const initial = await cli('read')
  assert.doesNotMatch(JSON.stringify(initial), /Forbidden|Private paragraph|Wrong dialog/)
  assert.deepEqual(
    initial.page.controls.filter((c) => c.role === 'textbox').map((c) => c.label),
    ['Page title', 'Article body'],
  )
  await fill('Page title', 'title', 'Test article')
  const page = ctx.pages().find((p) => p.url() === url)
  const editor = page.frameLocator('iframe[title="Article body"]').locator('body')
  await editor.evaluate((el) => {
    const protectedChild = el.ownerDocument.createElement('span')
    protectedChild.contentEditable = 'false'
    protectedChild.textContent = 'Protected contents'
    el.append(protectedChild)
  })
  const blocked = await e.cli(['fill', task, await ref('Article body'), 'protected'], 'Do not write')
  assert.equal(blocked.code, 'blocked')
  assert.ok(blocked.issues.includes('frame') && blocked.issues.includes('protected_region'))
  assert.doesNotMatch(JSON.stringify(blocked), /Protected contents|Do not write/)
  assert.match(await editor.innerText(), /Protected contents/)
  await editor.evaluate((el) => el.lastElementChild.remove())
  // Editors may park a resize handle beside an empty paragraph. Type at the
  // caret only. A later fill cannot replace nonempty protected content.
  await editor.evaluate((el) => {
    const doc = el.ownerDocument
    const paragraph = doc.createElement('p')
    paragraph.append(doc.createElement('br'))
    const widget = doc.createElement('div')
    widget.contentEditable = 'false'
    widget.id = 'protected'
    el.replaceChildren(paragraph, widget)
    el.onbeforeinput = () => {
      const range = doc.getSelection().getRangeAt(0)
      widget.dataset.selection = String(range.collapsed && paragraph.contains(range.startContainer))
    }
    el.oninput = () => {
      widget.dataset.alive = 'true'
    }
  })
  assert.equal((await cli('field', await ref('Article body'))).field?.status, 'empty')
  await fill('Article body', 'caret', 'A new paragraph')
  assert.equal(await editor.locator('#protected').getAttribute('data-selection'), 'true')
  assert.equal(await editor.locator('#protected').getAttribute('data-alive'), 'true')
  const retained = await e.cli(['fill', task, await ref('Article body'), 'alreadyfilled'], 'Unsafe')
  assert.equal(retained.code, 'blocked')
  assert.equal((await cli('field', await ref('Article body'))).field?.value, 'A new paragraph')
  await editor.evaluate((el) => {
    el.onbeforeinput = el.oninput = null
    el.textContent = ''
  })
  await fill('Article body', 'body', 'Draft contents')
  const opened = await e.cli(
    ['batch', task, 'open'],
    JSON.stringify([
      ['click', 'Markup'],
      ['expect', { control: 'Source', role: 'textbox' }, 5],
    ]),
  )
  assert.equal(opened.code, 'ready', JSON.stringify(opened))
  const expected = [
    ['textbox', 'Source'],
    ['button', 'Insert'],
    ['button', 'Cancel'],
  ]
  const dialog = (await cli('read')).page
  assert.deepEqual(
    dialog.controls.map((c) => [c.role, c.label]),
    expected,
  )
  assert.match(dialog.text, /Wiki markup/)
  assert.doesNotMatch(dialog.text, /Draft workspace|Forbidden/)
  const snapshot = await cli('snapshot', 'both')
  assert.deepEqual(snapshot.controls, expected)
  assert.match(snapshot.text, /Wiki markup/)
  assert.match((await cli('find', 'Wiki')).text, /Wiki markup/)
  assert.equal((await cli('find', 'workspace')).text, '')
  const boxes = (await cli('refs', 'textbox')).controls
  assert.deepEqual(
    boxes.map((c) => [c.label, c.inDialog]),
    [['Source', true]],
  )

  // Replace the document at the same URL without refreshing refs. Neither
  // the detached document nor its identically named replacement is current.
  await page.locator('dialog iframe').evaluate(
    (frame) =>
      new Promise((resolve) => {
        frame.onload = () => resolve()
        frame.contentWindow.location.reload()
      }),
  )
  assert.equal((await cli('field', boxes[0].ref)).code, 'stale')
  const old = await ref('Source')
  await page.locator('dialog').evaluate((dialog) => dialog.close())
  assert.equal((await cli('field', old)).code, 'stale')
  await page.locator('dialog').evaluate((dialog) => dialog.showModal())
  const value = 'h2. Sample heading\n||Name||Count||\n|Item|2|\n{code:json}\n{"count":2}\n{code}'
  await fill('Source', 'source', value)
  assert.match((await cli('find', 'Sample heading')).text, /Sample heading/)
  const insert = await ref('Insert')
  assert.equal((await cli('click', insert, 'insert')).code, 'dispatched')
  assert.equal(await page.locator('dialog').isVisible(), false)
  assert.equal((await cli('click', insert, 'expired')).code, 'stale')
  assert.match((await cli('read')).page.text, /Draft workspace/)
  assert.equal((await cli('field', await ref('Article body'))).field?.value, value)
  assert.equal((await cli('field', await ref('Page title'))).field?.value, 'Test article')
  const body = await ref('Article body')
  // Exercise the focus and backdrop path in a real renderer. There is no
  // dialog role and the app has mistakenly left its own overlay aria-hidden.
  await page.evaluate(() => {
    const shade = document.createElement('div')
    shade.style.cssText = 'position:fixed;inset:0;z-index:9;background:#0005'
    const root = document.createElement('section')
    root.style.cssText = 'position:fixed;inset:15%;z-index:10;background:white'
    root.setAttribute('aria-hidden', 'true')
    root.innerHTML =
      '<h2>Markup preview</h2><label>Input<textarea rows="5"></textarea></label>' +
      '<p><output></output></p><button>Apply</button><button>Dismiss</button>' +
      '<div aria-hidden="true">Concealed<button>Ignore</button></div><input type="file" hidden>'
    const area = root.querySelector('textarea')
    area.oninput = () => {
      root.querySelector('output').textContent = area.value.split('\\n')[0]
    }
    const close = () => {
      root.remove()
      shade.remove()
    }
    root.querySelector('button').onclick = () => {
      document.querySelector('iframe').contentDocument.body.innerText = area.value
      close()
    }
    root.querySelector('button:last-of-type').onclick = close
    document.body.append(shade, root)
    area.focus()
  })
  assert.equal((await cli('field', body)).code, 'stale')
  const overlay = await cli('read')
  assert.match(overlay.page.text, /Markup preview/)
  assert.doesNotMatch(JSON.stringify(overlay), /Draft workspace|Concealed|Forbidden|Ignore/)
  const current = (await cli('refs')).controls
  assert.deepEqual(
    current.map((c) => [c.label, c.inDialog]),
    [
      ['Input', true],
      ['Apply', true],
      ['Dismiss', true],
    ],
  )
  const preview = value.replace('Sample heading', 'Second heading')
  await fill('Input', 'overlayfill', preview)
  assert.match((await cli('snapshot', 'text')).text, /Second heading/)
  assert.match((await cli('find', 'Second heading')).text, /Second heading/)
  assert.equal((await cli('find', 'workspace')).text, '')
  const apply = await ref('Apply')
  assert.equal((await cli('click', apply, 'apply')).code, 'dispatched')
  assert.equal((await cli('click', apply, 'staleapply')).code, 'stale')
  assert.equal((await cli('field', await ref('Article body'))).field?.value, preview)
  await editor.evaluate((el, value) => {
    el.innerText = value
  }, value)
  const restored = await ref('Article body')
  await page.evaluate(() => {
    const cover = document.createElement('div')
    cover.id = 'cover'
    cover.style.cssText = 'position:fixed;inset:0;background:white;z-index:100'
    document.body.append(cover)
  })
  assert.equal((await cli('field', restored)).code, 'stale')
  assert.equal((await cli('refs', 'Article body')).controls.length, 0)
  await page.evaluate(() => {
    document.querySelector('#cover').remove()
    const child = document.querySelector('iframe').contentDocument
    child.body.removeAttribute('contenteditable')
    child.designMode = 'on'
  })
  assert.doesNotMatch(JSON.stringify(await cli('read')), /Sample heading/)
  assert.equal((await cli('field', await ref('Article body'))).field?.value, value)
  assert.equal((await cli('finish')).kept, false)
  console.log('Framed body, modal scope, reload, preview, insertion and stale refs passed')
}
