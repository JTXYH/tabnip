// Validate our locally built artifacts against the current source build.
// Published checksums must additionally come from a trusted release channel.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bundledDocs } from './docs.mjs'
import { archives, sha, checksums, checkExtensionEntries } from './archives.mjs'
import { buildCard, cardLocations, checkCardEntries } from './macos.mjs'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 })
const json = (p) => JSON.parse(readFileSync(p))
const out = resolve('dist')
const version = json('package.json').version
const release = process.argv.includes('--release')
const checks = readFileSync(join(out, 'SHA256SUMS'), 'utf8')
const arch =
  release || process.argv.includes('--universal') || checks.includes('-macos-universal.zip')
    ? 'universal'
    : process.arch
const downloads = archives(out, version, arch)
const { folder: source, mac: archive, chrome: zip } = downloads
const dir = basename(source)
assert.equal(checks, checksums(downloads))
function tree(root, sub = '') {
  const result = {}
  for (const name of readdirSync(join(root, sub)).sort()) {
    const relative = join(sub, name)
    const p = join(root, relative)
    const meta = lstatSync(p)
    assert.ok(!meta.isSymbolicLink(), 'Unexpected link: ' + relative)
    assert.doesNotMatch(
      name,
      /^\.|^AGENTS\.md$|\.(?:key|pem|crx|p12|pfx|task|cards|sock|mobileprovision)$/i,
    )
    if (meta.isDirectory()) Object.assign(result, tree(root, relative))
    else {
      assert.ok(meta.isFile())
      result[relative] = sha(p)
    }
  }
  return result
}
function contents(path) {
  const entries = run('/usr/bin/unzip', ['-Z1', path]).trimEnd().split('\n')
  assert.equal(entries.length, new Set(entries).size)
  for (const p of entries) assert.doesNotMatch(p, /(?:^|\/)\.\.?(?:\/|$)|^\/|\\|[\u0000-\u001f]/)
  return entries
}

const tmp = mkdtempSync(join(tmpdir(), 'tabnip-verify-'))
try {
  const info = json(join(source, 'BUILD.json'))
  assert.equal(info.version, version)
  assert.equal(info.arch, arch)
  assert.ok(['release', 'local'].includes(info.distribution))
  if (release) assert.equal(info.distribution, 'release')
  assert.deepEqual(info.chrome, { format: 'ZIP', sha256: sha(zip) })
  const extension = tree(join(out, 'extension'))
  checkExtensionEntries(contents(zip), Object.keys(extension))
  assert.equal(json(join(out, 'extension', 'manifest.json')).version, version)
  const unpacked = join(tmp, 'extension')
  run('/usr/bin/unzip', ['-q', zip, '-d', unpacked])
  assert.deepEqual(tree(unpacked), extension)
  const entries = contents(archive)
  checkCardEntries(entries, dir)
  assert.ok(entries.every((name) => name.startsWith(dir + '/') || name.startsWith('__MACOSX/')))
  const root = join(tmp, dir)
  run('/usr/bin/ditto', ['-x', '-k', archive, tmp])
  assert.deepEqual(tree(root), tree(source))
  const app = join(root, 'Tabnip.app')
  const contentsDir = join(app, 'Contents')
  const helper = join(contentsDir, 'Helpers', 'tabnip')
  const cli = join(root, 'tabnip')
  const program = join(contentsDir, 'MacOS', 'Tabnip')
  for (const folder of [join(root, 'extension'), join(contentsDir, 'Resources', 'extension')])
    assert.deepEqual(tree(folder), extension)
  const reference = join(tmp, 'expected-card')
  await buildCard(reference)
  const card = tree(reference)
  for (const location of cardLocations) assert.deepEqual(tree(join(root, location)), card)
  const guide = tree('skills/tabnip')
  for (const folder of [root, join(contentsDir, 'Resources')]) {
    assert.deepEqual(tree(join(folder, 'skills/tabnip')), guide)
    for (const file of bundledDocs)
      assert.equal(sha(join(folder, file)), sha(file), 'Stale bundled document: ' + join(folder, file))
  }
  assert.equal(sha(helper), sha(cli))
  assert.equal(sha(cli), sha(join(out, 'tabnip')))
  assert.equal(run(helper, ['--version']).trim(), 'Tabnip ' + version)
  const plist = JSON.parse(
    run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', join(contentsDir, 'Info.plist')]),
  )
  assert.equal(plist.CFBundleIdentifier, 'com.tabnip.app')
  assert.equal(plist.CFBundleShortVersionString, version)
  assert.equal(plist.CFBundleVersion, version)
  assert.equal(plist.LSUIElement, true)
  for (const [suffix, pixels] of [
    ['', 18],
    ['@2x', 36],
  ]) {
    const icon = readFileSync(join(contentsDir, 'Resources', 'MenuCatTemplate' + suffix + '.png'))
    assert.equal(icon.readUInt32BE(16), pixels)
    assert.equal(icon.readUInt32BE(20), pixels)
    assert.equal(icon[25], 6)
  }
  assert.ok(lstatSync(join(contentsDir, 'Resources', plist.CFBundleIconFile)).size > 0)
  const expected = arch === 'universal' ? ['arm64', 'x86_64'] : [arch === 'arm64' ? 'arm64' : 'x86_64']
  for (const path of [program, helper, cli]) {
    assert.deepEqual(run('/usr/bin/lipo', ['-archs', path]).trim().split(/\s+/).sort(), expected)
  }
  for (const path of [app, helper, cli])
    run('/usr/bin/codesign', ['--verify', '--deep', '--all-architectures', '--strict', path])
  if (info.distribution === 'release') {
    run('/usr/bin/xcrun', ['stapler', 'validate', app])
    run('/usr/sbin/spctl', ['--assess', '--type', 'execute', app])
  }
  console.log(
    'Verified unpacked ' +
      arch +
      ' app, CLI, checksums and ' +
      Object.keys(extension).length +
      ' matching files in the Chrome ZIP and both bundled extensions. Verified both copies of the MCP card.',
  )
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
