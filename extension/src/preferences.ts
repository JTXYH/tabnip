import { defaultScope, originsFor, validScope } from './web.js'
import { SiteList } from './site-list.js'
import { defaults, readAutoClose, readMinimizeOnReturn, retention } from './limits.js'
import { LimitsForm } from './limits-form.js'
import type { SettingsState } from './protocol.js'
import {
  button,
  click,
  confirmAction,
  daysText,
  el,
  explain,
  input,
  notice,
  pressed,
  put,
  select,
  tr,
  words,
} from './options-ui.js'

const periods = retention.choices
type Panel = 'general' | 'sites' | 'advanced'
export class Preferences {
  private dialog = el<HTMLDialogElement>('preferences')
  private list = new SiteList()
  private limits = new LimitsForm()
  private initial?: SettingsState
  private value?: SettingsState
  private clear = false
  private count = 0
  private waiting = false
  private loading = false
  private closed = false

  constructor(private send: (msg: Record<string, unknown>) => void) {
    input('automatic').addEventListener('change', () => this.controls())
    select('automaticScope').addEventListener('change', () => this.controls())
    click('settings', () => this.show())
    this.dialog.addEventListener('cancel', (e) => {
      if (this.waiting) e.preventDefault()
    })
    this.dialog.addEventListener('close', () => {
      this.initial = undefined
      this.list.reset([])
    })
    for (const id of ['close', 'cancel'])
      click(id, () => {
        if (!this.waiting) this.dialog.close()
      })
    for (const id of ['general', 'sites', 'advanced'] as const) click(id + 'Tab', () => this.tab(id))
    click('clear', () => {
      this.clear = !this.clear
      this.counter(this.count)
    })
    click('save', () => this.save())
    click('disconnect', () => this.submit({ op: 'disconnectPlan' }))
    select('days').addEventListener('change', () => {
      el('custom').hidden = select('days').value !== 'custom'
      if (!el('custom').hidden) input('customDays').focus()
    })
  }

  show() {
    if (!this.value || this.closed || this.waiting || this.loading || this.dialog.open) return
    this.loading = true
    this.send({ op: 'sites' })
  }

  update(value: SettingsState, waiting: boolean, closed: boolean) {
    this.value = value
    this.waiting = waiting
    this.closed = closed
    this.controls()
  }

  confirmDisconnect({
    token,
    tasks,
    windows,
    kept,
  }: {
    token: string
    tasks: number
    windows: number
    kept: number
  }) {
    if (!this.dialog.open || this.closed || this.waiting || this.value?.connection === 'offline') return
    const message = []
    if (tasks)
      message.push(
        tr(
          '将结束当前 Chrome 配置中的 ' + tasks + ' 个任务。',
          'This ends ' + tasks + (tasks === 1 ? ' task' : ' tasks') + ' in this Chrome profile.',
        ),
      )
    if (windows)
      message.push(
        tr(
          '关闭窗口会丢失未保存的内容。取消勾选可保留页面。',
          'Closing windows may discard unsaved changes. Uncheck to keep the pages open.',
        ),
      )
    if (kept) message.push(tr('无法核实归属的页面将保留。', 'Unverified pages will stay open.'))
    if (!message.length)
      message.push(tr('之后可在浏览器工具栏重新连接。', 'Reconnect from the browser toolbar.'))
    confirmAction(
      windows
        ? tr('断开连接并关闭窗口？', 'Disconnect and close windows?')
        : tr('断开本机连接？', 'Disconnect the host?'),
      message.join('\n'),
      tasks ? tr('结束任务并断开', 'End tasks and disconnect') : words.disconnect,
      () =>
        this.submit({
          op: 'disconnect',
          token,
          closeWindows: windows > 0 && input('closeWindows').checked,
        }),
      windows
        ? tr(
            '关闭全部 Tabnip 窗口（' + windows + ' 个）',
            'Close ' + (windows === 1 ? 'the Tabnip window' : 'all ' + windows + ' Tabnip windows'),
          )
        : '',
    )
  }

