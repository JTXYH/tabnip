import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

// The only transport is the paired native helper. No page, URL, label,
// control reference, field value or screenshot enters a card.
// Installation always registers this binary. The optional shell shortcut can
// be absent or owned by a different program.
const root = join(homedir(), 'Library/Application Support/Tabnip')
const cli = join(root, 'tabnip')
const hex = (value, n) => typeof value === 'string' && value.length === n && /^[0-9a-f]+$/.test(value)
const id = () => randomBytes(12).toString('hex')
const phases = new Set(['approval', 'running', 'verify', 'manual', 'paused', 'human', 'returned'])
const steps = new Set([
  'open',
  'read',
  'up',
  'down',
  'fill',
  'click',
  'hover',
  'enter',
  'select',
  'upload',
  'expect',
])
const motions = new Set([...steps, 'idle', 'find', 'think', 'loading', 'verify', 'done'])
const batch = new Set(['open', 'read', 'click', 'hover', 'scroll', 'select', 'fill', 'expect'])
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
    const child = execFile(
      cli,
      args,
      { timeout: 5000, maxBuffer: args[0] === 'card-list' ? 4 * 1024 * 1024 : 16384 },
      (_err, out) => {
        try {
          resolve(JSON.parse(out))
        } catch {
          resolve({ ok: false, code: 'offline' })
        }
      },
    )
    child.stdin?.on('error', () => {})
    child.stdin?.end(body ? JSON.stringify(body) : undefined)
  })
}

// Project only consecutive groups of completed actions. The ordinal is the
// first step in a group, so missed polls do not invent or lose repetitions.
function recentSteps(runs, { count, latest }) {
  if (!positive(count) || !latest || !Array.isArray(runs) || !runs.length || runs.length > 5) return
  const safe = []
  for (const run of runs) {
    if (!Array.isArray(run) || run.length !== 2) return
    const [first, op] = run
    const previous = safe.at(-1)
    if (!positive(first) || first > count || !steps.has(op)) return
    if (previous && (previous[0] >= first || previous[1] === op)) return
    safe.push([first, op])
  }
  if (safe.at(-1)[1] === latest) return safe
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
    const recent = recentSteps(card.recent, state)
    if (recent) state.recent = recent
    const p = card.progress
    if (positive(p?.step) && positive(p.total) && p.step <= p.total && batch.has(p.op))
      state.progress = { step: p.step, total: p.total, op: p.op }
  } else if (['manual', 'paused'].includes(info.state)) {
    if (['confirm', 'login', 'blocked'].includes(info.reason)) state.reason = info.reason
  }
  return state
}

// Private rosters are atomically replaced. An idle, visible card can detect
// new members without spawning a helper or querying Chrome every second.
async function revision(group) {
  try {
    const file = await lstat(join(root, group + '.cards'), { bigint: true })
    if (file.isFile()) return file.ino + ':' + file.ctimeNs
  } catch {
    // The helper distinguishes an expired binding from a temporary failure.
  }
}

