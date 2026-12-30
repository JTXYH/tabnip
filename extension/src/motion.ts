import type { Task } from './protocol.js'

export type Motion =
  | 'open'
  | 'read'
  | 'find'
  | 'up'
  | 'down'
  | 'click'
  | 'hover'
  | 'fill'
  | 'select'
  | 'verify'
  | 'think'
  | 'idle'
  | 'loading'
  | 'login'
  | 'confirm'
  | 'blocked'
  | 'human'
  | 'returned'
  | 'paused'
  | 'error'
  | 'done'

// Keep animation state out of grants, session storage and activity history.
// Object identity also isolates two successive tasks that reuse a task ID.
const current = new WeakMap<Task, Motion>()
export function setMotion(task: Task, motion?: Motion) {
  if (motion) current.set(task, motion)
  else current.delete(task)
}

export function motionFor(task: Task): Motion {
  switch (task.phase) {
    case 'human':
    case 'returned':
      return task.phase
    case 'approval':
      return 'confirm'
    case 'manual':
      return task.reason === 'login' || task.reason === 'confirm' ? task.reason : 'blocked'
    case 'paused':
      if (task.reason === 'unknown' || task.reason === 'window') return 'error'
      if (task.reason === 'blocked' || task.reason === 'permission' || task.reason === 'scope')
        return 'blocked'
      return 'paused'
    case 'verify': {
      // An interaction can complete before its first painted frame.
      const action = current.get(task)
      return action === 'click' || action === 'hover' || action === 'open' || action === 'loading'
        ? action
        : 'verify'
    }
    case 'running':
      return current.get(task) ?? 'idle'
  }
}
