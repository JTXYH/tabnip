import { Unsafe, type Guard, type PageBridge } from './browser.js'
import { attachmentFacts, compareRecord, uploadEvidence } from './evidence.js'
import { AssetReference, ImageComparison, sameSample } from './attachments.js'
import { compact, runBatch } from './batch.js'
import { checkpoint, conclude, lastActionStep, phaseOf, unverified } from './outcome.js'
import type { EffectWatch, ImageSample, PageInput, PageOutput } from './page.js'
import { isUploadChunk } from './upload.js'
import { ObservationWindow, changedPicker } from './recovery.js'
import {
  Verification,
  localVeto,
  publicationDigest,
  resourceDigest,
  pinObjectDigest,
  studioOrigin,
  taskDigest,
  videoIdPattern,
} from './verification.js'
import { motionFor, setMotion, type Motion } from './motion.js'
import {
  deadline,
  defaults,
  expired,
  minute,
  timerMax,
  protocolLimits,
  validLimit,
  type Limits,
} from './limits.js'
import {
  allowsRole,
  boundedText,
  evidence,
  evidenceKind,
  type Expectation,
  type Operation,
  type OperationStep,
  fail,
  integer,
  isExpectation,
  isRequest,
  random,
  safeNavigation,
  safeSummary,
  safeValue,
  scrolled,
  tagReceipt,
  taskUrl,
  validUrl,
  type Action,
  type BatchProgress,
  type Box,
  type Control,
  type Evidence,
  type Intent,
  type MouseInput,
  type PinReceipt,
  type PinTiming,
  type Preview,
  type Reason,
  type Reply,
  type Request,
  type Snapshot,
  type CardRun,
  type Step,
  type Task,
} from './protocol.js'

interface Hooks {
  source?(task: string): Driver | undefined
  limits?(): Limits
  minimizeOnReturn?(): boolean
  access?(target: URL): 'auto' | 'ask' | 'attention' | 'blocked'
  sessionBusy?(origin: string): boolean
  save(task: Task | undefined): Promise<void>
  record?(task: Task, step: Step): void
  returnReceipt?(task: Task, ticket: string): void
  finished?(task: Task): void
  changed(kind?: 'activity'): void
  notify(kind: 'manual' | 'approval'): void
}
interface Observation {
  documentId: string
  page: Snapshot
  viewport: boolean
  incompleteText?: boolean
  upload?: { action: string; ref: string; next: number; count: number; digest?: string }
}
type Answer = (result: Reply) => void
type Timer = ReturnType<typeof setTimeout>

// Focused document reads use the same permission checks, freshness rules
// and verification slots as read. Batch lookups keep their own exact labels.
type ReadOptions = Pick<PageInput, 'filter' | 'refs' | 'textOnly' | 'textLimit' | 'controlsOnly'>
function readOptions(args: Request['args']): ReadOptions | undefined {
  const { focus, filter } = args
  if (filter !== undefined && !boundedText(filter, 96)) return
  if (focus === 'find' && (filter === undefined || args.offset !== 0)) return
  if (focus !== undefined && focus !== 'refs' && focus !== 'find') return
  return {
    filter,
    refs: focus === 'refs',
    textOnly: focus === 'find' || args.textOnly === true,
    textLimit: focus === 'find' ? protocolLimits.snapshotChars : undefined,
    controlsOnly: focus === 'refs' || args.controlsOnly === true,
  }
}

function inactive(t: Task): Reply {
  if (t.phase === 'paused' && t.reason === 'scope')
    return { ...fail('manual'), state: 'paused', reason: 'scope' }
  return fail(t.phase === 'approval' ? 'approval' : t.phase === 'verify' ? 'verify' : 'manual')
}

function why(e: unknown): Reason {
  return e instanceof Unsafe ? e.reason : 'unknown'
}

function mouseEvidence(result: MouseInput): MouseInput {
  if (!result.inputMode) return {}
  return {
    inputMode: result.inputMode,
    ...(result.fallback ? { fallback: true } : {}),
    ...(result.pointerPhase ? { pointerPhase: result.pointerPhase } : {}),
  }
}

export function safeAgentName(value: unknown): value is string {
  // Keep the allowed character set in sync with Rust char::is_alphanumeric.
  return (
    boundedText(value, 32) &&
    /^[\p{Alphabetic}\p{N}](?:[\p{Alphabetic}\p{N} ._-]*[\p{Alphabetic}\p{N}])?$/u.test(value)
  )
}

function controlKind(role: string): Box['kind'] {
  if (role === 'searchbox' || role === 'textbox' || role === 'terminal' || role === 'file')
    return 'input'
  if (role === 'radio' || role === 'checkbox') return 'check'
  if (role === 'button' || role === 'link' || role === 'select') return role
  return undefined
}

function isSubmission(control: Control, expected?: Evidence) {
  if (expected && 'submitted' in expected) return true
  if (control.submitter === true) return true
  if (control.submitter === 'post-form') {
    // An expectation describes a proposed check. It cannot supply the missing
    // purpose of an arbitrary form submitter, including a formmethod override.
    if (expected && 'account' in expected && control.accountSwitch && expected.account === control.label)
      return false
    return !(
      expected &&
      'saved' in expected &&
      /^(?:save(?: draft| changes| as draft)?|保存(?:草稿|更改|修改)?|另存为草稿|儲存(?:草稿|變更)?|另存為草稿)$/iu.test(
        control.label,
      )
    )
  }
  // A same-origin link can open the composer and share its label with
  // the final button. Only button-like controls need the name fallback.
  if (control.role === 'link' && !control.submitter) return false
  return /^(?:(?:publish|post)(?: now| all| pin| video)?|submit|send|tweet|(?:立即)?(?:发布|發佈|發布)(?:\s*pin\s*[图圖]?)?|提交|发送|發送|發文|发帖|發帖)$/iu.test(
    control.label,
  )
}

// The driver is the sole writer of ownership state. A human request invalidates
// queued work immediately, then waits for the one in-flight operation to settle.
export class Driver {
  task?: Task
  preview?: Preview
  progress?: BatchProgress
  private observation?: Observation
  private comparison = new ImageComparison()
  private assetReference = new AssetReference()
  private startUrl?: string
  private baseline?: {
    text?: string
    view?: string
    documentId: string
    viewport: boolean
    condition?: Expectation
    localIdentity?: boolean
    mouse?: MouseInput
    confirmedEffect?: true
    timedOut?: true
  }
  // One in-memory timing hint only. Never retain the viewer's board name
  // or use it as evidence of the author's selection in the editor.
  private pinPicker?: { documentId: string; currentUrl: string }
  private ticket?: string
  private waiter?: { id: string; answer: Answer; timer: Timer; handoff: string }
  private watchButton?: { token: string; current: () => boolean }
  // Display counters are per driver, never persisted or copied from the page.
  private latest?: Step
  private count = 0
  private recent: CardRun[] = []
  private deadline?: Timer
  private animation?: Timer
  private fence = 0
  private loads = 0
  private resume?: () => void
  private seq = 0
  private queue = Promise.resolve()
  private queued = 0
  private checking?: {
    id: string
    until: number
    abort: AbortController
    reading?: boolean
    refreshId?: string
  }
  private pendingPlan?: Promise<void>
  private batching?: string
  fillId?: string

  constructor(
    private pages: PageBridge,
    private hooks: Hooks,
    private version: string,
  ) {}

  private get limits() {
    return this.hooks.limits?.() ?? defaults
  }
  private get pageBudget() {
    return Math.min(this.limits.expectSeconds * 1000, protocolLimits.batchOverheadMs)
  }
  get waiting() {
    return Boolean(this.waiter)
  }
  get refreshId() {
    const check = this.checking
    if (check && !check.abort.signal.aborted && Date.now() <= check.until) return check.refreshId
    return
  }

  // One animation tail per task. New work supersedes it immediately, without
  // delaying the command, and a handoff cancels it with the rest of the view.
  private show(t: Task, motion?: Motion) {
    clearTimeout(this.animation)
    setMotion(t, motion)
    this.hooks.changed('activity')
  }

  private settle(t: Task, completed = false) {
    clearTimeout(this.animation)
    this.animation = setTimeout(
      () => {
        this.show(t, completed ? 'done' : undefined)
        if (completed) this.settle(t)
      },
      completed ? 700 : 1800,
    )
  }

  loading(tab: number) {
    const t = this.task
    if (t?.page?.tab !== tab) return
    this.loads++
    if (t.phase === 'running' || t.phase === 'verify') this.show(t, 'loading')
  }

  // Only one read/check can be active. A completion just before the
  // timer is armed also counts, but a different tab cannot wake it.
  loaded(tab: number) {
    if (tab !== this.task?.page?.tab) return
    if (motionFor(this.task) === 'loading') this.show(this.task)
    this.loads++
    this.resume?.()
  }

  private invalidate(reason = 'interrupted') {
    this.comparison.clear()
    this.assetReference.clear()
    if (this.task?.page) this.pages.cancelInput?.(this.task.page)
    clearTimeout(this.animation)
    this.watchButton = undefined
    if (this.task) setMotion(this.task)
    this.fence++
    this.fillId = undefined
    this.checking?.abort.abort(reason)
    this.progress = undefined
    this.resume?.()
  }

  private observations(end: number, guard: Guard) {
    const generation = this.fence
    return new ObservationWindow(end, (ms, epoch) => this.delay(ms, epoch, generation), guard)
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
    return this.task?.phase === 'approval' ? this.startUrl?.slice(this.task.origin.length) : undefined
  }

