import test from 'node:test'
import assert from 'node:assert/strict'
import { archives, checksums, checkExtensionEntries } from '../scripts/archives.mjs'
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cardFiles, cardLocations, checkCardEntries, copyCard, signing } from '../scripts/macos.mjs'

test('only the reviewed card runtime is included at both Mac ZIP locations', (t) => {
  const out = mkdtempSync(join(tmpdir(), 'tabnip-card-dist-'))
  t.after(() => rmSync(out, { recursive: true, force: true }))
  const input = join(out, 'input')
  mkdirSync(input)
  const expected = ['bridge.js', 'direct.html', 'mcp.mjs', 'progress.mjs']
  assert.deepEqual(cardFiles, expected)
  assert.deepEqual(cardLocations, ['card', 'Tabnip.app/Contents/Resources/card'])
  for (const file of [...expected, '.env', 'fixture.txt']) writeFileSync(join(input, file), file)
  const standalone = join(out, 'standalone')
  const embedded = join(out, 'embedded')
  copyCard(input, standalone)
  copyCard(standalone, embedded)
  for (const dir of [standalone, embedded]) {
    assert.deepEqual(readdirSync(dir).sort(), expected)
    for (const name of expected) assert.equal(readFileSync(join(dir, name), 'utf8'), name)
  }
  rmSync(join(input, 'bridge.js'))
  assert.throws(() => copyCard(input, join(out, 'missing')))
  symlinkSync(join(input, '.env'), join(input, 'bridge.js'))
  assert.throws(() => copyCard(input, join(out, 'linked')), /Invalid card file/)
})

test('Mac ZIP card entries reject missing, nested, duplicate and mis-cased files', () => {
  const root = 'Tabnip-1.2.3-macos-universal'
  const files = cardLocations.flatMap((dir) => cardFiles.map((name) => root + '/' + dir + '/' + name))
  checkCardEntries(files, root)
  checkCardEntries([root + '/card/', root + '/Tabnip.app/Contents/Resources/card/', ...files], root)
  for (const dir of cardLocations) {
    const prefix = root + '/' + dir + '/'
    const keep = files.filter((f) => f !== prefix + 'progress.mjs')
    assert.throws(() => checkCardEntries(keep, root))
    assert.throws(() => checkCardEntries([...keep, prefix + 'PROGRESS.MJS'], root))
    for (const extra of ['bridge.js', 'temp/note.txt', 'private/', '.env'])
      assert.throws(() => checkCardEntries([...files, prefix + extra], root))
  }
})

test('local and public packages list just the macOS and Chrome ZIPs in SHA256SUMS', (t) => {
  const out = mkdtempSync(join(tmpdir(), 'tabnip-archives-'))
  t.after(() => rmSync(out, { recursive: true, force: true }))
  for (const arch of ['arm64', 'x64', 'universal']) {
    const files = archives(out, '1.2.3', arch)
    assert.equal(files.chrome, join(out, 'Tabnip-1.2.3-chrome.zip'))
    assert.equal(files.mac, join(out, 'Tabnip-1.2.3-macos-' + arch + '.zip'))
    writeFileSync(files.mac, 'abc')
    writeFileSync(files.chrome, '')
    const list = checksums(files)
    assert.equal(
      list,
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  Tabnip-1.2.3-macos-' +
        arch +
        '.zip\n' +
        'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855  Tabnip-1.2.3-chrome.zip\n',
    )
    writeFileSync(files.chrome, 'new')
    assert.notEqual(checksums(files), list)
  }
})

test('the Chrome ZIP must extract to exactly one ready-to-load extension', () => {
  const files = ['icons/128.png', 'manifest.json', 'worker.js']
  checkExtensionEntries([...files].reverse(), files)
  assert.throws(() =>
    checkExtensionEntries(
      files.map((p) => 'extension/' + p),
      files,
    ),
  )
  assert.throws(() => checkExtensionEntries(files.slice(1), files))
  assert.throws(() => checkExtensionEntries([...files, 'extra.js'], files))
  for (const name of [
    'manifest.json',
    'MANIFEST.json',
    '.env',
    'dir/../file',
    '/file',
    'icons//file',
    'key.pem',
    'signed.crx',
  ]) {
    const list = [...files, name]
    assert.throws(() => checkExtensionEntries(list, list))
  }
})

test('public signing cannot silently fall back to local signing', () => {
  const calls = []
  const run = (...args) => calls.push(args)
  assert.throws(() => signing(true, {}, run), /Developer ID/)
  assert.throws(
    () =>
      signing(true, { TABNIP_SIGNING_IDENTITY: 'Developer ID Application: Example (ABCDEFGHIJ)' }, run),
    /NOTARY/,
  )
  assert.equal(calls.length, 0)
  signing(false, {}, run)('test.app', 'com.tabnip.app')
  assert.ok(calls[0][1].includes('--timestamp=none'))
  assert.ok(calls[1][1].includes('--verify'))
})
