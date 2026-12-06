import { Fault, fields } from './core.js'
import type { Workspace } from './workspace.js'

const tool = {
  name: 'workspace_inventory',
  description: 'List up to 100 paths from the selected workspace using the native read policy.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false }
} as const

export type LocalToolAudit = { tool: string; outcome: 'completed' | 'denied' | 'failed'; observed: number }

export class LocalMcpBroker {
  constructor(private readonly workspace: Workspace, private readonly audit: (event: LocalToolAudit) => void) {}

  list() { return [tool] }

  async call(request: unknown, signal: AbortSignal) {
    const { name, arguments: args } = fields(request, ['name', 'arguments'])
    const observed = Date.now()
    if (name !== tool.name) {
      this.audit({ tool: 'unknown', outcome: 'denied', observed })
      throw new Fault('PERMISSION', 'MCP tool is outside the built-in read-only grant')
    }
    try {
      fields(args, [])
      const cancellation = AbortSignal.any([signal, AbortSignal.timeout(5000)])
      cancellation.throwIfAborted()
      const paths = await this.workspace.inventory(cancellation)
      const content = JSON.stringify({ paths: paths.slice(0, 100), truncated: paths.length > 100 })
      this.audit({ tool: name, outcome: 'completed', observed })
      return { content: [{ type: 'text', text: content }], untrusted: true }
    } catch (error) {
      this.audit({ tool: name, outcome: 'failed', observed })
      throw error
    }
  }
}

export async function dispatchMcp(broker: LocalMcpBroker, method: string, params: unknown, signal: AbortSignal) {
  signal.throwIfAborted()
  switch (method) {
    case 'tools/list': fields(params, []); return { tools: broker.list() }
    case 'tools/call': return broker.call(params, signal)
    default: throw new Fault('METHOD', 'The built-in MCP broker supports tools/list and tools/call')
  }
}
