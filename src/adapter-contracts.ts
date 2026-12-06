import { boundedBody, profiles } from './catalog.js'
import { Fault, string } from './core.js'
import { CompatibleCandidate, RateLimit, sse } from './providers.js'
import type { Call, Model, Provider, ProviderEvent, Transport, Turn } from './providers.js'
import type { ProfileId } from './catalog.js'

const remoteModels = (items: unknown, key: 'name' | 'model'): Model[] => {
  if (!Array.isArray(items)) throw new Fault('PROVIDER', 'Invalid model listing')
  return items.slice(0, 1000).map(item => ({
    id: string(item?.[key] ?? item?.name, 200), tools: false, contextBytes: 0
  }))
}

async function normalized(response: Response) {
  if (response.ok && !response.redirected) return response
  await response.body?.cancel()
  if (response.status === 429) {
    const header = response.headers.get('retry-after') ?? ''
    const ms = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now()
    throw new RateLimit(Number.isFinite(ms) ? Math.max(1000, ms) : 1000)
  }
  if (response.status === 401 || response.status === 403) throw new Fault('AUTH', 'Provider refused authentication or scope')
  if (response.status === 402) throw new Fault('BILLING', 'Provider refused request on billing grounds')
  throw new Fault('PROVIDER', 'Provider response refused')
}

const tools = [
  { name: 'map', description: 'Map workspace files', parameters: { type: 'object', properties: {} } },
  { name: 'read', description: 'Read a workspace file', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
  { name: 'search', description: 'Search a workspace', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } }
]

function associated(turns: readonly Turn[]) {
  return new Map(turns.flatMap(turn => turn.role === 'assistant' && turn.call ? [[turn.call.id, turn.call.name]] : []))
}

class GeminiContract implements Provider {
  readonly id = 'gemini'
  readonly kind = 'remote'
  constructor(private readonly transport: Transport) {}

  async discover(signal: AbortSignal) {
    const result = await normalized(await this.transport({ url: new URL('/v1beta/models', profiles.gemini.origin), method: 'GET', signal }))
    return remoteModels(JSON.parse(await boundedBody(result, 262144, signal)).models, 'name')
  }

  async *stream(model: string, turns: readonly Turn[], max: number, signal: AbortSignal): AsyncIterable<ProviderEvent> {
    if (!/^models\/[A-Za-z0-9_.-]+$/.test(model)) throw new Fault('PROVIDER', 'Invalid Gemini model path')
    const names = associated(turns)
    const contents = turns.flatMap<{ role: string; parts: object[] }>(turn => {
      if (turn.role === 'system') return []
      if (turn.role === 'tool') {
        const name = names.get(turn.id)
        if (!name) throw new Fault('PROVIDER', 'Missing canonical tool association')
        return [{ role: 'user', parts: [{ functionResponse: { name, response: { result: turn.text } } }] }]
      }
      return [{ role: turn.role === 'assistant' ? 'model' : 'user', parts: [
        ...(turn.text ? [{ text: turn.text }] : []),
        ...(turn.role === 'assistant' && turn.call ? [{ functionCall: { name: turn.call.name, args: turn.call.arguments } }] : [])
      ] }]
    })
    const system = turns.filter(turn => turn.role === 'system').map(turn => ({ text: turn.text }))
    const url = new URL(`/v1beta/${model}:streamGenerateContent?alt=sse`, profiles.gemini.origin)
    const response = await normalized(await this.transport({ url, method: 'POST', signal, body: JSON.stringify({
      contents, systemInstruction: system.length ? { parts: system } : undefined,
      generationConfig: { maxOutputTokens: max }, tools: [{ functionDeclarations: tools }]
    }) }))
    let end = false
    let usage: number | undefined
    let call: Call | undefined
    for await (const payload of sse(response, signal)) {
      const chunk = JSON.parse(payload)
      const candidate = chunk.candidates?.[0]
      if (chunk.error || (candidate?.finishReason && candidate.finishReason !== 'STOP')) {
        throw new Fault('PROVIDER', 'Gemini response terminated without completion')
      }
      end ||= candidate?.finishReason === 'STOP'
      usage = chunk.usageMetadata?.totalTokenCount ?? usage
      for (const part of candidate?.content?.parts ?? []) {
        if (part.thoughtSignature && part.functionCall) {
          throw new Fault('PROVIDER', 'Model requires provider-specific tool continuity')
        }
        if (part.functionCall) {
          if (call) throw new Fault('PROVIDER', 'Multiple tool calls unsupported')
          call = { id: 'gemini-call', name: string(part.functionCall.name, 60), arguments: part.functionCall.args }
        }
        if (!part.thought && typeof part.text === 'string') yield { type: 'delta', text: part.text }
      }
    }
    if (!end) throw new Fault('PROVIDER', 'Incomplete Gemini stream')
    if (call) yield { type: 'call', call }
    yield { type: 'end', usage }
  }
}

