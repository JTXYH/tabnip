// A toolbar popup can hold focus independently of its browser window.
// Prefer the window containing this click. Never restore a minimized
// window or insert a settings tab into the agent's window.
export async function openSettings(reserved?: number | number[], preferences = false) {
  const url = chrome.runtime.getURL('options.html')
  const destination = preferences ? url + '#settings' : url
  const excluded = new Set(Array.isArray(reserved) ? reserved : [reserved])
  const usable = (win?: chrome.windows.Window) =>
    win?.id !== undefined &&
    !excluded.has(win.id) &&
    win.type === 'normal' &&
    win.state !== 'minimized' &&
    !win.incognito
  let target = await chrome.windows.getCurrent().catch(() => undefined)
  if (!usable(target)) {
    const windows = (await chrome.windows.getAll({ windowTypes: ['normal'] })).filter(usable)
    const last = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => undefined)
    target = windows.find((w) => w.focused) ?? windows.find((w) => w.id === last?.id)
    if (!target && windows.length === 1) target = windows[0]
  }
  const windowId = target?.id
  if (windowId === undefined) throw Error('settings')
  // Failure to look up our own tabs should not prevent opening Settings.
  const views = await chrome.runtime
    .getContexts({ documentUrls: [url], windowIds: [windowId], frameIds: [0] })
    .catch(() => [])
  const existing = views.find(
    (c) => c.windowId === windowId && c.frameId === 0 && c.documentUrl === url && c.tabId >= 0,
  )
  if (existing) {
    try {
      await chrome.tabs.update(existing.tabId, {
        active: true,
        ...(preferences && { url: destination }),
      })
      return
    } catch {
      // The settings tab may have been closed during the lookup.
    }
  }
  await chrome.tabs.create({ windowId, url: destination, active: true })
}
