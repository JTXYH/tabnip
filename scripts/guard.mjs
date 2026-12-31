// Project-specific checks complement OSV and Gitleaks. No network required.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, lstatSync } from 'node:fs'
import { join, relative } from 'node:path'
import { homedir } from 'node:os'
import { createHash } from 'node:crypto'
import { checkDocs } from './docs.mjs'

const read = (p) => readFileSync(p, 'utf8')
const json = (p) => JSON.parse(read(p))
const manifest = json('extension/static/manifest.json')
const pkg = json('package.json')
// Keep one version for all builds before the first public GitHub release.
assert.equal(pkg.version, '0.0.1', 'Unreleased builds must stay at 0.0.1')
const lock = json('package-lock.json')
assert.equal(lock.version, pkg.version)
assert.equal(lock.packages[''].version, pkg.version)
assert.equal(read('Cargo.lock').match(/^name = "tabnip"\nversion = "([^"]+)"/m)?.[1], pkg.version)
for (const file of ['INSTALL.md', 'CHANGELOG.md', 'README.md', 'README.zh-CN.md'])
  assert.ok(read(file).includes(pkg.version), 'Missing product version in ' + file)
assert.equal(manifest.name, 'Tabnip')
assert.equal(manifest.version, pkg.version)
assert.equal(manifest.version, read('Cargo.toml').match(/^version = "([^"]+)"/m)[1])
assert.equal(manifest.manifest_version, 3)
assert.equal(manifest.incognito, 'not_allowed')
assert.deepEqual(manifest.options_ui, { page: 'options.html', open_in_tab: true })
assert.deepEqual(manifest.permissions.sort(), [
  'debugger',
  'declarativeNetRequest',
  'favicon',
  'nativeMessaging',
  'notifications',
  'scripting',
  'storage',
  'tabGroups',
])
assert.equal(manifest.optional_permissions, undefined)
assert.deepEqual(manifest.host_permissions, ['https://*/*', 'http://*/*'])
for (const key of [
  'key',
  'optional_host_permissions',
  'content_scripts',
  'web_accessible_resources',
  'externally_connectable',
  'update_url',
])
  assert.ok(!(key in manifest), key)
const csp = manifest.content_security_policy.extension_pages
for (const rule of [
  "default-src 'none'",
  "script-src 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
])
  assert.ok(
    csp
      .split(';')
      .map((x) => x.trim())
      .includes(rule),
    rule,
  )