async function* ndjson(response: Response, signal: AbortSignal) {
  const reader = response.body?.getReader()
  if (!reader) throw new Fault('PROVIDER', 'Missing local stream')
  const decoder = new TextDecoder('utf8', { fatal: true })
  const abort = () => { void reader.cancel().catch(() => {}) }
  signal.addEventListener('abort', abort, { once: true })
  let buffer = '', bytes = 0
  try {
    for (;;) {
      signal.throwIfAborted()
      const part = await reader.read()
      signal.throwIfAborted()
      if (part.done) { buffer += decoder.decode(); break }
      bytes += part.value.byteLength
      if (bytes > 262144) throw new Fault('LIMIT', 'Local stream exceeds byte limit')
      buffer += decoder.decode(part.value, { stream: true })
      let i: number
      while ((i = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, i)
        buffer = buffer.slice(i + 1)
        if (line.trim()) yield JSON.parse(line)
      }
    }
    if (buffer.trim()) yield JSON.parse(buffer)
  } finally {
    signal.removeEventListener('abort', abort)
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

class OllamaContract implements Provider {
  readonly id = 'ollama'
  readonly kind = 'remote'
  #local = new Set<string>()
  constructor(private readonly transport: Transport) {}
  async discover(signal: AbortSignal) {
    const response = await normalized(await this.transport({ url: new URL('/api/tags', profiles.ollama.origin), method: 'GET', signal }))
    const { models } = JSON.parse(await boundedBody(response, 262144, signal))
    if (!Array.isArray(models)) throw new Fault('PROVIDER', 'Invalid local model listing')
    const results = remoteModels(models.filter(row => !row.remote_host && !row.remote_model &&
      typeof row.digest === 'string' && /^[a-f0-9]{64}$/.test(row.digest) &&
      !/(?:^|[-:])cloud(?:$|[-:])/i.test(String(row.name ?? row.model))), 'model')
    this.#local = new Set(results.map(model => model.id))
    return results
  }

  async *stream(model: string, turns: readonly Turn[], max: number, signal: AbortSignal): AsyncIterable<ProviderEvent> {
    if (!this.#local.has(model)) throw new Fault('PROVIDER', 'Discover an installed local model first')
    const names = associated(turns)
    const messages = turns.map(turn => turn.role === 'tool' ?
      { role: 'tool', content: turn.text, tool_name: names.get(turn.id) } :
      { role: turn.role, content: turn.text, ...(turn.role === 'assistant' && turn.call ?
        { tool_calls: [{ function: { name: turn.call.name, arguments: turn.call.arguments } }] } : {}) })
    const response = await normalized(await this.transport({ url: new URL('/api/chat', profiles.ollama.origin), method: 'POST',
      signal, body: JSON.stringify({ model, messages, stream: true, options: { num_predict: max },
        tools: tools.map(fn => ({ type: 'function', function: fn })) }) }))
    let call: Call | undefined
    for await (const frame of ndjson(response, signal)) {
      if (frame.error || frame.remote_model || frame.remote_host) throw new Fault('PROVIDER', 'Local inference response refused')
      const message = frame.message
      if (typeof message?.content === 'string' && message.content) yield { type: 'delta', text: message.content }
      for (const tool of message?.tool_calls ?? []) {
        if (call) throw new Fault('PROVIDER', 'Multiple tool calls unsupported')
        call = { id: 'ollama-call', name: string(tool.function?.name, 60), arguments: tool.function?.arguments }
      }
      if (frame.done === true) {
        if (call) yield { type: 'call', call }
        const usage = Number.isSafeInteger(frame.prompt_eval_count) && Number.isSafeInteger(frame.eval_count) ?
          frame.prompt_eval_count + frame.eval_count : undefined
        yield { type: 'end', usage }
        return
      }
    }
    throw new Fault('PROVIDER', 'Incomplete Ollama stream')
  }
}

/** Offline contract entry point. Production transport and credentials come only from a qualification gate. */
export function adapterContract(id: ProfileId, transport: Transport, account?: string): Provider {
  switch (id) {
    case 'gemini': return new GeminiContract(transport)
    case 'ollama': return new OllamaContract(transport)
    default: return new CompatibleCandidate(id, transport, account)
  }
}
