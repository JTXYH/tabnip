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
    assert.ok(clip.width <= 420 && clip.height <= 580)
    const { data } = await send('Page.captureScreenshot', { format: 'png', clip })
    await writeFile(
      join(
        out,
        (process.env.DMT_DARK ? 'dark-' : '') +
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
      `Array.from(document.querySelectorAll("button")).filter(el=>el.getClientRects().length).map(el=>{const r=el.getBoundingClientRect();return {id:el.id,label:el.innerText,x:r.x+r.width/2,y:r.y+r.height/2}})`,
    )
  }
  async function click(id) {
    const controls = await buttons()
    const found = controls.find((el) => el.id === id)
    if (!found) throw new Error('Cannot find ' + id + ' in ' + controls.map((el) => el.label))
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
  async function open(windowId) {
    const current = await worker.evaluate(() => chrome.runtime.getContexts({ contextTypes: ['POPUP'] }))
    if (!current.length)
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
