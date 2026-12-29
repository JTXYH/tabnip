import assert from 'node:assert/strict'
import { posix } from 'node:path'

// Check the Markdown and HTML link forms used in this repository, offline.
// Match path spelling from the checkout even on case-insensitive macOS volumes.
function* links(source) {
  for (const match of source.matchAll(/\]\(\s*<?([^>\s)]+)>?(?:\s+"[^"]*")?\s*\)/g)) yield match[1]
  for (const match of source.matchAll(/^ {0,3}\[[^\]\n]+\]:\s*<?([^>\s]+)/gm)) yield match[1]
  for (const [tag] of source.matchAll(/<(?:img|source|a)\b[^>]*>/gi)) {
    for (const [, name, , value] of tag.matchAll(/\s(href|src|srcset)\s*=\s*(["'])(.*?)\2/gi)) {
      if (name.toLowerCase() === 'srcset')
        for (const item of value.split(',')) yield item.trim().split(/\s+/)[0]
      else yield value
    }
  }
}

function anchors(source) {
  const ids = new Set()
  for (const [, title] of source.matchAll(/^#{1,6}\s+(.+)$/gm)) {
    const slug = title
      .trim()
      .toLowerCase()
      .replace(/<[^>]+>/g, '')
      .replace(/[^\p{L}\p{M}\p{N} _-]/gu, '')
      .replaceAll(' ', '-')
    let id = slug
    for (let i = 1; ids.has(id); i++) id = slug + '-' + i
    ids.add(id)
  }
  return ids
}

// These files ship at the archive root and in Tabnip.app/Contents/Resources.
export const bundledDocs = Object.freeze([
  'AI_INSTALL.md',
  'AI_INSTALL.zh-CN.md',
  'INSTALL.md',
  'PRIVACY.md',
  'LICENSE',
])
const bundled = (name) => bundledDocs.includes(name) || name.startsWith('skills/tabnip/')

export function checkDocs(files, read) {
  const documents = new Map()
  const paths = new Set()
  for (const name of files) {
    if (posix.basename(name) === 'AGENTS.md') continue
    paths.add(name)
    for (let p = posix.dirname(name); p !== '.'; p = posix.dirname(p)) paths.add(p)
    if (!name.endsWith('.md')) continue
    const source = read(name)
      .replace(/^```[^\n]*\n[\s\S]*?^```[ \t]*$/gm, '')
      .replace(/`([^`\n]+)`/g, '$1')
    documents.set(name, { source, ids: anchors(source) })
  }

  let count = 0
  for (const [file, { source }] of documents) {
    for (const url of links(source)) {
      if (/^(?:https?:|mailto:|\/\/)/i.test(url)) continue
      const [ref, fragment] = url.split('#')
      const path = decodeURIComponent(ref.split('?')[0])
      const target = path ? posix.join(posix.dirname(file), path).replace(/\/$/, '') : file
      const label = file + ' → ' + url
      assert.ok(paths.has(target), 'Missing or mis-cased local path: ' + label)
      if (bundled(file)) assert.ok(bundled(target), 'Link missing from app bundle: ' + label)
      if (fragment && documents.has(target))
        assert.ok(
          documents.get(target).ids.has(decodeURIComponent(fragment)),
          'Unknown heading: ' + label,
        )
      count++
    }
  }
  return { files: documents.size, links: count }
}
