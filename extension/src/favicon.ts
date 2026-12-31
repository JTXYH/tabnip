// Use Chrome's local icon service. Never pass a task path, query or page title.
export function favicon(domain: string) {
  const site = domain.startsWith('http://') ? domain : 'https://' + domain
  const box = document.createElement('span')
  box.className = 'favicon'
  box.setAttribute('aria-hidden', 'true')
  const image = document.createElement('img')
  image.alt = ''
  image.loading = 'lazy'
  image.width = image.height = 23
  image.onerror = () => {
    box.replaceChildren(
      domain
        .replace(/^http:\/\//, '')
        .replace(/^www\./, '')
        .charAt(0)
        .toUpperCase(),
    )
  }
  image.src = chrome.runtime.getURL('/_favicon/?pageUrl=' + encodeURIComponent(site + '/') + '&size=32')
  box.append(image)
  return box
}
