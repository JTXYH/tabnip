import { defaults, durationChoices, limits, validLimit, type Limits } from './limits.js'
import { click, el, input, node, select, tr } from './options-ui.js'

type Field = Exclude<keyof Limits, 'taskMinutes'>
const fields: Record<Field, [string, string]> = {
  maxTasks: ['同时保留的任务数', 'Concurrent tasks'],
  maxClients: ['普通命令行连接数', 'CLI connections'],
  maxActions: ['每个任务的写操作上限', 'Writes per task'],
  waitSeconds: ['等待批准或交还（秒）', 'Approval or return (s)'],
  expectSeconds: ['等待操作结果（秒）', 'Expected result (s)'],
  historyRows: ['保留任务数', 'Saved tasks'],
  historySteps: ['每条保留步数', 'Steps per task'],
  sampleSeconds: ['占用刷新间隔（秒）', 'Usage refresh (s)'],
}
const advanced = Object.keys(fields) as Field[]

function isConcurrencyLimit(key: keyof Limits) {
  return key === 'maxTasks' || key === 'maxClients'
}

function duration(minutes: number) {
  if (!minutes) return tr('不限制', 'No limit')
  if (minutes % 60) return tr(minutes + ' 分钟', minutes + ' minutes')
  const h = minutes / 60
  return tr(h + ' 小时', h + (h === 1 ? ' hour' : ' hours'))
}

export class LimitsForm {
  private initial: Limits = defaults
  private active: string[] = []
  private clientHint = node('small')

  constructor() {
    click('resetLimits', () => this.fill(defaults))
    select('taskMinutes').addEventListener('change', () => {
      this.durationFields()
      if (!el('durationField').hidden) input('minutes').focus()
    })
    input('minutes').addEventListener('input', () => this.durationFields())
  }

  open(initial: Limits = defaults, active: string[] = []) {
    this.initial = initial
    this.active = active
    const field = select('taskMinutes')
    field.replaceChildren()
    for (const minutes of durationChoices) field.add(new Option(duration(minutes), String(minutes)))
    field.add(new Option(tr('自定义', 'Custom'), 'custom'))
    field.value = durationChoices.includes(initial.taskMinutes) ? String(initial.taskMinutes) : 'custom'
    const minutes = input('minutes')
    minutes.min = '1'
    minutes.max = String(limits.taskMinutes.max)
    minutes.value = String(initial.taskMinutes || defaults.taskMinutes)
    input('includeCurrent').checked = false
    this.durationFields()
    el('taskLimits').replaceChildren()
    el('activityLimits').replaceChildren()
    for (const key of advanced) {
      const box = node('label')
      const title = node('span', '', tr(...fields[key]))
      const edit = node('input')
      edit.id = key
      edit.type = 'number'
      edit.min = String(limits[key].min)
      if (!isConcurrencyLimit(key)) edit.max = String(limits[key].max)
      edit.required = true
      const range = isConcurrencyLimit(key)
        ? tr('0 表示不限制', '0 for no limit')
        : edit.min + '–' + edit.max
      title.append(node('small', '', range))
      if (key === 'maxClients') title.append(this.clientHint)
      box.append(title, edit)
      el(
        ['historyRows', 'historySteps', 'sampleSeconds'].includes(key) ? 'activityLimits' : 'taskLimits',
      ).append(box)
    }
    this.fill(initial)
  }

  updateHost(legacy: boolean) {
    const hint = legacy
      ? tr('更新本机程序后生效', 'Update the local host to apply')
      : tr('查询和停止另有预留', 'Extra slots for status and stop')
    if (this.clientHint.textContent !== hint) this.clientHint.textContent = hint
  }

  private fill(options: Limits) {
    for (const key of advanced) input(key).value = String(options[key])
  }

  private get minutes() {
    const raw = select('taskMinutes').value
    if (raw === 'custom') return input('minutes').valueAsNumber
    return raw && durationChoices.includes(Number(raw)) ? Number(raw) : NaN
  }

  private durationFields() {
    el('durationField').hidden = select('taskMinutes').value !== 'custom'
    const hidden = !this.active.length || this.minutes === this.initial.taskMinutes
    el('applyDuration').hidden = hidden
    if (hidden) input('includeCurrent').checked = false
  }

  read(invalid: (general: boolean, control: HTMLInputElement, error: string) => void) {
    const result = { ...this.initial, taskMinutes: this.minutes }
    const custom = select('taskMinutes').value === 'custom'
    for (const key of ['taskMinutes', ...advanced] as const) {
      const general = key === 'taskMinutes'
      const field = input(general ? 'minutes' : key)
      if (!general) result[key] = field.valueAsNumber
      if (validLimit(key, result[key]) && !(general && custom && !result[key])) continue
      const range = field.min + '–' + field.max
      invalid(
        general,
        field,
        isConcurrencyLimit(key)
          ? tr('请输入正整数，或填 0 表示不限制。', 'Enter a positive integer or 0 for no limit.')
          : tr(
              '请输入范围在 ' + range + ' 之间的整数。',
              'Enter a whole number in the range ' + range + '.',
            ),
      )
      return
    }
    const applyTo =
      result.taskMinutes !== this.initial.taskMinutes && input('includeCurrent').checked
        ? this.active
        : []
    return { limits: result, applyTo }
  }
}
