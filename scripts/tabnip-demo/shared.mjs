import { readFileSync, lstatSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'

// Only the dedicated loopback demo uses this file. No Chrome credentials or grants.
const project = createHash('sha256')
  .update(import.meta.dirname)
  .digest('hex')
  .slice(0, 16)
export const link = join(tmpdir(), 'tabnip-card-' + process.getuid() + '-' + project + '.json')
export function connection() {
  const meta = lstatSync(link)
  if (!meta.isFile() || meta.uid !== process.getuid() || meta.mode & 0o077) throw Error('private')
  const { port, key } = JSON.parse(readFileSync(link, 'utf8'))
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !/^[a-f0-9]{48}$/.test(key))
    throw Error('invalid')
  return { origin: 'http://127.0.0.1:' + port, key }
}
export function card(transport) {
  const html = readFileSync(new URL('card.html', import.meta.url), 'utf8')
  const script = readFileSync(new URL('transport.js', import.meta.url), 'utf8')
  return html.replace(
    '<!--transport-->',
    () => '<script data-channel="' + transport + '">' + script + '</script>',
  )
}
export function interval(raw = process.env.TABNIP_DEMO_INTERVAL_MS) {
  const ms = Number(raw)
  return Number.isInteger(ms) && ms >= 500 && ms <= 5000 ? ms : 1000
}
export function fallback() {
  return {
    phase: 'offline',
    session: '',
    round: 0,
    page: null,
    seq: 0,
    image: null,
    intervalMs: interval(),
  }
}
