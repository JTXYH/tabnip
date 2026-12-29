import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { Driver } from '../dist/extension/driver.js'
import { defaults } from '../dist/extension/limits.js'
import { paired } from './native.mjs'

// Use the actual Rust CLI, framed host and compiled worker. The page adapter
// collects the bytes handed to Chrome. The DOM side is covered in upload.test.
async function setup(t, interact = true) {
  const e = await paired(t)
  const chunks = [],
    records = []
  const page = {
    async begin() {
      return { tab: 18, win: 25, anchor: 2, group: 4 }
    },
    async execute(target, input, guard, documentId) {
      guard()
      assert.equal(target.tab, 18)
      assert.equal(input.origin, 'https://studio.test')
      if (input.mode === 'read') {
        return {
          ok: true,
          documentId: 'studio',
          page: {
            aspect: 1,
            text: 'Studio',
            view: input.view,
            truncated: false,
            controls: [
              { role: 'file', label: 'Upload', ref: 'file1' },
              { role: 'button', label: 'Publish', ref: 'b1' },
            ],
          },
        }
      }
      assert.equal(input.mode, 'upload')
      assert.equal(input.ref, 'file1')
      assert.equal(documentId, 'studio')
      chunks.push(input.upload)
      return { ok: true, documentId }
    },
  }
  const driver = new Driver(
    page,
    {
      access: () => 'auto',
      limits: () => ({ ...defaults, maxActions: 1 }),
      changed() {},
      notify() {
        assert.fail('Unexpected handoff')
      },
      async save(state) {
        assert.doesNotMatch(JSON.stringify(state ?? {}), /mp4|chunk|binary|file1|fixture/)
      },
      record(_, action) {
        records.push(action)
      },
    },
    '0.0.1',
  )
  t.after(() => driver.interrupt('expired'))
  async function dispatch() {
    const req = await e.receive()
    assert.equal(req.auth, undefined)
    assert.ok(!JSON.stringify(req).includes(e.dir))
    const result = await driver.dispatch(req)
    e.reply(req, result)
    return { req, result }
  }
  const begin = e.cli([
    'start',
    'https://studio.test/upload?tab=publish',
    'Publish',
    ...(interact ? ['--interact'] : []),
  ])
  await dispatch()
  const { task, state } = await begin
  assert.equal(state, 'running')
  const read = e.cli(['read', task])
  await dispatch()
  const ref = (await read).page.controls[0].ref
  return { e, driver, task, ref, chunks, records, dispatch }
}

test('CLI streams multiple selected files across native frames as one write without sending paths', async (t) => {
  const { e, driver, task, ref, chunks, records, dispatch } = await setup(t)
  const video = join(e.dir, '视频 sample.mp4'),
    empty = join(e.dir, 'attachment.any')
  const bytes = Buffer.alloc(600000)
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251
  await writeFile(video, bytes)
  await writeFile(empty, '')
  const uploading = e.cli(['upload', task, ref, 'media', video, empty])
  for (;;) {
    const { req, result } = await dispatch()
    assert.equal(req.op, 'upload')
    assert.equal(result.ok, true)
    assert.equal(req.args.chunk.sequence, chunks.length - 1)
    if (req.args.chunk.last) break
    assert.ok(!records.includes('upload'))
  }
  assert.equal((await uploading).state, 'running')
  assert.ok(chunks.length > 2)
  assert.deepEqual(
    chunks.flatMap((c) => (c.file ? [c.file.name] : [])),
    ['视频 sample.mp4', 'attachment.any'],
  )
  assert.equal(chunks.at(-1).file.size, 0)
  assert.deepEqual(Buffer.concat(chunks.map((c) => Buffer.from(c.data, 'base64'))), bytes)
  assert.deepEqual(records, ['open', 'read', 'upload'])
  assert.deepEqual(driver.task.actions, ['media'])
  const again = e.cli(['upload', task, ref, 'media', empty])
  await dispatch()
  assert.equal((await again).code, 'duplicate')
  const read = e.cli(['read', task])
  await dispatch()
  await read
  const extra = e.cli(['upload', task, ref, 'other', empty])
  await dispatch()
  assert.equal((await extra).code, 'limit')
})

test('CLI stops at a rejected first frame and never sends local paths to the extension', async (t) => {
  const { e, task, ref, chunks, dispatch } = await setup(t, false)
  const path = join(e.dir, 'binary')
  await writeFile(path, Buffer.alloc(512000))
  const upload = e.cli(['upload', task, ref, 'media', path])
  await dispatch()
  assert.equal((await upload).code, 'scope')
  assert.deepEqual(chunks, [])
  assert.equal((await e.cli(['upload', task, ref, 'missing', path + '.missing'])).code, 'file')
  assert.equal((await e.cli(['upload', task, ref, 'dir', e.dir])).code, 'file')
  assert.equal((await e.cli(['upload', task, ref, 'no-path'])).code, 'usage')
})

test('a fresh read invalidates the pending upload without committing the file', async (t) => {
  const { e, driver, task, ref, chunks, dispatch } = await setup(t)
  const video = join(e.dir, 'partial.mp4')
  await writeFile(video, Buffer.alloc(512000))
  const upload = e.cli(['upload', task, ref, 'partial', video])
  const part = await e.receive()
  assert.equal(part.args.chunk.last, false)
  const accepted = await driver.dispatch(part)
  assert.equal(accepted.ok, true)
  const read = e.cli(['read', task])
  await dispatch()
  await read
  e.reply(part, accepted)
  await dispatch()
  assert.equal((await upload).code, 'stale')
  assert.equal(chunks.length, 1)
})
