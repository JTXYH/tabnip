import { defaults, minute } from './limits.js'
import { click, el, node, pressed, put, tr, words } from './options-ui.js'
import type { SettingsState } from './protocol.js'

interface Sample {
  rss: number
  cpuUs: number
  elapsedMs: number
  clients: number
  pageCommands: number
  lastPageMs?: number
}

type Point = { at: number; memory: number; cpu?: number }
function value(id: string, number: string, unit = '') {
  const target = el(id)
  if (target.textContent === number + unit) return
  target.textContent = number
  if (unit) target.append(node('small', '', unit))
}

export function cpuPercent(prior: Sample | undefined, sample: Sample) {
  if (!prior || sample.elapsedMs <= prior.elapsedMs || sample.cpuUs < prior.cpuUs) return
  return (sample.cpuUs - prior.cpuUs) / ((sample.elapsedMs - prior.elapsedMs) * 10)
}

export class Metrics {
  private timer?: ReturnType<typeof setTimeout>
  private prior?: Sample
  private points: Point[] = []
  private active = false
  private seconds = defaults.sampleSeconds
  private mode: 'memory' | 'cpu' = 'memory'
  constructor(private request: () => void) {
    for (const id of ['memory', 'processor'] as const)
      click(id, () => {
        this.mode = id === 'memory' ? 'memory' : 'cpu'
        pressed('memory', id === 'memory')
        pressed('processor', id === 'processor')
        this.draw()
      })
  }

  update(state: SettingsState, visible: boolean) {
    const connected = state.connection === 'connected'
    const active = visible && connected && state.metrics
    const seconds = state.limits?.sampleSeconds ?? defaults.sampleSeconds
    put(
      'sampling',
      !connected
        ? tr('连接本机后显示进程数据', 'Connect to see resource usage')
        : !state.metrics
          ? tr('请更新本机程序并重新连接', 'Update the host and reconnect')
          : tr('页面可见时每 ' + seconds + ' 秒更新', 'Updates every ' + seconds + 's while visible'),
    )
    put('connection', words[state.connection])
    el('connection').dataset.live = String(connected)
    const tabs = String(Math.max(0, state.tabs - Number(state.anchor))) + tr(' 个', '')
    const target = el('tabs')
    const anchor = state.anchor ? tr(' + 1 个待命页', ' + 1 standby') : ''
    if (target.textContent !== tabs + anchor) {
      target.textContent = tabs
      if (anchor) target.append(node('small', '', anchor))
    }
    if (this.active === active && seconds === this.seconds) return
    const reschedule = this.active && active
    this.active = active
    this.seconds = seconds
    clearTimeout(this.timer)
    if (reschedule) {
      this.timer = setTimeout(() => this.sample(), this.seconds * 1000)
      return
    }
    this.prior = undefined
    this.points = []
    this.draw()
    for (const id of ['cpu', 'rss', 'clients', 'commands', 'latency']) value(id, '—')
    if (active) this.sample()
  }

  private sample() {
    if (!this.active) return
    this.request()
    this.timer = setTimeout(() => this.sample(), this.seconds * 1000)
  }

  receive(msg: Sample) {
    if (!this.active) return
    if (Number.isSafeInteger(msg.clients)) value('clients', String(msg.clients))
    if (Number.isSafeInteger(msg.pageCommands)) value('commands', String(msg.pageCommands))
    if (typeof msg.lastPageMs === 'number' && Number.isFinite(msg.lastPageMs))
      value('latency', msg.lastPageMs.toFixed(1) + ' ms')
    else value('latency', '—')
    if (![msg.rss, msg.cpuUs, msg.elapsedMs].every((n) => Number.isSafeInteger(n) && n >= 0)) {
      this.prior = undefined
      value('cpu', '—')
      value('rss', '—')
      return
    }
    const memory = msg.rss / 1048576
    const cpu = cpuPercent(this.prior, msg)
    value('rss', memory.toFixed(2), 'MiB')
    if (cpu === undefined) value('cpu', '—')
    else value('cpu', cpu > 0 && cpu < 0.1 ? '<0.1' : cpu.toFixed(1), '%')
    const at = performance.now()
    if (this.prior && msg.elapsedMs < this.prior.elapsedMs) this.points = []
    this.prior = msg
    this.points.push({ at, memory, cpu })
    this.points = this.points.filter((p) => p.at >= at - minute).slice(-80)
    this.draw()
  }

  private draw() {
    const chart = document.querySelector<SVGSVGElement>('.chart svg')!
    const points = this.points.flatMap((p) => {
      const value = p[this.mode]
      return value === undefined ? [] : [{ at: p.at, value }]
    })
    const last = points.at(-1)
    chart.toggleAttribute('data-ready', !!last)
    put('chartHint', this.active && points.length < 2 ? tr('正在采样', 'Sampling…') : '')
    if (!last) {
      put('high', '')
      put('low', '')
      return
    }
    const values = points.map((p) => p.value)
    const min = Math.min(...values)
    const max = Math.max(...values)
    const pad = Math.max((max - min) * 0.14, this.mode === 'cpu' ? 0.1 : 0.05)
    const low = this.mode === 'cpu' ? 0 : Math.max(0, Math.floor((min - pad) * 10) / 10)
    const high = Math.ceil((max + pad) * 10) / 10
    put('high', high.toFixed(1))
    put('low', low.toFixed(1))
    const y = (n: number) => (100 - (100 * (n - low)) / (high - low)).toFixed(2)
    const x = (at: number) => (299 * (1 - (last.at - at) / minute)).toFixed(1)
    const path = points.map((p, i) => (i ? 'L' : 'M') + x(p.at) + ' ' + y(p.value)).join(' ')
    el('line').setAttribute('d', path)
    el('area').setAttribute('d', path + ' L299 100 L' + x(points[0]!.at) + ' 100 Z')
    el('point').setAttribute('cy', y(last.value))
  }
}
