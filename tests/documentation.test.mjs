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
      'AI_INSTALL.md': '[Guide](skills/tabnip/SKILL.md#finish)',
      'skills/tabnip/SKILL.md': '## Finish',
    }),
    { files: 2, links: 1 },
  )
})

const read = (file) => readFileSync(file, 'utf8')
const guideNames = (text) => [...new Set(text.match(/\bAI_INSTALL(?:\.[\w-]+)?\.md\b/g))]
const prompts = (text) => [...text.matchAll(/^```text\n([\s\S]*?)^```$/gm)].map((match) => match[1])

test('each setup prompt and its links use only the matching bundled guide', () => {
  const install = read('INSTALL.md').split(/^## /m)
  for (const [language, readme, guide] of [
    ['English', 'README.md', 'AI_INSTALL.md'],
    ['简体中文', 'README.zh-CN.md', 'AI_INSTALL.zh-CN.md'],
  ]) {
    assert.ok(bundledDocs.includes(guide))
    const home = read(readme)
    const section = install.find((part) => part.startsWith(language + '\n'))
    assert.ok(section, language)
    for (const page of [home, section]) {
      assert.deepEqual(guideNames(page), [guide])
      assert.ok(page.includes('](' + guide + ')'))
      assert.deepEqual(guideNames(prompts(page)[0]), [guide])
    }
    const daily = prompts(home).find((prompt) => prompt.includes('skills/tabnip/SKILL.md'))
    assert.ok(daily)
    assert.deepEqual(guideNames(daily), [])
    assert.match(daily, /tabnip_card_show/)
  }
})

test('setup saves the same daily instructions and card service across projects in both languages', () => {
  const install = prompts(read('INSTALL.md'))
  for (const [home, name, scope, outside] of [
    ['README.md', 'AI_INSTALL.md', /user-level/i, /outside (?:any|the) (?:project|repository)/i],
    ['README.zh-CN.md', 'AI_INSTALL.zh-CN.md', /用户级/, /项目外/],
  ]) {
    const guide = read(name)
    const [setup, ...rest] = prompts(read(home))
    const daily = rest.find((p) => p.includes('skills/tabnip/SKILL.md'))
    for (const prompt of [setup, install.find((p) => p.includes(name))]) {
      assert.match(prompt, scope)
      assert.match(prompt, /tabnip_card\b/)
      assert.match(prompt, outside)
    }
    assert.ok(prompts(guide).includes(daily), name + ' must include the published daily instructions')
    const settings = guide.slice(0, guide.indexOf('./tabnip start '))
    for (const key of [
      'CODEX_HOME',
      'config.toml',
      '[mcp_servers.tabnip_card]',
      'AGENTS.override.md',
      'AGENTS.md',
      'codex mcp get tabnip_card',
      'Contents/Resources/card/mcp.mjs',
    ])
      assert.ok(settings.includes(key), name + ': ' + key)
    assert.match(settings, outside)
  }
})

test('each README embeds a distinct GitHub video with local MP4 and GIF links before setup', () => {
  const videos = new Set()
  for (const [file, locale] of [
    ['README.md', 'en'],
    ['README.zh-CN.md', 'zh'],
  ]) {
    const intro = read(file).split(/^## /m)[0]
    const path = 'docs/media/tabnip-' + locale
    const preview = intro.indexOf('src="' + path + '.webp"')
    assert.ok(preview >= 0 && preview < intro.indexOf('<details>'), file)
    assert.ok(readFileSync(path + '.webp').includes('ANIM'), file)
    // GitHub renders an attachment as a player when its URL occupies a paragraph.
    const players = intro
      .split('\n\n')
      .filter((p) => /^https:\/\/github\.com\/user-attachments\/assets\/[\da-f-]{36}$/.test(p))
    assert.equal(players.length, 1, file)
    videos.add(players[0])
    assert.ok(intro.includes('href="' + path + '.mp4?raw=true"'))
    assert.ok(intro.includes('href="' + path + '.gif"'))
  }
  assert.equal(videos.size, 2)
})

test('daily instructions group cards by chat and keep a fallback for ungrouped starts', () => {
  for (const [file, image, grouped, fallback] of [
    ['README.md', 'card-group-dark.png', /once per group/i, /without a group/i],
    ['README.zh-CN.md', 'card-group.png', /同一 group/, /没有 group/],
  ]) {
    const home = read(file)
    const daily = prompts(home).find((p) => p.includes('tabnip_card_show'))
    assert.match(daily, grouped)
    assert.match(daily, fallback)
    assert.ok(daily.includes('progressCard.arguments') && daily.includes('progressCard.index'))
    assert.ok(home.includes('src="docs/images/' + image + '"'))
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

test('each setup guide is self-contained for a read-only check and keeps the card before the wait', () => {
  for (const name of ['AI_INSTALL.md', 'AI_INSTALL.zh-CN.md']) {
    const guide = read(name)
    assert.deepEqual(guideNames(guide), [])
    assert.doesNotMatch(guide, /^## (English|简体中文)$/m)
    assert.equal(guide.match(/\.\/tabnip start /g)?.length, 1)
    const steps = [
      './tabnip start ',
      'progressCard.arguments',
      './tabnip wait TASK',
      './tabnip snapshot TASK text',
      './tabnip finish TASK',
    ]
    let last = -1
    for (const step of steps) {
      const at = guide.indexOf(step, last + 1)
      assert.ok(at > last, name + ': ' + step)
      last = at
    }
  }
  assert.throws(
    () => check({ 'AI_INSTALL.zh-CN.md': '[帮助](README.zh-CN.md)', 'README.zh-CN.md': '' }),
    /bundle/,
  )
})
