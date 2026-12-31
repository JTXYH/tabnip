// User preferences belong to a Chrome profile. A zero lifetime is the user's
// explicit choice to keep a task until it ends, not a disabled permission check.
export const minute = 60_000
export const day = 24 * 60 * minute
export const timerMax = 2_147_483_647
export const retention = { initial: 7, max: 365, choices: [0, 1, 3, 7, 30, 90] }
export const durationChoices = [30, 60, 120, 240, 480, 1440, 0]
export const autoCloseDefault = true
export const readAutoClose = (value: unknown) => (typeof value === 'boolean' ? value : autoCloseDefault)
export const minimizeOnReturnDefault = true
export const readMinimizeOnReturn = (value: unknown) =>
  typeof value === 'boolean' ? value : minimizeOnReturnDefault

// Fixed protocol ceilings, independent of task duration and profile preferences.
// Keep the native transport timeout above each corresponding operation.
export const protocolLimits = {
  pairingMs: 2 * minute,
  queuedRequests: 8,
  // Bound protocol replay acknowledgements. No credentials, pages or
  // application history are retained after a successful finish.
  finishReceipts: 1024,
  batchBaseMs: 32_000,
  batchOverheadMs: 8_000,
  // An optional read after a failed check must fit inside the native reply window.
  timeoutSnapshotMs: 1_000,
  injectionMs: 3_000,
  readRetryMs: 100,
  readRetryMaxMs: 1_000,
  snapshotChars: 1600,
} as const

// Zero removes the profile's concurrency cap. Never allocate based on a
// configured count. The native bridge reserves capacity for control requests.
const concurrency = { min: 0, initial: 0, max: Number.MAX_SAFE_INTEGER } as const
const seconds = { min: 1, initial: 1000, max: 1000 } as const
export const limits = {
  taskMinutes: { min: 0, initial: 120, max: 525_600 },
  maxTasks: concurrency,
  maxClients: concurrency,
  maxActions: { min: 1, initial: 1000, max: 1000 },
  waitSeconds: seconds,
  expectSeconds: { ...seconds, initial: 10 },
  historyRows: { min: 1, initial: 200, max: 1000 },
  historySteps: { min: 1, initial: 48, max: 100 },
  sampleSeconds: { min: 1, initial: 3, max: 30 },
} as const

export type Limits = { -readonly [K in keyof typeof limits]: number }
export const limitKeys = Object.keys(limits) as Array<keyof Limits>
export function validLimit(key: keyof Limits, value: unknown): value is number {
  const { min, max } = limits[key]
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}

// Reject incomplete, out-of-range or unknown fields on save. Restore valid
// fields individually on upgrade, including an existing finite task limit.
export function readLimits(raw?: unknown, strict = false): Limits {
  const source = (typeof raw === 'object' && raw && !Array.isArray(raw) ? raw : {}) as Record<
    string,
    unknown
  >
  if (strict && Object.keys(source).length !== limitKeys.length) throw Error('settings')
  const values = {} as Limits
  for (const key of limitKeys) {
    const n = Object.hasOwn(source, key) ? source[key] : undefined
    if (validLimit(key, n)) values[key] = n
    else if (strict) throw Error('settings')
    else values[key] = limits[key].initial
  }
  return values
}
export const defaults = Object.freeze(readLimits())

export function deadline(started: number, minutes: number): number {
  return minutes === 0 ? 0 : started + minutes * minute
}

export function expired(task: { until: number }, now = Date.now()) {
  return task.until !== 0 && (!Number.isSafeInteger(task.until) || task.until <= now)
}