  // A lost waiter never changes human ownership. A running plan, on the
  // other hand, must stop before its next action when its caller exits.
  cancelWait(id: string) {
    if (id === this.checking?.id || id === this.batching) return this.interrupt('interrupted')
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

  private record(t: Task, step: Step) {
    if (t !== this.task) return
    if (!['pause', 'take', 'give', 'resume'].includes(step)) {
      this.count++
      if (step !== this.latest) {
        this.latest = step
        this.recent.push([this.count, step])
        if (this.recent.length > 5) this.recent.shift()
      }
    }
    this.hooks.record?.(t, step)
  }

  // Bound to the live wait, not just the task or the page. A timed-out wait
  // cannot authorize a click after its replacement has started.
  get cardHandoff() {
    const t = this.task
    if (!t?.page || !this.waiter || expired(t)) return
    if (
      t.phase === 'manual' ||
      (t.phase === 'paused' && (t.reason === 'blocked' || t.reason === 'interrupted'))
    )
      return this.waiter.handoff
    return undefined
  }

  // Only an explicit card poll issues this in-memory permission to reveal a tab.
  // Repeated polls must not race a click, but a replacement page or owner must.
  private cardPreview(t: Task) {
    const { page, round, phase } = t
    if (!page || expired(t) || (phase !== 'running' && phase !== 'verify')) return
    if (!this.watchButton?.current()) {
      const fence = this.fence
      this.watchButton = {
        token: random(16),
        current: () =>
          this.fence === fence &&
          this.task === t &&
          t.page === page &&
          t.round === round &&
          t.phase === phase,
      }
    }
    return this.watchButton.token
  }

  claimPreview(token: unknown) {
    const button = this.watchButton
    if (!button || button.token !== token) return
    // Consume before any browser call. Recheck the binding at each focus step.
    this.watchButton = undefined
    return button.current
  }

  private status(t = this.task, card = false, includeLast = false): Reply {
    return t
      ? {
          ok: true,
          task: t.id,
          expiresAt: t.until || null,
          maxActions: t.maxActions ?? defaults.maxActions,
          state: t.phase,
          ...(t.phase === 'verify' ? { expectUntil: this.checking?.until } : {}),
          round: t.round,
          reason: t.reason,
          extensionVersion: this.version,
          ...(includeLast && !card && t.lastOperation ? { lastOperation: t.lastOperation } : {}),
          ...(!card && t.pendingUpload ? { upload: 'unknown' as const } : {}),
          ...(!card && t.pendingSubmission ? { submission: 'unknown' as const } : {}),
          ...(card && {
            card:
              t.phase === 'running' || t.phase === 'verify'
                ? {
                    activity: motionFor(t),
                    latest: this.latest,
                    count: this.count,
                    recent: this.recent.slice(),
                    progress: this.progress,
                    preview: this.cardPreview(t),
                  }
                : { handoff: this.cardHandoff },
          }),
        }
      : { ok: true, state: 'idle', extensionVersion: this.version }
  }

  private async save(publish = true, step?: Step, snapshot = this.task) {
    try {
      await this.hooks.save(snapshot)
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
    if (step && this.task?.page) this.record(this.task, step)
    if (publish) this.hooks.changed()
  }

  // Commit the result and release together. During the write, a concurrent
  // finish, handoff or storage failure must still see the original lock.
  private async resolvePending(
    task: Task,
    key: 'pendingUpload' | 'pendingSubmission',
    lastOperation: NonNullable<Task['lastOperation']>,
    guard: Guard,
    stillValid?: () => boolean,
  ) {
    const pending = task[key]
    if (!pending || pending === true) throw new Unsafe('interrupted')
    // Never consume a reservation on the strength of a local page receipt.
    if (key === 'pendingUpload') {
      if (lastOperation.phase === 'attached') throw new Unsafe('unknown')
      // Fail closed even if a future single-document verifier tries to
      // bypass the independent confirmation required by this reservation.
      if (
        'localAttachment' in pending &&
        pending.localAttachment &&
        (lastOperation.phase !== 'uploaded' ||
          !pending.independentRequired ||
          !pending.resourceDigest ||
          pending.localVeto ||
          pending.resourceRejected ||
          pending.resourceConflict ||
          !stillValid?.())
      )
        throw new Unsafe('unknown')
    }
    const next: Task = { ...task, phase: 'running', lastOperation }
    delete next[key]
    if (
      lastOperation.phase === 'uploaded' &&
      'independentRequired' in pending &&
      pending.independentRequired &&
      pending.streamDigest
    )
      next.reconciledFiles = [...(task.reconciledFiles ?? []), pending.streamDigest]
    if (lastOperation.phase === 'submitted' && 'studio' in pending)
      next.submittedVideos = [...(task.submittedVideos ?? []), pending.studio]
    if (lastOperation.phase === 'submitted' && 'publication' in pending && pending.publication)
      next.submittedItems = [...(task.submittedItems ?? []), pending.publication]
    if (lastOperation.phase === 'submitted' && 'receipt' in pending && pending.draftDigest)
      next.submittedDrafts = [...(task.submittedDrafts ?? []), pending.draftDigest]
    await this.save(false, undefined, next)
    guard()
    if (pending !== task[key]) throw new Unsafe('interrupted')
    // The other task may have gone away during the asynchronous save.
    // Keep the live reservation, including in session storage.
    if (stillValid && !stillValid()) {
      await this.save(false)
      guard()
      return false
    }
    delete task[key]
    if (next.reconciledFiles) task.reconciledFiles = next.reconciledFiles
    if (next.submittedVideos) task.submittedVideos = next.submittedVideos
    if (next.submittedItems) task.submittedItems = next.submittedItems
    if (next.submittedDrafts) task.submittedDrafts = next.submittedDrafts
    task.lastOperation = lastOperation
    return true
  }

  private clearView() {
    this.observation = undefined
    this.baseline = undefined
    this.pinPicker = undefined
    this.preview = undefined
    this.ticket = undefined
  }

  private guard(task: Task, generation = this.fence): Guard {
    return () => {
      if (this.fence !== generation || task !== this.task) throw new Unsafe('interrupted')
      if (expired(task)) throw new Unsafe('expired')
    }
  }

  private expireAt(t: Task) {
    clearTimeout(this.deadline)
    this.deadline = undefined
    if (t.until === 0) return
    // Browser timers use a signed 32-bit delay. Re-check wall time on each
    // wakeup so a long timeout or a clock change cannot expire a task early.
    this.deadline = setTimeout(
      () => {
        if (this.task !== t) return
        if (expired(t)) void this.interrupt('expired')
        else this.expireAt(t)
      },
      Math.min(timerMax, Math.max(0, t.until - Date.now())),
    )
  }

  // Only the settings page can explicitly opt current tasks into a change.
  // Re-check the old deadline inside the same queue as actions and handoff.
  async setDuration(minutes: number) {
    if (!validLimit('taskMinutes', minutes)) throw Error('settings')
    const t = this.task
    if (!t) return
    await this.serial(async () => {
      if (this.task !== t) return
      if (expired(t) || !t.started) return this.end(fail('ended'))
      const until = deadline(t.started, minutes)
      if (until === t.until) return
      if (expired({ until })) return this.end(fail('ended'))
      const previous = t.until
      t.until = until
      this.expireAt(t)
      try {
        await this.save()
      } catch (error) {
        // A failed extension of the grant cannot extend it in memory.
        if (this.task === t && previous && (!until || previous < until)) {
          t.until = previous
          this.expireAt(t)
        }
        throw error
      }
    })
  }

  async recover(saved?: Task) {
    if (!saved) return
    // Pre-settings sessions always used the original finite default.
    if (saved.started === undefined && saved.until > 0)
      saved.started = saved.until - defaults.taskMinutes * minute
    if (
      !saved.page ||
      expired(saved) ||
      validUrl(saved.origin)?.origin !== saved.origin ||
      !saved.origin ||
      !Number.isSafeInteger(saved.started) ||
      !saved.started ||
      saved.started < 0 ||
      (saved.until && saved.until <= saved.started) ||
      (saved.maxActions !== undefined && !validLimit('maxActions', saved.maxActions))
    ) {
      await this.hooks.save(undefined)
      return
    }
    if (saved.pendingSubmission && saved.lastOperation?.phase === 'dispatched')
      saved.lastOperation.phase = 'unknown'
    this.task = saved
    this.expireAt(saved)
    if (saved.phase !== 'human') {
      // A service worker restart must not strand a scoped-out tab.
      // Keep it paused. Disposal will still revalidate the live binding.
      if (saved.phase !== 'paused' || saved.reason !== 'scope') saved.reason = 'interrupted'
      saved.phase = 'paused'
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
    await this.save(true, 'pause')
    this.wake({ ...this.status(), ok: false, code: 'manual' })
    if (t.page) this.hooks.notify('manual')
  }

  private async begin(t: Task, guard: Guard) {
    guard()
    if (!this.startUrl) throw new Unsafe('interrupted')
    const title = t.name ?? t.agent ?? new URL(t.origin).host
    t.page = await this.pages.begin(this.startUrl, guard, title)
    this.startUrl = undefined
    guard()
    t.phase = 'running'
    t.round++
    setMotion(t, 'open')
    this.settle(t)
    await this.save(true, 'open')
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
  intent(intent: Intent, handoff?: string): Promise<Reply> {
    const t = this.task
    if (!t || t.id !== intent.task || t.round !== intent.round) return Promise.resolve(fail('stale'))
    if (intent.op === 'take' || intent.op === 'stop')
      this.invalidate(intent.op === 'stop' ? 'ending' : 'interrupted')
    const guard = this.guard(t)
    let response = fail('stale')
    return this.serial(async () => {
      if (t !== this.task || (intent.op !== 'stop' && t.round !== intent.round)) return
      // A cancellation already in this queue may have retired the wait
      // after Tasks checked it and before this turn can reveal a window.
      if (handoff !== undefined && this.cardHandoff !== handoff) return
      if (intent.op === 'stop' || expired(t)) {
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
          await this.save(true, 'take')
          guard()
          await this.pages.show(t.page, guard)
        } else if (intent.op === 'give' && t.phase === 'human' && t.page) {
          await this.pages.minimize(t.page, t.origin, guard, this.hooks.minimizeOnReturn?.())
          guard()
          t.phase = 'returned'
          t.reason = undefined
          t.round++
          await this.save(true, 'give')
          guard()
          // Prefer the live CLI. For a spontaneous takeover there may be no
          // waiting process. Only the paired host can confirm the saved grant.
          if (this.waiter) this.offer()
          else if (this.hooks.returnReceipt) {
            this.ticket = random(16)
            this.hooks.returnReceipt(t, this.ticket)
          }
        } else return
        response = this.status()
      } catch (e) {
        if (this.task !== t || (why(e) === 'interrupted' && intent.op !== 'take')) {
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
    const seconds = m.args.useDefault === true ? this.limits.waitSeconds : m.args.seconds
    if (!validLimit('waitSeconds', seconds)) return answer(fail('request'))
    if (this.waiter) return answer(fail('wait_busy'))
    // Reject the retired streaming handoff, including from an older helper.
    if (m.args.card !== undefined) return answer(fail('request'))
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
    this.waiter = { id: m.id, answer, timer, handoff: random(16) }
    if (t.phase === 'returned') this.offer()
    else this.hooks.changed()
  }

  dispatch(message: unknown): Promise<Reply> {
    if (!isRequest(message)) return Promise.resolve(fail('request'))
    // A distinct wire operation keeps old workers from silently performing
    // a DOM click. Past this point both paths use the same action ledger.
    if (message.op === 'cdpClick') {
      if (
        message.args.inputMode !== 'cdp' ||
        Object.keys(message.args).some((key) => !['ref', 'action', 'inputMode'].includes(key))
      )
        return Promise.resolve(fail('request'))
    } else if (message.args.inputMode !== undefined) return Promise.resolve(fail('request'))
    // Older hosts must reject terminal reads before they can forward a raw frame.
    if (message.op === 'terminal') {
      if (typeof message.args.ref !== 'string' || Object.keys(message.args).length !== 1)
        return Promise.resolve(fail('request'))
    } else if (message.args.detail === 'terminal') return Promise.resolve(fail('request'))
    if (message.op === 'expectFrom') {
      if (
        message.args.resume !== true ||
        typeof message.args.from !== 'string' ||
        !/^[a-f0-9]{12}$/.test(message.args.from) ||
        typeof message.args.sourceGrant !== 'string' ||
        !/^[a-f0-9]{64}$/.test(message.args.sourceGrant) ||
        Object.keys(message.args).some(
          (name) => !['resume', 'from', 'sourceGrant', 'seconds', 'useDefault'].includes(name),
        )
      )
        return Promise.resolve(fail('request'))
    } else if (message.args.from !== undefined || message.args.sourceGrant !== undefined)
      return Promise.resolve(fail('request'))
    const raw: Request =
      message.op === 'expectFrom'
        ? { ...message, op: 'expect' }
        : message.op === 'cdpClick'
          ? { ...message, op: 'click' }
          : message.op === 'terminal'
            ? { ...message, op: 'receipt', args: { detail: 'terminal', ref: message.args.ref } }
            : message
    const task = this.task
    // A recovered session or a takeover in a second tab can also be a
    // competing writer. Reads, status, return and cleanup remain available.
    if (
      task?.interact &&
      task.grant === raw.grant &&
      this.hooks.sessionBusy?.(task.origin) &&
      ['batch', 'click', 'enter', 'hover', 'fill', 'select', 'scroll', 'open', 'upload'].includes(raw.op)
    )
      return Promise.resolve({ ...fail('busy'), issues: ['shared_session'] })
    const writes = task?.actions.length
    // Only the first frame reserves an action. Subsequent frames of that
    // same transfer must still record rejection, loss or completion.
    const seen = this.observation
    const continuation =
      raw.op === 'upload' &&
      isUploadChunk(raw.args.chunk) &&
      seen?.upload?.action === raw.args.action &&
      seen?.upload?.ref === raw.args.ref &&
      seen?.upload?.next === raw.args.chunk.sequence
    const prior = raw.op === 'expect' ? task?.lastOperation : undefined
    const pending = this.route(raw)
    if (
      !task ||
      task.id !== raw.task ||
      task.grant !== raw.grant ||
      ![
        'open',
        'click',
        'hover',
        'enter',
        'fill',
        'select',
        'upload',
        'scroll',
        'expect',
        'batch',
        'receipt',
        'read',
      ].includes(raw.op)
    )
      return pending
    const waiting = this.checking?.id === raw.id
    const completed = pending.then(async (reply) => {
      const op: Operation =
        raw.op === 'batch' ? (lastActionStep(reply.steps)?.op ?? 'read') : (raw.op as Operation)
      const result = conclude(op, reply, reply.steps)
      if (raw.op === 'receipt' && raw.args.detail === 'attachments' && result.attachment)
        result.evidence = uploadEvidence(attachmentFacts(result.attachmentCheck, result.attachment))
      if (raw.op === 'upload' && result.selected && result.outcome === 'selected')
        result.evidence = uploadEvidence(undefined, 'selected')
      if (task.pendingUpload) result.upload = 'unknown'
      if (result.evidence && (task.pendingUpload || task.pendingSubmission))
        result.evidence = {
          ...result.evidence,
          writeBlock: task.pendingUpload ? 'upload' : 'submission',
        }
      if (task.pendingSubmission) result.submission = 'unknown'
      else if (result.outcome === 'submitted') result.submission = 'submitted'
      if (
        task.pendingSubmission &&
        result.ok &&
        raw.op !== 'read' &&
        raw.op !== 'receipt' &&
        (op === 'click' || op === 'expect' || reply.steps?.some((step) => step.op === 'click'))
      ) {
        result.outcome = 'unknown'
        result.ok = false
        result.code = 'unknown'
      }
      if (
        this.task !== task ||
        raw.op === 'read' ||
        raw.op === 'receipt' ||
        result.code === 'busy' ||
        (raw.op === 'expect' && !waiting) ||
        (raw.op === 'batch' && !reply.steps?.length) ||
        (raw.op !== 'expect' && task.actions.length === writes && !continuation) ||
        (raw.op === 'upload' && isUploadChunk(raw.args.chunk) && !raw.args.chunk.last && reply.ok)
      )
        return result
      const count = task.actions.length
      await this.serial(async () => {
        if (this.task !== task || task.actions.length !== count) return
        if (continuation && !reply.ok && this.observation === seen) this.observation = undefined
        task.lastOperation = checkpoint(op, result, prior)
        await this.save(false)
      }).catch(() => {
        result.ok = false
        result.outcome = 'unknown'
        result.code = 'unknown'
      })
      return result
    })
    if (
      ((raw.op === 'expect' || raw.op === 'batch' || raw.op === 'upload') &&
        (this.batching === raw.id || this.checking?.id === raw.id)) ||
      (raw.op === 'click' && raw.autoVerify === true && !this.checking && !this.batching)
    )
      this.pendingPlan = completed.then(
        () => {},
        () => {},
      )
    return completed
  }

  private protectedFinish(task: Task, closeUnconfirmed = false): Reply | undefined {
    if (this.observation?.upload)
      return { ...this.status(task), ...fail('busy'), outcome: 'transferring', kept: true }
    if (
      (task.pendingSubmission || task.pendingUpload) &&
      (!closeUnconfirmed ||
        task.phase !== 'running' ||
        this.checking ||
        this.batching ||
        (task.pendingSubmission && task.pendingUpload))
    )
      return { ...this.status(task), ...fail('unknown'), outcome: 'unknown', kept: true }
    return
  }

  private route(raw: Request): Promise<Reply> {
    const check = this.checking
    if (
      raw.op === 'stop' ||
      raw.op === 'cancel' ||
      (raw.op === 'status' && raw.task) ||
      (check && this.task?.phase === 'verify')
    ) {
      const task = this.task
      if (!task || task.id !== raw.task) return Promise.resolve(fail('ended'))
      if (task.grant !== raw.grant) return Promise.resolve(fail('task'))
      // Read the same snapshot as global status without queueing behind page
      // work. Expiry still goes through serialized cleanup.
      if (raw.op === 'status')
        return expired(task)
          ? this.single(raw)
          : Promise.resolve(this.status(task, raw.args.card === true, true))
      if (raw.op === 'stop') {
        this.invalidate('ending')
        return this.single(raw)
      }
      if (!check || check.abort.signal.aborted || task.phase !== 'verify' || expired(task))
        return Promise.resolve(fail('not_verifying'))
      if (raw.op === 'finish') {
        const blocked = this.protectedFinish(task)
        if (blocked) return Promise.resolve(blocked)
      }
      if (raw.op === 'cancel' || raw.op === 'finish') {
        // Invalidate the *whole* plan before making the task writable again.
        // finish still runs the normal serialized ownership and tab checks.
        this.invalidate(raw.op === 'finish' ? 'ending' : 'cancelled')
        task.phase = 'running'
        this.show(task)
        if (raw.op === 'finish') return this.single(raw)
        return Promise.resolve(this.pendingPlan).then(() =>
          task === this.task && task.phase === 'running' ? this.status(task) : fail('stale'),
        )
      }
      if (check.reading) return Promise.resolve(fail('busy'))
      if (
        raw.op === 'read' ||
        raw.op === 'receipt' ||
        (raw.op === 'batch' &&
          Array.isArray(raw.args.steps) &&
          raw.args.steps.length === 1 &&
          raw.args.steps[0]?.[0] === 'read')
      ) {
        check.reading = true
        const inspect = (args: Request['args']) =>
          this.inspect(task, raw.op === 'receipt' ? 'receipt' : 'read', args, check.abort.signal)
        const result =
          raw.op === 'batch' ? runBatch(task, raw.args, (_, args) => inspect(args)) : inspect(raw.args)
        return result.finally(() => {
          check.reading = false
        })
      }
      return Promise.resolve(fail('busy'))
    }
    if (this.queued >= protocolLimits.queuedRequests) return Promise.resolve(fail('busy'))
    if (this.batching && raw.op !== 'status') return Promise.resolve(fail('busy'))
    if (raw.op === 'upload' && (raw.args.expected !== undefined || raw.autoVerify === true)) {
      if (
        raw.args.expected !== undefined &&
        (!evidence(raw.args.expected) || !('uploaded' in raw.args.expected))
      )
        return Promise.resolve(fail('request'))
      if (isUploadChunk(raw.args.chunk) && raw.args.chunk.last) return this.checkedUpload(raw)
    }
    if (raw.op === 'batch' || raw.op === 'expect') {
      if (this.checking) return Promise.resolve(fail('busy'))
      return raw.op === 'batch' ? this.batch(raw) : this.expect(raw)
    }
    return this.dispatchAndObserve(raw)
  }

  // The only transition from sending a click to verification is one-way.
  // A pending submission may be checked here, never replayed or refreshed.
  private async dispatchAndObserve(m: Request, latest = Infinity, terminal = true): Promise<Reply> {
    const t = this.task,
      generation = this.fence
    const sent = await this.single(m, latest)
    if (
      !terminal ||
      !m.autoVerify ||
      m.op !== 'click' ||
      !sent.ok ||
      sent.code !== 'dispatched' ||
      sent.inputMode !== 'dom' ||
      sent.pointerPhase ||
      !t ||
      t !== this.task ||
      this.fence !== generation ||
      t.phase !== 'running' ||
      this.queued ||
      this.checking ||
      typeof t.pendingSubmission !== 'object' ||
      Date.now() >= latest
    )
      return sent
    const verified = await this.expect(
      { ...m, op: 'expect', args: { useDefault: true } },
      latest,
      'submission',
    )
    if (verified.code === 'timeout')
      return {
        ...sent,
        ...(verified.issues?.length ? { issues: verified.issues } : {}),
        ...(verified.evidence ? { evidence: verified.evidence } : {}),
      }
    if (!verified.ok || verified.outcome !== 'submitted')
      return { ...verified, dispatched: [this.progress?.step ?? 1] }
    return {
      ...verified,
      inputMode: 'dom',
      dispatched: [this.progress?.step ?? 1],
      ...(this.batching
        ? {}
        : {
            steps: [
              { op: 'click', phase: 'dispatched', inputMode: 'dom' },
              { op: 'expect', phase: 'submitted' },
            ],
          }),
    }
  }

  // Only observational scripts may race a deadline. Late results cannot write
  // a view, resume a plan, or change task ownership.
  private async probe(t: Task, input: PageInput, guard: Guard, signal: AbortSignal, until: number) {
    guard()
    if (!t.page || signal.aborted) throw new Unsafe('interrupted')
    const deadline = Math.min(until, Date.now() + protocolLimits.injectionMs)
    const valid = () => {
      guard()
      if (signal.aborted) throw new Unsafe('interrupted')
      if (Date.now() > deadline) throw new Unsafe('loading')
    }
    let timer: Timer | undefined
    let stop: () => void
    const limit = new Promise<undefined>((resolve) => {
      stop = () => resolve(undefined)
      signal.addEventListener('abort', stop, { once: true })
      timer = setTimeout(stop, Math.max(0, deadline - Date.now()))
    })
    try {
      const result = await Promise.race([
        this.pages.execute(
          t.page,
          { ...input, deadline },
          valid,
          input.detail === 'field' || input.detail === 'terminal'
            ? this.observation?.documentId
            : undefined,
        ),
        limit,
      ])
      guard()
      if (signal.aborted) throw new Unsafe('interrupted')
      return Date.now() > deadline ? undefined : result
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop!)
    }
  }

  // Only a pre-dispatch 'loading' signal may be retried. The Chrome
  // close path uses tab identity alone, so even a pending navigation
  // never consumes this budget. Never retry an attempted mutation.
  private async waitForNavigation<T>(t: Task, end: number, attempt: () => Promise<T>) {
    const generation = this.fence
    const guard = this.guard(t, generation)
    const window = this.observations(end, guard)
    for (;;) {
      const loads = this.loads
      guard()
      try {
        return await attempt()
      } catch (e) {
        if (why(e) !== 'loading' || t.phase !== 'running' || !(await window.next(loads))) throw e
      }
    }
  }

  // Only the original document can bind a pending selection to its first
  // decoded object. Store a task-scoped digest, never the image URL or ID.
  private async rememberPinObject(t: Task, result: PageOutput & { documentId: string }, guard: Guard) {
    const upload = t.pendingUpload
    const object = result.pinObject
    if (
      !upload ||
      upload === true ||
      !upload.pinDraft ||
      !/^[a-f0-9]{64}$/.test(upload.pinDraft) ||
      upload.pinAssetDigest !== undefined ||
      !object ||
      !result.ok ||
      result.code ||
      result.verified ||
      t.pendingSubmission ||
      !/^https:\/\/(?:www\.)?pinterest\.com$/.test(t.origin) ||
      upload.count !== 1 ||
      upload.view !== object.view ||
      upload.documentId !== result.documentId ||
      typeof object.id !== 'string' ||
      !/^[a-f0-9]{32}$/.test(object.id) ||
      (result.pin &&
        (result.pin.view !== 'create' ||
          !result.pin.asset ||
          !('id' in result.pin.asset) ||
          result.pin.asset.id !== object.id))
    )
      return
    const digest = await pinObjectDigest(t, upload.view, object.id)
    guard()
    if (upload !== t.pendingUpload || upload.pinAssetDigest !== undefined) return
    upload.pinAssetDigest = digest
    await this.save(false)
    guard()
  }

  private async rememberResource(t: Task, result: PageOutput & { documentId: string }, guard: Guard) {
    const upload = t.pendingUpload
    const item = result.uploadFacts?.resource
    if (
      !item ||
      !upload ||
      upload === true ||
      upload.resourceConflict ||
      upload.round !== t.round ||
      upload.count !== 1 ||
      upload.documentId !== result.documentId ||
      t.pendingSubmission ||
      !result.ok ||
      result.code
    )
      return
    const digest = await resourceDigest(t, item)
    guard()
    if (upload !== t.pendingUpload || !digest || upload.resourceDigest === digest) return
    if (upload.resourceDigest) upload.resourceConflict = true
    else upload.resourceDigest = digest
    await this.save(false)
    guard()
  }

  // A split observation may be discarded because the two reads differ.
  // Preserve a veto even from the discarded half, but only for this
  // reservation, document and (for a list record) the original object.
  private async protectAttachment(
    t: Task,
    guard: Guard,
    result: PageOutput & { documentId: string },
    row?: PageOutput & { documentId: string },
  ) {
    const upload = t.pendingUpload
    if (
      !upload ||
      upload === true ||
      !upload.localAttachment ||
      upload.localVeto ||
      upload.resourceRejected ||
      upload.resourceConflict ||
      upload.documentId !== result.documentId ||
      upload.round !== t.round
    )
      return
    const failure = localVeto(result)
    if (failure) upload.localVeto = failure
    else {
      const item = result.uploadFacts?.resource
      if (
        !item ||
        !upload.resourceDigest ||
        !result.ok ||
        !row?.ok ||
        !row.documentId ||
        row.documentId === result.documentId ||
        row.code ||
        !row.resultScope ||
        row.issues?.length
      )
        return
      const state = compareRecord(item, row.resourceRows, row.resultScope)
      if (state !== 'rejected' && state !== 'conflict') return
      const digest = await resourceDigest(t, item)
      guard()
      if (upload !== t.pendingUpload || digest !== upload.resourceDigest) return
      if (state === 'rejected') upload.resourceRejected = true
      else upload.resourceConflict = true
    }
    await this.save(false)
    guard()
  }

  // A title can appear well before the description. Re-read only this
  // document, never interact or merge fields from different observations.
  private async inspectPin(t: Task, input: PageInput, signal: AbortSignal): Promise<Reply> {
    const generation = this.fence
    const guard = this.guard(t, generation)
    input.view = random(8)
    const upload = t.pendingUpload
    let verification: Verification | undefined
    if (upload && upload !== true && upload.count === 1) {
      verification = new Verification(t, upload.documentId, undefined, true, false)
      input.pinView = upload.view
      input.pinDraft = upload.pinDraft
      input.uploadCount = upload.count
      input.resumeUpload = true
    }
    const started = Date.now()
    const end = started + this.pageBudget
    const timing: PinTiming | undefined = input.timing
      ? { elapsedMs: 0, probes: 0, probeMs: 0 }
      : undefined
    const report = (reply: Reply) => {
      if (timing) {
        timing.elapsedMs = Math.max(0, Date.now() - started)
        reply.timing = timing
      }
      return reply
    }
    let longestProbe = 0
    const probe = async () => {
      const before = Date.now()
      if (before > end) throw new Unsafe('loading')
      if (timing) timing.probes++
      try {
        // A late retry must not get another full injection window.
        return await this.probe(t, input, guard, signal, end)
      } finally {
        const elapsed = Math.max(0, Date.now() - before)
        longestProbe = Math.max(longestProbe, elapsed)
        if (timing) timing.probeMs += elapsed
      }
    }
    const fields = [
      'title',
      'description',
      'altText',
      'board',
      'destination',
      'aiDisclosure',
      'syntheticPerformer',
    ] as const
    let first: { documentId: string; currentUrl?: string; view?: PinReceipt['view'] } | undefined
    const initial = new Map<keyof PinReceipt, string>()
    let parsingSample: string | undefined
    let stableSince = Date.now()
    let lastFields = ''
    const window = this.observations(end, guard)
    for (;;) {
      const loads = this.loads
      let result
      try {
        result = first ? await probe() : await this.waitForNavigation(t, end, probe)
      } catch (e) {
        if (why(e) === 'loading' && !first) return report(fail('loading'))
        throw e
      }
      if (!result) {
        const issues = window.issuesAt(this.loads)
        return report({ ...fail('timeout'), ...(issues ? { issues } : {}) })
      }
      window.recordIssues(
        loads,
        timing && result.issues?.includes('upload_busy') ? result.issues : undefined,
      )
      if (!result.ok && result.code !== 'pin_unavailable') return fail(result.code ?? 'pin_unavailable')
      const { pin, currentUrl, documentId } = result
      if (!first) {
        first = { documentId, currentUrl, view: pin?.view }
        for (const key of fields) initial.set(key, pin?.[key].status ?? 'unavailable')
      } else {
        if (
          first.documentId !== documentId ||
          first.currentUrl !== currentUrl ||
          (first.view && first.view !== pin?.view)
        )
          return fail('pin_changed')
        first.view ??= pin?.view
      }
      // Concurrent inspections must not race the serialized verifier's save.
      if (t.phase === 'running' && result.pinObject) await this.rememberPinObject(t, result, guard)
      const asset = pin?.asset
      if (upload && pin && (asset?.status === 'uploaded' || asset?.status === 'failed')) {
        const check = result.pinCheck
        const decision = check && (await verification?.observe({ ...check, documentId }))
        guard()
        if (asset.status === 'uploaded') {
          if (decision?.kind !== 'uploaded' || !asset.id || check?.pinObject?.id !== asset.id)
            asset.status = 'preview'
        } else if (decision?.kind !== 'failed') pin.asset = { status: 'unknown' }
      }
      if (timing) {
        timing.firstDocumentMs ??= Math.max(0, Date.now() - started)
        if (result.navigation) timing.navigation = result.navigation
      }
      const left = end - Date.now()
      // Inspections concurrent with expect must not consume its wake-up timer.
      // A field's explicit loading signal can use the full wait. A
      // stable blank link or an absent optional section is not a loader.
      // Allow a brief hydration window for missing core fields and empty
      // editors. Reset it on change without merging different observations.
      const current = pin
        ? fields
            .map((key) => {
              const field = pin[key]
              return field.status === 'unavailable' ? field.reason : field.status
            })
            .join(',')
        : ''
      if (current !== lastFields) {
        lastFields = current
        stableSince = Date.now()
      }
      // A streamed text node can still grow while the parser is running.
      // Require two matching observations before returning early. This
      // temporary comparison never contributes a field to the next reply.
      const sample = result.parsing && pin ? JSON.stringify(pin) : undefined
      const confirming = sample !== undefined && sample !== parsingSample
      parsingSample = sample
      if (confirming) window.progress()
      const loading =
        confirming ||
        !pin ||
        result.assetLoading ||
        fields.some((key) => {
          const field = pin[key]
          return field.status === 'unavailable' && field.reason === 'loading'
        })
      const settling =
        result.assetSettling ||
        (pin &&
          fields.some((key) => {
            if (
              key !== 'title' &&
              key !== 'description' &&
              key !== 'board' &&
              !(pin.view !== 'detail' && key === 'destination') &&
              !(key === 'altText' && (pin.view === 'create' || result.expanded))
            )
              return false
            const field = pin[key]
            if (field.status === 'empty') return key !== 'destination'
            return (
              field.status === 'unavailable' &&
              (field.reason === 'not_visible' || field.reason === 'not_exposed')
            )
          }))
      // A saved editor can restore the entire media region or board picker
      // separately, even after the document is complete. Allow one more
      // retry interval within the original budget, without delaying ready data.
      const latePicker =
        pin?.view === 'edit' &&
        pin.title.status === 'value' &&
        pin.description.status === 'value' &&
        pin.board.status === 'unavailable' &&
        pin.board.reason === 'not_exposed'
      const settleUntil =
        stableSince + protocolLimits.readRetryMaxMs * (latePicker || result.assetSettling ? 2 : 1)
      // A previously observed picker on this exact Pin is a reason to
      // wait for the first asynchronous mount, not to combine receipts.
      const openingPicker =
        latePicker &&
        this.pinPicker?.documentId === documentId &&
        this.pinPicker.currentUrl === currentUrl
      const wait =
        loading || openingPicker ? left : settling ? Math.min(left, settleUntil - Date.now()) : 0
      // Reserve the last retry interval for the read itself. A timer
      // that fires late must not start another multi-second injection.
      if (
        t.phase !== 'verify' &&
        (await window.next(loads, Math.min(wait, left - protocolLimits.readRetryMs - longestProbe)))
      ) {
        if (Date.now() <= end) continue
      }
      if (!pin || confirming) return report(fail(result.parsing ? 'loading' : 'pin_unavailable'))
      if (t.phase !== 'verify')
        this.pinPicker =
          pin.view === 'detail' && pin.board.status === 'value' && currentUrl
            ? { documentId, currentUrl }
            : undefined
      const renderedLater = fields.filter((key) => {
        const status = pin[key].status
        if (status === 'unavailable') return false
        if (initial.get(key) === 'empty') return status !== 'empty'
        return initial.get(key) === 'unavailable'
      })
      const required =
        pin.view === 'detail'
          ? [pin.title, pin.description]
          : [pin.title, pin.description, pin.altText, pin.destination]
      const incomplete = required.some((field) => field.status === 'unavailable')
      return report({
        ...this.status(),
        ...(incomplete
          ? fail(
              required.some((field) => field.status === 'unavailable' && field.reason === 'loading')
                ? 'loading'
                : 'unknown',
            )
          : {}),
        currentUrl,
        pin: renderedLater.length ? { ...pin, renderedLater } : pin,
        ...(timing && result.issues?.length ? { issues: result.issues } : {}),
      })
    }
  }

  private async inspect(
    t: Task,
    mode: 'read' | 'receipt',
    args: Request['args'],
    signal: AbortSignal,
    until = Infinity,
  ): Promise<Reply> {
    const { detail, offset } = args
    const input: PageInput = { mode, view: '', origin: t.origin, inspect: true }
    if (mode === 'receipt') {
      if (
        detail !== 'links' &&
        detail !== 'media' &&
        detail !== 'attachments' &&
        detail !== 'pin' &&
        detail !== 'field' &&
        detail !== 'terminal'
      )
        return fail('request')
      if (detail === 'field' || detail === 'terminal') {
        const seen = this.observation
        if (!seen || typeof args.ref !== 'string' || !seen.page.controls.some((c) => c.ref === args.ref))
          return fail('stale')
        if (
          (detail === 'terminal') !==
          seen.page.controls.some((c) => c.ref === args.ref && c.role === 'terminal')
        )
          return fail('blocked')
        input.ref = args.ref
        input.view = seen.page.view
      }
      input.detail = detail
      if (args.timing !== undefined) {
        if (detail !== 'pin' || args.timing !== true) return fail('request')
        input.timing = true
      }
    } else {
      if (!integer(offset, 0, Number.MAX_SAFE_INTEGER)) return fail('request')
      const options = readOptions(args)
      if (!options) return fail('request')
      Object.assign(input, options, { offset, viewport: args.viewport === true })
    }
    try {
      if (input.detail === 'pin') return await this.inspectPin(t, input, signal)
      if (input.detail === 'attachments') {
        const guard = this.guard(t)
        const compare = args.compare !== undefined || args.chunk !== undefined
        if (compare && this.checking) return fail('busy')
        const local = compare ? await this.comparison.read(args.compare, args.chunk) : undefined
        guard()
        if (local === 'more') return { ok: true }
        if (compare && !local) return fail('media_unavailable')
        const window = this.observations(Math.min(until, Date.now() + this.pageBudget), guard)
        input.view = random(8)
        if (local) input.sample = true
        let previous: { sample: ImageSample; kind: string; key?: string; busy?: true } | undefined
        let busy: Reply['attachment']
        let attachmentCheck: Reply['attachmentCheck']
        let bound: string | undefined
        while (window.remaining) {
          const epoch = this.loads
          const observation = await this.probe(t, input, guard, signal, window.end)
          if (!observation) break
          const { attachment, sample, documentId, assetKey } = observation
          if (!observation.ok || !attachment || !documentId) return fail(observation.code ?? 'unknown')
          if (bound && bound !== documentId) return fail('stale')
          bound = documentId
          attachmentCheck = observation.attachmentCheck
          if (!local)
            return {
              ...this.status(),
              attachment,
              ...(attachmentCheck ? { attachmentCheck } : {}),
              ...(observation.issues?.length ? { issues: observation.issues } : {}),
            }
          if (attachment.status === 'busy') {
            busy = attachment
            const issues = observation.issues ?? ['upload_busy']
            window.recordIssues(epoch, issues)
            // Two consistent observations can answer the pixel question even
            // during a transfer. Never seed the task's asset reference here.
            if (
              sample &&
              attachment.kind &&
              sample.w === attachment.width &&
              sample.h === attachment.height
            ) {
              if (
                previous?.busy &&
                previous.kind === attachment.kind &&
                previous.key === assetKey &&
                sameSample(previous.sample, sample)
              ) {
                return {
                  ...this.status(),
                  ...fail('media_unavailable'),
                  issues,
                  attachment: {
                    ...attachment,
                    pixels: sameSample(local, sample) ? 'match' : 'different',
                  },
                  ...(attachmentCheck ? { attachmentCheck } : {}),
                }
              }
              previous = { kind: attachment.kind, sample, key: assetKey, busy: true }
              window.progress()
            } else previous = undefined
          } else {
            busy = undefined
            if (
              !sample ||
              !attachment.kind ||
              attachment.status !== 'preview' ||
              sample.w !== attachment.width ||
              sample.h !== attachment.height
            )
              return {
                ...this.status(),
                attachment: { ...attachment, pixels: 'unavailable' },
                ...(attachmentCheck ? { attachmentCheck } : {}),
                ...fail('media_unavailable'),
              }
            if (
              previous?.kind === attachment.kind &&
              !previous.busy &&
              previous.key === assetKey &&
              sameSample(previous.sample, sample)
            ) {
              const compared = this.assetReference.compare(assetKey, local, sample)
              if (
                attachmentCheck &&
                attachmentCheck.resource !== 'conflict' &&
                compared.pixels === 'different'
              )
                attachmentCheck.resource = compared.asset === 'same_id' ? 'same_id' : 'different'
              return {
                ...this.status(),
                attachment: { ...attachment, ...compared },
                ...(attachmentCheck ? { attachmentCheck } : {}),
                ...(compared.pixels === 'match' ? {} : fail('unconfirmed')),
              }
            }
            previous = { kind: attachment.kind, sample, key: assetKey }
            window.progress()
          }
          if (!(await window.next(epoch))) break
        }
        // Keep the last trustworthy observation when the editor never
        // stopped processing. This read cannot settle any pending write.
        const issues = window.issuesAt(this.loads)
        if (busy && issues)
          return {
            ...this.status(),
            issues,
            attachment: { ...busy, pixels: 'unavailable' },
            ...(attachmentCheck ? { attachmentCheck } : {}),
            ...fail('media_unavailable'),
          }
        return fail('timeout')
      }
      const result = await this.probe(t, input, this.guard(t), signal, until)
      if (!result) return fail('timeout')
      if (!result.ok) return fail(result.code ?? 'unknown')
      if (mode === 'receipt') {
        if (detail === 'terminal') {
          if (
            !result.terminalFrame ||
            !result.documentId ||
            result.documentId !== this.observation?.documentId ||
            input.view !== this.observation?.page.view
          )
            return fail('stale')
          return { ...this.status(), terminalFrame: result.terminalFrame }
        }
        if (detail === 'field') {
          const field = result.field
          if (
            !field ||
            result.documentId !== this.observation?.documentId ||
            input.view !== this.observation?.page.view
          )
            return fail('stale')
          return {
            ...this.status(),
            field,
            ...(field.status === 'unavailable'
              ? fail(field.reason === 'loading' ? 'loading' : 'unknown')
              : {}),
          }
        }
        if (detail === 'links')
          return result.urls?.length
            ? { ...this.status(), urls: result.urls, currentUrl: result.currentUrl }
            : fail('no_public_link')
        return result.media?.length ? { ...this.status(), media: result.media } : fail('no_media')
      }
      const page = result.page
      if (!page) return fail('unknown')
      if (result.unreadable) return { ...fail(result.unreadable), issues: result.issues }
      if (!offset && !result.filteredOut && !page.text && !page.controls.length && !page.truncated)
        return fail(result.visibility === 'hidden' ? 'hidden_page' : 'empty_page')
      // An inspection during verify exports no reusable action references.
      return {
        ...this.status(),
        page: { ...page, view: '', controls: page.controls.map((c) => ({ ...c, ref: '' })) },
      }
    } catch (e) {
      const reason = why(e)
      return fail(reason === 'interrupted' ? 'stale' : reason)
    }
  }

  private async batch(m: Request): Promise<Reply> {
    const t = this.task
    if (!t || t.id !== m.task || t.grant !== m.grant) return fail('task')
    if (t.phase !== 'running') return inactive(t)
    if (this.queued || this.checking || this.batching) return fail('busy')
    const generation = this.fence,
      round = t.round,
      expectSeconds = this.limits.expectSeconds
    this.batching = m.id
    const steps: OperationStep[] = []
    const onStep = (progress: BatchProgress) => {
      if (this.task !== t || this.fence !== generation || t.round !== round) return
      // The first lookup or verification publishes the new step and motion together.
      this.progress = progress
    }
    try {
      const result = await runBatch(
        t,
        m.args,
        async (op, args, latest) => {
          if (this.task !== t || this.fence !== generation || t.round !== round) return fail('stale')
          // A click that finished late has already run. Even a depleted
          // verification budget must produce the normal timeout evidence.
          if (op !== 'expect' && Date.now() > latest) return fail('timeout')
          // A subsequent edit can change the active view but cannot prove
          // that a previous account switch or navigation ever succeeded.
          if (op === 'click' && unverified(steps)) args = { ...args, unresolved: true }
          const next = Array.isArray(m.args.steps) ? m.args.steps[this.progress?.step ?? 1] : undefined
          const terminal = !next || next[0] === 'read'
          return this.dispatchAndObserve(
            { ...m, op, args, autoVerify: next?.[0] === 'expect' ? undefined : m.autoVerify },
            latest,
            terminal,
          )
        },
        onStep,
        expectSeconds,
        (op, reply) =>
          steps.push({
            op,
            phase: phaseOf(op, reply),
            ...(reply.effect ? { effect: reply.effect } : {}),
            ...(op === 'click' || op === 'hover' ? mouseEvidence(reply) : {}),
          }),
      )
      if (!result.ok && result.at && steps.length < result.at && this.progress)
        steps.push({ op: this.progress.op, phase: phaseOf(this.progress.op, result) })
      if (steps.some((step) => step.op !== 'read')) result.steps = steps
      if (m.autoVerify && result.ok) {
        const dispatched = steps.flatMap((step, i) =>
          ['click', 'hover', 'open'].includes(step.op) ? [i + 1] : [],
        )
        if (dispatched.length) result.dispatched = dispatched
      }
      if (this.task === t && this.fence === generation) {
        if (motionFor(t) === 'loading') this.settle(t)
        else if (result.ok && this.progress && (!result.scroll || scrolled(result.scroll)))
          this.settle(t, !t.pendingSubmission && !unverified(steps))
      }
      return result
    } finally {
      // A batch never exports live control references.
      this.observation = undefined
      this.batching = undefined
      if (this.progress) {
        this.progress = undefined
        this.hooks.changed('activity')
      }
    }
  }

  private single(raw: Request, latest = Infinity): Promise<Reply> {
    if (raw.op === 'expect') return this.expect(raw, latest)
    const generation = this.fence
    const submittedRound = this.task?.round
    return new Promise<Reply>((resolve) => {
      // Release this command's queue slot before a caller can start its next
      // batch. A wait may also answer later, after its slot is already free.
      const answer = (reply: Reply) => {
        void settled.then(() => resolve(reply))
      }
      const settled = this.serial(async () => {
        if (raw.op === 'status' && !raw.task) return answer(this.status())
        if (generation !== this.fence && raw.op !== 'stop') return answer(fail('stale'))
        if (raw.op === 'start') {
          if (this.task) return answer(fail('busy'))
          const { url, summary, interact, agent, name } = raw.args
          const dest = taskUrl(url)
          if (!dest) return answer(fail('url'))
          if (!safeSummary(summary) || typeof interact !== 'boolean') return answer(fail('request'))
          if (agent !== undefined && !safeAgentName(agent)) return answer(fail('request'))
          if (name !== undefined && !safeAgentName(name)) return answer(fail('request'))
          const mode = this.hooks.access?.(dest) ?? 'ask'
          if (mode === 'blocked') return answer(fail('site_blocked'))
          // There is no await between this check and reserving this.task.
          // Concurrent starts, including pending approvals, cannot both win.
          if (interact && this.hooks.sessionBusy?.(dest.origin))
            return answer({ ...fail('busy'), issues: ['shared_session'] })
          const started = Date.now()
          const options = this.limits
          const t: Task = {
            id: raw.task!,
            grant: raw.grant!,
            origin: dest.origin,
            summary,
            ...(agent === undefined ? {} : { agent }),
            ...(name === undefined ? {} : { name }),
            interact,
            phase: 'approval',
            round: 1,
            started,
            until: deadline(started, options.taskMinutes),
            maxActions: options.maxActions,
            actions: [],
          }
          this.count = 0
          this.latest = undefined
          this.recent = []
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
        if (raw.op === 'stop') {
          await this.end(fail('ended'))
          return answer({ ok: true, code: 'stopped', kept: !!t.page })
        }
        if (expired(t)) {
          await this.end(fail('ended'))
          return answer(fail('ended'))
        }
        if (raw.op === 'status') return answer(this.status(t, false, true))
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
            await this.save(true, 'resume')
            guard()
            return answer(this.status())
          }
          // A redirect revokes all document access. The authenticated
          // owner may still discard its own verified task tab. Never apply
          // this exception to a handoff, moved page or revoked permission.
          const discard = raw.op === 'finish' && t.phase === 'paused' && t.reason === 'scope'
          if ((!discard && t.phase !== 'running') || !t.page) return answer(inactive(t))
          guard()
          if (raw.op === 'activity') {
            const { kind } = raw.args
            if (
              Object.keys(raw.args).length !== 1 ||
              (kind !== 'find' && kind !== 'think' && kind !== 'idle')
            )
              return answer(fail('request'))
            if (motionFor(t) === 'loading') return answer(fail('loading'))
            this.show(t, kind)
            return answer(this.status())
          }
          if (raw.op === 'finish') {
            const blocked = this.protectedFinish(t, raw.args.closeUnconfirmed === true)
            if (blocked) return answer(blocked)
            const unresolved = t.pendingSubmission
              ? 'submission'
              : t.pendingUpload
                ? 'upload'
                : undefined
            const page = t.page
            await this.waitForNavigation(t, Date.now() + this.pageBudget, () =>
              this.pages.close(page, t.origin, guard, discard),
            )
            this.hooks.finished?.(t)
            await this.end(fail('ended'))
            return answer({ ok: true, kept: false, ...(unresolved ? { unresolved } : {}) })
          }
          if (raw.op === 'receipt') {
            const receipt = await this.inspect(t, 'receipt', raw.args, new AbortController().signal)
            guard()
            if (
              (receipt.ok || receipt.pin || receipt.field) &&
              (raw.args.detail !== 'attachments' || receipt.attachment)
            )
              this.record(t, 'read')
            return answer(receipt)
          }
          if (raw.op === 'read') {
            this.observation = undefined
            const offset = raw.args.offset
            if (!integer(offset, 0, Number.MAX_SAFE_INTEGER)) return answer(fail('request'))
            const options = readOptions(raw.args)
            if (!options) return answer(fail('request'))
            const motion =
              raw.args.focus || (raw.id === this.batching && raw.args.find === true) ? 'find' : 'read'
            this.show(t, motion)
            const result = await this.readPage(t, raw, offset, options, guard, latest)
            guard()
            if ('empty' in result) {
              this.show(t)
              return answer({ ...this.status(), ...fail(result.empty), issues: result.issues })
            }
            if (result.code === 'stale') {
              this.show(t)
              return answer(fail('stale'))
            }
            if (!result.ok || !result.page) throw new Unsafe('scope')
            this.observation = {
              page: result.page,
              documentId: result.documentId,
              viewport: raw.args.viewport === true,
              incompleteText: result.incompleteText,
            }
            this.preview = {
              action: 'read',
              aspect: result.page.aspect,
              lines: result.lines,
              boxes: result.page.controls.flatMap(({ box, role }) =>
                box ? [{ ...box, kind: controlKind(role) }] : [],
              ),
              sequence: ++this.seq,
              time: Date.now(),
            }
            this.record(t, 'read')
            setMotion(t, motion)
            this.settle(t)
            // A batch publishes its latest preview at the next step or at completion.
            if (!this.progress) this.hooks.changed('activity')
            return answer({ ...this.status(), page: result.page })
          }
          if (raw.op === 'upload') return answer(await this.upload(t, raw, guard))
          return answer(await this.act(t, raw, guard, latest))
        } catch (e) {
          const reason = why(e)
          if (generation !== this.fence && raw.op === 'read') return answer(fail('stale'))
          if (reason === 'page_unavailable' && raw.op === 'read') {
            this.show(t)
            return answer({ ...this.status(), ...fail(reason) })
          }
          // The tab can start loading between lookup and dispatch.
          if (reason === 'loading' && t.phase === 'running') {
            // The browser only reports loading for a write before injection.
            // The reservation stays spent, but there is no receipt to wait for.
            if (raw.op === 'click') delete t.pendingSubmission
            if (raw.op === 'upload') delete t.pendingUpload
            if (generation === this.fence) {
              this.show(t, 'loading')
              // A batch may still be waiting for this document to finish.
              if (!this.batching) this.settle(t)
            }
            return answer(fail('loading'))
          }
          if (
            reason === 'unknown' &&
            ['upload', 'click', 'hover', 'enter', 'fill', 'select', 'open', 'scroll', 'finish'].includes(
              raw.op,
            )
          ) {
            this.show(t)
            return answer({ ...this.status(), ...fail('unknown') })
          }
          if (generation === this.fence) await this.pause(t, reason)
          return answer({ ...this.status(), ok: false, code: 'manual' })
        }
      }).catch(() => resolve(fail('unknown')))
    })
  }

  // A committed document can still be an empty app shell. Poll only the
  // observation, never the action. Stop and takeover wake delay() immediately.
  private async readPage(
    t: Task,
    raw: Request,
    offset: number,
    options: ReadOptions,
    guard: Guard,
    latest: number,
  ) {
    if (!t.page) throw new Unsafe('scope')
    const generation = this.fence
    const started = Date.now()
    const end = Math.min(latest, started + this.pageBudget)
    const forAction = raw.id === this.batching && raw.args.forAction === true
    const expected = forAction && isExpectation(raw.args.expected) ? raw.args.expected : undefined
    const target = t.page
    const lookup = forAction && typeof raw.args.matchLabel === 'string' ? random(8) : undefined
    let controlsOnly = options.controlsOnly
    let lastHidden: string | undefined
    let renderIssue: NonNullable<PageOutput['issues']>[number] | undefined
    let selectedRead: (PageOutput & { documentId: string }) | undefined
    const window = this.observations(end, guard)
    let lookupDocument: string | undefined
    const observe = () =>
      this.pages.execute(
        target,
        {
          mode: 'read',
          origin: t.origin,
          view: random(8),
          offset,
          viewport: raw.args.viewport === true,
          expected,
          ...options,
          controlsOnly,
          matchLabel:
            forAction && typeof raw.args.matchLabel === 'string' ? raw.args.matchLabel : undefined,
          forAction,
          lookup,
        },
        guard,
      )
    for (;;) {
      const loads = this.loads
      let empty: 'hidden_page' | 'empty_page' | PageOutput['unreadable']
      let issues: PageOutput['issues']
      try {
        const result = selectedRead ?? (await observe())
        selectedRead = undefined
        guard()
        const page = result.page
        // The label is a locator only before binding. Never refind a spent
        // reference or let a late match move the write to a new document.
        if (lookupDocument && result.documentId !== lookupDocument)
          return { ok: false, code: 'stale' as const, documentId: result.documentId }
        if (forAction && result.lookupPending && result.ok && page && !result.unreadable) {
          lookupDocument = result.documentId
          if (await window.next(loads)) continue
          return result
        }
        if (result.unreadable) {
          // A modal or its frame can be replaced while loading. Give it the
          // same retry budget as an empty page, even with a hidden picker.
          empty = result.unreadable
          issues = result.issues
        } else if (
          !result.ok ||
          !page ||
          offset ||
          page.text ||
          page.controls.length ||
          page.truncated ||
          result.filteredOut ||
          (forAction && !raw.args.find)
        )
          return result
        // A successful observation means the main document is ready. Do
        // not confuse a hidden or empty document with a pending navigation.
        if (!empty && (!forAction || (!controlsOnly && result.visibility)))
          empty = result.visibility === 'hidden' ? 'hidden_page' : 'empty_page'
        if (forAction) controlsOnly = false
        // Only a repeatedly empty, hidden document gets one short opportunity
        // to paint. Never select for missing filters, dialogs or write retries.
        if (empty === 'hidden_page') {
          if (
            lastHidden === result.documentId &&
            !renderIssue &&
            this.pages.render &&
            !t.pendingSubmission &&
            !t.pendingUpload &&
            end - Date.now() > protocolLimits.readRetryMs
          ) {
            renderIssue = 'needs_preview'
            renderIssue = await this.pages.render(target, t.origin, guard, async () => {
              await this.delay(protocolLimits.readRetryMs, loads, generation)
              guard()
              if (Date.now() < end) selectedRead = await observe()
            })
            guard()
            if (selectedRead) continue
          }
          lastHidden = result.documentId
          if (renderIssue) issues = ['background', renderIssue]
        } else lastHidden = undefined
      } catch (e) {
        if (why(e) !== 'loading') throw e
        lastHidden = undefined
      }
      const left = end - Date.now()
      if (left <= 0) {
        if (empty) return { empty, issues } as const
        throw new Unsafe('loading')
      }
      if (motionFor(t) !== 'loading') this.show(t, 'loading')
      await window.next(loads)
    }
  }

  // Upload verification uses the same cancellable check and inspection
  // slots as a batch. No transfer is retried after a lost response.
  private async checkedUpload(m: Request): Promise<Reply> {
    const t = this.task
    if (!t || t.id !== m.task || t.grant !== m.grant) return fail('task')
    if (t.phase !== 'running') return inactive(t)
    if (this.queued || this.checking || this.batching) return fail('busy')
    this.batching = m.id
    const generation = this.fence
    try {
      const selected = await this.single(m)
      const consumed =
        m.autoVerify === true &&
        selected.code === 'unknown' &&
        changedPicker(selected.issues) &&
        t.pendingUpload &&
        t.pendingUpload !== true
      if ((!selected.ok && !consumed) || this.task !== t || this.fence !== generation)
        return selected.ok ? fail('unknown') : selected
      if (!consumed && !m.args.expected) return selected
      const checked = await this.expect(
        {
          ...m,
          op: 'expect',
          args: { expected: m.args.expected, useDefault: true },
        },
        Infinity,
        consumed ? 'upload' : undefined,
      )
      // No additional selection is sent. Keep the first useful diagnostic
      // together with the reason the final observation was inconclusive.
      if (consumed && checked.code === 'timeout')
        return {
          ...selected,
          ...(checked.evidence ? { evidence: checked.evidence } : {}),
          issues: [...new Set([...selected.issues!, ...(checked.issues ?? [])])],
        }
      return {
        ...checked,
        selected: checked.selected ?? selected.selected,
        steps: [
          { op: 'upload', phase: 'selected' },
          { op: 'expect', phase: phaseOf('expect', checked) },
        ],
      }
    } finally {
      this.batching = undefined
    }
  }

  // Reserve a single write for the entire file list. Only the next frame of
  // that transfer can reuse the reservation, and only on the original view.
  private async upload(t: Task, m: Request, guard: Guard): Promise<Reply> {
    if (!t.interact || !t.page) return fail('scope')
    if (t.pendingSubmission) return fail('unknown')
    const { action, ref, chunk } = m.args
    if (
      typeof action !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,48}$/.test(action) ||
      typeof ref !== 'string' ||
      !isUploadChunk(chunk)
    )
      return fail('request')
    const seen = this.observation
    if (!chunk.sequence && t.actions.includes(action)) return fail('duplicate')
    if (t.pendingUpload) return fail('unknown')
    if (!seen || !seen.page.controls.some((c) => c.ref === ref && c.role === 'file'))
      return fail('stale')
    this.assetReference.clear()
    const expected =
      evidence(m.args.expected) && 'uploaded' in m.args.expected ? m.args.expected : undefined
    const count = (chunk.sequence ? (seen.upload?.count ?? 0) : 0) + (chunk.file ? 1 : 0)
    const pin = t.origin === 'https://www.pinterest.com' || t.origin === 'https://pinterest.com'
    let pinDraft: string | undefined
    if ((expected || pin) && chunk.last) {
      if (
        chunk.sequence &&
        (seen.upload?.action !== action ||
          seen.upload.ref !== ref ||
          seen.upload.next !== chunk.sequence)
      )
        return fail('stale')
      const before = await this.pages.execute(
        t.page,
        {
          mode: 'check',
          origin: t.origin,
          view: seen.page.view,
          ref,
          expected,
          inspect: true,
          ...(pin ? { uploadCount: count } : {}),
        },
        guard,
        seen.documentId,
      )
      guard()
      if (before.documentId !== seen.documentId || before.verified) return fail('stale')
      if (!before.ok) return fail(before.code ?? 'unknown')
      if (pin && count === 1 && before.pinDraft && /^[a-f0-9]{64}$/.test(before.pinDraft))
        pinDraft = before.pinDraft
    }
    if (chunk.sequence === 0) {
      if (t.actions.length >= (t.maxActions ?? defaults.maxActions)) return fail('limit')
    } else if (
      seen.upload?.action !== action ||
      seen.upload.ref !== ref ||
      seen.upload.next !== chunk.sequence
    ) {
      return fail('stale')
    }
    // Fingerprint the ordered frames as received. Only a duplicate veto
    // within this task, never a server digest or a cross-task identifier.
    const digest =
      count === 1 && (!chunk.sequence || seen.upload?.digest)
        ? await taskDigest(
            t,
            JSON.stringify([
              'file',
              chunk.sequence ? seen.upload?.digest : '',
              chunk.sequence,
              chunk.data,
            ]),
          )
        : undefined
    guard()
    if (digest && chunk.last && t.reconciledFiles?.includes(digest)) {
      if (chunk.sequence) this.observation = undefined
      return fail('duplicate_file')
    }
    if (!chunk.sequence) {
      t.actions.push(action)
      this.baseline = undefined
    }
    // Reserve the check before the only frame that can select files. A lost
    // reply may leave no live observation, even in the same document.
    if (chunk.last)
      t.pendingUpload = {
        round: t.round,
        action,
        ...(digest ? { streamDigest: digest } : {}),
        view: seen.page.view,
        documentId: seen.documentId,
        count,
        ...(expected ? { completionRequired: true as const } : {}),
        ...(pinDraft ? { pinDraft } : {}),
      }
    if (!chunk.sequence || chunk.last) {
      t.lastOperation = { op: 'upload', phase: chunk.last ? 'unknown' : 'transferring', done: 0 }
      await this.save(false)
      guard()
      if (!chunk.sequence) this.show(t, 'select')
    }
    this.observation = undefined
    try {
      const result = await this.pages.execute(
        t.page,
        {
          mode: 'upload',
          origin: t.origin,
          ref,
          view: seen.page.view,
          upload: chunk,
          ...(m.autoVerify
            ? { settle: { interval: protocolLimits.readRetryMs, budget: this.pageBudget } }
            : {}),
          expected,
        },
        guard,
        seen.documentId,
      )
      guard()
      if (!result.ok) {
        if (result.code === 'upload_failed' && chunk.last)
          await this.resolvePending(
            t,
            'pendingUpload',
            checkpoint('upload', fail('upload_failed')),
            guard,
          )
        else if (
          result.code === 'blocked' ||
          result.code === 'stale' ||
          result.code === 'duplicate_file'
        )
          delete t.pendingUpload
        return {
          ...fail(result.code ?? 'unknown'),
          ...(result.issues?.length ? { issues: result.issues } : {}),
        }
      }
      if (chunk.last) {
        const selected = { op: 'upload', phase: 'selected', done: 1 } as const
        if (!expected) await this.resolvePending(t, 'pendingUpload', selected, guard)
        else t.lastOperation = selected
        this.record(t, 'upload')
        this.hooks.changed('activity')
      } else {
        seen.upload = { action, ref, next: chunk.sequence + 1, count, digest }
        this.observation = seen
      }
      return { ...this.status(), ...(chunk.last ? { selected: count } : {}) }
    } finally {
      if (this.task === t && t.phase === 'running') this.settle(t)
    }
  }

  // A follow-up observation can only establish a specific UI fact. The
  // gesture has already run. Never repeat it, even when a read times out.
  private async observeEffect(
    t: Task,
    watch: EffectWatch,
    view: string,
    documentId: string,
    guard: Guard,
    latest: number,
  ) {
    const navigation = 'destination' in watch
    if (navigation && !safeNavigation(watch.destination, t.origin)) return
    const window = this.observations(
      Math.min(latest, Date.now() + Math.min(this.pageBudget, protocolLimits.injectionMs)),
      guard,
    )
    const abort = new AbortController()
    let previous: { effect: NonNullable<PageOutput['effect']>; documentId: string } | undefined
    while (window.remaining) {
      const loads = this.loads
      try {
        const result = await this.probe(
          t,
          { mode: 'check', origin: t.origin, view, checkEffect: watch },
          guard,
          abort.signal,
          window.end,
        )
        guard()
        if (
          !result ||
          !result.ok ||
          result.code ||
          !result.documentId ||
          result.verified ||
          (!navigation && documentId !== result.documentId)
        )
          return
        if (result.effect && navigation === (result.effect === 'navigated')) {
          if (previous?.effect === result.effect && previous.documentId === result.documentId)
            return result.effect
          previous = { effect: result.effect, documentId: result.documentId }
          window.progress()
        } else previous = undefined
      } catch (error) {
        guard()
        if (why(error) !== 'loading') return
        previous = undefined
      }
      if (!(await window.next(loads))) return
    }
    return
  }

  private async act(t: Task, m: Request, guard: Guard, latest: number): Promise<Reply> {
    if (!t.interact || !t.page) return fail('scope')
    const op = m.op as Action
    if (!['click', 'hover', 'enter', 'fill', 'select', 'scroll', 'open'].includes(op))
      return fail('request')
    // A hover may only address a control from this task's last observation.
    if (
      (op === 'hover' || op === 'enter') &&
      Object.keys(m.args).some((key) => key !== 'action' && key !== 'ref')
    )
      return fail('request')
    const { view, ref, value, action, direction, url, commit } = m.args
    if (commit !== undefined && (op !== 'fill' || (commit !== 'enter' && commit !== 'comma')))
      return fail('request')
    if (typeof action !== 'string' || !/^[a-zA-Z0-9_-]{1,48}$/.test(action)) return fail('request')
    if (t.actions.includes(action)) return fail('duplicate')
    if (t.actions.length >= (t.maxActions ?? defaults.maxActions)) return fail('limit')
    const seen = this.observation
    if (!seen) return fail('stale')
    let control: Control | undefined
    if (op === 'open' || op === 'scroll') {
      if (view !== seen.page.view) return fail('stale')
      if (op === 'open' && !safeNavigation(url, t.origin)) return fail('scope')
      if (op === 'scroll' && direction !== 'up' && direction !== 'down') return fail('request')
    } else {
      control = seen.page.controls.find((c) => c.ref === ref)
      if (!control) return fail('stale')
      if ((op === 'fill' || op === 'select') && !safeValue(value)) return fail('scope')
      if (!allowsRole(op, control.role)) return fail('scope')
      if (
        control.role === 'terminal' &&
        (this.batching ||
          commit !== undefined ||
          (op === 'fill' &&
            (typeof value !== 'string' || !value || /[\x00-\x1f\x7f-\x9f\u2028\u2029]/u.test(value))))
      )
        return fail('blocked')
      if (op === 'select' && control.role !== 'select' && !control.options?.includes(String(value)))
        return fail('scope')
    }
    const direct = op === 'click' && m.args.inputMode === 'cdp'
    // Keep a positive account choice for a later read-only check, including
    // a one-step batch. It must never turn a submitter into an ordinary click.
    const choice =
      op === 'click' && control?.accountSwitch && !control.submitter
        ? { account: control.label }
        : undefined
    const expected =
      m.id === this.batching && evidence(m.args.expected) ? m.args.expected : direct ? undefined : choice
    const submission = op === 'click' && control && isSubmission(control, expected)
    if (t.pendingSubmission || t.pendingUpload) return fail('unknown')
    if (submission && expected && !('submitted' in expected)) return fail('blocked')
    if (direct && (submission || expected)) return fail('blocked')
    // A timeout alone never queues another gesture. Only a fresh, authorized
    // action can use this hint and the page must still match the same node.
    const retryView =
      op === 'click' &&
      !direct &&
      !submission &&
      !expected &&
      this.baseline?.timedOut &&
      !this.baseline.confirmedEffect &&
      this.baseline.mouse?.inputMode === 'dom' &&
      this.baseline.documentId === seen.documentId
        ? this.baseline.view
        : undefined
    if (
      submission &&
      m.id === this.batching &&
      ((this.baseline && !this.baseline.confirmedEffect) || m.args.unresolved)
    )
      return fail('unknown')
    let studioVideoId: string | undefined
    if (submission && control) {
      const draftScope = t.origin === studioOrigin ? undefined : await taskDigest(t, 'draft')
      guard()
      const before = await this.pages.execute(
        t.page,
        {
          mode: 'check',
          origin: t.origin,
          view: seen.page.view,
          ref: control.ref,
          inspect: true,
          submission: true,
          ...(draftScope ? { draftScope } : {}),
        },
        guard,
        seen.documentId,
      )
      guard()
      if (!before.ok) return fail(before.code ?? 'stale')
      if (before.documentId !== seen.documentId) return fail('stale')
      const publication = before.binding && (await publicationDigest(t, before.binding))
      guard()
      if ((before.binding && !publication) || (!publication && t.submittedItems?.length))
        return fail('stale')
      if (publication && t.submittedItems?.includes(publication)) return fail('duplicate')
      const binding = {
        view: seen.page.view,
        documentId: seen.documentId,
        ...(publication ? { publication } : {}),
      }
      if (t.origin === studioOrigin) {
        studioVideoId = before.studioVideoId
        if (!studioVideoId || !videoIdPattern.test(studioVideoId)) return fail('stale')
        const studio = await taskDigest(t, studioVideoId)
        guard()
        if (t.submittedVideos?.includes(studio)) return fail('duplicate')
        t.pendingSubmission = { studio, ...binding }
      } else {
        const { draftDigest } = before
        if (draftDigest !== undefined && !/^[a-f0-9]{64}$/.test(draftDigest)) return fail('stale')
        if (draftDigest && t.submittedDrafts?.includes(draftDigest)) return fail('duplicate')
        t.pendingSubmission = {
          receipt: true,
          ...binding,
          ...(draftDigest ? { draftDigest } : {}),
          ...(before.editorPath === true ? { editorPath: true } : {}),
        }
      }
    }
    t.lastOperation = { op, phase: 'unknown', done: (this.progress?.step ?? 1) - 1 }
    // Reserve the unique action before dispatch. On failure it stays spent.
    if (choice || (expected && 'account' in expected)) this.assetReference.clear()
    this.observation = undefined
    this.baseline = undefined
    t.actions.push(action)
    await this.save(false)
    guard()
    this.show(t, op === 'scroll' ? (direction === 'down' ? 'down' : 'up') : op === 'enter' ? 'fill' : op)
    const watch =
      m.autoVerify === true &&
      !submission &&
      !expected &&
      !control?.accountSwitch &&
      (op === 'open' || op === 'hover' || op === 'click')
    this.fillId = random(12)
    const result = await this.pages
      .execute(
        t.page,
        {
          mode: op,
          expected,
          ...(watch ? { watch: true } : {}),
          ...(op === 'fill' || op === 'select' || op === 'click' || op === 'hover'
            ? {
                settle: {
                  interval: protocolLimits.readRetryMs,
                  budget: Math.max(
                    0,
                    Math.min(
                      latest - Date.now(),
                      this.pageBudget,
                      protocolLimits.injectionMs - protocolLimits.timeoutSnapshotMs,
                    ),
                  ),
                },
              }
            : {}),
          ...(direct ? { forcePointer: true } : {}),
          ...(submission ? { submission: true } : {}),
          ...(studioVideoId ? { studioVideoId } : {}),
          ...(retryView ? { retryView } : {}),
          origin: t.origin,
          view: seen.page.view,
          ref: typeof ref === 'string' ? ref : undefined,
          value: typeof value === 'string' ? value : undefined,
          commit,
          fillId: this.fillId,
          direction: direction === 'down' ? 'down' : 'up',
        },
        guard,
        seen.documentId,
        op === 'open' ? String(url) : undefined,
      )
      .finally(() => {
        this.fillId = undefined
      })
    guard()
    const mouse = mouseEvidence(result)
    const receipt =
      op === 'fill' && control?.role !== 'terminal'
        ? tagReceipt(value, result, commit, control?.label)
        : undefined
    const tags = receipt?.tags
    // For clicks these rejections happen before el.click(). Never clear a
    // reservation on a transport failure or on an ambiguous later response.
    if (
      submission &&
      !result.ok &&
      (result.code === 'stale' || result.code === 'blocked' || result.code === 'duplicate')
    )
      delete t.pendingSubmission
    if (result.code === 'stale') {
      this.show(t)
      return { ...fail('stale'), ...tags, ...mouse }
    }
    if (!result.ok || (receipt && !receipt.confirmed)) {
      this.show(t)
      return {
        ...this.status(),
        ...tags,
        ...mouse,
        ...(result.issues ? { issues: result.issues } : {}),
        ...fail(result.code ?? 'unconfirmed'),
      }
    }
    if (op === 'scroll' && result.scroll && !scrolled(result.scroll)) {
      this.show(t)
      return { ...this.status(), scroll: result.scroll }
    }
    const index = this.progress?.step ?? 1
    const terminal = control?.role === 'terminal'
    const dispatched = terminal || op === 'click' || op === 'hover' || op === 'open'
    t.lastOperation = {
      op,
      phase: submission
        ? 'unknown'
        : dispatched
          ? 'dispatched'
          : op === 'scroll'
            ? 'ready'
            : 'committed',
      done: index,
      ...(dispatched ? { dispatched: [index] } : {}),
    }
    this.settle(t)
    this.preview = {
      action: op,
      direction: op === 'scroll' ? (direction === 'down' ? 'down' : 'up') : undefined,
      sequence: ++this.seq,
      time: Date.now(),
      boxes: this.preview?.boxes ?? [],
      aspect: seen.page.aspect,
      target: result.target,
      lines: this.preview?.lines,
    }
    this.record(t, op === 'scroll' ? (direction === 'down' ? 'down' : 'up') : op)
    if (!this.progress) this.hooks.changed('activity')
    if (terminal) {
      // An empty helper, a prompt or arbitrary page text is never command evidence.
      this.baseline = undefined
      return { ...this.status(), code: 'dispatched' }
    }
    if (dispatched || expected) {
      // Keep only the evidence needed if the caller chooses to run expect.
      this.baseline = {
        text: seen.incompleteText ? undefined : seen.page.text,
        condition: expected ?? choice,
        localIdentity: result.localIdentity,
        view: seen.page.view,
        documentId: seen.documentId,
        viewport: seen.viewport,
        mouse,
      }
      if (
        dispatched &&
        watch &&
        result.effectWatch &&
        !mouse.pointerPhase &&
        (op === 'open'
          ? 'destination' in result.effectWatch
          : mouse.inputMode && (op !== 'hover' || 'control' in result.effectWatch))
      ) {
        const effect = await this.observeEffect(
          t,
          result.effectWatch,
          seen.page.view,
          seen.documentId,
          guard,
          latest,
        )
        guard()
        if (effect) {
          if (this.batching) this.baseline = undefined
          else this.baseline.confirmedEffect = true
          return { ...this.status(), ...mouse, code: 'ready', effect, dispatched: [index] }
        }
      }
      if (dispatched) return { ...this.status(), ...mouse, code: 'dispatched' }
    }
    return result.scroll ? { ...this.status(), scroll: result.scroll } : { ...this.status(), ...tags }
  }

  // This is a navigation, never a probe that can outlive a wait. Reserve it
  // before dispatch, including across disconnects, and pin it to the document
  // that originally sent Publish. The isolated reader rechecks the list again.
  private async refreshStudio(t: Task, videoId: string, guard: Guard) {
    const pending = t.pendingSubmission
    const check = this.checking
    if (
      !check ||
      !t.page ||
      !t.interact ||
      t.origin !== studioOrigin ||
      t.pendingUpload ||
      typeof pending !== 'object' ||
      !('studio' in pending) ||
      pending.refreshed ||
      Date.now() >= check.until
    )
      return
    pending.refreshed = true
    await this.save(false)
    guard()
    if (Date.now() >= check.until) return
    this.observation = undefined
    check.refreshId = random(12)
    try {
      await this.pages.execute(
        t.page,
        {
          mode: 'refreshStudio',
          origin: t.origin,
          view: pending.view,
          studioVideoId: videoId,
          refreshId: check.refreshId,
          deadline: check.until,
        },
        guard,
        pending.documentId,
      )
    } catch (e) {
      // A GET can replace its own execution context before the reply arrives.
      // Never retry it. Only new observations can prove the outcome.
      if (e instanceof Unsafe && e.reason !== 'unknown' && e.reason !== 'loading') throw e
    } finally {
      delete check.refreshId
    }
    guard()
  }

  // Both grants must be current and must address distinct tabs of this exact
  // origin. Only the read-only source can supply rows. Never send either
  // grant, an item ID, or data from one page to the other document.
  private resultSource(owner: Task, id: string, grant: unknown) {
    const source = this.hooks.source?.(id)
    const task = source?.task
    if (
      !source ||
      source === this ||
      !task ||
      task.id !== id ||
      task.grant !== grant ||
      task.interact ||
      task.origin !== owner.origin ||
      !task.page ||
      task.page.tab === owner.page?.tab ||
      task.pendingUpload ||
      task.pendingSubmission
    )
      return
    const generation = source.fence,
      round = task.round,
      loads = source.loads,
      page = task.page
    let documentId: string | undefined,
      changed = false
    const valid = () =>
      this.hooks.source?.(id) === source &&
      source.task === task &&
      !changed &&
      source.loads === loads &&
      source.fence === generation &&
      task.round === round &&
      !expired(task) &&
      task.phase === 'running' &&
      task.page === page &&
      task.origin === owner.origin &&
      !task.interact &&
      task.grant === grant
    if (!valid()) return
    return {
      valid,
      read: async (signal: AbortSignal, end: number, resource: boolean) => {
        if (!valid() || source.queued || source.checking || source.batching) return
        let result: (PageOutput & { documentId: string }) | undefined
        await source
          .serial(async () => {
            if (!valid()) return
            const guard = () => {
              if (!valid()) throw new Unsafe('interrupted')
            }
            result = await source.probe(
              task,
              {
                mode: 'check',
                origin: task.origin,
                view: '',
                ...(resource ? { resourceRows: true as const } : { publication: 'rows' as const }),
              },
              guard,
              signal,
              end,
            )
          })
          .catch(() => {})
        if (documentId && result && result.documentId !== documentId) changed = true
        documentId ??= result?.documentId
        if (valid()) return result
        return
      },
    }
  }

  // An interactive task is deliberately never an independent read source.
  // Diagnose that case only after validating the source's own grant and
  // scope; a caller without a valid source grant learns nothing extra.
  private sourceIssue(owner: Task, id: unknown, grant: unknown) {
    const source = typeof id === 'string' ? this.hooks.source?.(id) : undefined
    const task = source?.task
    if (
      source &&
      source !== this &&
      task &&
      task.id === id &&
      task.grant === grant &&
      task.origin === owner.origin &&
      task.page &&
      task.page.tab !== owner.page?.tab &&
      task.phase === 'running' &&
      !expired(task) &&
      !task.pendingUpload &&
      !task.pendingSubmission &&
      task.interact
    )
      return 'source_readonly_required' as const
    return 'source_changed' as const
  }

  private async expect(
    m: Request,
    latest = Infinity,
    automatic?: 'submission' | 'upload',
  ): Promise<Reply> {
    const t = this.task
    if (!t || t.id !== m.task || t.grant !== m.grant || !t.page) return fail('task')
    if (this.checking || this.queued) return fail('busy')
    if (t.phase !== 'running') return fail('stale')
    // Only a batch can check a control. Its pre-action read knew the target
    // before filtering the snapshot down to the clicked control.
    const batch = m.id === this.batching
    const resume = !!automatic || (!batch && m.args.resume === true)
    // Only the authenticated task can supply the binding. No condition,
    // filename or URL from the caller can replace the original evidence.
    const upload = t.pendingUpload
    const submission = typeof t.pendingSubmission === 'object' ? t.pendingSubmission : undefined
    const from = m.args.from
    const source = typeof from === 'string' ? this.resultSource(t, from, m.args.sourceGrant) : undefined
    if (
      from !== undefined &&
      (!source ||
        (!submission?.publication && !upload) ||
        !resume ||
        batch ||
        (upload &&
          (upload === true || upload.round !== t.round || upload.count !== 1 || !!upload.pinDraft)))
    )
      return {
        ...fail('stale'),
        issues: [
          !source
            ? this.sourceIssue(t, from, m.args.sourceGrant)
            : upload
              ? 'resource_missing'
              : 'publication_receipt_missing',
        ],
      }
    if (upload && !batch && !resume) return fail('stale')
    if (upload === true || t.pendingSubmission === true || (upload && submission))
      return { ...this.status(), ...fail('unknown') }
    const durable = upload ?? submission
    const baseline: typeof this.baseline = durable ? { ...durable, viewport: false } : this.baseline
    if (!baseline || (resume && !durable && !baseline.condition)) return fail('stale')
    const target = batch ? m.args.expected : resume ? baseline.condition : m.args.text
    const expected = isExpectation(target) ? target : undefined
    const seconds =
      automatic && !expected
        ? Math.min(this.limits.expectSeconds, protocolLimits.injectionMs / 1000)
        : m.args.useDefault === true
          ? this.limits.expectSeconds
          : m.args.seconds
    if (!expected && !(durable && resume)) return fail('request')
    const checkSubmission =
      submission && (resume || (batch && evidence(expected) && 'submitted' in expected))
    if (!validLimit('expectSeconds', seconds)) return fail('request')
    const unmatched = checkSubmission
      ? 'submitted'
      : upload
        ? 'uploaded'
        : evidence(expected)
          ? evidenceKind(expected)
          : expected
    // A standalone check did not know what to look for before dispatch.
    // A truncated baseline cannot establish that the text is new.
    if (!batch && !resume) {
      if (evidence(baseline.condition)) return fail('stale')
      if (typeof expected !== 'string') return fail('request')
      if (baseline.text === undefined || baseline.text.includes(expected)) return fail('stale')
    }
    baseline.condition = expected
    delete baseline.timedOut
    const generation = this.fence,
      end = automatic
        ? Math.min(Date.now() + seconds * 1000, latest)
        : Math.min(Date.now(), latest) + seconds * 1000
    const guard = this.guard(t, generation)
    const abort = new AbortController()
    this.checking = { id: m.id, until: end, abort }
    t.phase = 'verify'
    this.show(t, 'verify')
    try {
      // Save the dispatch count before the first potentially long wait.
      // No labels, input values, conditions or page text leave memory.
      if (batch || automatic)
        await this.serial(async () => {
          guard()
          await this.save(false)
        })
      // Only while an explicit expectation is pending. Yield between checks so
      // takeover and stop can cancel immediately without waiting for timeout.
      const window = this.observations(end, guard)
      const verification = new Verification(
        t,
        baseline.documentId,
        expected,
        resume,
        !!checkSubmission,
        m.autoVerify === true || (!!upload && resume),
        !!source,
      )
      // A probe that races the deadline can erase the last useful
      // diagnostic. Keep only a non-final observation from this load.
      // The verifier never reads this copy to advance an operation.
      let reportEpoch = this.loads
      let diagnostic: Verification['report']
      const report = (completed = false) => {
        const evidence = completed ? verification.report : diagnostic
        return evidence && reportEpoch === this.loads && (!source || source.valid()) ? { evidence } : {}
      }
      const identity = evidence(expected) && 'account' in expected
      const diagnostics = () =>
        window.issuesAt(this.loads) ?? (identity ? ['identity_loading' as const] : undefined)
      while (Date.now() <= end) {
        const loads = this.loads
        let reply: Reply | undefined
        await this.serial(async () => {
          guard()
          if (t.phase !== 'verify' || !t.page) throw new Unsafe('interrupted')
          try {
            const observeOwner = () =>
              this.probe(
                t,
                {
                  origin: t.origin,
                  mode: 'check',
                  view: baseline.view ?? '',
                  viewport: baseline.viewport,
                  expected,
                  ...(upload
                    ? {
                        uploadCount: upload.count,
                        resumeUpload: resume,
                        pinDraft: upload.pinDraft,
                        observeUpload: true as const,
                      }
                    : {}),
                  ...(checkSubmission ? { submission: true } : {}),
                  ...(source && checkSubmission
                    ? { publication: 'receipt' as const }
                    : checkSubmission && submission?.publication
                      ? { publication: 'bound' as const }
                      : {}),
                },
                guard,
                abort.signal,
                end,
              )
            let result = await observeOwner()
            guard()
            if (!result && Date.now() >= end) return
            if (upload && resume && result) window.recordIssues(loads, result.issues)
            if (!source && checkSubmission && submission?.publication && result?.ok) {
              window.recordIssues(loads, [
                result.acknowledgement || result.issues?.includes('public_row_missing')
                  ? 'public_row_missing'
                  : 'publication_receipt_missing',
              ])
            }
            if (identity && result) {
              if (loads !== this.loads) {
                verification.reset()
                return
              }
              if (baseline.localIdentity && result.documentId !== baseline.documentId) {
                verification.reset()
                window.recordIssues(loads, ['identity_scope_changed'])
                return
              }
              window.recordIssues(loads, result.issues)
            }
            if (result?.pinObject) await this.rememberPinObject(t, result, guard)
            if (result?.uploadFacts?.resource) await this.rememberResource(t, result, guard)
            if (upload?.localAttachment && result) await this.protectAttachment(t, guard, result)
            if (
              source &&
              upload &&
              result?.uploadFacts?.resource &&
              upload.resourceDigest &&
              !upload.independentRequired
            ) {
              // After asking for an independent check, a later single-page
              // signal must not erase a contrary or missing result.
              upload.independentRequired = true
              await this.save(false)
              guard()
            }
            let rows =
              source && (result?.acknowledgement || result?.uploadFacts?.resource)
                ? await source.read(abort.signal, end, !!upload)
                : undefined
            guard()
            // Seal both sides. A late denial or replacement in the editor
            // while the result tab was being read invalidates this pair.
            if (rows && result && source?.valid()) {
              if (upload?.localAttachment) await this.protectAttachment(t, guard, result, rows)
              const seal = await observeOwner()
              guard()
              if (upload?.localAttachment && seal) await this.protectAttachment(t, guard, seal)
              if (
                !seal ||
                seal.documentId !== result.documentId ||
                JSON.stringify([
                  seal.acknowledgement,
                  seal.uploadFacts,
                  seal.verified,
                  seal.issues,
                  seal.ok,
                  seal.code,
                ]) !==
                  JSON.stringify([
                    result.acknowledgement,
                    result.uploadFacts,
                    result.verified,
                    result.issues,
                    result.ok,
                    result.code,
                  ])
              ) {
                verification.reset()
                if (!seal && Date.now() >= end) return
                diagnostic = undefined
                window.recordIssues(loads, ['source_changed'])
                return
              }
              result = seal
              if (verification.confirming) {
                const checked = await source.read(abort.signal, end, !!upload)
                guard()
                if (upload?.localAttachment && checked && source.valid())
                  await this.protectAttachment(t, guard, result, checked)
                if (!checked || JSON.stringify(checked) !== JSON.stringify(rows)) {
                  verification.reset()
                  if (!checked && Date.now() >= end) return
                  diagnostic = undefined
                  window.recordIssues(loads, ['source_changed'])
                  if (source.valid()) return
                  rows = undefined
                } else rows = checked
              }
            }
            if (source && loads !== this.loads) {
              verification.reset()
              window.recordIssues(this.loads, ['source_changed'])
              return
            }
            const decision = await verification.observe(result, rows)
            reportEpoch = loads
            diagnostic = decision ? undefined : verification.report
            guard()
            if (upload && verification.issue && !source)
              window.recordIssues(loads, [...new Set([...(result?.issues ?? []), verification.issue])])
            if (source) {
              if (!source.valid()) {
                t.phase = 'running'
                this.show(t)
                reply = { ...this.status(), ...fail('stale'), issues: ['source_changed'] }
                return
              }
              if (upload) {
                if (
                  verification.issue === 'resource_rejected' &&
                  !upload.resourceRejected &&
                  !upload.localVeto &&
                  t.pendingUpload === upload &&
                  upload.independentRequired
                ) {
                  upload.resourceRejected = true
                  await this.save(false)
                  guard()
                }
                window.recordIssues(loads, [
                  ...new Set([
                    ...(result?.issues ?? []),
                    ...(verification.issue ? [verification.issue] : []),
                  ]),
                ])
              } else if (result?.ok)
                window.recordIssues(loads, [
                  result.acknowledgement ? 'public_row_missing' : 'publication_receipt_missing',
                ])
            }
            if (Date.now() > end) return
            if (motionFor(t) === 'loading' && result) this.show(t, 'verify')
            if (!decision) {
              if (verification.confirming) window.progress()
              return
            }
            const { kind } = decision
            if (kind === 'refresh') {
              if (automatic) return
              await this.refreshStudio(t, decision.videoId, guard)
              window.progress()
              return
            }
            if (kind === 'attached') {
              // A matching preview is useful to the caller but cannot lift a
              // write hold. Persist this obligation before answering, including
              // when the file picker disappeared during an automatic check.
              if (!upload || upload !== t.pendingUpload) throw new Unsafe('interrupted')
              upload.localAttachment = true
              upload.independentRequired = true
              t.phase = 'running'
              this.show(t)
              await this.save(false)
              guard()
              reply = {
                ...this.status(),
                ...report(true),
                ...fail('unknown'),
                outcome: 'unknown',
                selected: upload.count,
                issues: [
                  'upload_unconfirmed',
                  upload.resourceDigest ? 'resource_row_missing' : 'resource_missing',
                ],
              }
              return
            }
            const release =
              kind === 'submitted' || (kind === 'failed' && decision.code === 'submission_failed')
                ? 'pendingSubmission'
                : kind === 'uploaded' || (kind === 'failed' && decision.code === 'upload_failed')
                  ? 'pendingUpload'
                  : undefined
            if (release) {
              const state = kind === 'failed' ? fail(decision.code) : { ok: true, outcome: kind }
              const committed = await this.resolvePending(
                t,
                release,
                checkpoint('expect', state, t.lastOperation),
                guard,
                source ? () => source.valid() && loads === this.loads : undefined,
              )
              guard()
              if (!committed) {
                t.phase = 'running'
                this.show(t)
                reply = { ...this.status(), ...fail('stale'), issues: ['source_changed'] }
                return
              }
            }
            if (kind === 'failed') {
              if (release) this.baseline = undefined
              t.phase = 'running'
              this.show(t)
              if (!release) await this.save(false)
              guard()
              reply = { ...this.status(), ...report(true), ...fail(decision.code) }
              return
            }
            this.baseline = undefined
            t.phase = 'running'
            setMotion(t, 'verify')
            this.settle(t)
            if (release) {
              this.record(t, 'expect')
              this.hooks.changed()
            } else await this.save(true, 'expect')
            guard()
            reply = {
              ...this.status(),
              ...report(true),
              ...(upload ? { selected: upload.count } : {}),
              ...baseline.mouse,
              code: 'ready',
              outcome: kind,
              ...('publicRow' in decision && decision.publicRow ? { publicRow: true } : {}),
              ...('videoId' in decision
                ? { videoId: decision.videoId, visibility: 'public' as const }
                : {}),
              ...('urls' in decision ? { urls: decision.urls } : {}),
              ...('sameDraft' in decision ? { sameDraft: decision.sameDraft } : {}),
            }
          } catch (e) {
            if (why(e) !== 'loading' && why(e) !== 'page_unavailable') throw e
            verification.reset()
            if (Date.now() < end) diagnostic = undefined
            if (generation === this.fence && motionFor(t) !== 'loading') this.show(t, 'loading')
          }
        })
        guard()
        if (reply) return reply
        // Probe once at the end of the last backoff instead of sleeping
        // through the entire tail of the configured expectation window.
        if (!(await window.next(loads))) break
      }
      guard()
      // No retries, no actions, and no stale fallback to the pre-click page.
      if (automatic) {
        t.phase = 'running'
        this.show(t)
        return { ...fail('timeout'), ...report(), issues: diagnostics() }
      }
      const snapshot = await this.inspect(
        t,
        'read',
        { offset: 0, viewport: baseline.viewport },
        abort.signal,
        Date.now() + protocolLimits.timeoutSnapshotMs,
      )
      guard()
      t.phase = 'running'
      baseline.timedOut = true
      this.show(t)
      const observedIssues = diagnostics()
      return {
        ...this.status(),
        ...baseline.mouse,
        ...report(),
        ...(snapshot.page ? compact(snapshot.page) : { readError: snapshot.code }),
        ...fail('timeout'),
        ...(observedIssues?.length ? { issues: observedIssues } : {}),
        unmatched,
        seconds,
      }
    } catch (e) {
      // Only the separate close/stop reply can say whether the task ended.
      if (abort.signal.reason === 'ending') return { ...fail('cancelled'), unmatched, seconds }
      if (abort.signal.reason === 'cancelled')
        return { ...this.status(), ...fail('cancelled'), unmatched, seconds }
      if (generation === this.fence) await this.interrupt(why(e))
    } finally {
      abort.abort()
      this.checking = undefined
    }
    return { ...this.status(), ok: false, code: 'manual' }
  }
}
