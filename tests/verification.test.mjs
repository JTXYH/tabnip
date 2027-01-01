import assert from 'node:assert/strict'
import test from 'node:test'
import {
  Verification,
  publicationDigest,
  pinObjectDigest,
  studioOrigin,
  taskDigest,
} from '../dist/extension/verification.js'

const original = { view: 'v', documentId: 'page' }
const observation = { documentId: 'page', ok: true }
const video = 'AbCdEf12345'
const other = 'OtherVid999'
const publisher = { ...original, receipt: true, editorPath: true }
const post = { ...observation, verified: 'submitted', sameDraft: true }
const rejected = { documentId: 'page', ok: false, code: 'submission_failed' }
const visible = { ...observation, studioPublic: [video] }
const stale = { ...observation, studioRefresh: video }
const failed = { ...observation, studioFailed: [video] }
const upload = { ...original, count: 1 }
const site = 'https://writing.example.test:8443'
const pin = 'https://www.pinterest.com'

test('cross-panel confirmation requires two stable observations and restarts on every broken link', async () => {
  const acknowledgement = { id: 'article-123', kind: 'item', scope: 'owner-1' }
  const task = { id: 'synthetic', origin: site, pendingSubmission: { ...publisher } }
  task.pendingSubmission.publication = await publicationDigest(task, acknowledgement)
  const receipt = { ...observation, acknowledgement }
  const list = { ok: true, documentId: 'other', publicRows: [acknowledgement] }
  const final = { kind: 'submitted', sameDraft: true, publicRow: true }
  for (const [proof, source] of [
    [observation, list],
    [{ ...receipt, documentId: 'new' }, list],
    [{ ...receipt, acknowledgement: { ...acknowledgement, id: 'other' } }, list],
    [{ ...receipt, verified: 'uploaded' }, list],
    [receipt, { ...list, publicRows: [] }],
    [receipt, { ...list, publicRows: [acknowledgement, acknowledgement] }],
    [receipt, { ...list, publicRows: [{ ...acknowledgement, scope: 'another' }] }],
    [receipt, { ...list, publicRows: [{ ...acknowledgement, kind: 'object' }] }],
    [receipt, { ...list, documentId: 'new' }],
    [receipt, { ...list, ok: false }],
  ]) {
    const gate = new Verification(task, 'page', undefined, true, true)
    assert.equal(await gate.observe(receipt, list), undefined)
    assert.equal(await gate.observe(proof, source), undefined)
    assert.equal(await gate.observe(receipt, list), undefined)
    assert.deepEqual(await gate.observe(receipt, list), final)
  }
})

function* combinations(...sets) {
  if (!sets.length) {
    yield []
    return
  }
  const [first, ...rest] = sets
  for (const value of first) for (const suffix of combinations(...rest)) yield [value, ...suffix]
}

async function studio() {
  const task = { id: 'one', origin: studioOrigin, interact: true }
  task.pendingSubmission = { ...original, studio: await taskDigest(task, video) }
  return task
}

const start = (task) =>
  new Verification(task, original.documentId, undefined, true, !!task.pendingSubmission)

test('a replacement picker needs two uninterrupted observations of its own one-file operation', async () => {
  const task = { origin: site, pendingUpload: { ...upload } }
  const proof = { ...observation, verified: 'uploaded', rebound: true }
  for (const gap of [
    undefined,
    { ...proof, documentId: 'new' },
    { ...proof, issues: ['upload_busy'] },
    { ...proof, verified: 'attached' },
    { ...proof, rebound: 'yes' },
    { ...proof, rowScope: 'owner' },
    { ...proof, pinDraft: 'foreign' },
    { ...proof, rebound: undefined },
  ]) {
    const gate = new Verification(task, 'page', undefined, true, false, true)
    assert.equal(await gate.observe(proof), undefined)
    assert.equal(await gate.observe(gap), undefined)
    assert.equal(await gate.observe(proof), undefined)
    assert.deepEqual(await gate.observe(proof), { kind: 'uploaded' })
  }
  for (const [resume, count] of [
    [false, 1],
    [true, 2],
  ]) {
    const gate = new Verification(
      { origin: site, pendingUpload: { ...upload, count } },
      'page',
      undefined,
      resume,
      false,
    )
    assert.equal(await gate.observe(proof), undefined)
    assert.equal(await gate.observe(proof), undefined)
  }
})

test('a bound video list requires the original owner and an unambiguous row after refresh', async () => {
  const task = await studio()
  task.pendingSubmission.publication = await publicationDigest(task, {
    kind: 'video',
    scope: 'owner',
    id: video,
  })
  const row = { ...visible, documentId: 'next', rowScope: 'owner' }
  for (const gap of [
    { ...row, rowScope: 'other' },
    { ...row, rowScope: undefined },
    { ...row, issues: ['public_row_missing'] },
    { ...row, studioPublic: [video, video] },
    { ...row, studioFailed: [video] },
    { ...row, studioPublic: [other] },
  ]) {
    const gate = start(task)
    assert.equal(await gate.observe(row), undefined)
    assert.equal(await gate.observe(gap), undefined)
    assert.equal(await gate.observe(row), undefined)
    assert.deepEqual(await gate.observe(row), { kind: 'submitted', videoId: video })
  }
  const check = start(task)
  const pending = { ...stale, rowScope: 'owner', issues: ['public_row_missing'] }
  assert.equal(await check.observe(pending), undefined)
  assert.deepEqual(await check.observe(pending), { kind: 'refresh', videoId: video })
  task.pendingSubmission.refreshed = true
  assert.equal(await check.observe(pending), undefined)
  assert.equal(await check.observe(pending), undefined)
})

