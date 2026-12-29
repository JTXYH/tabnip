import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'

// The only transport is the paired native helper. No page, URL, label,
// control reference, field value or screenshot enters a card.
// Installation always registers this binary. The optional shell shortcut can
// be absent or owned by a different program.
const cli = join(homedir(), 'Library/Application Support/Tabnip/tabnip')
const hex = (value, n) => typeof value === 'string' && value.length === n && /^[0-9a-f]+$/.test(value)
const id = () => randomBytes(12).toString('hex')
const phases = new Set(['approval', 'running', 'verify', 'manual', 'paused', 'human', 'returned'])
const steps = new Set(['open', 'read', 'up', 'down', 'fill', 'click', 'select', 'upload', 'expect'])
const motions = new Set([...steps, 'idle', 'find', 'think', 'loading', 'verify', 'done'])
const batch = new Set(['open', 'read', 'click', 'scroll', 'select', 'fill', 'expect'])
const positive = (n) => Number.isSafeInteger(n) && n > 0
const maxBindings = 256 // per-process ceiling for abandoned views, not a task limit
export const refresh = Object.freeze({ min: 500, max: 1500, initial: 1000 })
export function interval(raw = process.env.TABNIP_CARD_INTERVAL_MS) {
  const value = Number(raw)
  return Number.isInteger(value) && value >= refresh.min && value <= refresh.max
    ? value
    : refresh.initial
}

export function run(args, body) {
  return new Promise((resolve) => {
    const child = execFile(cli, args, { timeout: 5000, maxBuffer: 16384 }, (_err, out) => {
      try {
        resolve(JSON.parse(out))
      } catch {
        resolve({ ok: false, code: 'offline' })
      }
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end(body ? JSON.stringify(body) : undefined)
  })
}

function fields(view, info) {
  const card = info.card
  if (!card || typeof card !== 'object') return { phase: 'upgrade' }
  const state = {
    session: view.session,
    round: info.round,
    phase: info.state,
    intervalMs: view.intervalMs,
  }
  if (info.state === 'running' || info.state === 'verify') {
    if (motions.has(card.activity)) state.activity = card.activity
    if (steps.has(card.latest)) state.latest = card.latest
    if (positive(card.count)) state.count = card.count
    const p = card.progress
    if (positive(p?.step) && positive(p.total) && p.step <= p.total && batch.has(p.op))
      state.progress = { step: p.step, total: p.total, op: p.op }
  } else if (['manual', 'paused'].includes(info.state)) {
    if (['confirm', 'login', 'blocked'].includes(info.reason)) state.reason = info.reason
  }
  return state
}

// Each widget is pinned to the requested task and Chrome profile, even when
// the active tab, default profile or current conversation changes.
export function progressCards(invoke = run) {
  const views = new Map()
  function expired(view, phase) {
    // Chat hosts can remount a previous result after a scroll. Preserve
    // finality without keeping the task, its profile or a live button.
    if (phase === 'ended') views.set(view.session, { ended: true })
    else views.delete(view.session)
    return { phase }
  }
  function retry(view) {
    view.action = undefined
    return {
      phase: 'reconnecting',
      session: view.session,
      round: view.round,
      intervalMs: view.intervalMs,
    }
  }
  async function inspect(view, userInterface) {
    const info = await invoke([...view.profileArgs, 'status', view.task, '--card'])
    if (!info?.ok) {
      if (info?.code === 'ended' || info?.code === 'task')
        return expired(view, view.round ? 'ended' : 'missing')
      if (['version', 'usage'].includes(info?.code)) return expired(view, 'upgrade')
      return retry(view)
    }
    if (
      info.task !== view.task ||
      !phases.has(info.state) ||
      !positive(info.round) ||
      info.round < view.round
    )
      return expired(view, 'stale')
    view.round = info.round
    const state = fields(view, info)
    if (state.phase === 'upgrade') return expired(view, 'upgrade')
    const grant = info.card.handoff
    if (userInterface && ['manual', 'paused'].includes(info.state) && hex(grant, 32)) {
      if (view.action?.grant !== grant || view.action.round !== view.round)
        view.action = { grant, round: view.round, button: id() }
      // Never send the native handoff credential to the widget or the model.
      state.button = view.action.button
    } else view.action = undefined
    return state
  }
  return async function call(op, args) {
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw Error('arguments')
    if (op === 'show') {
      if (
        Object.keys(args).some((k) => k !== 'task' && k !== 'profile') ||
        !hex(args.task, 12) ||
        (args.profile !== undefined && !hex(args.profile, 12))
      )
        throw Error('task')
      let profile = args.profile
      if (!profile) {
        const info = await invoke(['profiles'])
        if (!info?.ok || !Array.isArray(info.profiles) || !info.profiles.length)
          return { phase: 'offline' }
        if (info.profiles.length !== 1 || !hex(info.profiles[0], 12)) return { phase: 'profile' }
        profile = info.profiles[0]
      }
      const view = {
        session: id(),
        task: args.task,
        profileArgs: ['--profile', profile],
        round: 0,
        intervalMs: interval(),
      }
      if (views.size >= maxBindings) views.delete(views.keys().next().value)
      views.set(view.session, view)
      return inspect(view, false)
    }
    const { session, round, button } = args
    if (
      !hex(session, 24) ||
      !Number.isSafeInteger(round) ||
      round < 0 ||
      (op !== 'state' && op !== 'request') ||
      Object.keys(args).length !== (op === 'request' ? 3 : 2) ||
      (op === 'request' && !hex(button, 24))
    )
      throw Error('binding')
    const view = views.get(session)
    if (view?.ended) return { phase: 'ended' }
    if (!view || round > view.round) return { phase: 'stale' }
    if (op === 'request') {
      const action = view.action
      if (!action || action.round !== round || button !== action.button) return inspect(view, true)
      // Consume before dispatch. A lost reply is resolved by reading status,
      // never by sending a second takeover or starting another wait.
      view.action = undefined
      await invoke([...view.profileArgs, 'card-take', view.task], { round, handoff: action.grant })
    }
    return inspect(view, true)
  }
}
