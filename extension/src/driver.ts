import { Unsafe, type Guard, type PageBridge } from './browser.js'
import { runBatch } from './batch.js'
import {
  allowsRole,
  boundedText,
  fail,
  integer,
  isRequest,
  lifetime,
  random,
  safeNavigation,
  safeSummary,
  safeValue,
  validUrl,
  type Action,
  type Intent,
  type Preview,
  type Reason,
  type Reply,
  type Request,
  type Snapshot,
  type Task,
} from './protocol.js'

interface Hooks {
  access?(target: URL): 'auto' | 'ask' | 'attention' | 'blocked'
  save(task: Task | undefined): Promise<void>
  changed(): void
  notify(kind: 'manual' | 'approval'): void
}
interface Observation {
  documentId: string
  page: Snapshot
  viewport: boolean
}
type Answer = (result: Reply) => void
type Timer = ReturnType<typeof setTimeout>

function why(e: unknown): Reason {
  return e instanceof Unsafe ? e.reason : 'unknown'
}

// The driver is the sole writer of ownership state. A human request invalidates
// queued work immediately, then waits for the one in-flight operation to settle.
export class Driver {
  task?: Task
  preview?: Preview
  private observation?: Observation
  private startUrl?: string
  private baseline?: string
  private verifyViewport = false
  private ticket?: string
  private waiter?: { id: string; answer: Answer; timer: Timer }
  private deadline?: Timer
  private verification?: Timer
  private fence = 0
  private loads = 0
  private resume?: () => void
  private seq = 0
  private queue = Promise.resolve()
  private queued = 0
  private checking?: string
  private batching?: string

  constructor(
    private pages: PageBridge,
    private hooks: Hooks,
    private version: string,
  ) {}

  get waiting() {
    return Boolean(this.waiter)
  }

  // Only one batch/expect can be active. A completion just before the
  // timer is armed also counts, but a different tab cannot wake it.
  loaded(tab: number) {
    if (tab !== this.task?.page?.tab) return
    this.loads++
    this.resume?.()
  }

  private invalidate() {
    this.fence++
    this.resume?.()
  }

  private delay(ms: number, loads: number, generation: number) {
    if (this.loads !== loads || generation !== this.fence) return
    return new Promise<void>((done) => {
      const finish = () => {
        this.resume = undefined
        clearTimeout(timer)
        done()
      }
      const timer = setTimeout(finish, ms)
      this.resume = finish
    })
  }
  get requestedPath() {
    return this.task?.phase === 'approval' && this.startUrl ? new URL(this.startUrl).pathname : undefined
  }

  // A lost waiter never changes human ownership. A running plan, on the
  // other hand, must stop before its next action when its caller exits.
  cancelWait(id: string) {
    if (id === this.checking || id === this.batching) return this.interrupt('interrupted')
    return this.serial(async () => {
      if (this.waiter?.id === id) this.wake(fail('disconnected'))
    })
  }

  private serial(f: () => Promise<void>) {
    this.queued++
    const next = this.queue.then(f).finally(() => {
      this.queued--
    })
    this.queue = next.catch(() => {})
    return next
  }

  private status(t = this.task): Reply {
    return t
      ? {
          ok: true,
          task: t.id,
          state: t.phase,
          round: t.round,
          reason: t.reason,
          extensionVersion: this.version,
        }
      : { ok: true, state: 'idle', extensionVersion: this.version }
  }

  private async save(publish = true) {
    try {
      await this.hooks.save(this.task)
    } catch {
      // Never dispatch or acknowledge an unrecorded transition. Recovery
      // from persisted session storage also requires an explicit return.
      this.invalidate()
      this.clearView()
      this.startUrl = undefined
      if (!this.task?.page) {
        this.task = undefined
        clearTimeout(this.deadline)
      } else {
        if (this.task.phase !== 'human') this.task.phase = 'paused'
        this.task.reason = 'interrupted'
        this.task.round++
      }
      this.wake(fail('disconnected'))
      this.hooks.changed()
      throw new Unsafe('interrupted')
    }
    if (publish) this.hooks.changed()
  }

  private clearView() {
    this.observation = undefined
    this.baseline = undefined
    this.preview = undefined
    this.ticket = undefined
    clearTimeout(this.verification)
  }

