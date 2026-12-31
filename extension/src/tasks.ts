import { Unsafe, type PageBridge } from './browser.js'
import { Driver } from './driver.js'
import { defaults, expired, protocolLimits, type Limits } from './limits.js'
import {
  fail,
  isRequest,
  type Identity,
  type Intent,
  type Phase,
  type Reason,
  type Reply,
  type Step,
  type Task,
} from './protocol.js'

type ClosedTask = string | { id: string; unresolved: NonNullable<Reply['unresolved']> }
interface Hooks {
  limits?(): Limits
  minimizeOnReturn?(): boolean
  access(url: URL): 'auto' | 'ask' | 'attention' | 'blocked'
  save(id: string, task?: Task, ended?: Identity): Promise<void>
  record?(task: Task, step: Step): void
  returnReceipt?(task: Task, ticket: string): void
  archive?(task: Task): void
  finished?(task: Task): void
  saveFinished?(ids: ClosedTask[]): Promise<void>
  changed(kind?: 'activity'): void
  notify(id: string, kind: 'approval' | 'manual'): void
}

const priority: Phase[] = ['human', 'manual', 'approval', 'paused', 'returned', 'verify', 'running']

// X and its legacy host share a signed-in account. This lock only restricts
// concurrent writers. It never widens either task's exact origin grant.
const accountSession = (origin: string) =>
  /^https?:\/\/(?:[a-z0-9-]+\.)*(?:x|twitter)\.com\.?(?::\d+)?$/.test(origin)

export class Tasks {
  private drivers = new Map<string, Driver>()
  private requests = new Map<string, Driver>()
  private taking = new Set<string>()
  // Concurrent authenticated callers share the one removal. Once it
  // finishes, retain only opaque IDs and any unresolved operation kind.
  private closing = new Map<string, { grant: string; result: Promise<Reply> }>()
  private finished = new Map<string, ClosedTask>()

  private finishReceipt(id: string) {
    const record = this.finished.get(id)
    return typeof record === 'object' ? { unresolved: record.unresolved } : {}
  }

  constructor(
    private pages: PageBridge,
    private hooks: Hooks,
    private version: string,
  ) {}

  get limits() {
    return this.hooks.limits?.() ?? defaults
  }
  get canStart() {
    const { maxTasks } = this.limits
    // A pending start reserves its slot before the first asynchronous save.
    return maxTasks === 0 || this.drivers.size < maxTasks
  }
  async applyDuration(ids: readonly string[]) {
    await Promise.all(ids.map((id) => this.get(id)?.setDuration(this.limits.taskMinutes)))
  }
  get all() {
    return [...this.drivers.values()]
  }
  get list() {
    return this.all.flatMap((d) => (d.task ? [d.task] : []))
  }
  get first() {
    return this.list.sort((a, b) => priority.indexOf(a.phase) - priority.indexOf(b.phase))[0]
  }
  get busy() {
    return this.drivers.size > 0
  }
  isTaking(id: string) {
    return this.taking.has(id)
  }
  get(id: string) {
    return this.drivers.get(id)
  }
  private add(id: string, current?: Task) {
    const driver: Driver = new Driver(
      this.pages,
      {
        limits: () => this.limits,
        minimizeOnReturn: this.hooks.minimizeOnReturn,
        access: (url) => this.hooks.access(url),
        source: (other) =>
          this.taking.has(other) || this.closing.has(other) ? undefined : this.get(other),
        sessionBusy: (origin) =>
          accountSession(origin) &&
          this.list.some(
            (t) =>
              t.id !== id &&
              (t.interact || t.phase === 'human' || this.taking.has(t.id)) &&
              accountSession(t.origin),
          ),
        record: (task, step) => this.hooks.record?.(task, step),
        finished: (task) => this.hooks.finished?.(task),
        returnReceipt: this.hooks.returnReceipt,
        save: async (task) => {
          const ended = task ? undefined : current
          current = task
          try {
            await this.hooks.save(id, task, ended?.page)
            if (ended?.page) this.hooks.archive?.(ended)
          } finally {
            if (!task && this.get(id) === driver) this.drivers.delete(id)
          }
        },
        changed: (kind) => {
          if (!driver.task && this.get(id) === driver) this.drivers.delete(id)
          this.hooks.changed(kind)
        },
        notify: (kind) => this.hooks.notify(id, kind),
      },
      this.version,
    )
    this.drivers.set(id, driver)
    return driver
  }

  async recover(saved: Task[], receipts?: unknown) {
    // Session storage survives service worker restarts but not a new browser
    // session. A live task always takes precedence over a cached ID.
    if (Array.isArray(receipts)) {
      const live = new Set(saved.map((t) => t.id))
      for (const raw of receipts.slice(-protocolLimits.finishReceipts)) {
        const id = typeof raw === 'string' ? raw : raw?.id
        if (typeof id !== 'string' || !/^[0-9a-f]{12}$/.test(id) || live.has(id)) continue
        if (typeof raw === 'string' && !this.finished.has(id)) this.finished.set(id, id)
        else if (raw.unresolved === 'upload' || raw.unresolved === 'submission')
          this.finished.set(id, { id, unresolved: raw.unresolved })
      }
    }
    await Promise.all(saved.map((t) => this.add(t.id, t).recover(t)))
  }

  interrupt(reason: Reason, closed = false, match: (t: Task) => boolean = () => true) {
    return Promise.all(
      this.all.filter((d) => d.task && match(d.task)).map((d) => d.interrupt(reason, closed)),
    )
  }

