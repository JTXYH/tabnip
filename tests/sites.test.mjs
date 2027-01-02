import test from 'node:test'
import assert from 'node:assert/strict'
import { hostname, Sites } from '../dist/extension/sites.js'

function fixture(t) {
  const calls = []
  const local = {}
  globalThis.chrome = {
    storage: { local: { set: async (data) => Object.assign(local, structuredClone(data)) } },
    declarativeNetRequest: {
      ResourceType: { MAIN_FRAME: 'main_frame', SUB_FRAME: 'sub_frame', REQUEST: 'xmlhttprequest' },
      updateSessionRules: async (opts) => calls.push(structuredClone(opts)),
    },
  }
  t.after(() => {
    delete globalThis.chrome
  })
  return { sites: new Sites(), calls, local }
}

test('only canonical domain names are stored, never a pasted path or query', () => {
  for (const [raw, expected] of [
    [' *.EXample.com. ', 'example.com'],
    ['https://EXAMPLE.com:8443/path?code=private#hash', 'example.com'],
    ['http://m.example.test/somewhere', 'm.example.test'],
    ['https://例子.测试/path', 'xn--fsqu00a.xn--0zwm56d'],
    ['127.1:3000', '127.0.0.1'],
    ['[::1]:443', '[::1]'],
    ['localhost:8080', 'localhost'],
  ])
    assert.equal(hostname(raw), expected, raw)
  for (const raw of [
    '',
    '   ',
    'https:///site.test',
    'https://u:p@private.test',
    'https://',
    'http://*.',
    '*.',
    '/path',
    '@host',
    'ftp://x.test',
    'chrome://extensions',
    'example..com',
    'abc-.test',
    '-x.test',
    '*.a*.test',
    'data:text/html,bad',
    'javascript:alert(1)',
    'xx\\evil.test',
    '%65xample.com',
    'a'.repeat(64) + '.test',
    'https://bad site/',
    '\u0000',
    {},
    null,
    123,
  ])
    assert.equal(hostname(raw), undefined, String(raw))
})

test('blocked domains include all subdomains, excluding similar names and personal tabs', async (t) => {
  const { sites, calls, local } = fixture(t)
  await sites.restore(['restricted.test', 'restricted.test'])
  assert.equal(sites.denies('restricted.test'), true)
  assert.equal(sites.denies('A.B.RESTRICTED.test.'), true)
  assert.equal(sites.denies('unrestricted.test'), false)
  assert.equal(sites.denies('restricted.test.example'), false)
  assert.equal(calls.length, 1)
  await sites.bind(23)
  const [rule] = calls.at(-1).addRules
  assert.deepEqual(rule.condition.tabIds, [23])
  assert.deepEqual(rule.condition.requestDomains, ['restricted.test'])
  assert.ok(rule.condition.resourceTypes.includes('main_frame'))
  assert.equal(rule.action.type, 'block')
  await sites.replace(['restricted.test', 'example.net'])
  assert.deepEqual(local.blocked, ['example.net', 'restricted.test'])
  assert.deepEqual(calls.at(-1).addRules[0].condition.tabIds, [23])
  await sites.replace(['example.net'])
  assert.equal(sites.denies('restricted.test'), false)
  await sites.unbind(23)
  assert.deepEqual(calls.at(-1), { removeRuleIds: [1], addRules: [] })
  await sites.replace([])
  assert.deepEqual(local.blocked, [])
})

test('policy storage failure never opens up a blocked domain', async (t) => {
  const { sites } = fixture(t)
  await sites.restore(['private.test'])
  chrome.storage.local.set = async () => {
    throw Error('write failed')
  }
  await assert.rejects(sites.replace([]), /write failed/)
  assert.equal(sites.denies('private.test'), true)
  await assert.rejects(sites.replace(['*']), /invalidSite/)
  await assert.rejects(sites.restore(['invalid host']))
  await assert.rejects(sites.bind(-1))
  assert.equal(sites.denies('private.test'), true)
})

