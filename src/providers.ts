import type { TaskMode } from './intelligence.js'
import { classifyTask, scoreRoute } from './routing.js'
import type { CandidateSignals, RouteWeights, TaskKind } from './routing.js'
import { profiles } from './catalog.js'
import { Fault, fields, string } from './core.js'

export type Call = { id: string; name: string; arguments: unknown }
export type Turn =
  | { role: 'user' | 'system'; text: string }
  | { role: 'assistant'; text: string; call?: Call }
  | { role: 'tool'; id: string; text: string }
export type ProviderEvent =
  | { type: 'delta'; text: string }
  | { type: 'call'; call: Call }
  | { type: 'end'; usage?: number }
export type Model = { id: string; tools: boolean; contextBytes: number }
export interface Provider {
  readonly id: string
  readonly kind: 'mock' | 'remote'
  discover(signal: AbortSignal): Promise<Model[]>
  stream(model: string, turns: readonly Turn[], maxOutput: number, signal: AbortSignal): AsyncIterable<ProviderEvent>
}

export class RateLimit extends Fault {
  constructor(readonly retryMs: number) { super('RATE_LIMIT', 'Provider rate limited') }
}
export type Route = {
  provider: Provider
  model: Model
  workspace: string
  evidenceUntil: number
  hardFree: boolean
  privacyApproved: boolean
  remaining: number
  cooldownUntil: number
  failures: number
  ranking?: CandidateSignals
  availability?: () => string[]
}

export class Router {
  private routes: Route[] = []
  constructor(private readonly clock = Date.now, private readonly remoteAllowed: (route: Route) => boolean = () => false) {}

  register(route: Route) {
    if (this.routes.some(item => item.workspace === route.workspace && item.provider.id === route.provider.id &&
        item.model.id === route.model.id)) throw new Fault('PROVIDER', 'Duplicate workspace route')
    this.routes.push({ ...route })
  }

  health(workspace: string) {
    return this.routes.filter(route => route.workspace === workspace).map(route => ({
      provider: route.provider.id, model: route.model.id, remaining: route.remaining,
      cooldownUntil: route.cooldownUntil, failures: route.failures
    }))
  }

  rank(workspace: string, turns: Turn[], options: {
    task?: TaskKind; weights?: RouteWeights; fit?: (bytes: number) => Turn[]
  } = {}) {
    const task = options.task ?? classifyTask(turns.find(turn => turn.role === 'user')?.text ?? '')
    const now = this.clock()
    return this.routes.filter(route => route.workspace === workspace).map(route => {
      const exclusions: string[] = route.availability?.() ?? []
      if (route.provider.kind === 'remote' && !this.remoteAllowed(route)) exclusions.push('qualification')
      if (route.hardFree !== true) exclusions.push('zero-cost')
      if (route.privacyApproved !== true) exclusions.push('privacy')
      if (!(route.evidenceUntil > now)) exclusions.push('expired')
      if (!(route.cooldownUntil <= now)) exclusions.push('cooldown')
      if (route.provider.kind === 'mock' && (!Number.isSafeInteger(route.remaining) || route.remaining < 512)) exclusions.push('quota')
      if (!route.model.tools) exclusions.push('tools')
      let candidate = turns
      try {
        if (options.fit) candidate = options.fit(route.model.contextBytes)
        if (!(route.model.contextBytes >= Buffer.byteLength(JSON.stringify(candidate)))) exclusions.push('context')
      } catch { exclusions.push('context') }
      return { route, candidate, exclusions, ...scoreRoute(route.ranking ?? {}, task, options.weights) }
    }).sort((a, b) => Number(Boolean(a.exclusions.length)) - Number(Boolean(b.exclusions.length)) || b.score - a.score)
  }

  explain(workspace: string, turns: Turn[], weights?: RouteWeights) {
    return this.rank(workspace, turns, { weights }).map(({ route, exclusions, score, components, task }) =>
      ({ provider: route.provider.id, model: route.model.id, exclusions, score, components, task }))
  }

