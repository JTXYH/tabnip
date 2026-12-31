import { checkStrip, taskTab, windowVisible } from './browser.js'
import {
  random,
  type BatchProgress,
  type Identity,
  type Intent,
  type Language,
  type Reply,
  type Slot,
  type Task,
} from './protocol.js'
import { expired } from './limits.js'
import { mountStrip, type StripState } from './strip.js'
import { mascotArt } from './mascot.js'
import { motionFor } from './motion.js'
import { motionLabel } from './motion-label.js'

interface Light {
  page: Identity
  task: Task
  name: string
  port?: chrome.runtime.Port
  documentId?: string
  last?: StripState
  busy?: boolean
}

interface Hooks {
  state(task: Task): StripState
  intent(intent: Intent): Promise<Reply>
}

// The page receives only short display labels, never the task ID, summary,
// URL, document text, grant, control references or preview geometry.
export function stripState(
  task: Task,
  language: Language,
  driver?: { progress?: BatchProgress },
): StripState {
  const { phase, round } = task
  if (phase === 'approval') throw Error('No page before approval')
  const agent = task.agent || task.name || 'Tabnip'
  const motion = motionFor(task)
  const progress = driver?.progress
  let activity = motionLabel(motion, language)
  if ((phase === 'running' || phase === 'verify') && progress)
    activity += ' · ' + progress.step + '/' + progress.total
  if (phase === 'human') activity = language === 'zh' ? agent + '已暂停' : agent + ' paused'
  return { round, phase, language, agent, activity, motion }
}

function eligible(task: Task) {
  return (
    task.page &&
    task.phase !== 'approval' &&
    task.reason !== 'moved' &&
    task.reason !== 'permission' &&
    task.reason !== 'site_blocked'
  )
}

// One port for the visible document. Phase changes reuse its isolated UI.
// Background activity never asks Chrome for a tab or injects another script.
export class TaskGlow {
  private current?: Light
  private revision = 0
  private key = ''

  constructor(private hooks: Hooks) {}

  get attached() {
    return !!this.current?.port
  }

  private clear() {
    const previous = this.current
    this.current = undefined
    try {
      previous?.port?.disconnect()
    } catch {
      // The document may have disappeared while the port was closing.
    }
  }

  forget(tab: number) {
    if (this.current?.page.tab === tab) {
      this.revision++
      this.key = ''
      this.clear()
    }
  }

  // The port can arrive before executeScript resolves (or vice versa).
  // Both sides must identify the same main document before publishing.
  publish(error = false) {
    const light = this.current
    if (!light?.port || !light.documentId) return
    const { port, task, last } = light
    if (port.sender?.documentId !== light.documentId || !eligible(task) || !windowVisible()) {
      this.clear()
      return
    }
    const state = this.hooks.state(task)
    if (error) state.error = state.language === 'zh' ? '未完成，请打开插件查看' : 'Open Tabnip to retry'
    if (
      last &&
      last.phase === state.phase &&
      last.round === state.round &&
      last.language === state.language &&
      last.agent === state.agent &&
      last.motion === state.motion &&
      last.activity === state.activity &&
      !last.error &&
      !error
    )
      return
    try {
      port.postMessage(state)
      light.last = state
    } catch {
      this.clear()
    }
  }

  connect(port: chrome.runtime.Port) {
    const light = this.current
    const sender = port.sender
    const tab = sender?.tab
    if (
      !light ||
      light.port ||
      port.name !== light.name ||
      sender?.id !== chrome.runtime.id ||
      sender.frameId !== 0 ||
      !sender.documentId ||
      (light.documentId && light.documentId !== sender.documentId) ||
      sender.origin !== light.task.origin ||
      !tab?.active ||
      !taskTab(light.page, tab)
    ) {
      port.disconnect()
      return
    }
    light.port = port
    port.onDisconnect.addListener(() => {
      if (this.current === light) {
        this.current = undefined
        this.key = ''
      }
    })
    port.onMessage.addListener((msg) => void this.action(light, msg))
    this.publish()
  }

  private async action(light: Light, msg: unknown) {
    if (light !== this.current || !light.last || light.busy || !msg || typeof msg !== 'object') return
    if (!('op' in msg) || !('round' in msg) || Object.keys(msg).length !== 2) return
    const { op, round } = msg
    const { task, page, last } = light
    if (
      round !== last.round ||
      round !== task.round ||
      !(
        op === 'stop' ||
        (op === 'take' && last.phase !== 'human') ||
        (op === 'give' && last.phase === 'human')
      )
    )
      return
    light.busy = true
    try {
      await checkStrip(page, task.origin)
      if (
        light !== this.current ||
        !windowVisible() ||
        !eligible(task) ||
        task.page !== page ||
        task.round !== round ||
        expired(task)
      )
        return
      // The sender supplies no target. The worker chooses it from this port.
      const result = await this.hooks.intent({ op, task: task.id, round })
      if (light === this.current && !result.ok) this.publish(true)
    } catch {
      if (light === this.current) this.publish(true)
    } finally {
      light.busy = false
    }
  }

  update(slot: Slot | undefined, tasks: Task[], force = false) {
    const pages = slot ? tasks.filter(eligible) : []
    const key = pages.map((t) => t.id).join(',')
    if (!force && key === this.key) return this.publish()
    this.key = key
    const rev = ++this.revision
    if (!this.current || !pages.includes(this.current.task)) this.clear()
    else this.publish()
    if (!slot || !pages.length) return
    void this.render(rev, slot, pages).catch(() => {
      // A missing indicator must never pause an otherwise valid task.
      if (rev === this.revision) this.clear()
    })
  }

  private async render(rev: number, slot: Slot, tasks: Task[]) {
    const [tab] = await chrome.tabs.query({ windowId: slot.win, active: true })
    if (rev !== this.revision) return
    const task = tasks.find((t) => t.page?.tab === tab?.id)
    if (
      !task?.page ||
      !tab ||
      !taskTab(task.page, tab) ||
      (tab.status !== 'complete' && tab.status !== 'loading') ||
      tab.pendingUrl
    )
      return this.clear()
    if (this.current?.task === task && this.current.page === task.page) return
    this.clear()
    const { page, origin } = task
    await checkStrip(page, origin)
    if (rev !== this.revision || !windowVisible() || !eligible(task)) return
    const name = 'task-glow-' + random(12)
    const light: Light = { task, page, name }
    this.current = light
    try {
      const [frame] = await chrome.scripting.executeScript({
        target: { tabId: page.tab, frameIds: [0] },
        world: 'ISOLATED',
        injectImmediately: true,
        func: mountStrip,
        args: [origin, name, mascotArt],
      })
      if (light !== this.current) return
      if (!frame?.documentId || frame.frameId !== 0) return this.clear()
      light.documentId = frame.documentId
      this.publish()
    } catch {
      if (light === this.current) this.clear()
    }
  }
}