  cancel(id: string) {
    return this.requests.get(id)?.cancelWait(id)
  }

  status() {
    const tasks = this.list.map(({ id, phase, round, reason, until, maxActions }) => ({
      expiresAt: until || null,
      maxActions: maxActions ?? defaults.maxActions,
      task: id,
      state: phase,
      round,
      reason,
    }))
    return {
      ok: true,
      ...(tasks.length === 1 ? tasks[0] : {}),
      state: this.first?.phase ?? ('idle' as const),
      tasks,
      taskCount: tasks.length,
      maxTasks: this.limits.maxTasks,
      taskMinutes: this.limits.taskMinutes,
      handoffScope: 'task',
      pauseOnTabSwitch: false,
      extensionVersion: this.version,
    }
  }

  async dispatch(msg: unknown): Promise<Reply> {
    if (!isRequest(msg)) return fail('request')
    if (!msg.task) {
      if (msg.args.finished === undefined) return this.status()
      const id = msg.args.finished
      return typeof id === 'string' && this.finished.has(id) && !this.get(id)
        ? { ok: true, task: id, alreadyFinished: true, kept: false, ...this.finishReceipt(id) }
        : fail('task')
    }
    const id = msg.task
    if (msg.op === 'finish') {
      const pending = this.closing.get(id)
      if (pending) {
        if (pending.grant !== msg.grant) return fail('task')
        const result = await pending.result
        return result.ok ? { ...result, alreadyFinished: true } : result
      }
      if (this.finished.has(id) && !this.get(id))
        return { ok: true, code: 'ended', kept: false, alreadyFinished: true, ...this.finishReceipt(id) }
    }
    let driver = this.get(msg.task)
    if (msg.op === 'start') {
      if (driver || this.closing.has(id) || this.finished.has(id) || !this.canStart) return fail('busy')
      driver = this.add(msg.task)
    }
    if (!driver) return fail('ended')
    if (
      (this.taking.has(msg.task) || driver.task?.phase === 'human') &&
      !['wait', 'handoff', 'status', 'stop'].includes(msg.op)
    )
      return fail('manual')
    // Revealing a running task and accepting an outstanding handoff have
    // separate credentials. Neither can approve a task or initiate a handoff.
    if (msg.op === 'cardTake' || msg.op === 'cardWatch') {
      const t = driver.task
      if (!t || t.grant !== msg.grant) return fail('task')
      if (Object.keys(msg.args).length !== 2 || t.round !== msg.args.round) return fail('stale')
      if (msg.op === 'cardWatch') {
        const current = driver.claimPreview(msg.args.preview)
        if (!current) return fail('stale')
        return this.watch(id, t.round, () => current() && !this.closing.has(id))
      }
      if (typeof msg.args.handoff !== 'string' || driver.cardHandoff !== msg.args.handoff)
        return fail('stale')
      return this.intent({ op: 'take', task: t.id, round: t.round }, msg.args.handoff)
    }
    this.requests.set(msg.id, driver)
    try {
      if (msg.op !== 'finish' || !msg.grant || driver.task?.grant !== msg.grant)
        return await driver.dispatch(msg)
      const result = driver.dispatch(msg)
      this.closing.set(id, { grant: msg.grant, result })
      try {
        const reply = await result
        if (reply.ok && reply.kept === false) {
          this.finished.set(id, reply.unresolved ? { id, unresolved: reply.unresolved } : id)
          if (this.finished.size > protocolLimits.finishReceipts)
            this.finished.delete(this.finished.keys().next().value!)
          // Failure to cache a receipt cannot undo a confirmed removal.
          // In that case only the in-memory receipt remains available.
          await this.hooks.saveFinished?.([...this.finished.values()]).catch(() => {})
        }
        return reply
      } finally {
        this.closing.delete(id)
      }
    } finally {
      this.requests.delete(msg.id)
      if (!driver.task && this.get(msg.task) === driver) this.drivers.delete(msg.task)
    }
  }

  // Watching never enters the driver queue, invalidates a control, or changes the owner.
  async watch(id: string, round: number, selected: () => boolean): Promise<Reply> {
    const task = this.get(id)?.task
    const page = task?.page
    if (!task || !page) return fail('stale')
    const guard = () => {
      if (
        !selected() ||
        this.get(id)?.task !== task ||
        task.page !== page ||
        task.round !== round ||
        expired(task) ||
        this.taking.has(id) ||
        task.phase === 'approval' ||
        task.reason === 'moved' ||
        task.reason === 'permission'
      )
        throw new Unsafe('interrupted')
    }
    try {
      guard()
      await this.pages.watch(page, guard)
      return { ok: true }
    } catch (e) {
      return fail(e instanceof Unsafe && e.reason === 'interrupted' ? 'stale' : 'window')
    }
  }

  async intent(msg: Intent, handoff?: string): Promise<Reply> {
    const target = this.get(msg.task)
    const t = target?.task
    if (!target || !t || msg.round !== t.round) return fail('stale')
    if (msg.op !== 'take') return target.intent(msg)
    if (
      this.taking.has(t.id) ||
      !t.page ||
      !['manual', 'running', 'verify', 'paused', 'returned'].includes(t.phase)
    )
      return fail('stale')
    // A second popup cannot preempt a takeover already draining this driver.
    // Other groups retain their queues, previews, references and return tickets.
    this.taking.add(t.id)
    try {
      return await target.intent(msg, handoff)
    } finally {
      this.taking.delete(t.id)
    }
  }
}
