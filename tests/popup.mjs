import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

// Control only this unpacked extension's popup in the disposable test profile.
export async function popup(ctx, worker, out) {
  const session = await ctx.browser().newBrowserCDPSession()
  let seq = 0
  let popupSession
  const pending = new Map()
  session.on('Target.receivedMessageFromTarget', ({ message }) => {
    const event = JSON.parse(message)
    pending.get(event.id)?.(event)
  })
  async function attach() {
    if (popupSession)
      await session.send('Target.detachFromTarget', { sessionId: popupSession }).catch(() => {})
    const target = (await session.send('Target.getTargets')).targetInfos.find(
      (t) => t.url === worker.url().replace('worker.js', 'popup.html'),
    )
    if (!target) throw new Error('no popup')
    popupSession = (
      await session.send('Target.attachToTarget', { targetId: target.targetId, flatten: false })
    ).sessionId
  }
  async function send(method, params = {}) {
    const id = ++seq
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error('UI timeout: ' + method))
      }, 3000)
      pending.set(id, (event) => {
        clearTimeout(timer)
        pending.delete(id)
        if (event.error) reject(new Error(event.error.message))
        else resolve(event.result)
      })
      session
        .send('Target.sendMessageToTarget', {
          sessionId: popupSession,
          message: JSON.stringify({ id, method, params }),
        })
        .catch(reject)
    })
  }
  async function read(expression) {
    const response = await send('Runtime.evaluate', { expression, returnByValue: true })
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.text)
    return response.result.value
  }
  async function shot(filename) {
    const clip = await read(
      '({width:document.body.offsetWidth,height:document.body.offsetHeight,x:0,y:0,scale:1})',
    )
    assert.ok(clip.width <= 400 && clip.height <= 580)
    if (await read('document.body.matches(".list-view, [data-phase=idle]")')) {
      assert.equal(clip.width, 364)
      assert.equal(await read('getComputedStyle(document.body).borderRadius'), '0px', filename)
      assert.ok(
        await read(`(() => {
          const rows = document.querySelectorAll("#overview > .tile")
          return !document.getElementById("setupAutomatic") &&
            !document.querySelector("#panel:not([hidden])") &&
            document.querySelector("header").offsetWidth === document.body.offsetWidth &&
            [...rows].every(el => getComputedStyle(el).borderRadius === "0px" && el.querySelector(".favicon"))
        })()`),
        filename + ': the popup must use a single full-width surface with site icons',
      )
      assert.ok(
        await read(
          '[document.body, document.querySelector("#overview")].every(el => el.scrollWidth <= el.clientWidth)',
        ),
        filename + ': popup must not scroll horizontally',
      )
      assert.ok(
        await read(`[...document.querySelectorAll(".controls button, #actions button")]
          .filter(b => b.getClientRects().length)
          .every(b => b.offsetHeight >= 24 && b.scrollWidth <= b.clientWidth && b.scrollHeight <= b.clientHeight)`),
        filename + ': each action needs readable text and a usable target',
      )
    }
    if (await read('document.body.classList.contains("list-view")')) {
      assert.equal(await read('document.querySelector("header").offsetHeight'), 52, filename)
      assert.ok(
        await read(`(() => {
          const header = document.querySelector("header").getBoundingClientRect()
          const items = ["#manage", "#taskCount", "#prefs"].map(s => document.querySelector(s))
          const boxes = items.map(el => el.getBoundingClientRect())
          return boxes.every((box, i) =>
            box.width > 0 && box.height > 0 &&
            box.top >= header.top && box.bottom <= header.bottom &&
            box.left >= (i ? boxes[i - 1].right : header.left) && box.right <= header.right &&
            Math.abs(box.top + box.height / 2 - (header.top + header.height / 2)) <= 2 &&
            items[i].scrollWidth <= items[i].clientWidth && items[i].scrollHeight <= items[i].clientHeight
          )
        })()`),
        filename + ': wordmark, task count and settings must fit on one line without overlap',
      )
      assert.ok(
        await read(`(() => {
          const total = document.querySelectorAll("#overview > .tile").length
          const title = document.querySelector("#counts #taskCount")
          return total > 0 && title.getClientRects().length > 0 &&
            Number.parseInt(title.textContent, 10) === total
        })()`),
        filename + ': the summary must count every visible task, including a single task',
      )
    }
    const { data } = await send('Page.captureScreenshot', { format: 'png', clip })
    await writeFile(
      join(
        out,
        (process.env.TABNIP_DARK ? 'dark-' : '') +
          (await read('document.documentElement.lang')) +
          '-' +
          filename +
          '.png',
      ),
      Buffer.from(data, 'base64'),
    )
  }
  async function buttons() {
    return read(
      `Array.from(document.querySelectorAll("button")).filter(el=>el.getClientRects().length).map(el=>{const r=el.getBoundingClientRect();return {id:el.id||el.dataset.op,label:el.innerText,x:r.x+r.width/2,y:r.y+r.height/2}})`,
    )
  }
  async function click(id, task) {
    const target = task ? `.tile[data-task="${task}"] [data-op="${id}"]` : `#${id}, [data-op="${id}"]`
    const found = await read(`(() => {
      const matches = [...document.querySelectorAll(${JSON.stringify(target)})].filter(el => el.getClientRects().length)
      if (matches.length !== 1 || matches[0].disabled) return
      const el = matches[0]
      el.scrollIntoView({ block: 'nearest', behavior: 'instant' })
      const r = el.getBoundingClientRect()
      return {x:r.x+r.width/2,y:r.y+r.height/2}
    })()`)
    if (!found) throw new Error('Expected one enabled button for ' + target)
    const { x, y } = found
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
    await send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x,
      y,
      button: 'left',
      clickCount: 1,
    }).catch(() => {})
  }

  async function until(expression) {
    const end = performance.now() + 30000
    while (performance.now() < end) {
      const value = await read(expression)
      if (value) return value
      await delay(15)
    }
    throw Error('Popup did not become ready')
  }
  async function open(windowId, fresh = false) {
    const contexts = () => worker.evaluate(() => chrome.runtime.getContexts({ contextTypes: ['POPUP'] }))
    // Headless Chrome can keep a toolbar popup alive across a tab switch.
    // Reopen it to exercise the initial selection for a different active group.
    if (fresh && (await contexts()).length) {
      let closed
      try {
        await attach()
        await read('setTimeout(() => window.close(), 0)')
      } catch (error) {
        // Preview can close its own popup between getContexts and attach.
        // Accept the race only if Chrome confirms that it really vanished.
        closed = error
      }
      for (let i = 0; i < 50 && (await contexts()).length; i++) await delay(20)
      if ((await contexts()).length) throw closed ?? new Error('Previous popup is still open')
    }
    if (!(await contexts()).length)
      await worker.evaluate(
        (id) => chrome.action.openPopup(id == null ? {} : { windowId: id }),
        windowId,
      )
    for (let attempt = 0; ; attempt++) {
      try {
        await attach()
        break
      } catch (e) {
        if (attempt >= 50 || e.message !== 'no popup') throw e
        await delay(20)
      }
    }
  }
  return { attach, open, click, shot, read, until, buttons }
}
