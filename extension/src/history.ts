import { day, defaults, limits, retention, timerMax, type Limits } from './limits.js'
import { safeAgentName } from './driver.js'
import { hostname } from './sites.js'
import { random, type ArchiveRow, type RecordedStep, type Step, type Task } from './protocol.js'

const cleanupRetryMs = 30_000
const kinds = new Set<Step>([
  'open',
  'click',
  'hover',
  'enter',
  'fill',
  'upload',
  'select',
  'up',
  'down',
  'read',
  'expect',
  'pause',
  'take',
  'give',
  'resume',
])
type Trace = { count: number; steps: RecordedStep[] }
type Entry = Omit<ArchiveRow, 'last'> & Trace
type Save = (data: { activityDays: number; activityHistory: Entry[]; limits?: Limits }) => Promise<void>

function label(value: unknown) {
  return safeAgentName(value) ? value : undefined
}

export function validDays(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= retention.max
}

// Treat even local data as untrusted. Reconstruct every field, never spread a
// Task or a stored object across the boundary to persistent history.
function decode(raw: unknown, now: number): Entry | undefined {
  if (!raw || typeof raw !== 'object') return
  const { domain, key, agent, name, count, ended, steps, unresolved } = raw as Entry
  if (
    typeof key !== 'string' ||
    !/^[a-f0-9]{16}$/.test(key) ||
    !domain ||
    hostname(domain) !== domain ||
    !Number.isSafeInteger(ended) ||
    ended <= 0 ||
    ended > now ||
    !Array.isArray(steps) ||
    !steps.length ||
    steps.length > limits.historySteps.max ||
    !Number.isSafeInteger(count) ||
    count < steps.length ||
    !steps.every(
      (s) =>
        Array.isArray(s) &&
        s.length === 2 &&
        Number.isSafeInteger(s[0]) &&
        s[0] > 0 &&
        s[0] <= ended &&
        kinds.has(s[1]),
    )
  )
    return
  return {
    key,
    domain,
    agent: label(agent),
    name: label(name),
    count,
    ended,
    ...(unresolved === 'upload' || unresolved === 'submission' ? { unresolved } : {}),
    steps: steps.map(([time, kind]) => [time, kind]),
  }
}

// Live events are bounded, memory-only, and never participate in authorization.
// Serialize just terminal snapshots and explicit privacy edits. A slow or failed
// history write cannot stall a handoff, extend a grant, or replay an action.
export class ActivityHistory {
  days = retention.initial
  limits: Limits = defaults
  problem = false
  private live = new WeakMap<Task, Trace>()
  private entries: Entry[] = []
  private queue = Promise.resolve()
  private expiry?: ReturnType<typeof setTimeout>

  constructor(
    private save: Save,
    private changed: () => void,
  ) {}

  restore(days: unknown, raw: unknown, options: Limits = defaults) {
    this.limits = options
    this.days = days === undefined ? retention.initial : validDays(days) ? days : 0
    const now = Date.now()
    const keys = new Set<string>()
    const decoded: Entry[] = []
    let rewritten = false
    if (this.days && Array.isArray(raw)) {
      for (const item of raw.slice(0, this.limits.historyRows)) {
        const row = decode(item, now)
        if (!row || keys.has(row.key) || row.ended <= now - this.days * day) continue
        keys.add(row.key)
        // Chrome is free to reorder object keys. Avoid rewriting a full,
        // valid history on every service worker startup.
        if (
          Object.keys(item).some((key) => !Object.hasOwn(row, key)) ||
          item.agent !== row.agent ||
          item.name !== row.name
        )
          rewritten = true
        if (row.steps.length > this.limits.historySteps) {
          row.steps = row.steps.slice(-this.limits.historySteps)
          rewritten = true
        }
        decoded.push(row)
      }
    }
    this.entries = decoded.sort((a, b) => b.ended - a.ended)
    this.schedule()
    if (raw !== undefined && (!Array.isArray(raw) || rewritten || raw.length !== decoded.length))
      void this.enqueue(() => this.prune(true))
  }

  get rows(): ArchiveRow[] {
    const after = Date.now() - this.days * day
    return this.entries
      .filter((r) => r.ended > after)
      .map(({ steps, ...row }) => ({
        ...row,
        last: steps.at(-1)![1],
      }))
  }

