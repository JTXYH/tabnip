import { defaults, protocolLimits, validLimit } from './limits.js'
import {
  allowsRole,
  evidence,
  boundedText,
  fail,
  isExpectation,
  matchingControls,
  safeNavigation,
  safeValue,
  scrolled,
  tagReceipt,
  type BatchProgress,
  type Expectation,
  type Reply,
  type Request,
  type Snapshot,
  type TagReceipt,
  type Task,
} from './protocol.js'

type Call = (op: Request['op'], args: Request['args'], latestStart: number) => Promise<Reply>
type Step = [BatchProgress['op'], ...unknown[]]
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
      return boundedText(a, 96) && (s.length === 2 || (s.length === 3 && b === 'cdp'))
    case 'hover':
      return s.length === 2 && boundedText(a, 96)
    case 'open':
      return s.length === 2 && safeNavigation(a, origin)
    case 'fill':
      return (
        (s.length === 3 || (s.length === 4 && (s[3] === 'enter' || s[3] === 'comma'))) &&
        boundedText(a, 96) &&
        safeValue(b)
      )
    case 'select':
      return s.length === 3 && boundedText(a, 96) && safeValue(b)
    case 'scroll':
      return s.length === 2 && (a === 'up' || a === 'down')
    case 'expect':
      return (s.length === 2 || (s.length === 3 && validLimit('expectSeconds', b))) && isExpectation(a)
    default:
      return false
  }
}

