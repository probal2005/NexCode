import { Fault, fields, string } from './core.js'
import type { TaskMode } from './intelligence.js'
import type { Call } from './providers.js'
import type { Workspace } from './workspace.js'

// Interfaces define the future boundary. This broker has no mutating or command capability.
export interface ControlledExecution {
  applyPatch(patch: string, expectedRevision: string, signal: AbortSignal): Promise<void>
  createFile(path: string, content: string, signal: AbortSignal): Promise<void>
  runApproved(argv: readonly string[], approval: string, signal: AbortSignal): Promise<{ exitCode: number }>
  rollback(operationId: string, signal: AbortSignal): Promise<void>
}

export class ReadBroker {
  constructor(private readonly workspace: Workspace,
    private readonly context?: (goal: string, signal: AbortSignal) => Promise<unknown>,
    private readonly mode?: TaskMode) {}

  validate(call: Call) {
    if (this.mode && ((call.name === 'git' && !['review', 'debug', 'agent'].includes(this.mode)) ||
        (call.name === 'search' && !['ask', 'review', 'debug', 'agent'].includes(this.mode)))) {
      throw new Fault('PERMISSION', 'Read tool is unavailable in this task mode')
    }
    switch (call.name) {
      case 'map': case 'git': fields(call.arguments, []); return
      case 'read': string(fields(call.arguments, ['path']).path, 512); return
      case 'search': string(fields(call.arguments, ['query']).query, 120); return
      default: throw new Fault('PERMISSION', 'Tool is unavailable in read-only mode')
    }
  }

  async run(call: Call, goal: string, signal: AbortSignal) {
    this.validate(call)
    signal.throwIfAborted()
    switch (call.name) {
      case 'map': return this.context ? this.context(goal, signal) : this.workspace.map(goal, signal)
      case 'git': return this.workspace.gitInfo(signal)
      case 'search': return this.workspace.search(string(fields(call.arguments, ['query']).query, 120), signal)
      case 'read': {
        const path = string(fields(call.arguments, ['path']).path, 512)
        const content = await this.workspace.read(path, signal)
        return { path, text: content.slice(0, 2000), truncated: content.length > 2000 }
      }
      default: throw new Fault('PERMISSION', 'Tool is unavailable in read-only mode')
    }
  }
}