  open(blocked: string[], revision: number, active?: string[]) {
    if (!this.loading || !this.value || this.closed) return
    this.loading = false
    if (revision !== this.value.revision) {
      notice('error', explain('conflict'))
      return
    }
    this.initial = this.value
    input('automatic').checked = this.initial.automatic
    select('automaticScope').value = this.initial.automaticScope ?? defaultScope
    input('notify').checked = this.initial.notify
    input('minimizeOnReturn').checked = readMinimizeOnReturn(this.initial.minimizeOnReturn)
    input('autoCloseWindow').checked = readAutoClose(this.initial.autoCloseWindow)
    this.clear = false
    this.list.reset(blocked)
    this.limits.open(this.initial.limits, active)
    this.tab('general')
    this.counter(this.count)
    const field = select('days')
    field.replaceChildren()
    for (const n of periods)
      field.add(
        new Option(
          !n ? tr('不记录', 'Off') : n === 1 ? tr('24 小时', '24 hours') : daysText(n),
          String(n),
        ),
      )
    field.add(new Option(tr('自定义', 'Custom'), 'custom'))
    field.value = periods.includes(this.value.days) ? String(this.value.days) : 'custom'
    input('customDays').min = '1'
    input('customDays').max = String(retention.max)
    input('customDays').value = String(this.value.days || retention.initial)
    el('custom').hidden = field.value !== 'custom'
    this.controls()
    this.dialog.showModal()
  }

  cancelLoad() {
    this.loading = false
  }

  counter(count: number) {
    this.count = count
    put(
      'savedCount',
      this.clear
        ? tr('保存后将清空所有记录', 'Save to clear all records')
        : tr('已保存 ' + count + ' 条已结束的任务记录', count + ' completed tasks saved'),
    )
    put('clear', this.clear ? tr('撤销清空', 'Undo') : tr('清空历史', 'Clear history'))
    button('clear').disabled = !count && !this.value?.busy
  }

  saved(code?: string) {
    if (!this.dialog.open) return false
    if (code) notice('feedback', explain(code))
    else this.dialog.close()
    return true
  }

  private controls() {
    const v = this.value
    if (!v) return
    if (this.initial) this.limits.updateHost(v.connection === 'connected' && v.clientLimits === false)
    const disabled = this.waiting || this.closed
    button('settings').disabled = disabled
    notice(
      'autoWarning',
      v.busy && v.automatic
        ? tr(
            '关闭后会停止所有任务，保留已打开的页面。',
            'Turning this off stops all tasks and keeps their pages open.',
          )
        : '',
    )
    el('autoWarning').hidden = !(this.initial && v.busy && v.automatic && !input('automatic').checked)
    input('automatic').disabled = disabled || (!v.automatic && v.connection !== 'connected')
    input('notify').disabled = disabled
    input('minimizeOnReturn').disabled = disabled
    input('autoCloseWindow').disabled = disabled
    if (!this.initial) {
      input('automatic').checked = v.automatic
      select('automaticScope').value = v.automaticScope ?? defaultScope
      input('notify').checked = v.notify
      input('minimizeOnReturn').checked = readMinimizeOnReturn(v.minimizeOnReturn)
      input('autoCloseWindow').checked = readAutoClose(v.autoCloseWindow)
    }
    el('scopeField').hidden = !input('automatic').checked
    el('insecure').hidden = select('automaticScope').value === 'https'
    select('automaticScope').disabled = disabled || v.connection !== 'connected'
    button('save').disabled = disabled
    button('disconnect').disabled = disabled || v.preparing || v.connection === 'offline'
    button('close').disabled = button('cancel').disabled = this.waiting
    this.dialog.querySelector<HTMLElement>('.content')!.inert = disabled
    if (this.closed && this.dialog.open) this.dialog.close()
  }

  private tab(panel: Panel) {
    for (const id of ['general', 'sites', 'advanced']) {
      el(id).hidden = panel !== id
      pressed(id + 'Tab', panel === id)
    }
    if (panel === 'sites') this.list.show()
    el('disconnect').hidden = panel !== 'general'
    this.dialog.querySelector('.content')!.scrollTop = 0
    notice('feedback')
  }

