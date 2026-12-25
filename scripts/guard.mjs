// Project-specific checks complement OSV and Gitleaks. No network required.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, lstatSync } from 'node:fs'
import { join, relative } from 'node:path'
import { homedir } from 'node:os'
import { createHash } from 'node:crypto'

const read = (p) => readFileSync(p, 'utf8')
const json = (p) => JSON.parse(read(p))
const manifest = json('extension/static/manifest.json')
const pkg = json('package.json')
// Keep one version for all builds before the first public GitHub release.
assert.equal(pkg.version, '0.0.1', 'Unreleased builds must stay at 0.0.1')
const lock = json('package-lock.json')
assert.equal(lock.version, pkg.version)
assert.equal(lock.packages[''].version, pkg.version)
assert.equal(read('Cargo.lock').match(/^name = "drivemytab"\nversion = "([^"]+)"/m)?.[1], pkg.version)
for (const file of ['INSTALL.md', 'CHANGELOG.md', 'README.md', 'README.zh-CN.md'])
  assert.ok(read(file).includes(pkg.version), 'Missing product version in ' + file)
assert.equal(manifest.name, 'DriveMyTab')
assert.equal(manifest.version, pkg.version)
assert.equal(manifest.version, read('Cargo.toml').match(/^version = "([^"]+)"/m)[1])
assert.equal(manifest.manifest_version, 3)
assert.equal(manifest.incognito, 'not_allowed')
assert.deepEqual(manifest.options_ui, { page: 'options.html', open_in_tab: true })
assert.deepEqual(manifest.permissions.sort(), [
  'declarativeNetRequest',
  'nativeMessaging',
  'notifications',
  'scripting',
  'storage',
])
assert.equal(manifest.optional_permissions, undefined)
assert.deepEqual(manifest.optional_host_permissions, ['https://*/*'])
for (const key of [
  'key',
  'host_permissions',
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
assert.doesNotMatch(csp, /unsafe-|https?:|data:/i)
assert.equal(pkg.license, 'SEE LICENSE IN LICENSE')
assert.match(read('LICENSE'), /LicenseRef-MITNC-1\.1/)
// Keep the exact MITNC 1.1 text, including the section sign in 17 U.S.C.
assert.equal(
  createHash('sha256').update(read('LICENSE')).digest('hex'),
  '145ab136f6fedbbcc7ca865afa8dd4e6d067a7be094cd28321dc73a0f38e19c9',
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
for (const file of files('.')) {
  const path = relative('.', file)
  assert.doesNotMatch(
    path,
    /(?:^|\/)(?:\.env(?:\.|$)|id_(?:rsa|ed25519)|.*\.(?:key|pem|p12|pfx|sock|task|crx|mobileprovision))$/i,
  )
  const content = readFileSync(file)
  if (homedir().length > 2) assert.ok(!content.includes(homedir()), 'Home directory in ' + path)
  assert.ok(!content.includes('-----BEGIN ' + 'PRIVATE KEY-----'), 'Private key in ' + path)
  if (path.startsWith('extension/')) {
    const text = content.toString()
    assert.doesNotMatch(
      text,
      /(?:chrome|browser)\.(?:debugger|cookies|history|downloads|tabCapture|desktopCapture|webRequest|management)\b/,
    )
    assert.doesNotMatch(
      text,
      /\beval\s*\(|new\s+Function\s*\(|\.innerHTML\s*=|\.outerHTML\s*=|\.insertAdjacentHTML\s*\(|\bfetch\s*\(|new WebSocket|XMLHttpRequest|\bsetInterval\s*\(/,
    )
    assert.doesNotMatch(
      text,
      /document\.title\s*=|document\.head\.|\.favIconUrl\s*=|window\.open\s*\(|\.captureVisibleTab\(|\.tabs\.move\(/,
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
assert.ok(browser.indexOf('chrome.windows.create(') < browser.indexOf('export const browser:'))
assert.doesNotMatch(read('extension/src/driver.ts'), /prepareSlot|openPopup|chrome\.windows/)
console.log('Passed manifest, source, lockfile and privacy checks (' + examined + ' files).')