// A grouped view owns its own member map. The widget receives only the public
// projection and opaque, one-use buttons, never task IDs or profile choices.
export function progressCards(invoke = run) {
  const views = new Map()
  function expired(view, phase) {
    // Chat hosts can remount a previous result after a scroll. Preserve
    // finality without keeping the task, its profile or a live button.
    view.action = undefined
    if (view.index) {
      view.terminal = phase
      return { phase }
    }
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
    return project(
      view,
      userInterface,
      await invoke([...view.profileArgs, 'status', view.task, '--card']),
    )
  }
  function project(view, userInterface, info) {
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
    const preview = info.state === 'running' || info.state === 'verify'
    const grant = preview ? info.card.preview : info.card.handoff
    if (userInterface && (preview || ['manual', 'paused'].includes(info.state)) && hex(grant, 32)) {
      // A preview click must never turn into a takeover on the next refresh.
      const action = view.action
      if (action?.grant !== grant || action.round !== view.round || action.preview !== preview)
        view.action = { grant, round: view.round, button: id(), preview }
      // Keep native credentials out of the widget and the model. Older
      // widgets recognize only the handoff field and ignore preview actions.
      state[preview ? 'preview' : 'button'] = view.action.button
    } else view.action = undefined
    return state
  }
  async function groupState(view, userInterface) {
    const stamp = invoke === run ? await revision(view.group) : undefined
    if (stamp && stamp === view.idleStamp) return view.idle
    const args = ['card-list', view.group, String(view.intervalMs)]
    if (view.anchor) args.push(...view.anchor)
    const list = await invoke(args)
    if (!list?.ok) {
      for (const member of view.members.values()) member.action = undefined
      if (list?.code === 'task') return expired(view, 'stale')
      if (['usage', 'version'].includes(list?.code)) return expired(view, 'upgrade')
      return retry(view)
    }
    const { total, members } = list
    if (!positive(total) || total < view.total || !Array.isArray(members)) return expired(view, 'stale')
    // Never reassign a number, resurrect an ended member, or follow a profile
    // discovered outside the original local roster.
    const live = new Map()
    const pairs = new Set()
    for (const row of members) {
      if (!Array.isArray(row) || row.length !== 4) return expired(view, 'stale')
      const [index, profile, task, info] = row
      const key = profile + '.' + task
      const known = view.members.get(index)
      if (
        !positive(index) ||
        index > total ||
        live.has(index) ||
        pairs.has(key) ||
        !hex(profile, 12) ||
        !hex(task, 12) ||
        (index <= view.total && (!known || known.task !== task || known.profileArgs[1] !== profile))
      )
        return expired(view, 'stale')
      pairs.add(key)
      live.set(index, {
        member: known || { index, task, profileArgs: ['--profile', profile], round: 0 },
        info,
      })
    }
    if (view.anchor && !pairs.has(view.anchor.join('.'))) return expired(view, 'stale')
    view.anchor = undefined
    view.members.clear()
    view.total = total
    const tasks = []
    for (const [index, { member, info }] of live) {
      view.members.set(index, member)
      const state = member.terminal ? { phase: member.terminal } : project(member, userInterface, info)
      delete state.session
      delete state.intervalMs
      // A multi-task view is a compact roster, not a shared activity log.
      if (total > 1) delete state.recent
      tasks.push({ index, ...state })
    }
    // Bound historical detail while retaining every live task and the true
    // total. Gaps are retired by the CLI when it removes a task credential.
    for (let i = Math.max(1, total - maxBindings + 1); i <= total; i++)
      if (!live.has(i)) tasks.push({ index: i, phase: 'ended' })
    tasks.sort((a, b) => a.index - b.index)
    const state = {
      phase: 'group',
      session: view.session,
      round: 0,
      intervalMs: view.intervalMs,
      total,
      tasks,
    }
    view.idleStamp = live.size ? undefined : stamp
    view.idle = view.idleStamp ? state : undefined
    return state
  }
  async function request(view, button, round) {
    const action = view.action
    if (!action || action.round !== round || button !== action.button) return
    // Consume before dispatch. Resolve a lost reply by reading status.
    view.action = undefined
    if (action.preview) {
      const result = await invoke([...view.profileArgs, 'card-watch', view.task], {
        round,
        preview: action.grant,
      })
      if (result?.ok !== true) return { index: view.index, round }
    } else await invoke([...view.profileArgs, 'card-take', view.task], { round, handoff: action.grant })
  }
  return async function call(op, args) {
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw Error('arguments')
    if (op === 'show') {
      if (
        Object.keys(args).some((k) => k !== 'task' && k !== 'profile' && k !== 'group') ||
        !hex(args.task, 12) ||
        (args.group !== undefined && (!hex(args.group, 32) || !hex(args.profile, 12))) ||
        (args.profile !== undefined && !hex(args.profile, 12))
      )
        throw Error('task')
      let profile = args.profile
      if (!profile) {
        const info = await invoke(['profiles'])
        // Only a successful, empty lookup establishes that no profile is connected.
        if (!info?.ok || !Array.isArray(info.profiles)) return { phase: 'error' }
        if (!info.profiles.length) return { phase: 'offline' }
        if (info.profiles.length !== 1 || !hex(info.profiles[0], 12)) return { phase: 'profile' }
        profile = info.profiles[0]
      }
      const view = { session: id(), round: 0, intervalMs: interval() }
      if (args.group) {
        view.group = args.group
        view.members = new Map()
        view.total = 0
        view.anchor = [profile, args.task]
      } else {
        view.task = args.task
        view.profileArgs = ['--profile', profile]
      }
      if (views.size >= maxBindings) views.delete(views.keys().next().value)
      views.set(view.session, view)
      return view.group ? groupState(view, false) : inspect(view, false)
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
    let failed
    if (op === 'request') {
      const target = view.group
        ? [...view.members.values()].find((v) => v.action?.button === button)
        : view
      if (target) failed = await request(target, button, view.group ? target.round : round)
    }
    const state = view.group ? await groupState(view, true) : await inspect(view, true)
    if (failed) {
      const member = view.group ? state.tasks?.find((v) => v.index === failed.index) : state
      if (member?.round === failed.round && ['running', 'verify'].includes(member.phase))
        member.previewFailed = true
    }
    return state
  }
}