  private guard(task: Task, generation = this.fence): Guard {
    return () => {
      if (this.fence !== generation || task !== this.task) throw new Unsafe('interrupted')
      if (task.until <= Date.now()) throw new Unsafe('expired')
    }
  }

  private expireAt(t: Task) {
    clearTimeout(this.deadline)
    this.deadline = setTimeout(
      () => {
        if (this.task === t) void this.interrupt('expired')
      },
      Math.max(0, t.until - Date.now()),
    )
  }

  async recover(saved?: Task) {
    if (!saved) return
    if (!saved.page || saved.until <= Date.now() || !validUrl(saved.origin)) {
      await this.hooks.save(undefined)
      return
    }
    this.task = saved
    this.expireAt(saved)
    if (saved.phase !== 'human') {
      saved.phase = 'paused'
      saved.reason = 'interrupted'
      saved.round++
    }
    await this.save()
  }

  private wake(reply: Reply) {
    if (!this.waiter) return
    const { answer, timer } = this.waiter
    this.waiter = undefined
    clearTimeout(timer)
    answer(reply)
    this.hooks.changed()
  }

  private async end(result: Reply) {
    this.invalidate()
    this.clearView()
    this.startUrl = undefined
    this.task = undefined
    clearTimeout(this.deadline)
    this.wake(result)
    await this.save()
  }

  private async pause(t: Task, reason: Reason, manual = false) {
    if (t !== this.task) return
    this.invalidate()
    this.clearView()
    t.phase = manual ? 'manual' : 'paused'
    t.reason = reason
    t.round++
    await this.save()
    this.wake({ ...this.status(), ok: false, code: 'manual' })
    if (t.page) this.hooks.notify('manual')
  }

  private async begin(t: Task, guard: Guard) {
    guard()
    if (!this.startUrl) throw new Unsafe('interrupted')
    t.page = await this.pages.begin(this.startUrl, guard)
    this.startUrl = undefined
    guard()
    t.phase = 'running'
    t.round++
    await this.save()
    guard()
    this.wake(this.status())
  }

  interrupt(reason: Reason, closed = false) {
    const t = this.task
    if (!t) return Promise.resolve()
    this.invalidate()
    return this.serial(async () => {
      if (this.task !== t) return
      if (closed || reason === 'expired' || !t.page) {
        await this.end(fail('ended'))
      } else if (t.phase !== 'human') {
        await this.pause(t, reason)
      } else {
        this.wake(fail('disconnected'))
      }
    }).catch(() => {
      // save() already cleared all views and disabled execution.
    })
  }

  // A popup message must match the task and ownership round the user saw.
  intent(intent: Intent): Promise<Reply> {
    const t = this.task
    if (!t || t.id !== intent.task || t.round !== intent.round) return Promise.resolve(fail('stale'))
    if (intent.op === 'take' || intent.op === 'stop') this.invalidate()
    const guard = this.guard(t)
    let response = fail('stale')
    return this.serial(async () => {
      if (t !== this.task || (intent.op !== 'stop' && t.round !== intent.round)) return
      if (intent.op === 'stop' || t.until <= Date.now()) {
        await this.end(fail('ended'))
        response = { ok: true, kept: !!t.page }
        return
      }
      try {
        guard()
        if (intent.op === 'approve' && t.phase === 'approval' && this.startUrl) {
          if (this.hooks.access?.(new URL(this.startUrl)) === 'blocked') return
          await this.begin(t, guard)
        } else if (
          intent.op === 'take' &&
          t.page &&
          ['manual', 'running', 'verify', 'paused', 'returned'].includes(t.phase)
        ) {
          this.clearView()
          t.phase = 'human'
          t.round++
          await this.save()
          guard()
          await this.pages.show(t.page, guard)
        } else if (intent.op === 'give' && t.phase === 'human' && t.page) {
          await this.pages.minimize(t.page, t.origin, guard)
          guard()
          t.phase = 'returned'
          t.reason = undefined
          t.round++
          await this.save()
          guard()
          if (this.waiter) this.offer()
        } else return
        response = this.status()
      } catch (e) {
        if (this.task !== t || why(e) === 'interrupted') {
          response = fail('stale')
          return
        }
        if (intent.op === 'give') {
          // Cross-site login may still be in progress. Keep the page in human hands.
          t.reason = why(e)
          await this.save()
        } else {
          await this.pause(t, why(e))
        }
        response = fail(why(e))
      }
    }).then(
      () => response,
      () => fail('unknown'),
    )
  }