  lookup(key: string) {
    return this.entries.find((row) => row.key === key && row.ended > Date.now() - this.days * day)?.steps
  }

  current(task: Task) {
    return this.live.get(task)
  }

  record(task: Task, kind: Step) {
    if (!this.days || !task.page || !kinds.has(kind)) return
    let trace = this.live.get(task)
    if (!trace) {
      trace = { count: 0, steps: [] }
      this.live.set(task, trace)
    }
    trace.count++
    if (trace.steps.length >= this.limits.historySteps) trace.steps.shift()
    trace.steps.push([Date.now(), kind])
  }

  finish(task: Task) {
    const trace = this.live.get(task)
    if (!trace) return
    this.live.delete(task)
    const domain = hostname(task.origin)
    if (!domain || !this.days || !trace.steps.length) return
    const entry: Entry = {
      key: random(8),
      domain,
      agent: label(task.agent),
      name: label(task.name),
      count: trace.count,
      ended: Date.now(),
      ...(task.pendingSubmission
        ? { unresolved: 'submission' }
        : task.pendingUpload
          ? { unresolved: 'upload' }
          : {}),
      steps: trace.steps,
    }
    const generation = this.live
    void this.enqueue(async () => {
      if (!this.days || generation !== this.live) return
      const after = Date.now() - this.days * day
      if (entry.steps.length > this.limits.historySteps)
        entry.steps = entry.steps.slice(-this.limits.historySteps)
      const next = [entry, ...this.entries]
        .filter((r) => r.ended > after)
        .slice(0, this.limits.historyRows)
      await this.store(next, this.days)
    })
  }

  configure(days: number, clear: boolean, options?: Limits, active?: () => Task[]) {
    if (!validDays(days)) return Promise.reject(Error('days'))
    return this.enqueue(async () => {
      const after = Date.now() - Math.min(this.days, days) * day
      const reset = clear || !days
      const { historyRows, historySteps } = options ?? this.limits
      const next = reset
        ? []
        : this.entries
            .filter((r) => r.ended > after)
            .slice(0, historyRows)
            .map((r) =>
              r.steps.length <= historySteps ? r : { ...r, steps: r.steps.slice(-historySteps) },
            )
      await this.store(next, days, reset, options, active)
    })
  }

  // MV3 may sleep past a timer. Startup also prunes, and readers check age
  // synchronously so sleeping past a deadline never exposes expired entries.
  private schedule(retry = false) {
    clearTimeout(this.expiry)
    this.expiry = undefined
    const oldest = this.entries.at(-1)
    const wait = retry
      ? cleanupRetryMs
      : oldest && Math.max(1, oldest.ended + this.days * day - Date.now())
    if (wait === undefined) return
    const timer = setTimeout(
      () => {
        void this.enqueue(async () => {
          // A successful privacy edit may have cleared the timer after it
          // already queued this work. Never revive the superseded cleanup.
          if (this.expiry !== timer) return
          this.expiry = undefined
          await this.prune(retry)
        })
      },
      Math.min(wait, timerMax),
    )
    this.expiry = timer
  }

  private async prune(force = false) {
    const next = this.entries.filter((r) => r.ended > Date.now() - this.days * day)
    if (!force && next.length === this.entries.length) return this.schedule()
    try {
      await this.store(next, this.days)
    } catch (error) {
      // A rejected storage write did not remove the expired rows from disk.
      // Retry only cleanup, from the latest state (including an empty list).
      // A low-frequency timer avoids a busy loop on an expired oldest row.
      this.schedule(true)
      throw error
    }
  }

  private async store(
    entries: Entry[],
    days: number,
    reset = false,
    options?: Limits,
    active?: () => Task[],
  ) {
    await this.save({
      activityDays: days,
      activityHistory: entries,
      ...(options && { limits: options }),
    })
    if (options) {
      this.limits = options
      for (const task of active?.() ?? []) {
        const trace = this.live.get(task)
        if (trace && trace.steps.length > options.historySteps)
          trace.steps = trace.steps.slice(-options.historySteps)
      }
    }
    if (reset) this.live = new WeakMap()
    this.entries = entries
    this.days = days
    this.problem = false
    this.schedule()
    this.changed()
  }

  private enqueue(work: () => Promise<void>) {
    const run = this.queue.then(work)
    this.queue = run.catch(() => {
      this.problem = true
      this.changed()
    })
    return run
  }
}