  private save() {
    const initial = this.initial
    if (!initial || this.waiting || this.closed) return
    if (initial.revision !== this.value?.revision) return notice('feedback', explain('conflict'))
    const draft = this.limits.read((general, field, error) => {
      this.tab(general ? 'general' : 'advanced')
      field.focus()
      notice('feedback', error)
    })
    if (!draft) return
    const days =
      select('days').value === 'custom'
        ? input('customDays').valueAsNumber
        : Number(select('days').value)
    if (
      !Number.isInteger(days) ||
      days < 0 ||
      days > retention.max ||
      (days === 0 && select('days').value === 'custom')
    ) {
      this.tab('general')
      input('customDays').focus()
      return notice(
        'feedback',
        tr(
          '请输入 1 到 ' + retention.max + ' 的整数。',
          'Enter a whole number from 1 to ' + retention.max + '.',
        ),
      )
    }
    if (this.list.pending) {
      this.tab('sites')
      return notice(
        'feedback',
        tr('请先将输入的域名加入名单或取消添加。', 'Add or cancel the pending domains first.'),
      )
    }
    const automatic = input('automatic').checked
    const automaticScope = select('automaticScope').value
    if (!validScope(automaticScope)) return notice('feedback', explain('settings'))
    const priorOrigins = initial.automatic ? originsFor(initial.automaticScope ?? defaultScope) : []
    const nextOrigins = automatic ? originsFor(automaticScope) : []
    const edits = {
      op: 'save',
      revision: initial.revision,
      profile: initial.profile,
      days,
      ...draft,
      clear: this.clear,
      automatic,
      automaticScope,
      notify: input('notify').checked,
      minimizeOnReturn: input('minimizeOnReturn').checked,
      autoCloseWindow: input('autoCloseWindow').checked,
      blocked: this.list.draft,
    }
    const warnings: string[] = []
    if (initial.automatic && !automatic)
      warnings.push(
        tr(
          '将关闭自动执行，停止所有当前任务并保留页面。',
          'Automatic tasks will be turned off. Active tasks will stop and their pages will stay open.',
        ),
      )
    if (automatic && priorOrigins.some((origin) => !nextOrigins.includes(origin)))
      warnings.push(
        tr(
          '移出自动执行范围的任务会停止，已打开的页面会保留。',
          'Tasks outside the new scope will stop. Their pages will stay open.',
        ),
      )
    if (this.clear || (!days && initial.days))
      warnings.push(tr('已记录的历史将被永久清空。', 'Recorded history will be permanently cleared.'))
    else if (days < initial.days)
      warnings.push(
        tr(
          '早于 ' + daysText(days) + ' 的记录将被永久删除。',
          'History older than ' + daysText(days) + ' will be deleted.',
        ),
      )
    const prior = initial.limits ?? defaults
    if (
      !this.clear &&
      days &&
      initial.days &&
      (draft.limits.historyRows < prior.historyRows || draft.limits.historySteps < prior.historySteps)
    )
      warnings.push(
        tr(
          '超出新上限的旧记录或步骤将被永久删除。',
          'Older tasks or steps beyond the new limits will be permanently deleted.',
        ),
      )
    if (draft.applyTo.length)
      warnings.push(
        draft.limits.taskMinutes === 0
          ? tr(
              '当前任务将不再自动到期，仍可随时停止。',
              'Active tasks will no longer expire. You can still stop them.',
            )
          : tr(
              '当前任务按原开始时间重新计算，已超时的任务将停止并保留页面。',
              'Active tasks keep their start times. Overdue tasks will stop and keep their tabs.',
            ),
      )
    const removed = this.list.removed
    if (removed)
      warnings.push(
        tr('将移除 ' + removed + ' 条网站限制。', removed + ' site restrictions will be removed.'),
      )
    if (edits.blocked && this.value.busy)
      warnings.push(
        tr(
          '命中新限制的任务会停止，已打开的页面会保留。',
          'Newly blocked tasks will stop. Open pages will be kept.',
        ),
      )
    const apply = () => this.submit(edits)
    if (warnings.length)
      confirmAction(
        tr('确认保存更改？', 'Save these changes?'),
        warnings.join('\n'),
        tr('确认保存', 'Save changes'),
        apply,
      )
    else apply()
  }

  private submit(data: Record<string, unknown>) {
    if (!this.dialog.open || this.waiting || this.closed) return
    notice('feedback')
    this.send(data)
  }
}
