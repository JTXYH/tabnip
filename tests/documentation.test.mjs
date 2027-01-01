import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { bundledDocs, checkDocs } from '../scripts/docs.mjs'

function check(documents) {
  return checkDocs(Object.keys(documents), (name) => documents[name])
}

test('documentation links cover both languages, named images, HTML and local anchors', () => {
  const fixture = {
    'README.md': [
      '[中文](docs/start.md#加载登记和配对)',
      '[Sample](#first-read)',
      '## First read',
      '![Tabnip][icon]',
      '[icon]: docs/cat.png',
      '<a href="docs/start.md"><img src="docs/cat.png"></a>',
      '<source srcset="docs/cat.png 1x, docs/cat2.png 2x">',
      '```md',
      '[An example only](missing)',
      '```',
    ].join('\n'),
    'docs/start.md': '## 加载、登记和配对\n[English](../README.md#first-read)',
    'docs/cat.png': '',
    'docs/cat2.png': '',
  }
  assert.deepEqual(check(fixture), { files: 2, links: 8 })
  delete fixture['docs/cat2.png']
  assert.throws(() => check(fixture), /cat2\.png/)
})

test('documentation checks catch wrong case, stale headings and links missing from the installed guide', () => {
  assert.throws(() => check({ 'README.md': '![task](cat.png)', 'Cat.png': '' }), /mis-cased/)
  assert.throws(() => check({ 'README.md': '[Old link](#old)\n## New' }), /Unknown heading/)
  assert.throws(() => check({ 'INSTALL.md': '[Help](README.md)', 'README.md': '' }), /bundle/)
  assert.deepEqual(
    check({
      'INSTALL.md': '[Guide](skills/tabnip/SKILL.md#finish)',
      'skills/tabnip/SKILL.md': '## Finish',
    }),
    { files: 2, links: 1 },
  )
})

const read = (file) => readFileSync(file, 'utf8')

test('both home pages lead to the matching installation and privacy sections', () => {
  const guide = read('INSTALL.md')
  assert.deepEqual(bundledDocs, ['INSTALL.md', 'PRIVACY.md', 'LICENSE'])
  for (const [file, language, heading] of [
    ['README.md', 'english', 'English'],
    ['README.zh-CN.md', '简体中文', '简体中文'],
  ]) {
    const home = read(file)
    assert.ok(home.includes('](INSTALL.md#' + language + ')'))
    assert.ok(home.includes('](PRIVACY.md#' + language + ')'))
    const setup = guide.split(/^## /m).find((part) => part.startsWith(heading + '\n'))
    assert.ok(setup, language)
    for (const term of [
      'SHA256SUMS',
      'chrome://extensions',
      'tabnip doctor',
      'tabnip_card',
      'Contents/Resources/card/mcp.mjs',
      'skills/tabnip/SKILL.md',
    ])
      assert.ok(setup.includes(term), language + ': ' + term)
  }
})

test('home and setup pages omit chat prompts and site-specific operating instructions', () => {
  for (const file of ['README.md', 'README.zh-CN.md', 'INSTALL.md', 'CHANGELOG.md']) {
    const page = read(file)
    assert.doesNotMatch(page, /```text|AGENTS\.md|tabnip_card_show|progressCard\.|AI_INSTALL/i, file)
    assert.doesNotMatch(page, /\b(?:ai|assistants?|agents?|codex)\b|助手|提示词|智能体/i, file)
    assert.doesNotMatch(
      page,
      /YouTube Studio|Pinterest|Twitter|--resume|--close-unconfirmed|--match IMAGE/i,
      file,
    )
  }
})

test('bundled help contains local setup and command details without prompt templates', () => {
  for (const file of [
    'INSTALL.md',
    'PRIVACY.md',
    'skills/tabnip/SKILL.md',
    'skills/tabnip/troubleshooting.md',
  ]) {
    const page = read(file)
    assert.doesNotMatch(page, /AI_INSTALL|AGENTS\.md|提示词|paste (?:this|the) prompt/i, file)
    if (file === 'PRIVACY.md') assert.doesNotMatch(page, /(?:attachments|expect|finish) TASK\b/)
    else assert.doesNotMatch(page, /YouTube Studio|Pinterest|Twitter/i, file)
  }
  const reference = read('skills/tabnip/SKILL.md')
  for (const item of [
    'tabnip doctor',
    '--interact',
    'tabnip handoff',
    'tabnip wait',
    'tabnip finish',
    'tabnip stop',
  ])
    assert.ok(reference.includes(item), item)
})

test('localized previews, downloads and task screenshots appear on both home pages', () => {
  for (const [file, locale, theme, handoff] of [
    ['README.md', 'en', '-dark', 'return-dark'],
    ['README.zh-CN.md', 'zh', '', 'handoff'],
  ]) {
    const home = read(file)
    const intro = home.split(/^## /m)[0]
    const path = 'docs/media/tabnip-' + locale
    assert.ok(intro.includes('src="' + path + '.webp"'), file)
    assert.ok(readFileSync(path + '.webp').includes('ANIM'), file)
    assert.ok(intro.includes('href="' + path + '.mp4?raw=true"'))
    assert.ok(intro.includes('href="' + path + '.gif"'))
    assert.equal(readFileSync(path + '.mp4').toString('ascii', 4, 8), 'ftyp')
    assert.equal(readFileSync(path + '.gif').toString('ascii', 0, 3), 'GIF')
    for (const name of [
      'card-progress',
      'card-group',
      'card-handoff',
      'strip',
      'preview',
      'settings',
      'mac-connection',
      'mac-settings',
    ])
      assert.ok(home.includes('src="docs/images/' + name + theme + '.png"'), name)
    assert.ok(home.includes('src="docs/images/' + handoff + '.png"'))
  }
})

test('the grouped CLI example keeps routing hints outside the arguments sent to the tool', () => {
  const examples = read('docs/cli.md').matchAll(/^```json\n([\s\S]*?)^```$/gm)
  const sample = Array.from(examples, (match) => match[1]).find((s) => s.includes('tabnip_card_show'))
  const card = JSON.parse(sample)
  assert.equal(card.name, 'tabnip_card_show')
  assert.deepEqual(Object.keys(card.arguments).sort(), ['group', 'profile', 'task'])
  assert.match(card.arguments.group, /^[a-f0-9]{32}$/)
  assert.equal(card.index, 2)
  assert.equal(card.reuse, true)
  for (const file of ['skills/tabnip/SKILL.md', 'docs/tabnip-card.md']) {
    const guide = read(file)
    for (const term of ['progressCard.arguments', 'progressCard.index', 'progressCard.reuse'])
      assert.ok(guide.includes(term), file + ': ' + term)
  }
})
