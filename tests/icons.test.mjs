import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'
import test from 'node:test'
import { JSDOM } from 'jsdom'

const built = (path) => readFileSync(new URL('../dist/extension/' + path, import.meta.url))

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'tabnip-icons-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test(
  'Dock and menu bar preferences persist independently and clean up only their own keys',
  {
    skip: process.platform !== 'darwin',
  },
  (t) => {
    const dir = scratch(t)
    const binary = join(dir, 'preferences')
    execFileSync('/usr/bin/xcrun', [
      'swiftc',
      '-parse-as-library',
      '-warnings-as-errors',
      '-module-cache-path',
      join(dir, 'cache'),
      'macos/IconPreferences.swift',
      'tests/icon-preferences.swift',
      '-o',
      binary,
    ])
    execFileSync(binary, { env: { ...process.env, HOME: dir } })
  },
)

test('status cat has a symmetric silhouette and transparent eyes at both densities', (t) => {
  const dir = scratch(t)
  execFileSync(process.execPath, ['scripts/icons.mjs', '--menu', dir])
  for (const scale of [1, 2]) {
    const png = readFileSync(join(dir, 'MenuCatTemplate' + (scale === 1 ? '' : '@2x') + '.png'))
    const n = 18 * scale
    assert.equal(png.readUInt32BE(16), n)
    assert.equal(png.readUInt32BE(20), n)
    const start = png.indexOf('IDAT') + 4
    const data = inflateSync(png.subarray(start, start + png.readUInt32BE(start - 8)))
    const alpha = (x, y) => data[y * (4 * n + 1) + 4 * x + 4]
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) assert.equal(alpha(x, y), alpha(n - 1 - x, y))
    assert.equal(alpha(0, 0), 0)
    assert.equal(alpha(7 * scale, 9 * scale), 0)
    assert.equal(alpha(9 * scale, 9 * scale), 255)
    assert.equal(alpha(4 * scale, 9 * scale), 255)
  }
})

test('the toolbar and all extension pages use the packaged logo at both densities', () => {
  const { icons, action } = JSON.parse(built('manifest.json'))
  for (const size of [16, 32, 48, 128]) {
    const png = built(icons[size])
    assert.equal(png.readUInt32BE(16), size)
    assert.equal(png.readUInt32BE(20), size)
    assert.equal(png[25], 6, 'PNG must preserve the transparent background')
  }
  for (const size of [16, 32]) assert.equal(action.default_icon[size], icons[size])

  for (const [page, size] of Object.entries({ popup: 32, options: 48, idle: 48 })) {
    const { window } = new JSDOM(built(page + '.html'))
    const { document } = window
    const logo = document.querySelector('header img, body > img')
    assert.equal(document.querySelector('link[rel="icon"]').getAttribute('href'), icons[32], page)
    assert.equal(logo.getAttribute('src'), icons[size], page)
    assert.equal(logo.getAttribute('srcset'), icons[128] + ' 2x', page)
    window.close()
  }
})

test('one menu bar click shows the single manager window and Quit is reachable inside both views', () => {
  const swift = readFileSync('macos/Tabnip.swift', 'utf8')
  const changelog = readFileSync('CHANGELOG.md', 'utf8')
  const install = readFileSync('INSTALL.md', 'utf8')
  assert.doesNotMatch(changelog, /cat menu for opening or quitting/i)
  assert.match(install, /Click the cat in the menu bar once to open or restore/i)
  assert.match(install, /右下角点「退出 Tabnip」/)
  const status = swift.slice(
    swift.indexOf('private func applyMenuBar'),
    swift.indexOf('@objc private func showManager'),
  )
  assert.doesNotMatch(status, /NSMenu\(|\.menu\s*=/)
  assert.match(status, /button\??\.target\s*=\s*self/)
  assert.match(status, /button\??\.action\s*=\s*#selector\(showManager\)/)
  assert.match(swift, /Window\("Tabnip", id: "main"\)/)
  assert.match(swift, /openWindow\?\(id: "main"\)/)
  assert.match(swift, /deminiaturize\(/)
  const body = swift.slice(swift.indexOf('var body: some View'), swift.indexOf('.onAppear'))
  assert.match(body, /Button\(text\("退出 Tabnip", "Quit Tabnip"\)\)/)
  assert.match(body, /NSApp\.terminate\(nil\)/)
})
