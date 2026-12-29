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
    true,
  )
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
