import type { LiveRow } from './protocol.js'

// Only a visible, verified options page subscribes. Keep page geometry,
// credentials, raw API requests and the blocklist out of this channel.
export class DashboardFeed<P> {
  private viewers = new Map<P, { expanded?: string; prior?: string }>()
  private timer?: ReturnType<typeof setTimeout>

  constructor(
    private read: (expanded?: string) => LiveRow[],
    private send: (port: P, message: unknown) => void,
  ) {}

  get ports() {
    return this.viewers.keys()
  }

  has(port: P) {
    return this.viewers.has(port)
  }

  observe(port: P, expanded?: string) {
    this.viewers.set(port, { expanded })
    this.publish(port)
  }

  forget(port: P) {
    this.viewers.delete(port)
    if (!this.viewers.size) {
      clearTimeout(this.timer)
      this.timer = undefined
    }
  }

  activity() {
    if (this.viewers.size && this.timer === undefined) this.timer = setTimeout(() => this.flush(), 120)
  }

  flush() {
    clearTimeout(this.timer)
    this.timer = undefined
    for (const port of this.ports) this.publish(port)
  }

  private publish(port: P) {
    const view = this.viewers.get(port)
    if (!view) return
    const rows = this.read(view.expanded)
    const key = JSON.stringify(rows)
    if (key === view.prior) return
    view.prior = key
    this.send(port, { type: 'live', rows })
  }
}

export function primaryAction(task: Pick<LiveRow, 'phase' | 'hasPage' | 'reason'>) {
  if (task.phase === 'approval') return 'review'
  if (!task.hasPage || task.reason === 'moved') return
  if (task.phase === 'human') return 'give'
  if (task.reason === 'permission') return
  if (task.phase === 'manual' || task.phase === 'paused') return 'take'
  return 'watch'
}

// Only the popup's explicit More menu offers an alternate action. A stale
// primary click must not turn into a secondary one after an ownership change.
export function popupAlternate(task: Pick<LiveRow, 'phase' | 'hasPage' | 'reason'>) {
  const primary = primaryAction(task)
  if (primary === 'watch' && (task.phase === 'running' || task.phase === 'verify')) return 'take'
  if ((primary === 'take' || primary === 'give') && task.reason !== 'permission') return 'watch'
  return undefined
}