test('tab binding is removed even if a rule update is already queued', async (t) => {
  const { sites, calls } = fixture(t)
  await sites.restore(['private.test'])
  await sites.bind(7)
  await Promise.all([sites.bind(9), sites.unbind(9)])
  assert.deepEqual(calls.at(-1).addRules[0].condition.tabIds, [7])
  assert.ok(!calls.some((x) => x.addRules.some((r) => r.condition.tabIds.includes(9))))
})

test('recovery and policy edits preserve all live task tabs, even with an empty blocklist', async (t) => {
  const { sites, calls } = fixture(t)
  await sites.restore(['private.test'], [7, 12, 12])
  assert.deepEqual(calls.at(-1).addRules[0].condition.tabIds, [7, 12])
  await sites.replace([])
  assert.deepEqual(calls.at(-1), { removeRuleIds: [1], addRules: [] })
  await Promise.all([sites.unbind(7), sites.bind(19), sites.bind(19)])
  // The dashboard submits full drafts. Concurrent requests must apply in queue order
  // without losing the bindings for the tabs that survived the policy change.
  await Promise.all([sites.replace(['one.test']), sites.replace(['one.test', 'two.test'])])
  assert.deepEqual(
    calls
      .slice(-2)
      .map((call) => [call.addRules[0].condition.tabIds, call.addRules[0].condition.requestDomains]),
    [
      [[12, 19], ['one.test']],
      [
        [12, 19],
        ['one.test', 'two.test'],
      ],
    ],
  )
  const [rule] = calls.at(-1).addRules
  assert.deepEqual(rule.condition.tabIds, [12, 19])
  assert.deepEqual(rule.condition.requestDomains, ['one.test', 'two.test'])
  await assert.rejects(sites.restore(['other.test'], [1, -1]))
  await assert.rejects(sites.unbind(undefined))
  assert.deepEqual(sites.list, ['one.test', 'two.test'])
  await sites.unbind(12)
  assert.deepEqual(calls.at(-1).addRules[0].condition.tabIds, [19])
  await sites.unbind(19)
  assert.deepEqual(calls.at(-1), { removeRuleIds: [1], addRules: [] })
})

test('a failed rule update cannot attach a rejected tab to later tasks', async (t) => {
  const { sites, calls } = fixture(t)
  await sites.restore(['private.test'], [7])
  const update = chrome.declarativeNetRequest.updateSessionRules
  chrome.declarativeNetRequest.updateSessionRules = async (opts) => {
    if (opts.addRules[0]?.condition.tabIds.includes(8)) throw Error('rule failed')
    await update(opts)
  }
  await Promise.all([assert.rejects(sites.bind(8)), sites.bind(9)])
  assert.deepEqual(calls.at(-1).addRules[0].condition.tabIds, [7, 9])
  await sites.replace(['private.test', 'next.test'])
  assert.deepEqual(calls.at(-1).addRules[0].condition.tabIds, [7, 9])
})

test('a large settings draft applies once and rejects non-canonical input without changing policy', async (t) => {
  const { sites, local, calls } = fixture(t)
  await sites.restore(['old.example'], [2, 4])
  const domains = Array.from({ length: 2000 }, (_, n) => 'site-' + n + '.test')
  await sites.replace([...domains, ...domains])
  assert.equal(local.blocked.length, 2000)
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[1].addRules[0].condition.tabIds, [2, 4])
  assert.equal(sites.denies('nested.site-1999.test.'), true)
  assert.equal(sites.denies('othersite-1999.test'), false)
  await assert.rejects(sites.replace(['https://bad.test/?key=private']))
  assert.equal(calls.length, 2)
  assert.equal(sites.denies('site-1999.test'), true)
  await sites.replace([])
  assert.equal(sites.denies('site-1999.test'), false)
  assert.deepEqual(calls.at(-1), { removeRuleIds: [1], addRules: [] })
})
