import assert from 'node:assert/strict'
import test from 'node:test'
import { session } from './receipt-fixture.mjs'

const video = 'AbCdEf12345'
const related = 'OtherVid999'
const row = (id, visibility) =>
  `<ytcp-video-row><a href="/video/${id}/edit">Paper plane</a>
    <span class="tablecell-visibility">${visibility}</span></ytcp-video-row>`

for (const mode of ['resume', 'batch']) {
  test(`Studio CLI ${mode} verifies the original video's public row through the native host`, async (t) => {
    const s = await session(t)
    const doc = await s.start('https://studio.youtube.com/channel/demo/videos/upload', true)
    doc.body.innerHTML = `<div role="dialog">
      <input id="video-url" readonly value="https://youtu.be/${video}">
      <a href="https://youtu.be/${related}">Related video</a>
      <label><input type="radio" checked>Public</label>
      <button>Publish</button>
    </div>`
    const button = doc.querySelector('button')
    doc.elementFromPoint = () => button
    let clicks = 0
    const publish = () => {
      doc.body.innerHTML = row(related, 'Public') + row(video, 'Public')
    }
    button.onclick = () => {
      clicks++
      doc.body.innerHTML =
        row(related, 'Public') +
        row(video, 'Draft') +
        `<output>Video published<a href="https://youtu.be/${related}">Watch</a></output>`
      if (mode === 'batch') doc.defaultView.setTimeout(publish, 60)
    }
    let result
    if (mode === 'resume') {
      const [{ ref }] = (await s.cmd('refs', 'Publish')).controls
      const click = await s.cmd('click', ref, 'first')
      assert.deepEqual([click.ok, click.outcome, click.submission], [false, 'unknown', 'unknown'])
      assert.equal((await s.cmd('status')).lastOperation.phase, 'unknown')
      const pending = await s.cmd('expect', '--resume', '1')
      assert.deepEqual([pending.ok, pending.code, pending.submission], [false, 'timeout', 'unknown'])
      assert.equal(pending.videoId, undefined)
      publish()
      result = await s.cmd('expect', '--resume', '1')
    } else {
      result = await s.batch('publish', [
        ['click', 'Publish'],
        ['expect', { submitted: 'Video published' }, 2],
      ])
      assert.deepEqual(
        result.steps.map((step) => step.phase),
        ['dispatched', 'submitted'],
      )
    }
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.equal(result.outcome, 'submitted')
    assert.equal(result.submission, 'submitted')
    assert.equal(result.videoId, video)
    assert.equal(result.visibility, 'public')
    assert.equal(result.urls, undefined)
    assert.doesNotMatch(JSON.stringify(result), /OtherVid999|studioPublic/)
    assert.equal((await s.cmd('expect', '--resume', '1')).code, 'stale')
    assert.equal(clicks, 1)
    assert.equal((await s.cmd('finish')).kept, false)
  })
}
