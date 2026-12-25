import type { Preview } from './protocol.js'

// Only alive in the open popup. Rapid reads should never erase a click before
// a person can see it. Limit lag to three queued frames, with no idle timer.
export class PreviewPlayer {
  private timer?: ReturnType<typeof setTimeout>
  private sequence = -1
  private pending: Preview[] = []
  constructor(private paint: (frame: Preview | undefined) => void) {}

  reset() {
    clearTimeout(this.timer)
    this.timer = undefined
    this.sequence = -1
    this.pending = []
  }
  push(p: Preview | undefined, motion: boolean) {
    if (!p || !motion) {
      this.reset()
      this.paint(p)
      return
    }
    if (this.sequence === p.sequence) return
    this.sequence = p.sequence
    if (this.timer === undefined) return this.play(p)
    if (this.pending.at(-1)?.action === 'read') this.pending.pop()
    this.pending.push(p)
    if (this.pending.length > 3) this.pending.shift()
  }
  private play(p: Preview) {
    this.paint(p)
    if (p.action === 'read') return
    this.timer = setTimeout(() => {
      this.timer = undefined
      const next = this.pending.shift()
      if (next) this.play(next)
    }, 480)
  }
}
