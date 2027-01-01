import { protocolLimits } from './limits.js'
import type { PageIssue } from './protocol.js'

// One budget per operation. This scheduler may wait or wake a reader, but
// deliberately has no action callback: it can never retry a dispatched write.
export class ObservationWindow {
  private interval: number = protocolLimits.readRetryMs
  private diagnostic?: { epoch: number; issues: PageIssue[] }
  constructor(
    readonly end: number,
    private wait: (ms: number, epoch: number) => void | Promise<void>,
    private guard: () => void,
  ) {}

  get remaining() {
    return Math.max(0, this.end - Date.now())
  }

  progress() {
    this.interval = protocolLimits.readRetryMs
  }

  // A timed-out injection supplies no observation. Keep the last blocker
  // for this load only. Never keep a page, a match or a success receipt.
  recordIssues(epoch: number, issues?: PageIssue[]) {
    this.diagnostic = issues?.length ? { epoch, issues } : undefined
  }

  issuesAt(epoch: number) {
    return this.diagnostic?.epoch === epoch ? this.diagnostic.issues : undefined
  }

  async next(epoch: number, maximum = Infinity) {
    this.guard()
    const delay = Math.min(this.remaining, this.interval, maximum)
    if (delay <= 0) return false
    await this.wait(delay, epoch)
    this.guard()
    this.interval = Math.min(this.interval * 2, protocolLimits.readRetryMaxMs)
    return true
  }
}

// Only explicit observations made after the selection events can start a
// read-only check. A replacement editor must still prove resource ownership.
// No observation follows transport loss, file substitution or bare "unknown".
export function changedPicker(issues?: readonly PageIssue[]) {
  return (
    issues?.length === 1 &&
    (issues[0] === 'upload_picker_cleared' ||
      issues[0] === 'upload_picker_removed' ||
      issues[0] === 'upload_context_changed')
  )
}
