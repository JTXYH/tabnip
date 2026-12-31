import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

// Only synthetic fixtures in the disposable Chrome profile have this host.
const frame = 'html > div[inert][aria-hidden="true"]'
export async function expectGlow(page, on) {
  await page.locator(frame).waitFor({ state: on ? 'attached' : 'detached', timeout: 3500 })
  assert.equal(await page.locator(frame).count(), Number(on))
}

export async function watchChecks({ worker, e, pages, groups, ids, daily, out }) {
  const win = groups[0].win
  const regular = await worker.evaluate(async () => (await chrome.windows.getLastFocused()).id)
  assert.notEqual(regular, win)
  const switchTo = (i) =>
    worker.evaluate((tab) => chrome.tabs.update(tab, { active: true }), groups[i].tab)
  const setWindow = (state) =>
    worker.evaluate(
      ({ win, state }) =>
        chrome.windows.update(win, state === 'normal' ? { state, focused: true } : { state }),
      { win, state },
    )
  const before = await e.cli(['status'])
  assert.equal(before.pauseOnTabSwitch, false)
  const first = await e.cli(['read', ids[0]])
  const search = first.page.controls.find((c) => c.role === 'searchbox')
  const page = pages[0]
  const layout = () =>
    page.evaluate(() => {
      const box = document.querySelector('#search').getBoundingClientRect()
      return [
        box.x,
        box.y,
        box.width,
        box.height,
        document.head.innerHTML,
        document.scrollingElement.scrollHeight,
      ]
    })
  const original = await layout()
  await Promise.all(pages.map((p) => expectGlow(p, false)))
  await switchTo(0)
  await setWindow('normal')
  await expectGlow(page, true)
  await expectGlow(daily, false)
  assert.deepEqual(await layout(), original)
  assert.equal(
    await page.evaluate(() => {
      const el = document.querySelector('#search')
      const { x, y, width, height } = el.getBoundingClientRect()
      return document.elementFromPoint(x + width / 2, y + height / 2) === el
    }),
    false,
  )
  const physicalClick = async (target) => {
    const { x, y, width, height } = await target.boundingBox()
    await page.mouse.click(x + width / 2, y + height / 2)
  }
  const lockedClick = async () => {
    const before = await page.evaluate(() => window.attempts)
    await physicalClick(page.locator('#find'))
    assert.equal(await page.evaluate(() => window.attempts), before)
  }
  await lockedClick()
  const oldText = await page.locator('#search').inputValue()
  await page.locator('#search').focus()
  await page.keyboard.type('not allowed')
  assert.equal(await page.locator('#search').inputValue(), oldText)
  await page.evaluate(() => {
    const frame = document.createElement('iframe')
    frame.id = 'guarded'
    frame.srcdoc = '<button onclick="parent.attempts++">Do it</button>'
    document.body.prepend(frame)
  })
  const nested = page.frameLocator('#guarded').getByRole('button')
  await nested.waitFor()
  await physicalClick(nested)
  await page.evaluate(() => {
    document.getElementById('guarded').remove()
    const dialog = document.createElement('dialog')
    dialog.innerHTML = '<button onclick="window.attempts++">Proceed</button><iframe></iframe>'
    dialog.querySelector('iframe').srcdoc = '<button onclick="parent.attempts++">Do it</button>'
    document.body.append(dialog)
    dialog.showModal()
  })
  const clicks = await page.evaluate(() => window.attempts)
  const dialogFrame = page.frameLocator('dialog iframe').getByRole('button')
  await dialogFrame.waitFor()
  await physicalClick(dialogFrame)
  await physicalClick(page.locator('dialog button'))
  await page.keyboard.press('Enter')
  assert.equal(await page.evaluate(() => window.attempts), clicks)
  await page.evaluate(() => {
    const d = document.querySelector('dialog')
    d.close()
    d.remove()
    document.activeElement.blur()
  })
  assert.equal(clicks, 1)
  // Native popovers are in the browser top layer, even above z-index max.
  await page.evaluate(() => {
    const popup = document.createElement('div')
    popup.popover = 'manual'
    popup.id = 'popover'
    const child = document.createElement('iframe')
    child.srcdoc = '<button onclick="parent.attempts++">Do it</button>'
    popup.append(child)
    document.body.append(popup)
    popup.showPopover()
  })
  const popChild = page.frameLocator('#popover iframe').getByRole('button')
  await popChild.waitFor()
  await physicalClick(popChild)
  assert.equal(await page.evaluate(() => window.attempts), clicks)
  await page.evaluate(() => {
    const popup = document.querySelector('#popover:popover-open')
    popup.hidePopover()
    popup.remove()
  })
  const light = await page.locator(frame).evaluate((el) => {
    const css = getComputedStyle(el)
    return [css.position, css.pointerEvents, el.inert, el.shadowRoot === null, el.textContent]
  })
  assert.deepEqual(light, ['fixed', 'none', true, true, ''])
  const file = join(out, (process.env.TABNIP_DARK ? 'dark-' : '') + 'watch.png')
  const firstShot = await page.screenshot({ path: file })
  await wait(450)
  const later = await page.screenshot()
  assert.ok(!firstShot.equals(later), 'glow should move on a static page')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const reduced = await page.screenshot({ path: file.replace('.png', '-reduced.png') })
  await wait(350)
  assert.ok(reduced.equals(await page.screenshot()), 'reduced motion must stay still')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  if (process.env.TABNIP_GLOW_CAPTURE === '1') {
    const frames = join(out, 'motion')
    await mkdir(frames, { recursive: true })
    const start = performance.now()
    const times = []
    do {
      const path = join(frames, String(times.length).padStart(4, '0') + '.png')
      await page.screenshot({ path })
      times.push(performance.now() - start)
    } while (times.at(-1) < 5400)
    await writeFile(join(frames, 'times.json'), JSON.stringify(times))
  }
  await switchTo(1)
  await expectGlow(pages[1], true)
  await expectGlow(page, false)
  await switchTo(0)
  await expectGlow(page, true)
  const written = await e.cli(['fill', ids[0], search.ref, 'watched'], 'While watching')
  assert.ok(written.ok, JSON.stringify(written))
  assert.equal(await page.locator('#search').inputValue(), 'While watching')
  // Hold the response until the user has switched away. The original
  // verification must finish in the background without repeating the click.
  const pending = e.cli(
    ['batch', ids[0], 'watchwait'],
    JSON.stringify([
      ['click', 'Query'],
      ['expect', 'Found after switch', 8],
    ]),
  )
  for (let n = 0; n < 40 && (await e.cli(['status', ids[0]])).state !== 'verify'; n++) await wait(30)
  assert.equal((await e.cli(['status', ids[0]])).state, 'verify')
  await expectGlow(page, true)
  await lockedClick()
  await switchTo(2)
  await expectGlow(pages[2], true)
  await expectGlow(page, false)
  await page.locator('#result').evaluate((el) => (el.textContent = 'Found after switch'))
  const verified = await pending
  assert.ok(verified.ok, JSON.stringify(verified))
  assert.equal(await page.evaluate(() => window.attempts), 2)
  for (const i of [2, 0, 1, 0, 2, 1, 2]) await switchTo(i)
  await expectGlow(pages[2], true)
  await expectGlow(page, false)
  const next = await e.cli(
    ['batch', ids[2], 'live'],
    JSON.stringify([['fill', 'Search', 'Live search']]),
  )
  assert.ok(next.ok, JSON.stringify(next))
  assert.equal(await pages[2].locator('#search').inputValue(), 'Live search')
  const watched = await e.cli(
    ['batch', ids[2], 'watchedmouse'],
    JSON.stringify([
      ['click', 'Search details', 'cdp'],
      ['expect', 'Manual result', 3],
    ]),
  )
  assert.equal(watched.code, 'ready', JSON.stringify(watched))
  assert.equal(watched.steps[0].inputMode, 'cdp')
  const lock = await pages[2].locator('#lock').boundingBox()
  await pages[2].mouse.click(lock.x + lock.width / 2, lock.y + lock.height / 2)
  assert.equal(await pages[2].evaluate(() => window.attempts), 2)
  const active = pages[2]
  await active.evaluate(() => {
    const block = document.createElement('section')
    block.id = 'hoverFixture'
    block.style.cssText = 'position:fixed;top:6px;left:8px'
    block.innerHTML =
      '<style>#hoverFixture span{display:none}#hoverFixture button:hover+span{display:block}</style><button>Open panel</button><span>Panel details</span>'
    block.querySelector('button').onclick = () => window.attempts++
    document.body.append(block)
  })
  const panel = (await e.cli(['refs', ids[2], 'Open panel'])).controls[0]
  const hover = await e.cli(['hover', ids[2], panel.ref, 'watchedHover'])
  assert.equal(hover.code, 'dispatched', JSON.stringify(hover))
  await wait(200)
  assert.ok(await active.locator('#hoverFixture span').isVisible())
  const b = await active.locator('#hoverFixture button').boundingBox()
  await active.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
  assert.equal(await active.evaluate(() => window.attempts), 2)
  await active.evaluate(() => document.querySelector('#hoverFixture').remove())
  const during = await e.cli(['status'])
  assert.ok(during.prepared && during.windowVisible)
  assert.deepEqual(during.tasks, before.tasks)
  await setWindow('minimized')
  // In headless Chrome a minimized window can keep its document visible
  // with no focus or bounds event. Recheck the actual window state.
  await worker.evaluate((id) => chrome.windows.update(id, { focused: true }), regular)
  await daily.bringToFront()
  const minimized = await e.cli(['status'])
  assert.equal(minimized.windowVisible, false)
  await expectGlow(pages[2], false)
  assert.deepEqual(minimized.tasks, before.tasks)
  console.log(
    'Watching, rapid tab switches, live edits, preserved references, animated edge and reduced motion passed',
  )
  return regular
}
