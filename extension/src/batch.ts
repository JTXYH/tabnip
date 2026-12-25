import {
  allowsRole,
  boundedText,
  fail,
  integer,
  safeNavigation,
  safeValue,
  type Action,
  type Reply,
  type Request,
  type Snapshot,
  type Task,
} from './protocol.js'

type Call = (op: Request['op'], args: Request['args']) => Promise<Reply>
type Step = [Action | 'read' | 'expect', ...unknown[]]
function valid(s: unknown, origin: string): s is Step {
  if (!Array.isArray(s)) return false
  const [op, a, b] = s
  switch (op) {
    case 'read':
      return (
        s.length <= 3 &&
        (s.length === 1 || ['both', 'text', 'controls'].includes(a)) &&
        (s.length < 3 || boundedText(b, 96))
      )
    case 'click':
      return s.length === 2 && boundedText(a, 96)
    case 'open':
      return s.length === 2 && safeNavigation(a, origin)
    case 'fill':
    case 'select':
      return s.length === 3 && boundedText(a, 96) && safeValue(b)
    case 'scroll':
      return s.length === 2 && (a === 'up' || a === 'down')
    case 'expect':
      return (s.length === 2 || (s.length === 3 && integer(b, 1, 20))) && boundedText(a, 128)
    default:
      return false
  }
}

function compact(page: Snapshot, mode: unknown, filter: unknown): Reply {
  const include = (value: string) =>
    typeof filter !== 'string' || value.toLowerCase().includes(filter.toLowerCase())
  const reply: Reply = { ok: true }
  let more = page.truncated
  if (mode !== 'controls') {
    const lines = page.text.split('\n').filter(include)
    const content = lines.join('\n')
    reply.text = content.slice(0, 1600).replace(/[\ud800-\udbff]$/u, '')
    more ||= content.length > 1600
  }
  if (mode !== 'text') {
    // Geometry, full URLs, input values and transient action IDs stay inside the extension.
    let remaining = 1600
    reply.controls = []
    for (const c of page.controls.filter((c) => include(c.label))) {
      const values = [c.role, c.label, ...(c.options ?? []).slice(0, 6)]
      remaining -= values.join(' ').length
      if (remaining < 0) {
        more = true
        break
      }
      if ((c.options?.length ?? 0) > 6) more = true
      reply.controls.push(values)
    }
  }
  if (more) reply.more = true
  return reply
}

// This is a finite instruction list, not an interpreter. Validate the entire
// plan before the first read. The same per-action guards apply on every step.
export async function runBatch(t: Task, args: Request['args'], call: Call): Promise<Reply> {
  const { steps, batch } = args
  if (
    !Array.isArray(steps) ||
    steps.length < 1 ||
    steps.length > 16 ||
    typeof batch !== 'string' ||
    !/^[a-zA-Z0-9_-]{1,24}$/.test(batch)
  )
    return fail('batch')
  let budget = 0,
    writes = t.actions.length
  for (const [i, s] of steps.entries()) {
    if (!valid(s, t.origin)) return { ...fail('batch'), at: i + 1 }
    const op = s[0]
    if (op !== 'read' && !t.interact) return { ...fail('scope'), at: i + 1 }
    if (op !== 'read' && op !== 'expect' && ++writes > 100) return fail('limit')
    if (op === 'read' && i !== steps.length - 1) return { ...fail('batch'), at: i + 1 }
    if ((op === 'open' || op === 'click') && steps[i + 1]?.[0] !== 'expect')
      return { ...fail('batch'), at: i + 1 }
    if (op === 'expect') {
      if (!['click', 'open'].includes(steps[i - 1]?.[0])) return { ...fail('batch'), at: i + 1 }
      budget += Number(s[2] ?? 8)
    }
  }
  if (budget > 24 || new TextEncoder().encode(JSON.stringify(steps)).length > 8192) return fail('batch')
  const prefix = 'b' + batch.length + '_' + batch + '_'
  if (steps[0][0] !== 'read' && t.actions.some((id) => id.startsWith(prefix))) return fail('duplicate')
  let result: Reply = { ok: true }
  const stopped = (done: number, { code, state, reason }: Reply): Reply => ({
    ...fail(code ?? 'unknown'),
    at: done + 1,
    done,
    state,
    reason,
  })
  for (const [i, step] of steps.entries()) {
    const [op, value, extra] = step as Step
    const action = prefix + i
    if (op === 'expect') result = await call('expect', { text: value, seconds: extra ?? 8 })
    else {
      const controlsOnly =
        op === 'fill' || op === 'select' || op === 'scroll' || (op === 'read' && value === 'controls')
      const read = await call('read', { offset: 0, viewport: true, controlsOnly })
      if (!read.ok || !read.page) return stopped(i, read)
      const page = read.page
      if ((op === 'click' || op === 'open') && page.text.includes(steps[i + 1][1]))
        return { ...fail('stale'), at: i + 1, done: i }
      if (op === 'read') result = compact(page, value, extra)
      else if (op === 'scroll')
        result = await call('scroll', { action, view: page.view, direction: value })
      else if (op === 'open') result = await call('open', { action, view: page.view, url: value })
      else {
        const matches = page.controls.filter((c) => allowsRole(op, c.role) && c.label === value)
        if (page.next || page.incompleteControls || matches.length !== 1)
          return {
            ...fail(
              matches.length === 0 && !page.next && !page.incompleteControls ? 'not_found' : 'ambiguous',
            ),
            at: i + 1,
            done: i,
          }
        result = await call(op, { action, ref: matches[0]!.ref, value: extra })
      }
    }
    if (!result.ok) return stopped(i, result)
  }
  return {
    ok: true,
    done: steps.length,
    text: result.text,
    controls: result.controls,
    more: result.more,
  }
}
