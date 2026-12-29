import { createInterface } from 'node:readline'
import { readFileSync } from 'node:fs'
import { progressCards, refresh } from './progress.mjs'

const uri = 'ui://tabnip/progress-v3.html'
const previous = 'ui://tabnip/progress-v2.html'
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
  'Automatically call tabnip_card_show once in the current chat for each successful Tabnip start, before waiting for approval or reading the page. ' +
  'Use only the matching task and profile from progressCard.arguments. With older CLIs use the returned task and selected profile. ' +
  'Reuse that card through handoff and return. If the user opts out or cards are unavailable, give text updates and continue the same task.'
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
    '每个 Tabnip 任务启动成功后，默认在当前对话调用一次，无需用户提醒。等待审批或读取网页前传入 progressCard.arguments 中的 task 和 profile。原卡片自动更新。Show once per new task, including pending approval. Reads progress only.',
    { task: hex(12), profile: hex(12) },
    ['task'],
  ),
  tool('state', '刷新当前任务的进度和交接状态。', binding),
  tool('request', '接受等待中的交接，在 Chrome 里打开对应任务。', { ...binding, button: hex(24) }),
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
      if (p.uri !== uri && p.uri !== previous) throw Error()
      return {
        contents: [
          {
            ...resource,
            uri: p.uri,
            text: await component(),
            _meta: { ui: { prefersBorder: false, csp: { connectDomains: [], resourceDomains: [] } } },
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
