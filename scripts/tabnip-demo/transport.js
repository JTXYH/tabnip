// Both hosts display the exact same card. No network access from the MCP widget.
;(() => {
  if (document.currentScript.dataset.channel === 'local') {
    const key = location.hash.slice(1)
    window.tabnipDemo = async (op, identity) => {
      const r = await fetch('/api', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Card': key },
        body: JSON.stringify({ op, identity }),
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      })
      if (!r.ok) throw Error('unavailable')
      return r.json()
    }
    return
  }
  let id = 0
  let bind
  const firstResult = new Promise((resolve) => {
    bind = resolve
  })
  const requests = new Map()
  const send = (method, params, id) => {
    // postMessage uses structured clone. Even an undefined id makes a notification
    // look like a request to hosts that check whether the key exists.
    const message = { jsonrpc: '2.0', method, params }
    if (id !== undefined) message.id = id
    window.parent.postMessage(message, '*')
  }
  function observeSize() {
    let previous = 0
    const report = () => {
      const height = Math.ceil(document.body.getBoundingClientRect().height)
      if (height > 0 && height !== previous) {
        previous = height
        send('ui/notifications/size-changed', { height })
      }
    }
    report()
    if (window.ResizeObserver) new ResizeObserver(report).observe(document.body)
  }
  window.addEventListener('message', (event) => {
    const m = event.data
    if (event.source !== window.parent || m?.jsonrpc !== '2.0') return
    if (m.method === 'ping' && (typeof m.id === 'string' || Number.isSafeInteger(m.id))) {
      window.parent.postMessage({ jsonrpc: '2.0', id: m.id, result: {} }, '*')
      return
    }
    if (m.method === 'ui/notifications/tool-result') {
      const state = m.params?._meta?.state
      bind(state?.session ? { session: state.session, round: state.round } : null)
      return
    }
    if (m.method !== undefined) return
    const callback = requests.get(m.id)
    if (!callback) return
    requests.delete(m.id)
    callback(m)
  })
  function request(method, params) {
    const seq = ++id
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        requests.delete(seq)
        reject(Error('timeout'))
      }, 8000)
      requests.set(seq, (m) => {
        clearTimeout(timer)
        if (m.error) reject(Error('tool'))
        else resolve(m.result)
      })
      send(method, params, seq)
    })
  }
  let ready
  function initialize() {
    ready ??= request('ui/initialize', {
      appInfo: { name: 'Tabnip', version: '0.2.0' },
      appCapabilities: {},
      protocolVersion: '2026-01-26',
    })
      .then(() => {
        send('ui/notifications/initialized', {})
        observeSize()
      })
      .catch((error) => {
        ready = undefined
        throw error
      })
    return ready
  }
  async function binding() {
    let timer
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('missing tool result')), 8000)
    })
    try {
      return await Promise.race([firstResult, timeout])
    } finally {
      clearTimeout(timer)
    }
  }
  window.tabnipDemo = async (op, identity) => {
    await initialize()
    // A card re-opened from history may belong to a different album.
    const args = identity ?? (await binding())
    if (!args) return { phase: 'offline', session: '' }
    const result = await request('tools/call', { name: 'tabnip_demo_' + op, arguments: args })
    if (result?.isError || !result?._meta?.state) throw Error('unavailable')
    return result._meta.state
  }
})()
