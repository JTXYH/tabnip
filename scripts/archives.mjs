import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'

// Local builds and public releases have the same two downloads.
export function archives(out, version, arch) {
  assert.match(version, /^\d+\.\d+\.\d+$/)
  assert.ok(['universal', 'arm64', 'x64'].includes(arch))
  const prefix = join(out, 'Tabnip-' + version)
  const folder = prefix + '-macos-' + arch
  return { folder, mac: folder + '.zip', chrome: prefix + '-chrome.zip' }
}

export function sha(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

export function checksums({ mac, chrome }) {
  return [mac, chrome].map((path) => sha(path) + '  ' + basename(path) + '\n').join('')
}

// Chrome loads manifest.json directly from the selected directory. A wrapper
// directory, duplicate entry or differently cased name changes the extracted tree.
export function checkExtensionEntries(entries, files) {
  assert.ok(entries.includes('manifest.json'), 'Missing root manifest.json')
  assert.equal(
    entries.length,
    new Set(entries.map((name) => name.normalize('NFC').toLowerCase())).size,
    'Duplicate extension entry',
  )
  for (const name of entries)
    assert.doesNotMatch(name, /(?:^|\/)\.|(?:^|\/)\/|\/$|[\\:\u0000-\u001f]|\.(?:pem|key|p12|pfx|crx)$/i)
  assert.deepEqual([...entries].sort(), [...files].sort(), 'Unexpected Chrome ZIP contents')
}
