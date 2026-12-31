import { protocolLimits } from './limits.js'
import type { PageInput, PageOutput } from './page.js'
import type { Identity } from './protocol.js'

type Phase = NonNullable<PageInput['pointerPhase']>
type Inspect = (phase: Phase, deadline: number) => Promise<PageOutput>
const active = new Map<number, { page: Identity; cancel: () => void }>()

export function cancelInput(page: Identity) {
  const session = active.get(page.tab)
  if (session?.page === page) session.cancel()
}

// One short-lived debugger session per gesture, scoped to the task tab. No
// caller-supplied protocol method, session, tab selection or pixel position.
export async function drivePointer(
  page: Identity,
  mode: 'hover' | 'click',
  inspect: Inspect,
  guard: () => void,
): Promise<PageOutput> {
  const api = chrome.debugger
  if (!api || active.has(page.tab)) return { ok: false, code: 'blocked' }
  const target = { tabId: page.tab }
  let attached = false,
    cancelled = false
  let sent: Phase | undefined
  const failure = (): PageOutput =>
    sent ? { ok: false, code: 'unknown', pointerPhase: sent } : { ok: false, code: 'blocked' }
  let cancel!: () => void
  const stop = new Promise<PageOutput>((resolve) => {
    cancel = () => {
      cancelled = true
      resolve(failure())
    }
  })
  const detached = (source: chrome.debugger.Debuggee) => {
    if (source.tabId !== page.tab) return
    attached = false
    cancel()
  }
  const deadline = Date.now() + protocolLimits.injectionMs
  const timer = setTimeout(cancel, protocolLimits.injectionMs)
  active.set(page.tab, { page, cancel })
  api.onDetach.addListener(detached)
  async function run(): Promise<PageOutput> {
    guard()
    try {
      await api.attach(target, '1.3')
    } catch {
      return failure()
    }
    // Even an attach which resolves after cancellation needs its own cleanup.
    if (cancelled) {
      await api.detach(target).catch(() => {})
      return failure()
    }
    attached = true
    const phases: Phase[] = mode === 'hover' ? ['move'] : ['move', 'press', 'release']
    let start: PageOutput['point']
    for (const phase of phases) {
      if (cancelled || Date.now() >= deadline) return failure()
      guard()
      let verified: PageOutput
      try {
        verified = await inspect(phase, deadline)
      } catch (error) {
        // A navigation between move and press cannot erase the fact
        // that the first event may already have reached this document.
        if (sent) return failure()
        throw error
      }
      guard()
      if (cancelled || Date.now() >= deadline || !attached) return failure()
      if (!verified.ok) return sent ? failure() : verified
      const point = verified.point
      if (
        !point ||
        !Number.isFinite(point.x) ||
        !Number.isFinite(point.y) ||
        point.x < 0 ||
        point.y < 0 ||
        (start && (point.x !== start.x || point.y !== start.y))
      )
        return failure()
      start = point
      sent = phase
      try {
        await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {
          type: phase === 'move' ? 'mouseMoved' : phase === 'press' ? 'mousePressed' : 'mouseReleased',
          x: point.x,
          y: point.y,
          ...(phase === 'move'
            ? {}
            : { button: 'left', buttons: phase === 'press' ? 1 : 0, clickCount: 1 }),
        })
      } catch {
        // A lost acknowledgement may mean Chrome already delivered the input.
        return failure()
      }
      if (phase === phases.at(-1)) return { ok: true, target: verified.target }
    }
    return failure()
  }
  try {
    return await Promise.race([run(), stop])
  } finally {
    cancelled = true
    clearTimeout(timer)
    api.onDetach.removeListener(detached)
    try {
      if (attached) await api.detach(target)
    } finally {
      active.delete(page.tab)
    }
  }
}
