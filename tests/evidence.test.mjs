import assert from 'node:assert/strict'
import test from 'node:test'
import { attachmentFacts, compareRecord, uploadEvidence } from '../dist/extension/evidence.js'
import {
  resourceDigest,
  publicationDigest,
  taskDigest,
  Verification,
} from '../dist/extension/verification.js'

// Structural replays of prior observations. No account, original name,
// URL, draft ID or guessed ownership is supplied to complete missing edges.
test('a named ready video with two pre-existing meters has no proven processing result', () => {
  const observed = {
    scope: 'dialog',
    draft: 'anonymous',
    editors: 0,
    owner: 'unavailable',
    pickers: 0,
    meter: {
      history: 'prior',
      label: 'none',
      location: 'attachment',
      type: 'value',
      value: 'incomplete',
    },
    blocked: 2,
    meters: 2,
    selection: 'cleared',
    previews: 1,
    receipts: 0,
    resource: 'observed',
    video: 'ready',
  }
  const evidence = uploadEvidence(attachmentFacts(observed, { kind: 'video', status: 'busy' }))
  assert.equal(evidence.reportedReady, 'confirmed')
  assert.equal(evidence.progress, 'unbound')
  assert.equal(evidence.representation, 'candidate')
  for (const field of ['object', 'transport', 'draft', 'independent', 'processed', 'readyToSubmit'])
    assert.equal(evidence[field], 'unknown')
})
test('a cleared dialog picker with a background composer has no matching decoded preview', () => {
  const observed = {
    scope: 'dialog',
    draft: 'anonymous',
    editors: 1,
    owner: 'unavailable',
    pickers: 1,
    meter: { history: 'prior', label: 'other', location: 'editor', type: 'value', value: 'incomplete' },
    blocked: 1,
    meters: 1,
    selection: 'cleared',
    previews: 0,
    receipts: 0,
  }
  const evidence = uploadEvidence(attachmentFacts(observed, { status: 'busy', pixels: 'unavailable' }))
  assert.equal(evidence.representation, 'unknown')
  assert.equal(evidence.progress, 'unbound')
  assert.equal(evidence.attachment, 'unknown')
  assert.equal(evidence.processed, 'unknown')
  assert.equal(evidence.readyToSubmit, 'unknown')
})
test('an attachment ambiguity before progress inspection cannot report clear progress', () => {
  for (const conflict of ['dialog', 'editor', 'picker', 'preview']) {
    const check = { scope: 'ambiguous', conflict, owner: 'same', selection: 'retained' }
    const evidence = uploadEvidence(attachmentFacts(check, { status: 'ambiguous' }))
    assert.equal(evidence.progress, 'unknown', conflict)
    assert.equal(evidence.readyToSubmit, 'conflict', conflict)
  }
  const clear = { scope: 'selection', owner: 'same', selection: 'retained', previews: 1 }
  assert.equal(attachmentFacts(clear, { status: 'preview' }).progress, 'clear')
  assert.equal(attachmentFacts({ ...clear, blocked: 1 }, { status: 'busy' }).progress, 'unbound')
  assert.equal(
    attachmentFacts({ ...clear, independent: 1 }, { status: 'preview' }).progress,
    'independent',
  )
  assert.equal(attachmentFacts({ ...clear, activity: 'notice' }, { status: 'busy' }).progress, 'active')
})
test('a re-opened scaled background lacks lineage even with a save acknowledgement', () => {
  const scope = { activity: 'text', editors: 0, previews: 1, pickers: 0, scope: 'document', receipts: 0 }
  const preview = { status: 'busy', width: 736, height: 1104, kind: 'background', pixels: 'different' }
  const facts = attachmentFacts(scope, preview)
  const state = uploadEvidence(facts)
  assert.equal(state.representation, 'different')
  assert.equal(state.progress, 'active')
  assert.equal(state.draft, 'unknown')
  assert.notEqual(state.readyToSubmit, 'confirmed')
  const seen = attachmentFacts({ ...scope, resource: 'matched' }, { ...preview, pixels: undefined })
  assert.notEqual(seen.representation, 'exact_pixels')
  const linked = attachmentFacts(scope, { ...preview, status: 'preview', asset: 'same_id' })
  assert.equal(linked.representation, 'same_object')
  assert.notEqual(uploadEvidence(linked).processed, 'confirmed')
})
test('an acknowledged video needs two consistent, independent public rows', async () => {
  const ack = { scope: 'owned', kind: 'video', id: 'Fixture0001' }
  const task = { id: 'fixture', origin: 'https://studio.youtube.com', round: 4 }
  task.pendingSubmission = {
    studio: await taskDigest(task, ack.id),
    view: 'after',
    documentId: 'editor',
    publication: await publicationDigest(task, ack),
  }
  const owner = { ok: true, documentId: 'editor', acknowledgement: ack }
  const other = {
    ok: true,
    documentId: 'list',
    resultScope: 'owned',
    publicRows: [ack],
    publicationRows: [{ ...ack, state: 'confirmed' }],
  }
  const check = new Verification(task, 'editor', undefined, true, true, true, true)
  for (const missing of [
    undefined,
    { ...other, documentId: 'editor' },
    { ...other, publicationRows: [{ ...ack, state: 'conflict' }] },
    { ...other, resultScope: 'another' },
    { ...other, publicRows: [] },
  ]) {
    assert.equal(await check.observe(owner, missing), undefined)
    assert.notEqual(check.report?.publicRecord, 'confirmed')
  }
  assert.equal(await check.observe(owner, other), undefined)
  assert.equal(check.report.acknowledgement, 'confirmed')
  assert.equal(check.report.publicRecord, 'pending')
  assert.equal((await check.observe(owner, other))?.kind, 'submitted')
  assert.equal(check.report.independent, 'confirmed')
  assert.equal(check.report.publicRecord, 'confirmed')
  assert.doesNotMatch(JSON.stringify(check.report), /Fixture|owned|list/)
})