  async complete(workspace: string, turns: Turn[], signal: AbortSignal,
    output: (provider: string, text: string) => void, selected: (provider: string) => void = () => {},
    options: { validate?: (call: Call) => void; fit?: (bytes: number) => Turn[];
      audit?: (entry: { provider: string; model: string; outcome: string; reasons?: string[]; latencyMs?: number }) => void } = {}) {
    const reserve = 512
    const attemptedProviders = new Set<string>()
    for (const item of this.rank(workspace, turns, options)) {
      const { route, candidate, exclusions } = item
      if (exclusions.length) {
        options.audit?.({ provider: route.provider.id, model: route.model.id, outcome: 'excluded', reasons: exclusions })
        continue
      }
      if (attemptedProviders.has(route.provider.id)) continue
      // Recheck dynamic state after an earlier attempt awaited I/O.
      const blocked = route.availability?.() ?? []
      if (route.provider.kind === 'remote' && !this.remoteAllowed(route)) blocked.push('qualification')
      if (blocked.length) {
        options.audit?.({ provider: route.provider.id, model: route.model.id, outcome: 'excluded', reasons: blocked })
        continue
      }
      signal.throwIfAborted()
      attemptedProviders.add(route.provider.id)
      selected(route.provider.id)
      if (route.provider.kind === 'mock') route.remaining -= reserve
      let text = ''
      let call: Call | undefined
      let visible = false
      let count = 0
      const started = this.clock()
      try {
        for await (const event of route.provider.stream(route.model.id, candidate, 512, signal)) {
          signal.throwIfAborted()
          if (++count > 1024) throw new Fault('PROVIDER', 'Provider event limit reached')
          if (event.type === 'delta') {
            text += event.text
            if (Buffer.byteLength(text) > 4096) throw new Fault('PROVIDER', 'Provider output exceeds limit')
            visible = true
            output(route.provider.id, event.text)
          } else if (event.type === 'call') {
            if (call) throw new Fault('PROVIDER', 'Expected at most one tool call')
            call = event.call
          } else {
            if (call) {
              call = validateCall(call)
              options.validate?.(call)
            } else if (!text.trim()) throw new Fault('PROVIDER', 'Empty response')
            if (event.usage !== undefined && route.provider.kind === 'mock') {
              if (!Number.isSafeInteger(event.usage) || event.usage < 0 || event.usage > reserve) {
                route.remaining = 0
                throw new Fault('PROVIDER', 'Usage is outside the mock reservation')
              }
              route.remaining += reserve - event.usage
            }
            options.audit?.({ provider: route.provider.id, model: route.model.id, outcome: 'completed', latencyMs: Math.max(0, this.clock() - started) })
            return { text, call, usage: event.usage }
          }
        }
        throw new Fault('PROVIDER', 'Incomplete provider stream')
      } catch (error) {
        signal.throwIfAborted()
        route.failures++
        options.audit?.({ provider: route.provider.id, model: route.model.id, outcome: error instanceof Fault ? error.code : 'provider-error' })
        route.cooldownUntil = this.clock() + (error instanceof RateLimit ? error.retryMs : 1000)
        if (visible) throw new Fault('PROVIDER_PAUSE', 'Interrupted streamed response. Resume to retry.')
      }
    }
    throw new Fault('PROVIDER_PAUSE', 'No eligible provider route')
  }
}

export class MockProvider implements Provider {
  readonly kind = 'mock'
  readonly model = { id: 'deterministic', tools: true, contextBytes: 16000 }
  constructor(readonly id = 'mock', private readonly mode?: TaskMode) {}
  async discover(signal: AbortSignal) { signal.throwIfAborted(); return [this.model] }
  async *stream(_model: string, turns: readonly Turn[], _max: number, signal: AbortSignal): AsyncIterable<ProviderEvent> {
    signal.throwIfAborted()
    const last = turns.findLast(turn => turn.role === 'tool')
    if (!last) {
      yield { type: 'delta', text: 'I will map the workspace and locate relevant files.' }
      yield { type: 'call', call: { id: 'map', name: 'map', arguments: {} } }
    } else if (last.id.endsWith('-map')) {
      const evidence = JSON.parse(last.text) as { relevant?: string[]; instructions?: string[] }
      const path = evidence.instructions?.[0] ?? evidence.relevant?.[0]
      if (path) yield { type: 'call', call: { id: 'read', name: 'read', arguments: { path } } }
      else yield { type: 'delta', text: 'No readable source files were found in the bounded inventory.' }
    } else if (last.id.endsWith('-read') && this.mode && ['review', 'debug', 'agent'].includes(this.mode)) {
      yield { type: 'call', call: { id: 'git', name: 'git', arguments: {} } }
    } else {
      const mapped = turns.find(turn => turn.role === 'tool' && turn.id.endsWith('-map'))
      const evidence = mapped?.role === 'tool' ? JSON.parse(mapped.text) as { relevant?: string[] } : {}
      const readTurn = turns.findLast(turn => turn.role === 'tool' && turn.id.endsWith('-read'))
      const read = JSON.parse(readTurn?.role === 'tool' ? readTurn.text : last.text) as { path?: string; unavailable?: boolean }
      const git = last.id.endsWith('-git') ? JSON.parse(last.text) as { repository?: boolean; worktree?: unknown[] } : undefined
      const suffix = git?.repository ? ` Visible Git worktree changes: ${git.worktree?.length ?? 0}.` : ''
      const paths = evidence.relevant?.slice(0, 3).join(', ') ?? ''
      yield { type: 'delta', text: read.unavailable ?
        'The selected file became unavailable. Recheck workspace evidence before planning changes.' :
        `Evidence reviewed: ${read.path}. Candidate files: ${paths}. Trace the requested behavior, identify adjacent tests, and propose a bounded change for review.${suffix}` }
    }
    yield { type: 'end', usage: 30 }
  }
}