  private offer() {
    this.ticket = random(16)
    this.wake({ ...this.status(), ticket: this.ticket })
  }

  private async wait(t: Task, m: Request, answer: Answer) {
    const seconds = m.args.seconds
    if (!integer(seconds, 1, 600)) return answer(fail('request'))
    if (this.waiter) return answer(fail('wait_busy'))
    if (m.op === 'handoff' && ['running', 'verify'].includes(t.phase)) {
      const reason = m.args.reason
      if (reason !== 'login' && reason !== 'confirm' && reason !== 'blocked' && reason !== 'other')
        return answer(fail('request'))
      await this.pause(t, reason, true)
    }
    if (t.phase === 'running') return answer(this.status())
    if (t.phase === 'verify') return answer(fail('verify'))
    if (!t.page && t.phase !== 'approval') return answer(fail('manual'))
    const timer = setTimeout(() => {
      if (this.waiter?.answer === answer) this.wake({ ...this.status(), ok: false, code: 'timeout' })
    }, seconds * 1000)
    this.waiter = { id: m.id, answer, timer }
    if (t.phase === 'returned') this.offer()
    else this.hooks.changed()
  }

  dispatch(raw: unknown): Promise<Reply> {
    if (!isRequest(raw)) return Promise.resolve(fail('request'))
    if (raw.op === 'stop') {
      const task = this.task
      if (!task || task.id !== raw.task) return Promise.resolve(fail('ended'))
      if (task.grant !== raw.grant) return Promise.resolve(fail('task'))
      this.invalidate()
      return this.single(raw)
    }
    if (this.queued >= 8) return Promise.resolve(fail('busy'))
    if (this.batching && raw.op !== 'status') return Promise.resolve(fail('busy'))
    if (raw.op === 'batch') return this.batch(raw)
    return this.single(raw)
  }

  private async batch(m: Request): Promise<Reply> {
    const t = this.task
    if (!t || t.id !== m.task || t.grant !== m.grant) return fail('task')
    if (t.phase !== 'running')
      return fail(t.phase === 'approval' ? 'approval' : t.phase === 'verify' ? 'verify' : 'manual')
    if (this.queued || this.checking || this.batching) return fail('busy')
    const generation = this.fence,
      round = t.round,
      deadline = Date.now() + 32000
    this.batching = m.id
    try {
      return await runBatch(t, m.args, async (op, args) => {
        const backoff = [100, 200, 400, 800, 1000]
        for (let i = 0; ; i++) {
          if (this.task !== t || this.fence !== generation || t.round !== round) return fail('stale')
          if (Date.now() + (op === 'expect' ? Number(args.seconds) * 1000 : 0) > deadline)
            return fail('timeout')
          const loads = this.loads
          const result = await this.single({ ...m, op, args })
          const ms = backoff[i]
          if (op !== 'read' || result.code !== 'loading' || !ms) return result
          await this.delay(ms, loads, generation)
        }
      })
    } finally {
      // A batch never exports live control references.
      this.observation = undefined
      this.batching = undefined
    }
  }