const resource = { id: 'fresh', kind: 'asset', scope: 'owner', draft: 'draft' }
const facts = {
  resource,
  localSource: 'confirmed',
  attachment: 'confirmed',
  owner: 'same',
  reportedReady: 'confirmed',
  representation: 'exact_pixels',
  binding: 'exact_pixels',
  progress: 'clear',
  submitEnabled: true,
}
const good = { ...resource, state: 'confirmed' }
const source = { ok: true, documentId: 'read', resourceRows: [good], resultScope: resource.scope }
const primary = { ok: true, documentId: 'write', uploadFacts: facts }
const review = (extra = {}) => uploadEvidence({ ...facts, ...extra }, undefined, 'confirmed')
test('only a bound, unique processing result may advance a selection', () => {
  assert.equal(review().readyToSubmit, 'confirmed')
  assert.equal(review({ submitEnabled: undefined }).readyToSubmit, 'unknown')
  assert.equal(review({ submitEnabled: undefined }).processed, 'confirmed')
  for (const k of Object.keys(facts).filter((k) => k !== 'submitEnabled')) {
    const copy = { ...facts }
    delete copy[k]
    assert.notEqual(uploadEvidence(copy, undefined, 'confirmed').processed, 'confirmed', k)
  }
  for (const change of [
    { owner: 'anonymous' },
    { owner: 'changed' },
    { localSource: 'conflict' },
    { attachment: 'conflict' },
    { reportedReady: 'pending' },
    { reportedReady: 'conflict' },
    { reportedReady: 'rejected' },
    { progress: 'unbound' },
    { progress: 'active' },
    { representation: 'different' },
    { representation: 'same_object' },
    { representation: 'candidate' },
    { binding: 'assigned' },
    { binding: 'derived' },
  ]) {
    assert.notEqual(review(change).processed, 'confirmed', JSON.stringify(change))
  }
  const derived = review({ representation: 'derived', binding: 'derived', persisted: true })
  assert.equal(derived.processed, 'confirmed')
  assert.equal(derived.representation, 'derived')
  assert.equal(derived.draft, 'confirmed')
  assert.equal(derived.transport, 'unknown')
  for (const issue of [
    'attachment_mismatch',
    'upload_busy',
    'video_mismatch',
    'progress_unbound',
    'transfer_active',
  ])
    assert.notEqual(uploadEvidence(facts, undefined, 'confirmed', [issue]).readyToSubmit, 'confirmed')
})

