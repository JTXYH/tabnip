import assert from 'node:assert/strict'

export function assertHeldAttachment(result) {
  assert.equal(result.ok, false, JSON.stringify(result))
  assert.equal(result.outcome, 'unknown')
  assert.equal(result.upload, 'unknown')
  assert.equal(result.evidence.attachment, 'confirmed')
  assert.equal(result.evidence.writeBlock, 'upload')
  assert.notEqual(result.evidence.processed, 'confirmed')
  assert.notEqual(result.evidence.readyToSubmit, 'confirmed')
}

export async function finishPending(cli) {
  const keep = await cli('finish')
  assert.equal(keep.kept, true, JSON.stringify(keep))
  assert.equal(keep.upload, 'unknown')
  const closed = await cli('finish', '--close-unconfirmed')
  assert.equal(closed.kept, false, JSON.stringify(closed))
  assert.equal(closed.unresolved, 'upload')
}

// Inspect only the test task's boolean guards. Never return the stored task.
export async function assertReservation(worker, task, expected) {
  const flags = await worker.evaluate(async (id) => {
    const key = 'task:' + id
    const value = (await chrome.storage.session.get(key))[key]
    const pending = value?.pendingUpload
    return [
      value?.id === id,
      !!pending,
      pending?.localAttachment === true,
      pending?.independentRequired === true,
    ]
  }, task)
  assert.deepEqual(flags, [true, expected, expected, expected])
}
