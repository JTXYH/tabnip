// This widget can read one task's progress and accept a pending handoff.
// No page, canvas, input, wheel listener or local network connection.
;(() => {
  const el = (name) => document.getElementById(name)
  const zh = navigator.language?.toLowerCase().startsWith('zh')
  const say = (cn, en) => (zh ? cn : en)
  document.documentElement.lang = zh ? 'zh-CN' : 'en'
  const take = el('take')
  const track = el('track')
  el('action').textContent = say('接管', 'Take over')
  const steps = {
    open: ['正在打开网页', 'Opening page'],
    read: ['正在读取页面', 'Reading page'],
    up: ['正在向上滚动', 'Scrolling up'],
    down: ['正在向下滚动', 'Scrolling down'],
    scroll: ['正在滚动页面', 'Scrolling'],
    fill: ['正在填写内容', 'Filling in a field'],
    click: ['正在点击', 'Clicking'],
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
  let recorded
  function render(v) {
    let title = label(labels, v.phase),
      motion = Object.hasOwn(phases, v.phase) ? phases[v.phase] : 'error',
      status = '',
      ratio
    const pending = v.phase === 'manual' || v.phase === 'paused'
    if (v.phase === 'running' || v.phase === 'verify') {
      if (number(v.count)) recorded = v.count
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
    } else if (pending) {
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
    const text = (name, value) => {
      if (el(name).textContent !== value) el(name).textContent = value
    }
    text('step', title || label(labels, 'error'))
    text('source', 'Tabnip')
    text('count', status)
    pose(motion)
    take.hidden = document.hidden || !(pending && token(v.button))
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
    if (!closed && !document.hidden && view && !busy) {
      const ms = view.intervalMs
      const period =
        Number.isInteger(ms) && ms >= refresh.min && ms <= refresh.max ? ms : refresh.initial
      timer = setTimeout(() => poll(false), now ? 0 : period * 2 ** Math.min(failures, 3))
    }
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
      v.round < (view?.round ?? 0)
    ) {
      closed = true
      return render({ phase: 'stale' })
    }
    session = v.session
    view = v
    failures = v.phase === 'reconnecting' ? failures + 1 : 0
    render(v)
  }
  async function poll(accept) {
    if (closed || busy || document.hidden || !view) return
    clearTimeout(timer)
    busy = true
    try {
      const args = { session, round: view.round }
      if (accept) {
        args.button = view.button
        render({ phase: 'opening' })
      }
      const result = await rpc('tools/call', {
        name: accept ? 'tabnip_card_request' : 'tabnip_card_state',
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
      const click = queued
      queued = undefined
      if (click && !closed && click === view?.button && !document.hidden) void poll(true)
      else schedule()
    }
  }
  take.addEventListener('click', (e) => {
    if (!e.isTrusted || take.hidden || !token(view?.button) || closed || document.hidden) return
    // Keep a real click that coincides with a refresh, only for that same button.
    if (busy) {
      queued = view.button
      render({ phase: 'opening' })
    } else void poll(true)
  })
  window.addEventListener('message', (e) => {
    const m = e.data
    if (e.source !== window.parent || m?.jsonrpc !== '2.0') return
    if (m.method === 'ping' && m.id !== undefined) return post({ id: m.id, result: {} })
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
  document.documentElement.toggleAttribute('data-paused', document.hidden)
  document.addEventListener('visibilitychange', () => {
    document.documentElement.toggleAttribute('data-paused', document.hidden)
    if (document.hidden) {
      clearTimeout(timer)
      take.hidden = true
      queued = undefined
    } else if (ready) schedule(true)
  })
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
    appCapabilities: {},
    protocolVersion: '2026-01-26',
  })
    .then(() => {
      ready = true
      post({ method: 'ui/notifications/initialized', params: {} })
      if (window.ResizeObserver)
        new ResizeObserver(() => {
          const height = Math.ceil(document.body.getBoundingClientRect().height)
          if (height > 0) post({ method: 'ui/notifications/size-changed', params: { height } })
        }).observe(document.body)
      if (view) schedule(true)
      else if (!closed) timer = setTimeout(() => render({ phase: 'error' }), 8000)
    })
    .catch(() => render({ phase: 'error' }))
})()
