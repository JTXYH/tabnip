// Site restrictions are local to one Chrome profile. Never expose the list
// to a host request, a content script or a toolbar preview.
export const allSites = 'https://*/*'

export function hostname(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2048) return
  const text = value.trim()
  if (!text || /[\s\\\u0000-\u001f\u007f]/u.test(text)) return
  const address = text.replace(/^https?:\/\//i, '').replace(/^\*\./, '')
  if (/^[/?#]|^[^/?#]*[@%*]|^[a-z][a-z\d+.-]*:\/\//i.test(address)) return
  try {
    const parsed = new URL('https://' + address)
    const host = parsed.hostname.replace(/\.$/, '')
    if (!host || host.length > 253 || parsed.username || parsed.password) return
    if (host.startsWith('[') && host.endsWith(']')) return host
    if (host.split('.').some((s) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s))) return
    return host
  } catch {
    return
  }
}

export class Sites {
  private domains: string[] = []
  private tab?: number
  private installed = false
  private queue = Promise.resolve()

  get list(): readonly string[] {
    return this.domains
  }

  denies(host: string) {
    const name = host.toLowerCase().replace(/\.$/, '')
    return this.domains.some((site) => name === site || name.endsWith('.' + site))
  }

  async restore(value: unknown, tab?: number) {
    if (value !== undefined) {
      if (!Array.isArray(value) || value.some((s) => typeof s !== 'string' || hostname(s) !== s))
        throw new Error('Invalid site policy')
      this.domains = [...new Set<string>(value)]
    }
    // Session rules survive a worker restart. Remove a stale tab binding.
    this.installed = true
    await this.bind(tab)
  }

  async edit(site: string, add: boolean) {
    if (!site || hostname(site) !== site) throw new Error('Invalid domain')
    const next = new Set(this.domains)
    if (add) next.add(site)
    else next.delete(site)
    if (next.size === this.domains.length) return
    const blocked = [...next].sort()
    await chrome.storage.local.set({ blocked })
    this.domains = blocked
    await this.bind(this.tab)
  }

  // Use only a session rule bound to the verified task tab. No persistent
  // browser-wide filters, even while navigating or following a redirect.
  bind(tab?: number) {
    this.tab = tab
    const run = this.queue.then(async () => {
      const active = this.tab
      const domains = this.domains
      if (!this.installed && (active === undefined || !domains.length)) return
      const dnr = chrome.declarativeNetRequest
      const rules: chrome.declarativeNetRequest.Rule[] = []
      if (active !== undefined && domains.length) {
        if (!Number.isSafeInteger(active) || active < 0) throw new Error('Invalid task tab')
        rules.push({
          id: 1,
          action: { type: 'block' },
          condition: {
            tabIds: [active],
            requestDomains: domains,
            resourceTypes: Object.values(dnr.ResourceType),
          },
        })
      }
      await dnr.updateSessionRules({ removeRuleIds: [1], addRules: rules })
      this.installed = Boolean(rules.length)
    })
    this.queue = run.catch(() => {})
    return run
  }
}

export const sites = new Sites()
