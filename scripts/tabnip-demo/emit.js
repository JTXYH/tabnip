// Runs only in this demo page. The canvas contains the three locally drawn scenes.
;(() => {
  const { token, interval } = document.currentScript.dataset
  let current, timer
  let ready = false
  let busy = false
  let stopped = false
  window.demoFrame = (canvas, page) => {
    if (stopped) return
    current = { canvas, page }
    if (ready) publish()
  }
  const send = (op, data = {}) =>
    fetch('/' + op, {
      method: 'POST',
      cache: 'no-store',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', 'X-Album': token },
      body: JSON.stringify(data),
    })
  async function publish() {
    if (busy || stopped) return
    clearTimeout(timer)
    busy = true
    const scene = current
    try {
      const r = await send('permit')
      if (r.status === 410) stopped = true
      else if (r.ok && scene) {
        const { round } = await r.json()
        // A click repaints the same canvas. Never reuse a previous scene's permit.
        if (scene === current && Number.isSafeInteger(round) && round >= 0) {
          const { canvas, page } = scene
          const frame = await send('frame', { page, round, image: canvas.toDataURL('image/jpeg', 0.8) })
          if (frame.status === 410) stopped = true
        }
      }
    } catch {
      stopped = true
    }
    busy = false
    if (stopped) return
    if (scene !== current) return publish()
    timer = setTimeout(publish, Number(interval))
  }
  document.addEventListener('DOMContentLoaded', () => {
    ready = true
    publish()
  })
})()
