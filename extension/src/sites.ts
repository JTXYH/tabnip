// Site restrictions are local to one Chrome profile. Never expose the list
// to a host request, a content script or a toolbar preview.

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

function checkTab(tab: number) {
  if (!Number.isSafeInteger(tab) || tab < 0) throw new Error('Invalid task tab')
}

export class Sites {
  private domains: string[] = []
  private lookup = new Set<string>()
  private tabs = new Set<number>()
  private pending = new Map<number, Promise<void>>()
  private installed = false
  private queue = Promise.resolve()

  get list(): readonly string[] {
    return this.domains
  }

  denies(host: string) {
    if (!this.lookup.size) return false
    let name = host.toLowerCase().replace(/\.$/, '')
    for (;;) {
      if (this.lookup.has(name)) return true
      const dot = name.indexOf('.')
      if (dot < 0) return false
      name = name.slice(dot + 1)
    }
  }

  async restore(value: unknown = [], tabs: number[] = []) {
    if (!Array.isArray(tabs)) throw new Error('Invalid task tabs')
    for (const tab of tabs) checkTab(tab)
    if (!Array.isArray(value) || value.some((s) => typeof s !== 'string' || hostname(s) !== s))
      throw new Error('Invalid site policy')
    const domains = [...new Set<string>(value)]
    const active = new Set(tabs)
    await this.enqueue(async () => {
      // Session rules survive a worker restart. Replace all stale bindings.
      this.domains = domains
      this.lookup = new Set(domains)
      this.tabs = active
      this.installed = true
      await this.apply()
    })
  }

  async edit(site: string, add: boolean) {
    if (!site || hostname(site) !== site) throw new Error('Invalid domain')
    await this.enqueue(async () => {
      const next = new Set(this.domains)
      if (add) next.add(site)
      else next.delete(site)
      if (next.size === this.domains.length) return
      await this.save(next)
    })
  }

  async replace(domains: readonly string[]) {
    if (!Array.isArray(domains) || domains.some((d) => !d || hostname(d) !== d))
      throw Error('invalidSite')
    const next = new Set(domains)
    await this.enqueue(() => this.save(next))
  }

  private async save(next: Set<string>) {
    const blocked = [...next].sort()
    await chrome.storage.local.set({ blocked })
    this.domains = blocked
    this.lookup = next
    await this.apply()
  }

  async bind(tab: number) {
    checkTab(tab)
    const prior = this.pending.get(tab)
    if (prior) return prior
    const run = this.enqueue(async () => {
      // A cancelled task must not add a tab after it has already been released.
      if (this.pending.get(tab) !== run) return
      this.pending.delete(tab)
      if (this.tabs.has(tab)) return
      await this.apply([...this.tabs, tab])
      this.tabs.add(tab)
    })
    this.pending.set(tab, run)
    return run
  }

  async unbind(tab: number) {
    checkTab(tab)
    this.pending.delete(tab)
    await this.enqueue(async () => {
      this.tabs.delete(tab)
      await this.apply()
    })
  }

  private enqueue(work: () => Promise<void>) {
    const run = this.queue.then(work)
    this.queue = run.catch(() => {})
    return run
  }

  // Atomically replace the session rule, scoped to verified task tabs only.
  private async apply(tabIds = [...this.tabs]) {
    if (!this.installed && (!tabIds.length || !this.domains.length)) return
    const dnr = chrome.declarativeNetRequest
    const rules: chrome.declarativeNetRequest.Rule[] = []
    if (tabIds.length && this.domains.length) {
      rules.push({
        id: 1,
        action: { type: 'block' },
        condition: {
          tabIds,
          requestDomains: this.domains,
          resourceTypes: Object.values(dnr.ResourceType),
        },
      })
    }
    await dnr.updateSessionRules({ removeRuleIds: [1], addRules: rules })
    this.installed = Boolean(rules.length)
  }
}

export const sites = new Sites()