assert.equal(
  csp
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.startsWith('connect-src'))
    .join(''),
  "connect-src 'none'",
)
assert.doesNotMatch(csp, /unsafe-|https?:|data:/i)
assert.equal(pkg.license, 'SEE LICENSE IN LICENSE')
assert.match(read('LICENSE'), /LicenseRef-MITNC-1\.1/)
// Keep the exact MITNC 1.1 text, including the section sign in 17 U.S.C.
assert.equal(
  createHash('sha256').update(read('LICENSE')).digest('hex'),
  '21e36983730003ec8420ad5d270380f5f34ab5d6147b6219d5894fd2428e1e5f',
)
assert.ok(!pkg.dependencies)
for (const [name, item] of Object.entries(lock.packages)) {
  if (name === '') continue
  assert.match(item.resolved, /^https:\/\/registry\.npmjs\.org\//)
  assert.match(item.integrity, /^sha512-/)
  assert.ok(item.dev)
}
const excluded = new Set(['node_modules', '.git', 'target', 'coverage', 'dist', '.DS_Store'])
function files(root) {
  return readdirSync(root)
    .filter((n) => !excluded.has(n))
    .flatMap((n) => {
      const path = join(root, n)
      const meta = lstatSync(path)
      assert.ok(!meta.isSymbolicLink(), path)
      return meta.isDirectory() ? files(path) : [path]
    })
}

let examined = 0
const inventory = files('.')
const docs = checkDocs(inventory, read)
console.log('Checked ' + docs.links + ' local links in ' + docs.files + ' documents.')
for (const file of inventory) {
  const path = relative('.', file)
  assert.doesNotMatch(
    path,
    /(?:^|\/)(?:\.env(?:\.|$)|id_(?:rsa|ed25519)|.*\.(?:key|pem|p12|pfx|sock|task|cards|crx|mobileprovision))$/i,
  )
  const content = readFileSync(file)
  if (homedir().length > 2) assert.ok(!content.includes(homedir()), 'Home directory in ' + path)
  assert.ok(!content.includes('-----BEGIN ' + 'PRIVATE KEY-----'), 'Private key in ' + path)
  if (path === 'tests/native.mjs') {
    for (const flag of ['--use-mock-keychain', '--password-store=basic'])
      assert.ok(content.includes(flag), 'Missing isolated Chrome argument ' + flag)
  } else if (path.endsWith('.mjs') && /^(tests|perf|scripts)\//.test(path)) {
    assert.doesNotMatch(
      content.toString(),
      /\bchromium\.(?:launch(?:PersistentContext|Server)?|executablePath)\s*\(|(?:Chrome for Testing|Chromium)\.app\/Contents\/MacOS\//,
      'Use the isolated browser helper in tests/native.mjs: ' + path,
    )
  }
  if (path.startsWith('scripts/tabnip-card/')) {
    // Progress and a pending handoff use stdio. Keep network listeners,
    // screen access and remote page controls out of the shipped card.
    assert.doesNotMatch(
      content.toString(),
      /node:(?:https?|net|tls|dgram)|\bfetch\s*\(|\bWebSocket\b|\bXMLHttpRequest\b|captureVisibleTab|getDisplayMedia|getUserMedia|tabnip_card_input|<canvas\b|<input\b|<textarea\b/i,
    )
  }
  if (path.startsWith('extension/')) {
    const text = content.toString()
    // Web access is declared at installation. The extension only checks
    // Chrome's current decision and must never prompt or change it at runtime.
    assert.doesNotMatch(text, /\b(?:chrome|browser)\.permissions\s*\.\s*(?:request|remove)\b/)
    assert.doesNotMatch(
      text,
      /(?:chrome|browser)\.(?:cookies|history|downloads|desktopCapture|webRequest|management)\b/,
    )
    if (path === 'extension/src/pointer.ts') {
      // No arbitrary method, evaluator, screenshot or network surface.
      assert.equal(text.match(/\.sendCommand\b/g)?.length, 1)
      assert.match(text, /chrome\.debugger\.sendCommand\(\s*target,\s*'Input\.dispatchMouseEvent',/)
      assert.doesNotMatch(text, /\.getTargets\b|\.onEvent\b/)
    } else assert.doesNotMatch(text, /(?:chrome|browser)\.debugger\b|\.sendCommand\b/)
    // Chat progress travels over the authenticated native connection only.
    assert.doesNotMatch(text, /\bfetch\s*\(|\bcaptureVisibleTab\b|\.getDisplayMedia\s*\(/)
    assert.doesNotMatch(
      text,
      /\.getUserMedia\s*\(|(?:chrome|browser)\.(?:tabCapture|offscreen)\b|\bMediaRecorder\b/,
    )
    // A terminal can request one repaint of its own WebGL text layer.
    // No continuous capture, tab recorder or other stream source.
    if (path === 'extension/src/page.ts') {
      assert.equal(text.match(/\.captureStream\b/g)?.length, 1)
      assert.match(text, /canvas\.captureStream\(0\)/)
    } else assert.doesNotMatch(text, /\.captureStream\b/)
    assert.doesNotMatch(
      text,
      /\beval\s*\(|new\s+Function\s*\(|\.innerHTML\s*=|\.outerHTML\s*=|\.insertAdjacentHTML\s*\(|new WebSocket|XMLHttpRequest|\bsetInterval\s*\(/,
    )
    assert.doesNotMatch(
      text,
      /document\.title\s*=|document\.head\.|\.favIconUrl\s*=|window\.open\s*\(|\.tabs\.move\(/,
    )
    if (path.endsWith('.svg')) assert.doesNotMatch(text, /<script|href=|onload|foreignObject|<!DOCTYPE/i)
    if (path.endsWith('.ts') && !path.endsWith('browser.ts'))
      assert.doesNotMatch(text, /chrome\.windows\.(?:create|update)\s*\(/)
    if (path.endsWith('.ts') && !path.endsWith('/sites.ts'))
      assert.doesNotMatch(text, /\bdeclarativeNetRequest\b/)
    assert.doesNotMatch(text, /\b(?:updateDynamicRules|updateEnabledRulesets)\b/)
  }
  examined++
}
const native = files('src').map(read).join('\n')
assert.doesNotMatch(
  native,
  /remote-debugging|TcpListener|TcpStream|osascript|CGEvent|AXUIElement|\.spawn\(\)/,
)
for (const occurrence of native.matchAll(/Command::new\(([^)]+)\)/g))
  assert.equal(occurrence[1], '"/usr/bin/defaults"')
const browser = read('extension/src/browser.ts')
assert.equal(browser.match(/chrome\.windows\.create\(/g)?.length, 1)
assert.equal(browser.match(/focused:\s*true/g)?.length, 1)
const reveal = browser.slice(
  browser.indexOf('async function reveal('),
  browser.indexOf('export const browser:'),
)
assert.match(reveal, /chrome\.windows\.update\(page\.win,[\s\S]*?focused:\s*true/)
assert.ok(browser.indexOf('chrome.windows.create(') < browser.indexOf('export const browser:'))
assert.doesNotMatch(read('extension/src/driver.ts'), /prepareSlot|openPopup|chrome\.windows/)
console.log('Passed manifest, source, lockfile and privacy checks (' + examined + ' files).')