export type Transport = (request: {
  url: URL; method: 'GET' | 'POST'; body?: string; signal: AbortSignal
}) => Promise<Response>

// Transport is injected for offline contract tests. CLI registers no remote transport or credentials.
export type CompatibleId = 'groq' | 'cloudflare' | 'cerebras' | 'openrouter' | 'nvidia' | 'mistral' | 'sambanova'

export class CompatibleCandidate implements Provider {
  readonly kind = 'remote'
  private readonly base: URL
  constructor(readonly id: CompatibleId, private readonly transport: Transport, account?: string,
    private readonly catalogModel?: string) {
    if (id === 'cloudflare' && !/^[a-f0-9]{32}$/.test(account ?? '')) {
      throw new Fault('PROVIDER', 'Invalid Cloudflare account identifier')
    }
    this.base = id === 'cloudflare' ? new URL(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/v1/`) :
      new URL('./', new URL(profiles[id].models, profiles[id].origin))
  }

  private async request(path: 'models' | 'chat/completions', signal: AbortSignal, body?: string) {
    signal.throwIfAborted()
    const endpoint = this.id === 'cloudflare' && path === 'models' ? '../models/search' : path
    const url = new URL(endpoint, this.base)
    if (this.id === 'cloudflare' && path === 'models' && this.catalogModel) url.searchParams.set('search', this.catalogModel)
    const response = await this.transport({ url, method: body ? 'POST' : 'GET', body, signal })
    if (response.status === 429) {
      const header = response.headers.get('retry-after')
      const seconds = header && /^\d+$/.test(header) ? Number(header) :
        header ? (Date.parse(header) - Date.now()) / 1000 : 1
      await response.body?.cancel()
      throw new RateLimit(Math.max(1000, Number.isFinite(seconds) ? seconds * 1000 : 1000))
    }
    if (!response.ok || response.redirected) {
      await response.body?.cancel()
      if (response.status === 401) throw new Fault('AUTH', 'Provider refused authentication: check token validity and Bearer credentials (HTTP 401)')
      if (response.status === 403) throw new Fault('AUTH', 'Provider refused scope: check account binding and endpoint permissions (HTTP 403)')
      if (response.status === 402) throw new Fault('BILLING', 'Provider refused request on billing grounds')
      throw new Fault('PROVIDER', 'Provider API response refused')
    }
    return response
  }

  async discover(signal: AbortSignal) {
    const response = await this.request('models', signal)
    const reader = response.body?.getReader()
    if (!reader) throw new Fault('PROVIDER', 'Missing catalog body')
    const abort = () => { void reader.cancel().catch(() => {}) }
    signal.addEventListener('abort', abort, { once: true })
    const chunks: Uint8Array[] = []
    let size = 0
    try {
      for (;;) {
        signal.throwIfAborted()
        const part = await reader.read()
        signal.throwIfAborted()
        if (part.done) break
        size += part.value.byteLength
        if (size > 262144) throw new Fault('PROVIDER', 'Model catalog exceeds response limit')
        chunks.push(part.value)
      }
    } finally {
      signal.removeEventListener('abort', abort)
      await reader.cancel().catch(() => {})
      reader.releaseLock()
    }
    const decoded = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { data?: unknown; result?: unknown }
    if ('success' in decoded && decoded.success === false) throw new Fault('PROVIDER', 'Provider rejected model discovery')
    const data = decoded.data ?? decoded.result
    if (!Array.isArray(data)) throw new Fault('PROVIDER', 'Invalid model catalog')
    // Discovery does not certify capabilities or a cost policy.
    return data.slice(0, 1000).map(item => ({
      id: string(this.id === 'cloudflare' ? item?.name : item?.id ?? item?.name, 200),
      tools: false, contextBytes: 0
    }))
  }

  async *stream(model: string, turns: readonly Turn[], maxOutput: number, signal: AbortSignal): AsyncIterable<ProviderEvent> {
    const messages = turns.map(turn => {
      if (turn.role === 'tool') return { role: 'tool', tool_call_id: turn.id, content: turn.text }
      if (turn.role === 'assistant' && turn.call) return {
        role: turn.role, content: turn.text || null,
        tool_calls: [{ id: turn.call.id, type: 'function', function: { name: turn.call.name,
          arguments: JSON.stringify(turn.call.arguments) } }]
      }
      return { role: turn.role, content: turn.text }
    })
    const tools = [
      { name: 'map', description: 'Map workspace files', parameters: { type: 'object', properties: {}, additionalProperties: false } },
      { name: 'read', description: 'Read a bounded workspace file', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false } },
      { name: 'search', description: 'Search bounded workspace files', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false } }
    ].map(fn => ({ type: 'function', function: fn }))
    const response = await this.request('chat/completions', signal, JSON.stringify({
      model, messages, tools, ...(this.id === 'groq' ? { parallel_tool_calls: false } : {}), stream: true, max_tokens: maxOutput
    }))
    let id = '', name = '', args = ''
    let usage: number | undefined
    for await (const payload of sse(response, signal)) {
      if (payload === '[DONE]') {
        if (id || name || args) yield { type: 'call', call: { id: string(id, 100), name: string(name, 60), arguments: JSON.parse(args) } }
        yield { type: 'end', usage }
        return
      }
      const chunk = JSON.parse(payload) as { choices?: { delta?: { content?: string; tool_calls?: {
        index: number; id?: string; function?: { name?: string; arguments?: string }
      }[] } }[]; usage?: { total_tokens?: number }; x_groq?: { usage?: { total_tokens?: number } }; error?: unknown }
      if (chunk.error) throw new Fault('PROVIDER', 'Candidate API stream reported an error')
      usage = chunk.usage?.total_tokens ?? chunk.x_groq?.usage?.total_tokens ?? usage
      const delta = chunk.choices?.[0]?.delta
      if (typeof delta?.content === 'string' && delta.content) yield { type: 'delta', text: delta.content }
      for (const fragment of delta?.tool_calls ?? []) {
        if (fragment.index !== 0) throw new Fault('PROVIDER', 'Multiple call indices unsupported')
        id += fragment.id ?? ''
        name += fragment.function?.name ?? ''
        args += fragment.function?.arguments ?? ''
        if (id.length + name.length + args.length > 8192) throw new Fault('PROVIDER', 'Tool call exceeds limit')
      }
    }
    throw new Fault('PROVIDER', 'Candidate stream ended without completion')
  }
}

export async function* sse(response: Response, signal: AbortSignal) {
  if (!response.body) throw new Fault('PROVIDER', 'Missing response stream')
  const reader = response.body.getReader()
  const abort = () => { void reader.cancel().catch(() => {}) }
  signal.addEventListener('abort', abort, { once: true })
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let buffer = ''
  let frame: string[] = []
  let bytes = 0
  try {
    for (;;) {
      signal.throwIfAborted()
      const part = await reader.read()
      signal.throwIfAborted()
      if (part.done) { buffer += decoder.decode(); break }
      bytes += part.value.length
      if (bytes > 256000) throw new Fault('PROVIDER', 'Response exceeds stream budget')
      buffer += decoder.decode(part.value, { stream: true })
      let newline: number
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/, '')
        buffer = buffer.slice(newline + 1)
        if (line.startsWith('data:')) frame.push(line.slice(5).replace(/^ /, ''))
        if (!line && frame.length) {
          yield frame.join('\n')
          frame = []
        }
      }
    }
    if (frame.length || buffer.trim()) throw new Fault('PROVIDER', 'Truncated SSE frame')
  } finally {
    signal.removeEventListener('abort', abort)
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

export function validateCall(value: Call): Call {
  const call = fields(value, ['id', 'name', 'arguments'])
  return { id: string(call.id, 100), name: string(call.name, 60), arguments: call.arguments }
}