test('every interrupted pair of observations needs a fresh complete pair in the same document', async () => {
  const drafts = { origin: site, pendingSubmission: publisher }
  const youtube = await studio()
  const events = [
    undefined,
    observation,
    { ...visible, studioFailed: [video] },
    { ...post, code: 'submission_failed' },
    { ...visible, studioPublic: [other] },
    { ...observation, verified: 'ready' },
    { ...observation, verified: 'uploaded' },
    { ...observation, ok: false, code: 'loading' },
    'cancel',
    'reconnect',
  ]
  const pairs = [
    [youtube, visible, 'submitted'],
    [youtube, stale, 'refresh'],
    [drafts, post, 'submitted'],
    [drafts, rejected, 'failed'],
  ]
  for (const [[task, proof, outcome], interruption] of combinations(pairs, events)) {
    let check = start(task)
    assert.equal(await check.observe(proof), undefined)
    if (interruption === 'cancel') check.reset()
    else if (interruption === 'reconnect') check = start(structuredClone(task))
    else assert.equal(await check.observe(interruption), undefined)
    assert.equal(await check.observe(proof), undefined)
    assert.equal((await check.observe(proof))?.kind, outcome)
  }
})

test('a wait cannot apply an old decision to a replacement operation even with the same labels', async () => {
  for (const task of [
    await studio(),
    { origin: site, pendingSubmission: publisher },
    { origin: site, pendingUpload: upload },
  ]) {
    const check = start(task)
    const key = task.pendingUpload ? 'pendingUpload' : 'pendingSubmission'
    const proof = task.pendingUpload
      ? { ...observation, verified: 'uploaded' }
      : task.origin === studioOrigin
        ? visible
        : post
    if (task.pendingSubmission) assert.equal(await check.observe(proof), undefined)
    task[key] = structuredClone(task[key])
    assert.equal(await check.observe(proof), undefined)
    assert.equal(await check.observe(proof), undefined)
  }
})

test('all orderings of Studio public, stale, loading, unrelated and conflicting observations are safe', async () => {
  const task = await studio()
  const samples = {
    P: visible,
    Q: { ...visible, documentId: 'next' },
    D: stale,
    C: { ...visible, ...stale },
    X: { ...visible, studioPublic: [other] },
    L: undefined,
    U: observation,
  }
  let positives = 0
  for (const sequence of combinations(...Array(3).fill(Object.keys(samples)))) {
    const check = start(task)
    let prefix = ''
    for (const event of sequence) {
      prefix += event
      const result = await check.observe(samples[event])
      const pair = prefix.slice(-2)
      const expected = pair === 'DD' ? 'refresh' : ['PP', 'QQ'].includes(pair) ? 'submitted' : undefined
      assert.equal(result?.kind, expected, prefix)
      if (result) {
        positives++
        assert.equal(result.videoId, video)
        break
      }
    }
  }
  assert.equal(positives, 39)
  assert.equal(task.pendingSubmission.refreshed, undefined)
})

test('neither a wrong task nor a simultaneous verdict can publish or release the pending video', async () => {
  const task = await studio()
  for (const bad of [
    { ...visible, ...failed },
    { ...failed, ...stale },
    { ...visible, ...stale },
    { ...visible, verified: 'attached' },
    { ...visible, code: 'upload_failed' },
    { ...visible, ok: false },
    { ...visible, urls: ['https://youtu.be/' + video] },
  ]) {
    const check = start(task)
    for (let i = 0; i < 3; i++) assert.equal(await check.observe(bad), undefined)
  }
  for (const changed of [
    { ...task, id: 'two' },
    { ...task, origin: site },
    { ...task, pendingSubmission: true },
    { ...task, pendingUpload: upload },
  ]) {
    const check = start(changed)
    for (const event of [visible, visible, failed, stale, stale])
      assert.equal(await check.observe(event), undefined)
  }
  for (const changed of [
    { ...task, interact: false },
    { ...task, pendingSubmission: { ...task.pendingSubmission, refreshed: true } },
  ]) {
    const check = start(changed)
    for (const event of [stale, stale, stale]) assert.equal(await check.observe(event), undefined)
  }
  assert.equal((await start(task).observe(failed))?.code, 'submission_failed')
})