test('only an exact unique typed row can carry the truth of this object', () => {
  const other = { ...good, id: 'another', state: 'rejected' }
  assert.equal(compareRecord(resource, [other, good]), 'confirmed')
  assert.equal(compareRecord(resource, [{ ...good, kind: 'file' }]), 'unknown')
  assert.equal(compareRecord(resource, [{ ...good, state: 'malformed' }]), 'unknown')
  assert.equal(compareRecord(resource, [good], 'other'), 'conflict')
  for (const state of ['unknown', 'pending', 'conflict', 'rejected', 'confirmed']) {
    const row = { ...good, state }
    assert.equal(compareRecord(resource, [row]), state)
    for (const duplicate of [
      [good, row],
      [row, good],
      [other, row, good],
    ]) {
      assert.equal(compareRecord(resource, duplicate), 'conflict')
    }
    for (const key of ['scope', 'draft'])
      assert.equal(compareRecord(resource, [{ ...row, [key]: 'other' }]), 'conflict')
  }
})
async function pair(extra = {}) {
  const task = {
    id: 'operation',
    round: 7,
    origin: 'https://fixture.test',
    actions: ['choose'],
    pendingUpload: {
      count: 1,
      action: 'choose',
      round: 7,
      view: 'selection',
      documentId: 'write',
      streamDigest: '4'.repeat(64),
      ...extra,
    },
  }
  task.pendingUpload.resourceDigest = await resourceDigest(task, resource)
  const verify = () => new Verification(task, 'write', undefined, true, false, true, true)
  return { task, verify }
}
test('transport, retries, missing frame events and local success cannot supply a missing business record', async () => {
  const { verify } = await pair()
  for (const packets of [
    [200],
    [200, 200, 200],
    [200, 503],
    ['cache'],
    ['worker'],
    ['redirect', 'missing'],
    ['frame', 'detached'],
    [],
  ]) {
    const check = verify()
    const unbound = { ...source, resourceRows: [], packets }
    for (let n = 0; n < 3; n++)
      assert.equal(await check.observe({ ...primary, verified: 'uploaded' }, unbound), undefined)
    assert.equal(check.report.transport, 'unknown')
    assert.equal(check.report.processed, 'unknown')
  }
})
test('a missing sample, replacement, failure or document change interrupts both confirmations', async () => {
  const { verify } = await pair()
  for (const altered of [
    undefined,
    { ...source, documentId: 'new' },
    { ...source, documentId: 'write' },
    { ...source, code: 'stale' },
    { ...source, issues: ['upload_busy'] },
    { ...source, resourceRows: [] },
    { ...source, resourceRows: [good, good] },
    { ...source, resourceRows: [{ ...good, state: 'rejected' }] },
    { ...source, resultScope: 'foreign' },
  ]) {
    const check = verify()
    assert.equal(await check.observe(primary, source), undefined)
    assert.equal(await check.observe(primary, altered), undefined)
    assert.equal(await check.observe(primary, source), undefined)
  }
  for (const key of [
    'action',
    'round',
    'view',
    'documentId',
    'streamDigest',
    'resourceDigest',
    'count',
  ]) {
    const { task, verify } = await pair()
    const check = verify()
    assert.equal(await check.observe(primary, source), undefined)
    delete task.pendingUpload[key]
    assert.equal(await check.observe(primary, source), undefined, key)
  }
})
test('an independent observation cannot weaken an explicit notice or a task epoch', async () => {
  const { verify, task } = await pair({ completionRequired: true })
  const check = verify()
  for (let n = 0; n < 3; n++) assert.equal(await check.observe(primary, source), undefined)
  const sealed = { ...primary, uploadFacts: { ...facts, requestedReceipt: true } }
  assert.equal(await check.observe(sealed, source), undefined)
  assert.equal((await check.observe(sealed, source)).kind, 'uploaded')
  task.round++
  assert.equal(await check.observe(sealed, source), undefined)
  assert.equal(check.report, undefined)
})

test('a held preview needs both the original decision and stable independent processing', async () => {
  const { task, verify } = await pair({ localAttachment: true, independentRequired: true })
  const local = { ...primary, verified: 'attached' }
  const alone = new Verification(task, 'write', undefined, true, false, true)
  for (const observation of [local, local, { ...primary, verified: 'uploaded' }, local]) {
    assert.equal(await alone.observe(observation), undefined)
    assert.notEqual(alone.report?.processed, 'confirmed')
  }
  for (const failed of [
    [primary, source],
    [local, { ...source, resourceRows: [good, good] }],
    [local, { ...source, resourceRows: [{ ...good, kind: 'post' }] }],
    [local, { ...source, documentId: 'write' }],
    [local, { ...source, resourceRows: [{ ...good, draft: 'previous' }] }],
    [{ ...local, issues: ['progress_unbound'] }, source],
    [{ ...local, uploadFacts: { ...facts, owner: 'anonymous' } }, source],
    [{ ...local, uploadFacts: { ...facts, attachment: 'unknown' } }, source],
    [{ ...local, uploadFacts: { ...facts, progress: 'active' } }, source],
    [{ ...local, uploadFacts: { ...facts, representation: 'different' } }, source],
  ]) {
    const v = verify()
    assert.equal(await v.observe(local, source), undefined)
    assert.equal(await v.observe(...failed), undefined)
    assert.equal(await v.observe(local, source), undefined)
    assert.equal((await v.observe(local, source))?.kind, 'uploaded')
  }
  const blocked = verify()
  task.pendingUpload.resourceRejected = true
  for (let i = 0; i < 3; i++) assert.equal(await blocked.observe(local, source), undefined)
  assert.equal(blocked.report.processed, 'rejected')
})