export function compact(page: Snapshot, mode?: unknown, filter?: unknown): Reply {
  const include = (value: string) =>
    typeof filter !== 'string' || value.toLowerCase().includes(filter.toLowerCase())
  const reply: Reply = { ok: true }
  let more = page.truncated
  if (mode !== 'controls') {
    const lines = page.text.split('\n').filter(include)
    const content = lines.join('\n')
    reply.text = content.slice(0, protocolLimits.snapshotChars).replace(/[\ud800-\udbff]$/u, '')
    more ||= content.length > protocolLimits.snapshotChars
  }
  if (mode !== 'text') {
    // Geometry, full URLs, input values and transient action IDs stay inside the extension.
    let remaining = protocolLimits.snapshotChars
    reply.controls = []
    for (const c of page.controls.filter((c) => include(c.label))) {
      const values = [
        c.role,
        c.label,
        ...(c.checked === undefined
          ? (c.options ?? []).slice(0, 6)
          : [c.checked ? 'checked' : 'unchecked']),
      ]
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
export async function runBatch(
  t: Task,
  args: Request['args'],
  dispatch: Call,
  onStep?: (progress: BatchProgress) => void,
  expectSeconds = defaults.expectSeconds,
  onResult?: (op: BatchProgress['op'], result: Reply) => void,
): Promise<Reply> {
  const { steps, batch } = args
  if (
    !Array.isArray(steps) ||
    steps.length < 1 ||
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
    if (op !== 'read' && op !== 'expect' && ++writes > (t.maxActions ?? defaults.maxActions))
      return fail('limit')
    if (op === 'read' && i !== steps.length - 1) return { ...fail('batch'), at: i + 1 }
    if (op === 'expect') {
      const condition = s[1]
      const previous = steps[i - 1]?.[0]
      if (previous === 'click' && steps[i - 1]?.[2] === 'cdp' && evidence(condition))
        return { ...fail('batch'), at: i + 1 }
      const allowed = evidence(condition)
        ? 'saved' in condition
          ? ['click', 'fill', 'select']
          : 'uploaded' in condition
            ? []
            : ['click']
        : ['click', 'hover', 'open']
      if (!allowed.includes(previous)) return { ...fail('batch'), at: i + 1 }
      budget += Number(s[2] ?? expectSeconds)
    }
  }
  const prefix = 'b' + batch.length + '_' + batch + '_'
  if (steps[0][0] !== 'read' && t.actions.some((id) => id.startsWith(prefix))) return fail('duplicate')
  // Only explicitly requested checks reserve time in the batch budget.
  const deadline =
    Date.now() + Math.max(protocolLimits.batchBaseMs, budget * 1000 + protocolLimits.batchOverheadMs)
  const call = (op: Request['op'], args: Request['args']) => dispatch(op, args, deadline - budget * 1000)
  let result: Reply = { ok: true }
  let code: 'dispatched' | 'ready' | undefined
  let scroll: Reply['scroll']
  let tags: TagReceipt | undefined
  let urls: string[] | undefined
  let videoId: string | undefined
  let sameDraft: true | undefined
  let publicRow: true | undefined
  const dispatched: number[] = []
  const stopped = (done: number, error: Reply): Reply => ({
    ...fail(error.code ?? 'unknown'),
    at: done + 1,
    done,
    state: error.state,
    reason: error.reason,
    ...(error.issues ? { issues: error.issues } : {}),
    ...(dispatched.length ? { dispatched } : {}),
    ...(error.outcome ? { outcome: error.outcome } : {}),
    ...tags,
    ...(error.unmatched !== undefined
      ? {
          unmatched: error.unmatched,
          seconds: error.seconds,
          text: error.text,
          controls: error.controls,
          more: error.more,
          readError: error.readError,
        }
      : {}),
  })
  for (const [i, step] of steps.entries()) {
    const [op, value, extra, commit] = step as Step
    // Do not click or edit the old row when a requested scroll made no progress.
    if (scroll && !scrolled(scroll) && op !== 'read' && op !== 'scroll')
      return { ...stopped(i, fail('scroll_unchanged')), scroll }
    // Internal control lookups and retries belong to the same user-requested step.
    if (steps.length > 1) onStep?.({ step: i + 1, total: steps.length, op })
    const action = prefix + i
    if (op === 'expect') {
      const seconds = Number(extra ?? expectSeconds)
      result = await call('expect', { expected: value, seconds })
      budget -= seconds
    } else {
      const controlsOnly =
        op === 'fill' || op === 'select' || op === 'scroll' || (op === 'read' && value === 'controls')
      const find =
        op === 'click' ||
        op === 'hover' ||
        op === 'fill' ||
        op === 'select' ||
        (op === 'read' && !!extra)
      const next = steps[i + 1]
      const expected: Expectation | undefined = next?.[0] === 'expect' ? next[1] : undefined
      const read = await call('read', {
        offset: 0,
        viewport: true,
        controlsOnly,
        textOnly: op === 'read' && value === 'text',
        filter: op === 'read' ? extra : undefined,
        find,
        matchLabel: find && op !== 'read' ? value : undefined,
        expected,
        forAction: op !== 'read',
      })
      if (!read.ok || !read.page) return stopped(i, read)
      const page = read.page
      if (expected && !evidence(expected)) {
        const present =
          typeof expected === 'string'
            ? page.text.includes(expected)
            : matchingControls(page, expected).length > 0
        if (present || page.incompleteControls) return stopped(i, fail('stale'))
      }
      if (op === 'read') result = compact(page, value, extra)
      else if (op === 'scroll')
        result = await call('scroll', { action, view: page.view, direction: value })
      else if (op === 'open') result = await call('open', { action, view: page.view, url: value })
      else {
        const matches = page.controls.filter((c) => allowsRole(op, c.role) && c.label === value)
        if (page.next || page.incompleteControls || matches.length !== 1)
          return stopped(
            i,
            fail(
              matches.length === 0 && !page.next && !page.incompleteControls ? 'not_found' : 'ambiguous',
            ),
          )
        result = await call(op, {
          action,
          ref: matches[0]!.ref,
          ...(op === 'click' && extra === 'cdp'
            ? { inputMode: 'cdp' }
            : extra !== undefined
              ? { value: extra }
              : {}),
          ...(commit ? { commit } : {}),
          ...(evidence(expected) ? { expected } : {}),
        })
        if (op === 'fill') {
          const receipt = tagReceipt(extra, result, commit, matches[0]!.label)
          if (receipt) {
            // Replace the entire receipt, including absent fields, so a
            // failed second tag edit cannot inherit the first one's chips.
            tags = receipt.tags
            if (result.ok && !receipt.confirmed) return stopped(i, fail('unconfirmed'))
          }
        }
      }
    }
    onResult?.(op, result)
    if (!result.ok) {
      if (result.dispatched?.includes(i + 1)) dispatched.push(i + 1)
      return stopped(i, result)
    }
    // A read by itself is never a receipt. A bound UI effect or a later
    // explicit expectation may confirm the most recent dispatch.
    if (op === 'click' || op === 'hover' || op === 'open') {
      code =
        (result.effect || result.outcome === 'submitted') && result.code === 'ready'
          ? 'ready'
          : 'dispatched'
      dispatched.push(i + 1)
    }
    if (op === 'expect' || result.outcome === 'submitted') {
      code = 'ready'
      // A later expectation cannot inherit an earlier receipt.
      urls = result.urls
      videoId = result.visibility === 'public' ? result.videoId : undefined
      sameDraft = result.sameDraft
      publicRow = result.publicRow
    }
    if (result.scroll) scroll = result.scroll
  }
  return {
    ok: true,
    done: steps.length,
    ...(urls ? { urls } : {}),
    ...(videoId ? { videoId, visibility: 'public' as const } : {}),
    ...(sameDraft ? { sameDraft } : {}),
    ...(publicRow ? { publicRow } : {}),
    ...(code ? { code } : {}),
    ...tags,
    ...(scroll ? { scroll } : {}),
    text: result.text,
    controls: result.controls,
    more: result.more,
  }
}
