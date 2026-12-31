// Exercise actual CLI output with a synthetic DOM in a separate temporary
// profile. No installed extension, personal browser session or network.
import assert from 'node:assert/strict'
import { session } from '../../tests/receipt-fixture.mjs'

const cleanup = []
const samples = process.argv.includes('--samples')
const rows = []
function record(name, full, focused) {
  const bytes = (responses) =>
    responses.reduce((size, item) => size + Buffer.byteLength(JSON.stringify(item)), 0)
  const before = bytes(full),
    after = bytes(focused)
  rows.push({
    name,
    reads: [full.length, focused.length],
    bytes: [before, after],
    savedPercent: +((1 - after / before) * 100).toFixed(1),
    ...(samples ? { full, focused } : {}),
  })
}
try {
  const s = await session({ after: (fn) => cleanup.push(fn) })
  const doc = await s.start('https://example.test/catalog')
  const paragraphs = Array.from(
    { length: 720 },
    (_, i) => '<span>商品信息 ' + (i + 1) + ' 缺货待补 </span>',
  ).join('')
  const controls = Array.from({ length: 55 }, (_, i) => '<button>商品 ' + (i + 1) + '</button>').join('')
  doc.body.innerHTML =
    '<p>已处理订单</p>' +
    controls +
    '<button>目标导出</button><input hidden type="file" aria-label="附件">' +
    paragraphs
  const first = await s.cmd('read')
  const second = await s.cmd('read', String(first.page.next))
  assert.equal(first.page.next, 40)
  for (const [term, role] of [
    ['目标导出', 'button'],
    ['file', 'file'],
  ]) {
    const result = await s.cmd('refs', term)
    assert.equal(result.controls.length, 1)
    assert.equal(result.controls[0].role, role)
    assert.ok(result.controls[0].ref)
    assert.ok(second.page.controls.some((c) => c.label === result.controls[0].label && c.role === role))
    record(role, [first, second], [result])
  }
  // Compare equal control lists. Each observation issues fresh opaque refs.
  const ordinary = await s.cmd('refs')
  const brief = await s.brief('refs')
  assert.equal(brief.next, ordinary.next)
  assert.equal(brief.more, ordinary.more)
  assert.equal(ordinary.controls.length, 40)
  assert.deepEqual(
    brief.controls.map(([role, label, ref]) => {
      assert.ok(ref)
      return [role, label]
    }),
    ordinary.controls.map(({ role, label }) => [role, label]),
  )
  record('briefRefs', [ordinary], [brief])
  const text = await s.cmd('find', '已处理订单')
  assert.equal(text.text, '已处理订单')
  assert.ok(first.page.text.includes(text.text))
  record('text', [first], [text])
  const snapshot = await s.cmd('snapshot', 'controls', '目标导出')
  assert.deepEqual(snapshot.controls, [['button', '目标导出']])
  record('label', [first, second], [snapshot])
  await s.cmd('finish')
  console.log(JSON.stringify(rows))
} finally {
  for (const done of cleanup.reverse()) await done()
}
