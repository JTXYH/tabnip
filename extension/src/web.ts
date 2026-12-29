// Browser site access and the user's per-profile automation choice are
// independent. Required host permissions never start a task on their own.
const http = 'http://*/*',
  https = 'https://*/*'
const scopes = { https: [https], http: [http], both: [https, http] } as const
export type SiteScope = keyof typeof scopes
export const defaultScope: SiteScope = 'both'
// Older automatic profiles never selected HTTP. Preserve their choice
// until they change the scope in Settings, even when Chrome permits both.
export const legacyScope: SiteScope = 'https'
export function validScope(value: unknown): value is SiteScope {
  return typeof value === 'string' && Object.hasOwn(scopes, value)
}
export function originsFor(scope: SiteScope): string[] {
  return [...scopes[scope]]
}
export function webProtocol(protocol: string) {
  return protocol === 'https:' || protocol === 'http:'
}
export function covers(scope: SiteScope, protocol: string) {
  return webProtocol(protocol) && (scope === 'both' || protocol === scope + ':')
}

export function afterRevocation(scope: SiteScope, removed: string[]): SiteScope | undefined {
  if (removed.includes('<all_urls>') || removed.includes('*://*/*')) return
  const remaining = originsFor(scope).filter((pattern) => !removed.includes(pattern))
  if (remaining.length === 2) return 'both'
  if (remaining.length) return remaining[0] === https ? 'https' : 'http'
  return undefined
}

export function revokedOrigin(origin: string, removed: string[]) {
  const url = new URL(origin)
  return (
    removed.includes(origin + '/*') ||
    removed.includes(url.protocol + '//' + url.hostname + '/*') ||
    removed.includes('*://' + url.hostname + '/*') ||
    !afterRevocation(url.protocol === 'https:' ? 'https' : 'http', removed)
  )
}

// Keep HTTP explicit, including on narrow approval cards. Chrome canonicalizes
// the default port and preserves all non-default ports in URL.origin.
export function siteLabel(origin: string) {
  return origin.replace(/^https:\/\//, '')
}
