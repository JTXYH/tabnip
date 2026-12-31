// One progress stream per card. A takeover always targets one pending handoff.
// No page, canvas, input, wheel listener or local network connection.
;(() => {
  // One inline card per group. Never ask the client to open a side panel.
  const hidden = () => document.hidden || document.body.hidden
  const el = (name) => document.getElementById(name)
  const zh = navigator.language?.toLowerCase().startsWith('zh')
  const say = (cn, en) => (zh ? cn : en)
  document.documentElement.lang = zh ? 'zh-CN' : 'en'
  const track = el('track')
  // Keep distinct click targets so an incoming handoff cannot turn a press
  // on Preview into a takeover between pointer down and pointer up.
  const actions = { take: el('take'), preview: el('preview') }
  actions.take.querySelector('span').textContent = say('接管', 'Take over')
  actions.preview.querySelector('span').textContent = say('预览', 'Preview')
  actions.preview.title = say(
    '在 Chrome 查看，助手继续执行',
    'Show in Chrome while the assistant keeps working',
  )
  const steps = {
    open: ['正在打开网页', 'Opening page'],
    read: ['正在读取页面', 'Reading page'],
    up: ['正在向上滚动', 'Scrolling up'],
    down: ['正在向下滚动', 'Scrolling down'],
    scroll: ['正在滚动页面', 'Scrolling'],
    fill: ['正在填写内容', 'Filling in a field'],
    click: ['正在点击', 'Clicking'],
    hover: ['正在悬停', 'Hovering'],
    enter: ['正在发送回车', 'Sending Enter'],
    select: ['正在选择选项', 'Selecting an option'],
    upload: ['正在上传文件', 'Uploading a file'],
    find: ['正在查找内容', 'Finding content'],
    verify: ['正在核对结果', 'Checking the result'],
    expect: ['正在等待结果', 'Waiting for the result'],
    loading: ['正在加载网页', 'Loading page'],
    think: ['正在分析', 'Thinking'],
  }
  const last = {
    open: ['已打开网页', 'Page opened'],
    read: ['已读取页面', 'Page read'],
    up: ['已向上滚动', 'Scrolled up'],
    down: ['已向下滚动', 'Scrolled down'],
    fill: ['已填写内容', 'Field filled'],
    click: ['已点击', 'Clicked'],
    hover: ['已发出悬停', 'Hover sent'],
    enter: ['已发送回车', 'Enter sent'],
    select: ['已选择选项', 'Option selected'],
    upload: ['已选择文件', 'File selected'],
    expect: ['已核对结果', 'Result checked'],
  }
  const labels = {
    connecting: ['正在连接', 'Connecting'],
    approval: ['等待在 Chrome 中批准', 'Awaiting approval in Chrome'],
    manual: ['需要你操作', 'Your help is needed'],
    paused: ['任务已暂停', 'Task paused'],
    human: ['由你操作', 'You’re in control'],
    returned: ['正在交还', 'Returning control'],
    opening: ['正在打开 Chrome', 'Opening Chrome'],
    reconnecting: ['正在重新连接', 'Reconnecting'],
    offline: ['Chrome 未连接', 'Chrome disconnected'],
    ended: ['任务已结束', 'Task ended'],
    missing: ['未找到这项任务', 'Task not found'],
    stale: ['请重新打开这项任务的卡片', 'Reopen this task’s card'],
    profile: ['请指定 Chrome 配置', 'Select a Chrome profile'],
    upgrade: ['请更新 Tabnip 并重载扩展', 'Update Tabnip and reload the extension'],
    error: ['暂时无法刷新进度', 'Progress temporarily unavailable'],
  }
  const active = new Set([
    'group',
    'running',
    'verify',
    'approval',
    'manual',
    'paused',
    'human',
    'returned',
    'reconnecting',
  ])
  const token = (v) => typeof v === 'string' && /^[a-f0-9]{24}$/.test(v)
  const number = (n) => Number.isSafeInteger(n) && n > 0
  const label = (group, key) =>
    typeof key === 'string' && Object.hasOwn(group, key) ? say(...group[key]) : ''

  // Only the bundled artwork supplies SVG nodes. Keep the face mounted across
  // polls so reading, blinking and typing never restart on a status refresh.
  const mark = el('mark')
  const art = JSON.parse(el('mascot-art')?.textContent || 'null')
  function draw([tag, attrs, ...children]) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value))
    for (const child of children) node.append(draw(child))
    return node
  }
  function pose(motion) {
    if (!art || mark.dataset.motion === motion || !Object.hasOwn(art.props, motion)) return
    let cat = mark.querySelector('.tn-cat')
    if (!cat) {
      cat = draw(art.face)
      mark.append(cat)
    } else cat.lastElementChild.remove()
    const prop = draw(art.props[motion])
    if (motion === 'read') {
      const page = draw([
        'path',
        {
          class: 'turn-page',
          d: 'M75 97Q101 85 126 85v9q-25 1-51 12Z',
          fill: 'white',
          stroke: '#2866cd',
          'stroke-width': 2.4,
        },
      ])
      prop.querySelector('.tn-bookpaws')?.before(page)
    }
    cat.append(prop)
    mark.dataset.motion = motion
  }
  const phases = {
    connecting: 'loading',
    opening: 'open',
    reconnecting: 'loading',
    approval: 'confirm',
    manual: 'confirm',
    paused: 'paused',
    human: 'human',
    returned: 'returned',
    offline: 'paused',
    ended: 'done',
  }
  function actionMotion(op, completed = false) {
    if (op === 'scroll') return 'down'
    if (op === 'expect') return completed ? 'verify' : 'loading'
    if (op === 'upload') return 'select'
    return op
  }
  const counts = new Map()
  const pending = (v) => v.phase === 'manual' || v.phase === 'paused'
  const canTake = (v) => pending(v) && token(v.button)
  function actionFor(v) {
    if (canTake(v)) return { name: 'take', button: v.button }
    if ((v.phase === 'running' || v.phase === 'verify') && token(v.preview))
      return { name: 'preview', button: v.preview }
  }
  function updateActions(buttons, task, disabled = false) {
    const action = !hidden() && task && actionFor(task)
    for (const [name, button] of Object.entries(buttons)) {
      const hide = name !== action?.name
      if (button.hidden !== hide) button.hidden = hide
      if (button.disabled !== disabled) button.disabled = disabled
    }
  }
  function describe(v) {
    if (number(v.count)) counts.set(v.index, v.count)
    const recorded = counts.get(v.index)
    let title = label(labels, v.phase),
      motion = Object.hasOwn(phases, v.phase) ? phases[v.phase] : 'error',
      status = '',
      ratio
    if (v.phase === 'running' || v.phase === 'verify') {
      const p = v.progress
      if (number(p?.step) && number(p.total) && p.step <= p.total && label(steps, p.op)) {
        title = label(steps, p.op)
        motion = p.op === 'scroll' && v.activity === 'up' ? 'up' : actionMotion(p.op)
        status = say('第 ' + p.step + ' 步，共 ' + p.total + ' 步', 'Step ' + p.step + ' of ' + p.total)
        ratio = p
      } else {
        const current = label(steps, v.activity) ? v.activity : v.phase === 'verify' ? 'verify' : ''
        const previous = label(last, v.latest) ? v.latest : ''
        title =
          label(steps, current) ||
          label(last, previous) ||
          say('等待下一步', 'Waiting for the next step')
        motion = current ? actionMotion(current) : actionMotion(previous || 'idle', true)
        if (number(v.count))
          status = say('已执行 ' + v.count + ' 步', v.count === 1 ? '1 step' : v.count + ' steps')
      }
      if (v.previewFailed) title = say('未能打开预览', 'Could not open preview')
    } else if (pending(v)) {
      if (v.reason === 'login') title = say('需要你登录', 'Sign-in needed')
      else if (v.reason === 'confirm') title = say('需要你确认', 'Please confirm')
      if (['login', 'confirm', 'blocked'].includes(v.reason)) motion = v.reason
      status = token(v.button)
        ? say('在 Chrome 继续', 'Continue in Chrome')
        : say('请查看 Chrome', 'Check Chrome')
    } else if (v.phase === 'human') status = say('完成后在 Chrome 交还', 'Return in Chrome when done')
    else if (v.phase === 'ended' && recorded) {
      // The last observed count is not evidence that the whole batch finished.
      status = say(
        '已记录 ' + recorded + ' 步',
        recorded === 1 ? '1 step recorded' : recorded + ' steps recorded',
      )
    }
    return { title: title || label(labels, 'error'), motion, status, ratio }
  }
  const text = (node, value) => {
    if (node.textContent !== value) node.textContent = value
  }
  // Only show steps the driver actually counted. One run may include many
  // reads between two polls. All labels and icon paths are local constants.
  const operations = {
    open: [
      '打开网页',
      'Open page',
      'M3 6a2 2 0 012-2h14a2 2 0 012 2v12a2 2 0 01-2 2H5a2 2 0 01-2-2ZM3 9h18M7 6.5h.1M10 6.5h.1',
    ],
    read: [
      '读取页面',
      'Read page',
      'M12 6c-3-2-6-2-10-1v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1v14',
    ],
    up: ['向上滚动', 'Scroll up', 'M12 20V4M5 11l7-7 7 7'],
    down: ['向下滚动', 'Scroll down', 'M12 4v16m-7-7 7 7 7-7'],
    fill: ['填写内容', 'Fill field', 'M14 6l4 4M4 16 16 4a2.8 2.8 0 014 4L8 20l-5 1ZM13 20h8'],
    click: [
      '点击控件',
      'Click control',
      'm9 9 12 4-5 2-2 6ZM3 9h2M5 4l1.5 1.5M10 2v3M16 4l-2 2M4 15l2-2',
    ],
    hover: ['悬停', 'Hover', 'm4 3 6 17 3-7 7-3Z'],
    enter: ['发送回车', 'Press Enter', 'M20 5v9H4m5-5-5 5 5 5'],
    select: ['选择选项', 'Choose option', 'M4 5h16M4 12h6M4 19h6m3-4 3 3 5-6'],
    upload: ['选择文件', 'Select file', 'M12 15V3M7 8l5-5 5 5M3 15v4a2 2 0 002 2h14a2 2 0 002-2v-4'],
    expect: ['核对结果', 'Check result', 'M21 12a9 9 0 11-18 0 9 9 0 0118 0Zm-13 0 3 3 5-6'],
  }
  const recent = el('recent')
  const log = el('log')
  el('log-title').textContent = say('最近操作', 'Recent activity')
  const details = document.createElement('button')
  details.id = 'details'
  details.type = 'button'
  details.title = el('log-title').textContent
  details.setAttribute('aria-controls', 'recent')
  details.setAttribute('aria-describedby', 'count')
  function expandLog(expanded) {
    recent.hidden = !expanded
    details.setAttribute('aria-expanded', String(expanded))
  }
  details.addEventListener('click', () => expandLog(recent.hidden))
  let lastLog, lastIndex, finishedIndex
  function clearLog() {
    if (lastLog) log.replaceChildren()
    expandLog(false)
    lastLog = undefined
  }
  function showLog(v) {
    if (v.index !== lastIndex) clearLog()
    lastIndex = v.index
    if (['manual', 'paused', 'human', 'returned', 'ended', 'opening'].includes(v.phase)) return
    const runs = v.recent
    if (
      !['running', 'verify'].includes(v.phase) ||
      !number(v.count) ||
      v.count < 2 ||
      !Array.isArray(runs) ||
      !runs.length ||
      runs.length > 5 ||
      runs.at(-1)?.[1] !== v.latest
    )
      return clearLog()
    let end = v.count
    const items = []
    for (let i = runs.length - 1; i >= 0; i--) {
      if (!Array.isArray(runs[i])) return clearLog()
      const [first, op] = runs[i]
      if (!number(first) || first > end || typeof op !== 'string' || !Object.hasOwn(operations, op))
        return clearLog()
      items.push({ first, end, op })
      end = first - 1
    }
    const key = JSON.stringify(items)
    if (lastLog === key) return
    lastLog = key
    log.replaceChildren(
      ...items.map(({ first, end, op }) => {
        const [cn, en, d] = operations[op]
        const row = document.createElement('li')
        const icon = draw(['svg', { viewBox: '0 0 24 24', 'aria-hidden': true }, ['path', { d }]])
        const range = document.createElement('span')
        const steps = first === end ? String(first) : first + '–' + end
        range.textContent = say('第 ' + steps + ' 步', (first === end ? 'Step ' : 'Steps ') + steps)
        row.append(icon, say(cn, en), range)
        return row
      }),
    )
  }
  function renderHeading(v, title) {
    const step = el('step')
    showLog(v)
    const ended = v.phase === 'ended'
    document.body.toggleAttribute('data-ended', ended)
    // Collapse once at completion. Reopening a finished log is a local
    // action, not a new tool invocation, and survives the next idle poll.
    const index = v.index ?? 0
    if (ended && finishedIndex !== index) expandLog(false)
    finishedIndex = ended ? index : undefined
    if (lastLog) {
      text(details, title)
      if (!details.isConnected) step.replaceChildren(details)
    } else if (details.isConnected || toggle.isConnected) step.replaceChildren(title)
    else text(step, title)
  }
  const list = el('tasks')
  list.setAttribute('aria-label', say('任务进度', 'Task progress'))
  const earlier = document.createElement('li')
  earlier.id = 'earlier'
  earlier.setAttribute('role', 'presentation')
  const toggle = document.createElement('button')
  toggle.id = 'toggle'
  toggle.type = 'button'
  toggle.setAttribute('aria-controls', 'tasks')
  toggle.setAttribute('aria-expanded', 'true')
  const totalLabel = document.createElement('span')
  totalLabel.className = 'total'
  toggle.append('Tabnip', totalLabel)
  toggle.setAttribute('aria-describedby', 'count')
  function reveal(target) {
    if (
      target &&
      (target.offsetTop < list.scrollTop ||
        target.offsetTop + target.offsetHeight > list.scrollTop + list.clientHeight)
    )
      list.scrollTop = target.offsetTop
  }
  function showTasks(expanded) {
    list.hidden = !expanded
    toggle.setAttribute('aria-expanded', String(expanded))
    // Reveal a pending handoff even if many earlier tasks have ended. Never
    // move the list during polling while the user is choosing a button.
    if (expanded)
      reveal(
        list.querySelector('[data-kind="take"]') ||
          list.querySelector('[data-index]:not([data-kind="ended"])'),
      )
  }
  let manualCollapse = false
  let endedTotal = 0
  toggle.addEventListener('click', () => {
    manualCollapse = !list.hidden
    showTasks(!manualCollapse)
  })
  const totals = {
    take: ['待接管', 'awaiting takeover'],
    approval: ['待批准', 'awaiting approval'],
    paused: ['已暂停', 'paused'],
    human: ['由你操作', 'under your control'],
    error: ['需检查', 'unavailable'],
    reconnecting: ['重连中', 'reconnecting'],
    running: ['进行中', 'running'],
    ended: ['已结束', 'ended'],
  }
  function kind(v) {
    if (pending(v)) return canTake(v) ? 'take' : 'paused'
    if (['verify', 'returned'].includes(v.phase)) return 'running'
    return Object.hasOwn(totals, v.phase) ? v.phase : 'error'
  }
  const rows = new Map()
  function createRow(index) {
    const item = el('row').content.firstElementChild.cloneNode(true)
    item.dataset.index = index
    const name = say('任务 ', 'Task ') + index
    item.querySelector('.number').textContent = name
    const title = item.querySelector('.title')
    const status = item.querySelector('.status')
    const buttons = {}
    for (const [action, original] of Object.entries(actions)) {
      const button = original.cloneNode(true)
      button.removeAttribute('id')
      button.className = action
      button.setAttribute('aria-label', button.textContent.trim() + say('', ' ') + name)
      button.addEventListener('click', (e) => accept(e, button, action, index))
      item.append(button)
      buttons[action] = button
    }
    list.append(item)
    const row = { item, title, status, buttons }
    rows.set(index, row)
    return row
  }
  function renderGroup({ tasks, total = tasks.length }, opening) {
    clearLog()
    const groups = new Map()
    const current = new Set()
    for (const task of tasks) {
      current.add(task.index)
      const row = rows.get(task.index) || createRow(task.index)
      const state = kind(task)
      const details = describe(task.index === opening?.index ? { phase: 'opening' } : task)
      if (!groups.has(state)) groups.set(state, { count: 0, motion: details.motion })
      groups.get(state).count++
      if (row.item.dataset.kind !== state) row.item.dataset.kind = state
      text(row.title, details.title)
      text(row.status, details.status)
      updateActions(row.buttons, task, !!opening)
    }
    for (const [index, row] of rows) {
      if (current.has(index)) continue
      row.item.remove()
      rows.delete(index)
      counts.delete(index)
    }
    const omitted = total - tasks.length
    if (omitted) {
      const ended = groups.get('ended') || { count: 0, motion: 'done' }
      ended.count += omitted
      groups.set('ended', ended)
      text(
        earlier,
        say(
          '另有 ' + omitted + ' 项较早结束的任务未列出',
          omitted === 1
            ? '1 task that ended earlier is hidden'
            : omitted + ' tasks that ended earlier are hidden',
        ),
      )
      if (!earlier.isConnected) list.prepend(earlier)
    } else earlier.remove()
    const ended = groups.get('ended')?.count === total
    document.body.toggleAttribute('data-ended', ended)
    const attached = toggle.isConnected
    if (!attached) el('step').replaceChildren(toggle)
    // A user closing the list is different from the final task ending.
    // Only the latter allows a later live task to expand it automatically.
    if (ended && endedTotal !== total) showTasks(false)
    else if (!ended && endedTotal) showTasks(!manualCollapse)
    else if (!attached) showTasks(toggle.getAttribute('aria-expanded') === 'true')
    endedTotal = ended ? total : 0
    text(totalLabel, total + (ended ? say(' 个任务已结束', ' tasks ended') : say(' 个任务', ' tasks')))
    const label = 'Tabnip · ' + totalLabel.textContent
    if (toggle.getAttribute('aria-label') !== label) toggle.setAttribute('aria-label', label)
    updateActions(actions)
    track.hidden = el('source').hidden = true
    const keys = Object.keys(totals).filter((key) => groups.has(key))
    const count = el('count')
    const labels = keys.map((key) => {
      const n = groups.get(key).count
      return say(totals[key][0] + ' ' + n, n + ' ' + totals[key][1])
    })
    if (count.textContent !== labels.join(' '))
      count.replaceChildren(
        ...keys.flatMap((key, i) => {
          const entry = document.createElement('span')
          entry.dataset.kind = key
          entry.textContent = labels[i]
          return i ? [' ', entry] : [entry]
        }),
      )
    pose(opening ? 'open' : groups.get(keys[0]).motion)
  }
  function render(state, opening) {
    const grouped = state.phase === 'group'
    if (grouped && (state.tasks.length !== 1 || state.total > 1)) return renderGroup(state, opening)
    const task = grouped ? state.tasks[0] : state
    const v = opening ? { phase: 'opening', index: task.index } : task
    const { title, motion, status, ratio } = describe(v)
    list.hidden = true
    el('source').hidden = !number(v.index)
    renderHeading(v, title)
    text(el('source'), number(v.index) ? say('任务 ', 'Task ') + v.index : '')
    text(el('count'), status)
    pose(motion)
    updateActions(actions, v)
    track.hidden = !ratio
    if (ratio) {
      track.setAttribute('aria-valuemax', String(ratio.total))
      track.setAttribute('aria-valuenow', String(ratio.step))
      track.setAttribute('aria-valuetext', status)
      el('fill').style.width = (ratio.step / ratio.total) * 100 + '%'
    }
  }
  let seq = 0,
    timer,
    view,
    session,
    ready = false,
    busy = false,
    closed = false,
    failures = 0,
    queued
  const calls = new Map()
  const post = (payload) => window.parent.postMessage({ jsonrpc: '2.0', ...payload }, '*')
  function rpc(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++seq
      const timeout = setTimeout(() => {
        calls.delete(id)
        reject(Error('timeout'))
      }, 8000)
      calls.set(id, (msg) => {
        clearTimeout(timeout)
        if (msg.error) reject(Error('host'))
        else resolve(msg.result)
      })
      post({ method, params, id })
    })
  }
  function schedule(now = false) {
    clearTimeout(timer)
    if (!closed && !hidden() && view && !busy) {
      const ms = view.intervalMs
      const period =
        Number.isInteger(ms) && ms >= refresh.min && ms <= refresh.max ? ms : refresh.initial
      timer = setTimeout(() => poll(), now ? 0 : period * 2 ** Math.min(failures, 3))
    }
  }
  function validGroup(v) {
    if (v.round !== 0 || !Array.isArray(v.tasks)) return false
    const total = v.total === undefined ? v.tasks.length : v.total
    if (!number(total) || total < v.tasks.length) return false
    const seen = new Set()
    for (const task of v.tasks) {
      if (!number(task?.index) || seen.has(task.index)) return false
      seen.add(task.index)
      const action = actionFor(task)
      if (action) {
        if (!number(task.round) || seen.has(action.button)) return false
        seen.add(action.button)
      }
    }
    return true
  }
  function apply(v) {
    if (closed) return
    if (!v || !active.has(v.phase)) {
      closed = true
      clearTimeout(timer)
      return render(v || { phase: 'error' })
    }
    if (
      !token(v.session) ||
      (session && session !== v.session) ||
      !Number.isSafeInteger(v.round) ||
      v.round < (view?.round ?? 0) ||
      (v.phase === 'group' && !validGroup(v))
    ) {
      closed = true
      return render({ phase: 'stale' })
    }
    session = v.session
    view = v
    failures = v.phase === 'reconnecting' ? failures + 1 : 0
    render(v)
  }
  function current(index) {
    if (view?.phase !== 'group') return view
    if (index === undefined && view.tasks.length === 1) return view.tasks[0]
    return view.tasks.find((task) => task.index === index)
  }
  async function poll(click) {
    if (closed || busy || hidden() || !view) return
    clearTimeout(timer)
    busy = true
    try {
      const args = { session, round: view.round }
      if (click) {
        args.button = click.button
        render(view, click)
      }
      const result = await rpc('tools/call', {
        name: click ? 'tabnip_card_request' : 'tabnip_card_state',
        arguments: args,
      })
      if (result?.isError || !result?._meta?.state) throw Error('host')
      apply(result._meta.state)
    } catch {
      // A missed status response is not proof of completion. Never replay a click.
      if (!closed)
        apply({ phase: 'reconnecting', session, round: view.round, intervalMs: view.intervalMs })
    } finally {
      busy = false
      const next = queued
      queued = undefined
      const task = next && current(next.index)
      const action = task && actionFor(task)
      if (
        action &&
        !closed &&
        !hidden() &&
        next.name === action.name &&
        next.index === task.index &&
        next.round === task.round &&
        next.button === action.button
      )
        void poll(next)
      else schedule()
    }
  }
  function accept(e, button, name, index) {
    if (
      !e.isTrusted ||
      !button.isConnected ||
      button.hidden ||
      button.disabled ||
      (index !== undefined && list.hidden) ||
      closed ||
      hidden()
    )
      return
    const task = current(index)
    const action = task && actionFor(task)
    if (action?.name !== name) return
    const click = { index: task.index, round: task.round, ...action }
    // Keep a real click that coincides with a refresh, only for that same button.
    if (busy) {
      queued = click
      render(view, click)
    } else void poll(click)
  }
  for (const [action, button] of Object.entries(actions))
    button.addEventListener('click', (e) => accept(e, button, action))
  window.addEventListener('message', (e) => {
    const m = e.data
    if (e.source !== window.parent || m?.jsonrpc !== '2.0') return
    if (m.method === 'ping' && m.id !== undefined) return post({ id: m.id, result: {} })
    if (m.method === 'ui/notifications/host-context-changed') {
      if (ready && typeof m.params?.displayMode === 'string') placement(m.params.displayMode)
      return
    }
    if (m.method === 'ui/notifications/tool-result') {
      if (view || closed) return
      clearTimeout(timer)
      apply(m.params?._meta?.state)
      if (ready) schedule(true)
    } else if (m.method === undefined) {
      calls.get(m.id)?.(m)
      calls.delete(m.id)
    }
  })
  function placement(mode) {
    // Older inline clients omit the display mode from the handshake.
    const inline = !mode || mode === 'inline'
    const changed = document.body.hidden === inline
    document.body.hidden = !inline
    if (changed) visibilityChanged()
  }
  function visibilityChanged() {
    document.documentElement.toggleAttribute('data-paused', hidden())
    if (hidden()) {
      clearTimeout(timer)
      updateActions(actions)
      for (const row of rows.values()) updateActions(row.buttons)
      queued = undefined
    } else if (ready) schedule(true)
  }
  document.addEventListener('visibilitychange', visibilityChanged)
  window.addEventListener('pagehide', (event) => {
    clearTimeout(timer)
    if (!event.persisted) closed = true
  })
  window.addEventListener('pageshow', (e) => {
    if (e.persisted && ready) schedule(true)
  })
  render({ phase: 'connecting' })
  rpc('ui/initialize', {
    appInfo: { name: 'Tabnip', version: '0.0.1' },
    appCapabilities: { availableDisplayModes: ['inline'] },
    protocolVersion: '2026-01-26',
  })
    .then((result) => {
      placement(result?.hostContext?.displayMode)
      ready = true
      post({ method: 'ui/notifications/initialized', params: {} })
      // Tell the transcript how much space the content really uses. A
      // scrollable roster has a fixed cap independent of the iframe height.
      let lastHeight = 0
      if (window.ResizeObserver)
        new ResizeObserver(() => {
          if (document.body.hidden) return
          if (!list.hidden) reveal(document.activeElement?.closest('#tasks li'))
          const height = Math.ceil(document.body.getBoundingClientRect().height)
          if (!height || height === lastHeight) return
          lastHeight = height
          post({ method: 'ui/notifications/size-changed', params: { height } })
        }).observe(document.body)
      if (view) schedule(true)
      else if (!closed && !hidden()) timer = setTimeout(() => render({ phase: 'error' }), 8000)
    })
    .catch(() => render({ phase: 'error' }))
})()
