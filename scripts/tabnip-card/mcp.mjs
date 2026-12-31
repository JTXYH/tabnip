import { createInterface } from 'node:readline'
import { readFileSync } from 'node:fs'
import { progressCards, refresh } from './progress.mjs'

const uri = 'ui://tabnip/progress-v8.html'
const previous = [2, 3, 4, 5, 6, 7].map((version) => `ui://tabnip/progress-v${version}.html`)
const resource = { uri, name: 'Tabnip', mimeType: 'text/html;profile=mcp-app' }
const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8')

async function component() {
  let html = read('direct.html')
  // Only the development template needs the build helper.
  if (html.includes('<!--mascot-->') && import.meta.url.endsWith('/scripts/tabnip-card/mcp.mjs')) {
    const { inlineMascot } = await import('../card-art.mjs')
    html = await inlineMascot(html)
  }
  return html.replace(
    '<!--bridge-->',
    () =>
      '<script>\nconst refresh = ' + JSON.stringify(refresh) + '\n' + read('bridge.js') + '\n</script>',
  )
}

const hex = (size) => ({ type: 'string', pattern: '^[a-f0-9]{' + size + '}$' })
const binding = { session: hex(24), round: { type: 'integer', minimum: 0 } }
const invoke = progressCards()
const instructions =
  'Call tabnip_card_show once per group in this chat, before the first wait or page read, even for approval. ' +
  'Pass only progressCard.arguments from a successful Tabnip start, including group when present. ' +
  'Reuse the inline progress card for later starts in the group. Never call show again for them. ' +
  'If group is absent, show once per task. Keep the card through retries, handoff and return. ' +
  'If the user opts out or cards are unavailable, give text updates and continue the same task.'
function tool(name, description, properties, required = Object.keys(properties)) {
  return {
    name: 'tabnip_card_' + name,
    description,
    inputSchema: { type: 'object', properties, required, additionalProperties: false },
    annotations: { readOnlyHint: name !== 'request', openWorldHint: false, destructiveHint: false },
    _meta: {
      ui: name === 'show' ? { resourceUri: uri, visibility: ['model', 'app'] } : { visibility: ['app'] },
    },
  }
}
const tools = [
  tool(
    'show',
    '同一对话同一 group 仅首次调用一次，后续任务自动加入，不要重复调用。等待审批或首次读网页前传入完整的 progressCard.arguments。无 group 时每个任务调用一次。Show once per chat group. Reads progress only.',
    { task: hex(12), profile: hex(12), group: hex(32) },
    ['task'],
  ),
  tool('state', '刷新当前卡片内各项任务的进度和交接状态。', binding),
  tool('request', '在 Chrome 里预览运行中的任务，或接受等待中的交接。', { ...binding, button: hex(24) }),
]

async function handle(method, p) {
  switch (method) {
    case 'initialize':
      return {
        protocolVersion: ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'].includes(
          p.protocolVersion,
        )
          ? p.protocolVersion
          : '2025-11-25',
        serverInfo: { name: 'tabnip-card', title: 'Tabnip', version: '0.0.1' },
        instructions,
        capabilities: { tools: {}, resources: {} },
      }
    case 'ping':
      return {}
    case 'tools/list':
      return { tools }
    case 'resources/list':
      return { resources: [resource] }
    case 'resources/templates/list':
      return { resourceTemplates: [] }
    case 'resources/read':
      if (p.uri !== uri && !previous.includes(p.uri)) throw Error()
      return {
        contents: [
          {
            ...resource,
            uri: p.uri,
            text: await component(),
            _meta: {
              ui: { prefersBorder: false, csp: { connectDomains: [], resourceDomains: [] } },
              // Declare inline placement before the host loads the resource.
              'openai/ui': { availableDisplayModes: ['inline'], preferredDisplayMode: 'inline' },
            },
          },
        ],
      }
    case 'tools/call': {
      if (!tools.some((t) => t.name === p.name)) throw Error()
      const state = await invoke(p.name.slice('tabnip_card_'.length), p.arguments)
      return { content: [{ type: 'text', text: 'Tabnip · ' + state.phase }], _meta: { state } }
    }
  }
}
for await (const line of createInterface({ input: process.stdin })) {
  let msg
  try {
    msg = JSON.parse(line)
  } catch {
    continue
  }
  if (!msg || msg.jsonrpc !== '2.0' || msg.id === undefined) continue
  const out = { jsonrpc: '2.0', id: msg.id }
  try {
    out.result = await handle(msg.method, msg.params ?? {})
    if (out.result === undefined) out.error = { code: -32601, message: 'Method not found' }
  } catch {
    out.error = { code: -32602, message: 'Invalid request' }
  }
  process.stdout.write(JSON.stringify(out) + '\n')
}