  private single(raw: Request): Promise<Reply> {
    if (raw.op === 'expect') return this.expect(raw)
    const generation = this.fence
    const submittedRound = this.task?.round
    return new Promise<Reply>((answer) => {
      void this.serial(async () => {
        if (raw.op === 'status' && !raw.task) return answer(this.status())
        if (generation !== this.fence && raw.op !== 'stop') return answer(fail('stale'))
        if (raw.op === 'start') {
          if (this.task) return answer(fail('busy'))
          const { url, summary, interact } = raw.args
          const dest = validUrl(url)
          if (!dest) return answer(fail('url'))
          if (!safeSummary(summary) || typeof interact !== 'boolean') return answer(fail('request'))
          const mode = this.hooks.access?.(dest) ?? 'ask'
          if (mode === 'blocked') return answer(fail('site_blocked'))
          const t: Task = {
            id: raw.task!,
            grant: raw.grant!,
            origin: dest.origin,
            summary,
            interact,
            phase: 'approval',
            round: 1,
            until: Date.now() + lifetime,
            actions: [],
          }
          this.startUrl = dest.href
          this.task = t
          this.expireAt(t)
          await this.save(mode !== 'auto')
          if (mode === 'auto') {
            const guard = this.guard(t, generation)
            try {
              guard()
              if (this.hooks.access?.(dest) !== 'auto') throw new Unsafe('permission')
              await this.begin(t, guard)
              return answer(this.status())
            } catch (e) {
              if (this.task !== t || this.fence !== generation) return answer(fail('stale'))
              if (!t.page) {
                await this.end(fail('ended'))
                return answer(fail(why(e)))
              }
              await this.pause(t, why(e))
              return answer(this.status())
            }
          }
          if (mode === 'attention') this.hooks.notify('approval')
          return answer({ ...this.status(), code: 'approval' })
        }
        const t = this.task
        if (!t || t.id !== raw.task) return answer(fail('ended'))
        if (t.grant !== raw.grant) return answer(fail('task'))
        if (raw.op === 'status') return answer(this.status())
        if (raw.op === 'stop') {
          await this.end(fail('ended'))
          return answer({ ok: true, code: 'stopped', kept: !!t.page })
        }
        if (t.until <= Date.now()) {
          await this.end(fail('ended'))
          return answer(fail('ended'))
        }
        if (raw.op === 'wait' || raw.op === 'handoff') return this.wait(t, raw, answer)
        if (t.round !== submittedRound) return answer(fail('stale'))
        const guard = this.guard(t, generation)
        try {
          if (raw.op === 'ack') {
            if (!this.ticket || raw.args.ticket !== this.ticket || t.phase !== 'returned' || !t.page)
              return answer(fail('stale'))
            this.ticket = undefined
            await this.pages.check(t.page, t.origin)
            guard()
            t.phase = 'running'
            t.round++
            await this.save()
            guard()
            return answer(this.status())
          }
          if (t.phase !== 'running' || !t.page) {
            return answer(
              fail(t.phase === 'approval' ? 'approval' : t.phase === 'verify' ? 'verify' : 'manual'),
            )
          }
          guard()
          if (raw.op === 'finish') {
            await this.pages.close(t.page, t.origin, guard)
            await this.end(fail('ended'))
            return answer({ ok: true, kept: false })
          }
          if (raw.op === 'read') {
            this.observation = undefined
            const offset = raw.args.offset
            if (!integer(offset, 0, 500)) return answer(fail('request'))
            const result = await this.pages.execute(
              t.page,
              {
                mode: 'read',
                origin: t.origin,
                view: random(8),
                offset,
                viewport: raw.args.viewport === true,
                controlsOnly: raw.id === this.batching && raw.args.controlsOnly === true,
              },
              guard,
            )
            guard()
            if (!result.ok || !result.page) throw new Unsafe('scope')
            this.observation = {
              page: result.page,
              documentId: result.documentId,
              viewport: raw.args.viewport === true,
            }
            this.preview = {
              action: 'read',
              aspect: result.page.aspect,
              lines: result.lines,
              boxes: result.page.controls.flatMap((c) => (c.box ? [c.box] : [])),
              sequence: ++this.seq,
              time: Date.now(),
            }
            this.hooks.changed()
            return answer({ ...this.status(), page: result.page })
          }
          return answer(await this.act(t, raw, guard))
        } catch (e) {
          const reason = why(e)
          if (reason === 'loading' && raw.op === 'read') return answer(fail('loading'))
          if (generation === this.fence) await this.pause(t, reason)
          return answer({ ...this.status(), ok: false, code: 'manual' })
        }
      }).catch(() => answer(fail('unknown')))
    })
  }

