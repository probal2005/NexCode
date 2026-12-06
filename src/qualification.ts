import { chargesFor, quotaRules } from './quota.js'
import type { QuotaCharge, QuotaRule } from './quota.js'
import { createHash, createPublicKey, verify } from 'node:crypto'
import { Fault, fields, string } from './core.js'
import { CompatibleCandidate } from './providers.js'
import type { Call, Provider, ProviderEvent, Transport, Turn } from './providers.js'

export const providers = {
  cloudflare: { signup: 'https://dash.cloudflare.com/sign-up/workers-and-pages',
    billing: 'https://developers.cloudflare.com/workers-ai/platform/pricing/' },
  groq: { signup: 'https://console.groq.com/', billing: 'https://console.groq.com/docs/rate-limits' }
} as const
export type ProviderId = keyof typeof providers
export function providerId(value: unknown): ProviderId {
  if (value !== 'cloudflare' && value !== 'groq') throw new Fault('INVALID_INPUT', 'Unknown provider')
  return value
}

export class SessionCredentials {
  #keys = new Map<ProviderId, string>()
  set(id: ProviderId, value: string) {
    if (!/^[!-~]{16,512}$/.test(value) || /["\\]/.test(value)) {
      throw new Fault('INVALID_INPUT', 'Invalid API key format')
    }
    this.#keys.set(id, value)
  }
  remove(id: ProviderId) { this.#keys.delete(id) }
  has(id: ProviderId) { return this.#keys.has(id) }
  async store(id: ProviderId, save: (secret: string) => Promise<void>) {
    const key = this.#keys.get(id)
    if (!key) throw new Fault('AUTH', 'Session credential unavailable')
    await save(key)
  }
  fingerprint(id: ProviderId) {
    const key = this.#keys.get(id)
    return key ? createHash('sha256').update(key).digest('hex') : undefined
  }
  guard(id: ProviderId, inner: Provider): Provider {
    const key = this.#keys.get(id)
    if (!key) throw new Fault('AUTH', 'Session credential unavailable')
    const thisKeys = [...this.#keys.values()]
    return {
      id: inner.id, kind: inner.kind,
      async discover(signal) {
        return (await inner.discover(signal)).filter(model => !thisKeys.some(value => model.id.includes(value)))
      },
      async *stream(model, turns, maxOutput, signal): AsyncIterable<ProviderEvent> {
        if (thisKeys.some(value => JSON.stringify(turns).includes(value))) throw new Fault('AUTH', 'Credential detected in outbound context')
        const keys = [...thisKeys]
        const tail = Math.max(...keys.map(value => value.length), key.length) - 1
        const redact = (text: string) => keys.reduce((clean, value) => clean.replaceAll(value, '[redacted]'), text)
        let pending = ''
        for await (const event of inner.stream(model, turns, maxOutput, signal)) {
          if (event.type === 'delta') {
            pending = redact(pending + event.text)
            const cutoff = Math.max(0, pending.length - tail)
            if (cutoff) yield { type: 'delta', text: pending.slice(0, cutoff) }
            pending = pending.slice(cutoff)
          } else {
            if (pending) yield { type: 'delta', text: pending }
            pending = ''
            if (event.type === 'call' && keys.some(value => JSON.stringify(event.call).includes(value))) {
              throw new Fault('AUTH', 'Credential detected in provider tool response')
            }
            yield event
          }
        }
      }
    }
  }
  contains(text: string) { return [...this.#keys.values()].some(key => text.includes(key)) }
  authorize(id: ProviderId, headers: Headers) {
    const key = this.#keys.get(id)
    if (!key) throw new Fault('AUTH', 'Session credential unavailable')
    headers.set('Authorization', 'Bearer ' + key)
  }
}

type Proof = {
  provider: ProviderId; account: string; credentialSha256: string; workspace: string; model: string;
  evidence: string; expires: number; scope: 'synthetic' | 'workspace'; contextBytes: number;
  requestLimit: number; windowMs: number; rules: QuotaRule[]
}

function positive(value: unknown, max: number) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new Fault('QUALIFICATION', 'Invalid qualification limit')
  }
  return value
}

const probePrompt = 'Call the map tool with an empty object. After the tool returns, reply with the word ready.'
const probeResult = '{"files":1,"relevant":["synthetic.txt"],"instructions":[]}'
const probeTurns: Turn[] = [{ role: 'user', text: probePrompt }]
const probeCall = (call: Call) => call.name === 'map' && /^[0-9A-Za-z_-]{1,80}$/.test(call.id) &&
  JSON.stringify(call.arguments) === '{}'

export async function probeInference(adapter: Provider, model: string, signal: AbortSignal) {
  let call: Call | undefined
  let ended = false
  for await (const event of adapter.stream(model, probeTurns, 128, signal)) {
    if (event.type === 'call') {
      if (call) throw new Fault('PROVIDER', 'Synthetic response returned multiple tool calls')
      call = event.call
    }
    if (event.type === 'end') ended = true
  }
  if (!ended || !call || !probeCall(call)) throw new Fault('PROVIDER', 'Synthetic tool call did not match expectations')
  let text = ''
  ended = false
  const followUp: Turn[] = [...probeTurns, { role: 'assistant', text: '', call }, { role: 'tool', id: call.id, text: probeResult }]
  for await (const event of adapter.stream(model, followUp, 128, signal)) {
    if (event.type === 'delta') text += event.text
    if (event.type === 'call') throw new Fault('PROVIDER', 'Synthetic response requested an unexpected tool')
    if (event.type === 'end') ended = true
  }
  if (!ended || text.trim().toLowerCase() !== 'ready') {
    throw new Fault('PROVIDER', 'Synthetic multi-turn response did not match expectations')
  }
  return { streaming: true, toolCall: true, multiTurn: true, requests: 2 }
}

function syntheticRequest(value: { messages?: unknown; max_tokens?: unknown }) {
  if (value.max_tokens !== 128 || !Array.isArray(value.messages)) return false
  const turns = value.messages
  if (JSON.stringify(turns[0]) !== JSON.stringify({ role: 'user', content: probePrompt })) return false
  if (turns.length === 1) return true
  if (turns.length !== 3) return false
  const id: unknown = turns[1]?.tool_calls?.[0]?.id
  if (typeof id !== 'string' || !/^[0-9A-Za-z_-]{1,80}$/.test(id)) return false
  return JSON.stringify(turns.slice(1)) === JSON.stringify([
    { role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name: 'map', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: id, content: probeResult }
  ])
}

export interface QuotaLedger {
  reserveQuota(bucket: string, now: number, windowMs: number, limit: number): void
  throttleQuota(bucket: string, until: number): void
  recordUsage?(bucket: string, tokens: number): void
  reserveBudget?(bucket: string, now: number, windowMs: number, limit: number, charges: QuotaCharge[]): string
  reconcileBudget?(id: string, tokens: number): void
}

export class QualifiedRoute {
  #proof: Proof
  #credentials: SessionCredentials
  #trusted: () => boolean

  private constructor(proof: Proof, credentials: SessionCredentials, trusted: () => boolean) {
    this.#proof = proof
    this.#credentials = credentials
    this.#trusted = trusted
  }

  static verify(envelope: unknown, publicKey: string, expected: {
    provider: ProviderId; workspace: string; credentials: SessionCredentials
  }, now = Date.now(), trusted: () => boolean = () => true, permitsModel: (model: string) => boolean = () => true) {
    const { payload, signature } = fields(envelope, ['payload', 'signature'])
    const encoded = string(payload, 8192)
    const signed = string(signature, 128)
    const key = createPublicKey(publicKey)
    if (!trusted() || key.asymmetricKeyType !== 'ed25519' ||
        !verify(null, Buffer.from(encoded, 'utf8'), key, Buffer.from(signed, 'base64'))) {
      throw new Fault('QUALIFICATION', 'Qualification signature is invalid')
    }
    const data = fields(JSON.parse(encoded), ['version', 'provider', 'account', 'credentialSha256', 'workspace',
      'model', 'evidence', 'expires', 'scope', 'contextBytes', 'requestLimit', 'windowMs', 'hardFree', 'privacyApproved', 'quotaRules'])
    if (data.version !== 1 || data.provider !== expected.provider || data.workspace !== expected.workspace ||
        data.hardFree !== true || data.privacyApproved !== true ||
        (data.scope !== 'synthetic' && data.scope !== 'workspace') ||
        typeof data.credentialSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(data.credentialSha256) ||
        data.credentialSha256 !== expected.credentials.fingerprint(expected.provider) ||
        typeof data.expires !== 'number' || !Number.isSafeInteger(data.expires) ||
        data.expires <= now || data.expires > now + 7 * 86400000) {
      throw new Fault('QUALIFICATION', 'Account, workspace, privacy, or zero-cost evidence is ineligible')
    }
    const evidence = string(data.evidence, 200)
    const account = string(data.account, 100)
    if (!/^[a-zA-Z0-9_-]+$/.test(account) ||
        (expected.provider === 'cloudflare' && !/^[a-f0-9]{32}$/.test(account))) {
      throw new Fault('QUALIFICATION', 'Invalid account binding')
    }
    const model = string(data.model, 200)
    if (!permitsModel(model) || expected.credentials.contains(model)) throw new Fault('QUALIFICATION', 'Invalid model binding')
    return new QualifiedRoute({
      provider: expected.provider, workspace: expected.workspace, account, scope: data.scope, evidence,
      credentialSha256: data.credentialSha256, expires: data.expires, model,
      contextBytes: positive(data.contextBytes, 1000000), requestLimit: positive(data.requestLimit, 100000),
      windowMs: positive(data.windowMs, 86400000), rules: quotaRules(data.quotaRules)
    }, expected.credentials, () => trusted() && permitsModel(model))
  }

  get model() { return { id: this.#proof.model, contextBytes: this.#proof.contextBytes, tools: true } }
  get expires() { return this.#proof.expires }
  get requestLimit() { return this.#proof.requestLimit }
  get bucket() { return JSON.stringify([this.#proof.provider, this.#proof.account]) }
  eligible(scope: Proof['scope'], now = Date.now()) {
    return this.#trusted() && this.expires > now && this.#proof.scope === scope &&
      this.#credentials.fingerprint(this.#proof.provider) === this.#proof.credentialSha256
  }

  adapter(ledger: QuotaLedger, scope: Proof['scope'], request: typeof fetch = fetch, clock = Date.now): Provider {
    const proof = this.#proof
    const origin = proof.provider === 'groq' ? 'https://api.groq.com' : 'https://api.cloudflare.com'
    const prefix = proof.provider === 'groq' ? '/openai/v1/' : `/client/v4/accounts/${proof.account}/ai/v1/`
    const models = proof.provider === 'groq' ? prefix + 'models' : prefix.replace(/v1\/$/, 'models/search')
    const query = proof.provider === 'cloudflare' ? '?' + new URLSearchParams({ search: proof.model }).toString() : ''
    const transportFor = (onReserve: (id: string) => void): Transport => async ({ url, method, body, signal }) => {
      const now = clock()
      signal.throwIfAborted()
      if (!this.eligible(scope, now)) throw new Fault('QUALIFICATION', 'Qualification has expired or been revoked')
      if (url.origin !== origin || url.username || url.password || url.search !== (method === 'GET' ? query : '') || url.hash ||
          url.pathname !== (method === 'GET' ? models : prefix + 'chat/completions')) {
        throw new Fault('QUALIFICATION', 'Endpoint outside qualification')
      }
      if (method === 'POST') {
        const payload = JSON.parse(body ?? '{}')
        if (payload.model !== proof.model || (scope === 'synthetic' && !syntheticRequest(payload))) {
          throw new Fault('QUALIFICATION', 'Request outside model or scope qualification')
        }
      }
      const estimated = method === 'POST' ? Buffer.byteLength(body ?? '') + Number(JSON.parse(body ?? '{}').max_tokens ?? 0) : 0
      if (proof.rules.length && !ledger.reserveBudget) throw new Fault('QUOTA', 'Signed quota policy requires a persistent ledger')
      if (ledger.reserveBudget) {
        onReserve(ledger.reserveBudget(this.bucket, now, proof.windowMs, proof.requestLimit,
          chargesFor(proof.rules, proof.provider, proof.account, proof.model, now, estimated)))
      } else ledger.reserveQuota(this.bucket, now, proof.windowMs, proof.requestLimit)
      const headers = new Headers({ Accept: method === 'GET' ? 'application/json' : 'text/event-stream' })
      this.#credentials.authorize(proof.provider, headers)
      if (method === 'POST') headers.set('Content-Type', 'application/json')
      try {
        const response = await request(url, { method, body, headers, redirect: 'error',
          signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]) })
        if (response.status === 429) {
          const header = response.headers.get('retry-after') ?? ''
          const delay = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - clock()
          ledger.throttleQuota(this.bucket, clock() + (Number.isFinite(delay) ? Math.max(1000, delay) : 1000))
        }
        return response
      } catch (error) {
        signal.throwIfAborted()
        if (error instanceof Fault) throw error
        throw new Fault('PROVIDER_NETWORK', 'Provider request failed')
      }
    }
    const make = (onReserve: (id: string) => void) =>
      this.#credentials.guard(proof.provider, new CompatibleCandidate(proof.provider, transportFor(onReserve), proof.account, proof.model))
    const bucket = this.bucket
    return {
      id: proof.provider,
      kind: 'remote',
      discover: signal => make(() => {}).discover(signal),
      async *stream(model: string, turns: Parameters<Provider['stream']>[1], max: number, signal: AbortSignal) {
        let reservation: string | undefined
        for await (const event of make(id => { reservation = id }).stream(model, turns, max, signal)) {
          if (event.type === 'end' && typeof event.usage === 'number' &&
              Number.isSafeInteger(event.usage) && event.usage >= 0 && event.usage <= 10000000) {
            if (reservation && ledger.reconcileBudget) ledger.reconcileBudget(reservation, event.usage)
            else ledger.recordUsage?.(bucket, event.usage)
          }
          yield event
        }
      }
    }
  }
}