test('an upload outcome is scoped to one selection, with only a matching saved Pin allowed across pages', async () => {
  const digest = 'a'.repeat(64)
  const verdicts = {
    attached: { ...observation, verified: 'attached' },
    uploaded: { ...observation, verified: 'uploaded' },
    failed: { ...observation, ok: false, code: 'upload_failed' },
  }
  let positives = 0
  const bool = [true, false]
  for (const [origin, count, resume, [outcome, event], changed, binding, withSubmission] of combinations(
    [site, pin],
    [0, 1, 2],
    bool,
    Object.entries(verdicts),
    bool,
    [undefined, digest, 'b'.repeat(64)],
    bool,
  )) {
    const task = {
      origin,
      pendingUpload: { ...original, count, pinDraft: digest },
      ...(withSubmission ? { pendingSubmission: publisher } : {}),
    }
    const check = new Verification(
      task,
      'page',
      resume ? undefined : { uploaded: 'Done' },
      resume,
      false,
    )
    const result = await check.observe({
      ...event,
      documentId: changed ? 'next' : 'page',
      pinDraft: binding,
      ...(changed && origin === pin && outcome === 'uploaded'
        ? { pinObject: { view: original.view, id: 'a'.repeat(32) } }
        : {}),
    })
    if (result) {
      positives++
      assert.equal(result.kind, outcome)
      assert.ok(count > 0 && !withSubmission)
      if (outcome === 'attached') assert.ok(resume && count === 1 && !changed)
      if (changed) assert.ok(resume && count === 1 && origin === pin && binding === digest)
      else assert.equal(binding, undefined)
    }
  }
  assert.equal(positives, 20)
})

test('resuming a requested upload does not lower the evidence required to release the reservation', async () => {
  const task = { origin: site, pendingUpload: { ...upload, completionRequired: true } }
  const check = new Verification(task, original.documentId, undefined, true, false, true)
  const sample = (verified) => check.observe({ ...observation, verified })
  assert.equal(await sample('attached'), undefined)
  assert.equal(await sample('attached'), undefined)
  assert.equal(await sample('uploaded'), undefined)
  assert.equal(await sample('attached'), undefined)
  assert.equal(await sample('uploaded'), undefined)
  assert.deepEqual(await sample('uploaded'), { kind: 'uploaded' })
})

test('a bound Pin object only narrows the original draft proof across a document change', async () => {
  const task = { id: 'task', origin: pin }
  const view = original.view
  const id = 'a'.repeat(32)
  const pinDraft = 'c'.repeat(64)
  const pinAssetDigest = await pinObjectDigest(task, view, id)
  task.pendingUpload = { ...upload, pinDraft, pinAssetDigest }
  const event = { ...observation, verified: 'uploaded', pinObject: { view, id } }
  const next = { ...event, documentId: 'new', pinDraft }
  assert.equal(
    await start({ ...task, pendingUpload: { ...upload, pinDraft } }).observe({
      ...next,
      pinObject: undefined,
    }),
    undefined,
  )
  for (const receipt of [event, next]) {
    assert.equal((await start(task).observe(receipt))?.kind, 'uploaded')
    for (const pinObject of [
      undefined,
      { view, id: 'b'.repeat(32) },
      { view: 'other', id },
      { view, id: 'invalid' },
      { view, id: [id] },
    ])
      assert.equal(await start(task).observe({ ...receipt, pinObject }), undefined)
    for (const other of [{ id: 'other' }, { origin: site }, { pendingSubmission: publisher }])
      assert.equal(await start({ ...task, ...other }).observe(receipt), undefined)
    assert.equal(await start(task).observe({ ...receipt, verified: undefined }), undefined)
  }
  assert.equal(await start(task).observe({ ...next, pinDraft: 'd'.repeat(64) }), undefined)
  const pending = start(task).observe(next)
  task.pendingUpload = { ...task.pendingUpload }
  assert.equal(await pending, undefined)
})

test('stale, unsolicited and contradictory receipts are never a substitute for the original operation', async () => {
  const unbound = start({ origin: site, pendingSubmission: { ...original, receipt: true } })
  assert.equal(await unbound.observe(post), undefined)
  assert.equal(await unbound.observe(post), undefined)
  for (const [task, result] of combinations(
    [
      { origin: site, pendingUpload: true },
      { origin: site, pendingSubmission: true },
      { origin: site },
      { origin: site, pendingUpload: upload },
      { origin: site, pendingSubmission: publisher },
    ],
    [
      { ...post, urls: [site + '/articles/3571'] },
      { ...post, documentId: 'new' },
      { ...post, ok: false, code: 'submission_failed' },
      { ...post, studioPublic: [video] },
      { ...observation, verified: 'attached', code: 'upload_failed' },
      { ...observation, verified: 'uploaded', ok: false, code: 'upload_failed' },
      { ...observation, verified: 'uploaded', sameDraft: true },
      { ...observation, verified: 'submitted', urls: ['https://other.example.test/articles/3571'] },
      { ...observation, verified: 'submitted', urls: [site + '/private?token=secret'] },
    ],
  )) {
    const check = start(task)
    for (let i = 0; i < 2; i++)
      assert.equal(await check.observe(result), undefined, JSON.stringify([task, result]))
  }
})
