import { execFile, execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { copyFile, mkdir, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import assert from 'node:assert/strict'
import test from 'node:test'
import { binary, environment, extensionId } from './native.mjs'

async function managerFixture(t) {
  const e = await environment()
  t.after(() => e.close())
  const dir = await realpath(e.dir)
  const cli = join(dir, 'manager')
  const helpers = join(dir, 'Contents', 'Helpers')
  await mkdir(helpers, { recursive: true })
  await copyFile(binary, join(helpers, 'tabnip'))
  execFileSync('/usr/bin/xcrun', [
    'swiftc',
    '-parse-as-library',
    '-warnings-as-errors',
    '-module-cache-path',
    join(dir, 'cache'),
    'macos/Maintenance.swift',
    'tests/manager-flow.swift',
    '-o',
    cli,
  ])
  return { e, dir, cli }
}

test(
  'Mac manager suggests an unpacked ID, switches and observes pairing confirmed by the extension',
  { skip: process.platform !== 'darwin' },
  async (t) => {
    const { e, dir, cli } = await managerFixture(t)
    function app(args, input = '') {
      return new Promise((resolve, reject) => {
        const child = execFile(cli, args, { env: e.env, timeout: 20000 }, (err, out) =>
          err ? reject(err) : resolve(out.trim()),
        )
        child.stdin.on('error', () => {})
        child.stdin.end(input)
      })
    }
    for (const name of ['ext', 'copy']) {
      await mkdir(join(dir, name))
      await writeFile(join(dir, name, 'manifest.json'), JSON.stringify({ name: 'Tabnip' }))
    }
    const id = createHash('sha256')
      .update(join(e.dir, 'ext'))
      .digest('hex')
      .slice(0, 32)
      .replace(/./g, (x) => String.fromCharCode(97 + parseInt(x, 16)))
    assert.equal(await app(['id']), id)
    assert.equal(await app(['install', extensionId]), extensionId)
    assert.equal(await app(['install', id]), 'registration')
    assert.equal(await app(['change', extensionId, id]), id)
    const host = await e.start(undefined, undefined, id)
    assert.equal((await host.receive()).paired, false)
    assert.equal(await app(['inspect']), 'unpaired')
    assert.equal(await app(['change', id, extensionId]), 'busy')
    host.confirm()
    assert.equal((await host.receive()).event, 'paired')
    const attempt = app(['inspect'])
    const status = await host.receive()
    assert.equal(status.op, 'status')
    host.reply(status, {
      ok: true,
      state: 'idle',
      taskCount: 0,
      prepared: true,
      extensionVersion: '0.0.1',
    })
    assert.equal(await attempt, 'connected')
    assert.equal(await app(['reset', host.profile]), 'busy')
    await host.stop()
    assert.equal(await app(['reset', host.profile]), id)
  },
)

test(
  'one Mac manager observes Chrome connecting, pairing, preparing a window and disconnecting',
  { skip: process.platform !== 'darwin' },
  async (t) => {
    const { e, cli } = await managerFixture(t)
    assert.equal((await e.cli(['install', extensionId])).ok, true)
    const manager = spawn(cli, ['watch'], { env: e.env, timeout: 20000 })
    const exited = once(manager, 'exit')
    const lines = createInterface({ input: manager.stdout })[Symbol.asyncIterator]()
    manager.stdin.on('error', () => {})
    const inspect = async () => {
      manager.stdin.write('inspect\n')
      return (await lines.next()).value
    }
    try {
      assert.equal(await inspect(), 'offline')
      const host = await e.start()
      assert.equal((await host.receive()).paired, false)
      assert.equal(await inspect(), 'unpaired')
      host.confirm()
      assert.equal((await host.receive()).event, 'paired')
      for (const prepared of [false, true]) {
        const reading = inspect()
        const request = await host.receive()
        assert.equal(request.op, 'status')
        host.reply(request, {
          ok: true,
          state: 'idle',
          taskCount: 0,
          prepared,
          extensionVersion: '0.0.1',
        })
        assert.equal(await reading, 'connected prepared=' + prepared)
      }
      await host.stop()
      assert.equal(await inspect(), 'offline')
      manager.stdin.end()
      assert.deepEqual(await exited, [0, null])
    } finally {
      if (manager.exitCode === null && manager.signalCode === null) manager.kill()
      await exited
    }
  },
)
