import { safeSummary, displayValue, type PopupState, type PopupTask } from './protocol.js'

// Never include a raw URL or an unbounded, page-controlled title in the popup.
export function pageTitle(raw: string | undefined) {
  const value = raw?.trim()
  if (!safeSummary(value) || !displayValue(value) || /[?#=]|\p{Cf}/u.test(value)) return
  return value
}

// The driver replaces each batch counter. Only changed rows need to cross the port.
function same(a: PopupTask, b: PopupTask) {
  return (
    a.phase === b.phase &&
    a.round === b.round &&
    a.reason === b.reason &&
    a.hasPage === b.hasPage &&
    a.title === b.title &&
    a.color === b.color &&
    a.motion === b.motion &&
    a.waiting === b.waiting &&
    a.path === b.path &&
    a.progress === b.progress &&
    a.origin === b.origin &&
    a.name === b.name &&
    a.agent === b.agent &&
    a.summary === b.summary &&
    a.interact === b.interact
  )
}

export class PopupFeed {
  private previous?: PopupTask[]
  private key = ''

  includes(id: string, round: number) {
    return !!this.previous?.some((row) => row.id === id && row.round === round)
  }

  next(state: PopupState) {
    const { tasks, focusTask, ...meta } = state
    const key = JSON.stringify(meta)
    const prior = this.previous
    const delta = prior && prior.length === tasks.length && tasks.every((t, i) => t.id === prior[i]?.id)
    const rows = delta ? tasks.filter((t, i) => !same(t, prior![i]!)) : tasks
    if (delta && !rows.length && this.key === key) return
    this.previous = tasks
    this.key = key
    return {
      type: delta ? 'update' : 'state',
      value: { ...meta, ...(!prior && focusTask ? { focusTask } : {}), tasks: rows },
    }
  }
}
