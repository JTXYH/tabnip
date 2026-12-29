import { createInterface } from 'node:readline'
import { connection, card, fallback } from './shared.mjs'

const uri = 'ui://tabnip/album-v2.html'
// Per-process counters only. No frame data, task IDs, paths or connection credentials.
const counts = { resourceReads: 0, stateCalls: 0, framesReturned: 0 }
const resource = { uri, name: 'Tabnip 相册', mimeType: 'text/html;profile=mcp-app' }
const empty = { type: 'object', properties: {}, additionalProperties: false }
const fields = {
  session: { type: 'string', pattern: '^[a-f0-9]{24}$' },
  round: { type: 'integer', minimum: 0 },
}
const bound = { ...empty, properties: fields, required: ['session', 'round'] }
function tool(name, description, readOnlyHint, inputSchema, ui) {
  return {
    name: 'tabnip_demo_' + name,
    description,
    inputSchema,
    annotations: { readOnlyHint, destructiveHint: false, openWorldHint: false },
    _meta: { ui },
  }
}
const app = { visibility: ['app'] }
const tools = [
  tool(
    'show',
    '在此对话显示当前本机 Tabnip 演示相册。只展示已启动的专用测试页，不启动任务。',
    true,
    empty,
    { resourceUri: uri, visibility: ['model', 'app'] },
  ),
  tool(
    'check',
    '只读检查本次 MCP 进程的卡片读取、状态请求和返回画面次数，不访问 Chrome。',
    true,
    empty,
    { visibility: ['model'] },
  ),
  tool('state', '更新演示相册状态', true, bound, app),
  tool('request', '向此演示任务请求人工接管，等待用户在 Chrome 操作。', false, bound, app),
  tool('next', '在本机演示相册中翻一页。', false, bound, app),
]
const envelope = (state) => ({
  content: [{ type: 'text', text: 'Tabnip · ' + state.phase }],
  _meta: { state },
})
async function handle(method, params) {
  switch (method) {
    case 'initialize':
      return {
        protocolVersion: ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'].includes(
          params.protocolVersion,
        )
          ? params.protocolVersion
          : '2025-11-25',
        serverInfo: { name: 'tabnip-demo', version: '0.2.0' },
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
    case 'resources/read': {
      if (params.uri !== uri) throw Error()
      const text = card('mcp')
      counts.resourceReads++
      return {
        contents: [
          {
            ...resource,
            text,
            _meta: { ui: { prefersBorder: false, csp: { connectDomains: [], resourceDomains: [] } } },
          },
        ],
      }
    }
    case 'tools/call': {
      const chosen = tools.find((t) => t.name === params.name)
      if (!chosen) throw Error()
      const op = chosen.name.slice('tabnip_demo_'.length)
      const args = params.arguments ?? {}
      if (Object.keys(args).some((key) => !Object.hasOwn(chosen.inputSchema.properties, key)))
        throw Error()
      if (op === 'check') {
        return { content: [{ type: 'text', text: JSON.stringify({ version: 2, ...counts }) }] }
      }
      const bound = op !== 'show'
      if (
        bound &&
        (!/^[a-f0-9]{24}$/.test(args.session) || !Number.isSafeInteger(args.round) || args.round < 0)
      )
        throw Error()
      if (op === 'state') counts.stateCalls++
      try {
        const { origin, key } = connection()
        const res = await fetch(origin + '/api', {
          method: 'POST',
          redirect: 'error',
          headers: { 'Content-Type': 'application/json', 'X-Card': key },
          body: JSON.stringify({ op: op === 'show' ? 'state' : op, identity: bound ? args : null }),
          signal: AbortSignal.timeout(7000),
        })
        if (!res.ok) throw Error()
        const state = await res.json()
        if (op === 'state' && state.image) counts.framesReturned++
        // The model-facing tool only binds the widget. Only the UI asks for frames.
        return envelope(bound ? state : { ...state, image: null, page: null })
      } catch {
        return envelope(fallback())
      }
    }
    default:
      return undefined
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
