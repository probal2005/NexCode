export type TaskMode = 'ask' | 'plan' | 'review' | 'edit' | 'agent' | 'debug'
export type GitHistory = { repository: boolean; branch: string | null; commits: { id: string; time: number; subject: string }[] }
export type SessionState = 'queued' | 'planning' | 'tool' | 'verification' | 'paused' | 'failed' | 'completed'
export type Session = { id: string; goal: string; state: SessionState; inference?: 'mock' | 'qualified'; answer?: string;
  mode?: TaskMode; plan?: { id: number; title: string; dependsOn: number[] }[];
  turns: { role: string; text: string; call?: { name: string } }[] }
export type SessionSummary = Pick<Session, 'id' | 'state'> & { goal?: string; inference?: Session['inference'] }
export type Activity = { version: 1; session: string; sequence: number; type: 'state' | 'delta' | 'tool' | 'route' | 'result';
  data: { state?: SessionState; text?: string; provider?: string; name?: string; answer?: string; error?: { message: string } } }
export type Check = { check: string; status: string; detail: string }
export type Model = { id: string; contextTokens: number | null; tools: boolean; streaming: boolean }
export type Catalog = { version: number | null; expires: number | null; signatureCurrent: boolean;
  providers: { id: string; label: string; state: string; accountQualified: boolean; models: Model[]; docs: string }[] }
export type Quotas = { accounts: { provider?: string; used: number; requestLimit: number; reset: number; cooldown: number; reportedLifetimeTokens?: number }[];
  windows: { provider: string; unit: string; used: number; ceiling: number; remaining: number; reset: number }[];
  history: { provider: string; observed: number; reportedTokens: number | null }[] }
export type Routing = { provider: string; model: string; outcome: string; reasons?: string[]; observed: number; latencyMs?: number }
export type Review = { state: 'approval' | 'complete' | 'rolled-back'; attempts: number; events: string[];
  preview?: { id: string; digest: string; changes: { path: string; diff: string }[] }; diff?: string[] }
export type GitInfo = { repository: boolean; revision?: string | null; staged?: { path: string; status: string }[];
  worktree?: { path: string; status: string }[]; untracked?: string[]; worktreePartial?: boolean }

export interface Methods {
  'v1.inventory': [object, string[]]
  'v1.read': [{ path: string }, string]
  'v1.search': [{ query: string }, { matches: { path: string; lines: string[] }[]; truncated: boolean }]
  'v2.mcp.tools': [object, { tools: { name: string; description: string }[] }]
  'v2.git.history': [object, GitHistory]
  'v2.agent.task': [{ goal: string; mode: TaskMode }, Session]
  'v1.git': [object, GitInfo]
  'v1.diff': [{ path: string }, string]
  'v1.diff.worktree': [{ path: string }, string]
  'v1.sessions': [object, SessionSummary[]]
  'v1.session': [{ id: string }, Session]
  'v1.plan': [{ goal: string }, Session]
  'v1.resume': [{ id: string }, Session]
  'v1.cancel': [{ id: string }, { cancelled: boolean }]
  'v1.trust.list': [object, { id: string; revoked: number }[]]
  'v1.diagnostics': [object, { checks: Check[] }]
  'v2.rehearsal.rollback': [object, Review]
  'v1.rehearsal.start': [object, Review]
  'v1.rehearsal.approve': [{ digest: string }, Review]
  'v2.providers.catalog': [object, Catalog]
  'v2.providers.models': [{ id: string }, { id: string; state: string; models: Model[] }]
  'v2.providers.quotas': [object, Quotas]
  'v2.routing.history': [object, Routing[]]
  'v2.routing.explain': [{ goal: string }, { task: string; remote: { provider: string; reason: string }[] }]
}
export type Method = keyof Methods
export type Opened = { workspace: string; generation: number }
export type BridgeMessage = { kind: 'frame'; generation: number; frame: unknown } | { kind: 'closed'; generation: number }
export interface BridgeTransport {
  open(reconnect: boolean, deliver: (message: BridgeMessage) => void): Promise<Opened | null>
  send(generation: number, id: string, method: Method, params: object): Promise<void>
}

type Pending = { resolve: (value: unknown) => void; reject: (reason: Error) => void;
  notify?: (entry: Activity) => void; lastSequence: number; timer: ReturnType<typeof setTimeout> }

