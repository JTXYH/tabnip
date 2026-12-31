import {
  scrolled,
  type Checkpoint,
  type Operation,
  type OperationPhase,
  type OperationStep,
  type Reply,
} from './protocol.js'

// Ownership (running, human, paused...) answers who may act. This separate
// state machine describes evidence for one operation, including failures.
export function phaseOf(op: Operation, reply: Reply): OperationPhase {
  if (reply.outcome) return reply.outcome
  switch (reply.code) {
    case 'loading':
      return 'loading'
    case 'dispatched':
      return 'dispatched'
    case 'ready':
      return reply.ok ? 'ready' : 'unknown'
    case 'timeout':
      return 'timeout'
    case 'cancelled':
      return 'cancelled'
    case 'unknown':
    case 'unconfirmed':
    case 'disconnected':
      return 'unknown'
  }
  if (!reply.ok) return 'failed'
  switch (op) {
    case 'click':
    case 'hover':
    case 'enter':
    case 'open':
      return 'dispatched'
    case 'fill':
    case 'select':
      return 'committed'
    case 'upload':
      return reply.selected ? 'selected' : 'transferring'
    case 'scroll':
      return reply.scroll && !scrolled(reply.scroll) ? 'failed' : 'ready'
    default:
      return 'ready'
  }
}

export function lastActionStep(steps?: OperationStep[]) {
  // The only legal read in a plan is its final step.
  return steps?.at(steps.at(-1)?.op === 'read' ? -2 : -1)
}

export function unverified(steps: OperationStep[]) {
  return steps.some((step, index) => step.phase === 'dispatched' && steps[index + 1]?.op !== 'expect')
}

// Keep the old dispatch code for clients that inspect it. An unverified
// dispatch must never produce a successful process exit, even after a read.
export function conclude(op: Operation, result: Reply, steps?: OperationStep[]): Reply {
  const last = lastActionStep(steps)
  const phase =
    result.ok && steps && unverified(steps)
      ? 'dispatched'
      : result.ok && last && result.code !== 'dispatched'
        ? last.phase
        : phaseOf(op, result)
  const outcome = phase === 'dispatched' ? 'unknown' : phase
  return {
    ...result,
    ...(steps?.length ? { steps } : {}),
    outcome,
    ...(outcome === 'unknown' || outcome === 'failed'
      ? {
          ok: false,
          code:
            phase === 'dispatched'
              ? 'dispatched'
              : (result.code ?? (outcome === 'unknown' ? 'unknown' : 'scroll_unchanged')),
        }
      : {}),
  }
}

export function checkpoint(op: Operation, result: Reply, prior?: Checkpoint): Checkpoint {
  // Preserve delivery as a step index, separately from the submission outcome.
  const sent = result.code === 'dispatched'
  const phase = sent && !result.submission ? 'dispatched' : phaseOf(op, result)
  if (prior && op === 'expect') {
    return {
      op,
      phase,
      done: prior.done + (result.ok ? 1 : 0),
      ...(!result.ok ? { at: prior.at ?? prior.done + 1 } : {}),
      ...(prior.dispatched ? { dispatched: prior.dispatched } : {}),
    }
  }
  const dispatched =
    result.dispatched ??
    result.steps?.flatMap((step, i) => (step.phase === 'dispatched' || step.effect ? [i + 1] : [])) ??
    (sent && result.submission ? [1] : undefined)
  return {
    op,
    phase,
    done: result.done ?? (result.ok || sent ? 1 : 0),
    ...(result.at ? { at: result.at } : {}),
    ...(dispatched?.length ? { dispatched } : {}),
  }
}