  private async act(t: Task, m: Request, guard: Guard): Promise<Reply> {
    if (!t.interact || !t.page) return fail('scope')
    const op = m.op as Action
    if (!['click', 'fill', 'select', 'scroll', 'open'].includes(op)) return fail('request')
    const { view, ref, value, action, direction, url } = m.args
    if (typeof action !== 'string' || !/^[a-zA-Z0-9_-]{1,48}$/.test(action)) return fail('request')
    if (t.actions.includes(action)) return fail('duplicate')
    if (t.actions.length >= 100) return fail('limit')
    const seen = this.observation
    if (!seen) return fail('stale')
    if (op === 'open' || op === 'scroll') {
      if (view !== seen.page.view) return fail('stale')
      if (op === 'open' && !safeNavigation(url, t.origin)) return fail('scope')
      if (op === 'scroll' && direction !== 'up' && direction !== 'down') return fail('request')
    } else {
      const control = seen.page.controls.find((c) => c.ref === ref)
      if (!control) return fail('stale')
      if (op !== 'click' && !safeValue(value)) return fail('scope')
      if (!allowsRole(op, control.role)) return fail('scope')
      if (op === 'select' && !control.options?.includes(String(value))) return fail('scope')
    }
    // Reserve the unique action before dispatch. On failure it stays spent.
    this.observation = undefined
    t.actions.push(action)
    await this.save(false)
    guard()
    const result = await this.pages.execute(
      t.page,
      {
        mode: op,
        origin: t.origin,
        view: seen.page.view,
        ref: typeof ref === 'string' ? ref : undefined,
        value: typeof value === 'string' ? value : undefined,
        direction: direction === 'down' ? 'down' : 'up',
      },
      guard,
      seen.documentId,
      op === 'open' ? String(url) : undefined,
    )
    guard()
    if (result.code === 'stale') return fail('stale')
    if (!result.ok) throw new Unsafe(result.code === 'blocked' ? 'blocked' : 'unknown')
    this.preview = {
      action: op,
      sequence: ++this.seq,
      time: Date.now(),
      boxes: this.preview?.boxes ?? [],
      aspect: seen.page.aspect,
      target: result.target,
      lines: this.preview?.lines,
    }
    if (op === 'click' || op === 'open') {
      t.phase = 'verify'
      this.baseline = seen.page.text
      this.verifyViewport = seen.viewport
      this.verification = setTimeout(() => {
        if (this.task === t && t.phase === 'verify' && !this.checking) void this.interrupt('unknown')
      }, 35000)
      await this.save()
      return { ...this.status(), code: 'dispatched' }
    }
    this.hooks.changed()
    return this.status()
  }

  private async expect(m: Request): Promise<Reply> {
    const t = this.task
    if (!t || t.id !== m.task || t.grant !== m.grant || !t.page) return fail('task')
    if (this.checking) return fail('busy')
    if (t.phase !== 'verify' || this.baseline === undefined) return fail('stale')
    const { text, seconds } = m.args
    if (!boundedText(text, 128) || !integer(seconds, 1, 30)) return fail('request')
    if (this.baseline.includes(text)) return fail('stale')
    const generation = this.fence,
      end = Date.now() + seconds * 1000
    const guard = this.guard(t, generation)
    this.checking = m.id
    try {
      // Only while an explicit expectation is pending. Yield between checks so
      // takeover and stop can cancel immediately without waiting for timeout.
      let delay = 120
      while (Date.now() < end) {
        const loads = this.loads
        let found = false
        await this.serial(async () => {
          guard()
          if (t.phase !== 'verify' || !t.page) throw new Unsafe('interrupted')
          try {
            const result = await this.pages.execute(
              t.page,
              {
                origin: t.origin,
                mode: 'check',
                view: '',
                viewport: this.verifyViewport,
                expected: text,
              },
              guard,
            )
            guard()
            if (Date.now() < end && result.ok && result.page?.text.includes(text)) {
              this.baseline = undefined
              clearTimeout(this.verification)
              t.phase = 'running'
              await this.save()
              guard()
              found = true
            }
          } catch (e) {
            if (why(e) !== 'loading') throw e
          }
        })
        if (found) return this.status()
        await this.delay(Math.min(delay, end - Date.now()), loads, generation)
        delay = Math.min(750, delay * 2)
      }
      if (generation === this.fence) await this.interrupt('blocked')
    } catch (e) {
      if (generation === this.fence) await this.interrupt(why(e))
    } finally {
      this.checking = undefined
    }
    return { ...this.status(), ok: false, code: 'manual' }
  }
}