const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const eventTypes = ['state', 'delta', 'tool', 'route', 'result']
function activity(value: unknown): value is Activity {
  if (!record(value) || value.version !== 1 || typeof value.session !== 'string' ||
      !Number.isSafeInteger(value.sequence) || !eventTypes.includes(String(value.type)) || !record(value.data)) return false
  const data = value.data
  if (value.type === 'state') return ['queued', 'planning', 'tool', 'verification', 'paused', 'failed', 'completed'].includes(String(data.state))
  if (value.type === 'delta') return typeof data.text === 'string'
  if (value.type === 'tool') return typeof data.name === 'string'
  if (value.type === 'route') return typeof data.provider === 'string'
  return (typeof data.answer === 'string' || (record(data.error) && typeof data.error.message === 'string'))
}

export class EngineClient {
  #current?: Opened
  #pending = new Map<string, Pending>()
  #next = 0
  #opening = false
  private readonly transport: BridgeTransport
  private readonly disconnected: () => void
  constructor(transport: BridgeTransport, disconnected: () => void) {
    this.transport = transport
    this.disconnected = disconnected
  }

  async connect(reconnect = false) {
    if (this.#opening) throw new Error('Workspace selection is already open')
    this.#opening = true
    const buffered: BridgeMessage[] = []
    let ready = false
    try {
      const selected = await this.transport.open(reconnect, message => {
        if (ready || message.generation === this.#current?.generation) this.receive(message)
        else if (buffered.length < 32) buffered.push(message)
      })
      if (selected) {
        this.rejectAll('Workspace connection replaced')
        this.#current = selected
      }
      ready = true
      for (const message of buffered) this.receive(message)
      return selected
    } finally { this.#opening = false }
  }

  request<K extends Method>(method: K, params: Methods[K][0], notify?: (activity: Activity) => void) {
    const id = `desktop-${++this.#next}`
    const connection = this.#current
    const promise = new Promise<Methods[K][1]>((resolve, reject) => {
      if (!connection) { reject(new Error('Open or reconnect a workspace first')); return }
      const timer = setTimeout(() => {
        this.fail(id, new Error('Engine request timed out. Reconnect to recover the session.'))
        if (method === 'v2.agent.task' || method === 'v1.plan' || method === 'v1.resume') {
          void this.transport.send(connection.generation, `desktop-${++this.#next}`, 'v1.cancel', { id }).catch(() => {})
        }
      }, method === 'v2.agent.task' || method === 'v1.plan' || method === 'v1.resume' ? 120000 : 30000)
      this.#pending.set(id, { resolve: value => resolve(value as Methods[K][1]), reject, notify, timer, lastSequence: 0 })
      void this.transport.send(connection.generation, id, method, params).catch(() =>
        this.fail(id, new Error('The engine rejected the desktop request. Reconnect if the problem persists.')))
    })
    return { id, promise }
  }

  private fail(id: string, error: Error) {
    const pending = this.#pending.get(id)
    if (!pending) return
    this.#pending.delete(id)
    clearTimeout(pending.timer)
    pending.reject(error)
  }

  private rejectAll(message: string) {
    for (const id of this.#pending.keys()) this.fail(id, new Error(message))
  }

  private receive(message: BridgeMessage) {
    if (message.generation !== this.#current?.generation) return
    if (message.kind === 'closed') {
      this.#current = undefined
      this.rejectAll('Engine disconnected. Reconnect to recover saved sessions.')
      this.disconnected()
      return
    }
    const frame = message.frame
    if (!record(frame) || frame.jsonrpc !== '2.0') return
    if (frame.method === 'v1.event' && record(frame.params) && typeof frame.params.requestId === 'string' && activity(frame.params.event)) {
      const pending = this.#pending.get(frame.params.requestId)
      if (pending && frame.params.event.sequence > pending.lastSequence) {
        pending.lastSequence = frame.params.event.sequence
        pending.notify?.(frame.params.event)
      }
      return
    }
    if (typeof frame.id !== 'string') return
    const pending = this.#pending.get(frame.id)
    if (!pending) return
    if (record(frame.error)) {
      this.fail(frame.id, new Error(typeof frame.error.message === 'string' ? frame.error.message : 'Engine request failed'))
    } else if ('result' in frame) {
      this.#pending.delete(frame.id)
      clearTimeout(pending.timer)
      pending.resolve(frame.result)
    }
  }
}
