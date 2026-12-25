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
  await sites.edit('example.net', true)
  assert.deepEqual(local.blocked, ['example.net', 'restricted.test'])
  assert.deepEqual(calls.at(-1).addRules[0].condition.tabIds, [23])
  await sites.edit('restricted.test', false)
  assert.equal(sites.denies('restricted.test'), false)
  await sites.bind()
  assert.deepEqual(calls.at(-1), { removeRuleIds: [1], addRules: [] })
  await sites.edit('example.net', false)
  assert.deepEqual(local.blocked, [])
})

test('policy storage failure never opens up a blocked domain', async (t) => {
  const { sites } = fixture(t)
  await sites.restore(['private.test'])
  chrome.storage.local.set = async () => {
    throw Error('write failed')
  }
  await assert.rejects(sites.edit('private.test', false))
  assert.equal(sites.denies('private.test'), true)
  await assert.rejects(sites.edit('*', true))
  await assert.rejects(sites.restore(['invalid host']))
  await assert.rejects(sites.bind(-1))
  assert.equal(sites.denies('private.test'), true)
})

test('tab binding is removed even if a rule update is already queued', async (t) => {
  const { sites, calls } = fixture(t)
  await sites.restore(['private.test'])
  await sites.bind(7)
  await Promise.all([sites.bind(9), sites.bind()])
  assert.equal(calls.at(-1).addRules.length, 0)
  assert.ok(!calls.some((x) => x.addRules.some((r) => r.condition.tabIds.includes(9))))
})
