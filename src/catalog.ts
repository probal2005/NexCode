import { createHash, verify } from 'node:crypto'
import { Fault, fields, string } from './core.js'
import type { Store } from './store.js'

export const profiles = {
  cloudflare: { label: 'Cloudflare Workers AI', site: 'https://www.cloudflare.com/', docs: 'https://developers.cloudflare.com/workers-ai/', signup: 'https://dash.cloudflare.com/sign-up/workers-and-pages', origin: 'https://api.cloudflare.com', models: null, chat: null, auth: 'bearer' },
  groq: { label: 'Groq', site: 'https://groq.com/', docs: 'https://console.groq.com/docs/', signup: 'https://console.groq.com/', origin: 'https://api.groq.com', models: '/openai/v1/models', chat: '/openai/v1/chat/completions', auth: 'bearer' },
  gemini: { label: 'Gemini', site: 'https://ai.google.dev/', docs: 'https://ai.google.dev/gemini-api/docs', signup: 'https://aistudio.google.com/apikey', origin: 'https://generativelanguage.googleapis.com', models: '/v1beta/models', chat: null, auth: 'x-goog-api-key' },
  cerebras: { label: 'Cerebras', site: 'https://www.cerebras.ai/', docs: 'https://inference-docs.cerebras.ai/', signup: 'https://cloud.cerebras.ai/', origin: 'https://api.cerebras.ai', models: '/v1/models', chat: '/v1/chat/completions', auth: 'bearer' },
  openrouter: { label: 'OpenRouter', site: 'https://openrouter.ai/', docs: 'https://openrouter.ai/docs', signup: 'https://openrouter.ai/keys', origin: 'https://openrouter.ai', models: '/api/v1/models', chat: '/api/v1/chat/completions', auth: 'bearer' },
  nvidia: { label: 'NVIDIA NIM', site: 'https://www.nvidia.com/', docs: 'https://docs.api.nvidia.com/nim/reference/llm-apis', signup: 'https://build.nvidia.com/', origin: 'https://integrate.api.nvidia.com', models: '/v1/models', chat: '/v1/chat/completions', auth: 'bearer' },
  mistral: { label: 'Mistral', site: 'https://mistral.ai/', docs: 'https://docs.mistral.ai/', signup: 'https://console.mistral.ai/api-keys/', origin: 'https://api.mistral.ai', models: '/v1/models', chat: '/v1/chat/completions', auth: 'bearer' },
  sambanova: { label: 'SambaNova', site: 'https://sambanova.ai/', docs: 'https://docs.sambanova.ai/', signup: 'https://cloud.sambanova.ai/apis', origin: 'https://api.sambanova.ai', models: '/v1/models', chat: '/v1/chat/completions', auth: 'bearer' },
  ollama: { label: 'Ollama', site: 'https://ollama.com/', docs: 'https://docs.ollama.com/api', signup: null, origin: 'http://127.0.0.1:11434', models: '/api/tags', chat: '/api/chat', auth: 'local' }
} as const

export const publicSources = {
  community: 'https://raw.githubusercontent.com/mnfst/awesome-free-llm-apis/main/README.md',
  litellm: 'https://raw.githubusercontent.com/BerriAI/litellm/main/README.md',
  opencode: 'https://raw.githubusercontent.com/anomalyco/opencode/dev/README.md',
  cloudflare: 'https://raw.githubusercontent.com/cloudflare/cloudflare-docs/production/src/content/docs/workers-ai/platform/pricing.mdx',
  gemini: 'https://raw.githubusercontent.com/googleapis/js-genai/main/README.md',
  cerebras: 'https://raw.githubusercontent.com/Cerebras/cerebras-cloud-sdk-node/main/README.md',
  groq: 'https://raw.githubusercontent.com/groq/groq-typescript/main/README.md',
  openrouter: 'https://raw.githubusercontent.com/OpenRouterTeam/typescript-sdk/main/README.md',
  mistral: 'https://raw.githubusercontent.com/mistralai/client-ts/main/README.md',
  sambanova: 'https://raw.githubusercontent.com/sambanova/ai-starter-kit/main/README.md',
  ollama: 'https://raw.githubusercontent.com/ollama/ollama/main/README.md'
} as const

export type ProfileId = keyof typeof profiles
export type SourceId = keyof typeof publicSources
export const digest = (value: string) => createHash('sha256').update(value).digest('hex')
export function profileId(id: string): id is ProfileId { return Object.hasOwn(profiles, id) }
export function sourceId(id: string): id is SourceId { return Object.hasOwn(publicSources, id) }

export async function boundedBody(response: Response, max: number, signal: AbortSignal) {
  signal.throwIfAborted()
  const reader = response.body?.getReader()
  if (!reader) throw new Fault('RESPONSE', 'Response body missing')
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
      if (size > max) throw new Fault('LIMIT', 'Response exceeds byte limit')
      chunks.push(part.value)
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
  } finally {
    signal.removeEventListener('abort', abort)
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

export type Candidate = { id: string; label: string; state: 'discovered' | 'unverified'; endpoint: 'known-contract' | 'unknown' }
export function extractCandidates(content: string, source: SourceId): Candidate[] {
  const of = (id: ProfileId): Candidate => ({ id, label: profiles[id].label, state: 'unverified', endpoint: 'known-contract' })
  if (profileId(source)) return [of(source)]
  const names = content.toLowerCase()
  const known = Object.keys(profiles).filter(profileId).filter(id =>
    new RegExp(`\\b${id}\\b`, 'i').test(names)).map(of)
  if (source !== 'community') return known
  const results = new Map(known.map(value => [value.id, value]))
  for (const match of content.matchAll(/^### \[([A-Za-z][A-Za-z0-9 +._-]{1,60})\]\(https:\/\/[^\s)]+\)/gm)) {
    const label = match[1].trim()
    const id = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '')
    const alias = Object.keys(profiles).filter(profileId).find(key => new RegExp(`(^|-)${key}($|-)`).test(id))
    if (alias) results.set(alias, of(alias))
    else if (!results.has(id)) results.set(id, { id, label, state: 'discovered', endpoint: 'unknown' })
    if (results.size >= 100) break
  }
  return [...results.values()]
}

export async function discover(store: Store, sources: readonly SourceId[], signal: AbortSignal,
  request: typeof fetch = fetch, clock = Date.now) {
  if (!sources.length || sources.length > 20) throw new Fault('INVALID_INPUT', 'Select approved discovery sources')
  const report = []
  for (const id of new Set(sources)) {
    signal.throwIfAborted()
    if (!sourceId(id)) throw new Fault('PERMISSION', 'Discovery source is not approved')
    const url = publicSources[id]
    const now = clock()
    try {
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(12000)])
      const response = await request(url, { redirect: 'error', credentials: 'omit', signal: deadline,
        headers: { accept: 'text/plain' } })
      if (!response.ok || response.redirected || (response.url && response.url !== url)) {
        await response.body?.cancel()
        throw new Fault('DISCOVERY', 'Source response rejected')
      }
      const body = await boundedBody(response, 750000, deadline)
      const candidates = extractCandidates(body, id)
      const sha256 = digest(body)
      const previous = store.latestDiscovery(id)
      store.appendDiscovery(id, now, sha256, JSON.stringify(candidates))
      report.push({ source: id, url, fetchedAt: now, refreshAfter: now + 7 * 86400000,
        sha256, changed: previous?.sha256 !== sha256, candidates,
        proposals: previous?.sha256 !== sha256 ? candidates.map(({ id }) => ({ id, action: 'review-metadata' as const })) : [] })
    } catch {
      signal.throwIfAborted()
      report.push({ source: id, url, fetchedAt: now, error: 'Approved source unavailable or invalid' })
    }
  }
  return report
}

type ModelMetadata = { id: string; contextTokens: number | null; tools: boolean; streaming: boolean }
type CatalogEntry = {
  id: ProfileId; status: 'verified-metadata' | 'disabled' | 'revoked'
  verifiedAt: number; evidence: string[]; privacy: string | null; regions: string[]; retention: string | null
  billing: string | null; freeTier: string | null; accountEligibility: string | null; resetRules: string | null
  creditExpiry: string | null; requestLimits: string | null; tokenLimits: string | null; models: ModelMetadata[]
}
type Snapshot = { kind: 'nexcode-provider-registry'; schema: 1; version: number; issued: number; expires: number; providers: CatalogEntry[] }
const identifier = (value: unknown) => string(value, 200)
function list<T>(value: unknown, max: number, parse: (entry: unknown) => T): T[] {
  if (!Array.isArray(value) || value.length > max) throw new Fault('REGISTRY', 'Invalid registry list')
  return value.map(parse)
}
function integer(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) throw new Fault('REGISTRY', 'Invalid registry number')
  return value
}
const nullable = (value: unknown) => value === null ? null : string(value, 500)
function evidenceUrl(value: unknown) {
  const id = string(value, 500)
  let url: URL
  try { url = new URL(id) } catch { throw new Fault('REGISTRY', 'Invalid evidence URL') }
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !/^(?:github\.com|raw\.githubusercontent\.com|[a-z0-9.-]+)$/.test(url.hostname) ||
      !/[a-z]/.test(url.hostname) || !url.hostname.includes('.') ||
      url.hostname.endsWith('.localhost') || url.hostname.endsWith('.local') ||
      /(?:^|\.)internal$/.test(url.hostname)) throw new Fault('REGISTRY', 'Unacceptable evidence URL')
  // Evidence URLs are display-only. The discovery fetcher never uses them.
  return id
}

function parseSnapshot(value: unknown, now: number): Snapshot {
  const snapshot = fields(value, ['kind', 'schema', 'version', 'issued', 'expires', 'providers'])
  const issued = integer(snapshot.issued), expires = integer(snapshot.expires)
  if (snapshot.kind !== 'nexcode-provider-registry' || snapshot.schema !== 1 || issued > now ||
      expires <= now || expires - issued > 30 * 86400000) throw new Fault('REGISTRY', 'Invalid or expired registry')
  const entries = list<CatalogEntry>(snapshot.providers, 40, item => {
    const entry = fields(item, ['id', 'status', 'verifiedAt', 'evidence', 'privacy', 'regions', 'retention',
      'billing', 'freeTier', 'accountEligibility', 'resetRules', 'creditExpiry', 'requestLimits', 'tokenLimits', 'models'])
    const id = identifier(entry.id)
    if (!profileId(id) || (entry.status !== 'verified-metadata' && entry.status !== 'disabled' && entry.status !== 'revoked')) {
      throw new Fault('REGISTRY', 'Unknown contract or trust state')
    }
    const evidence = list(entry.evidence, 20, evidenceUrl)
    const verifiedAt = integer(entry.verifiedAt)
    if (verifiedAt > issued || issued - verifiedAt > 30 * 86400000 || !evidence.length) {
      throw new Fault('REGISTRY', 'Missing or stale verification evidence')
    }
    const models = list<ModelMetadata>(entry.models, 200, model => {
      const row = fields(model, ['id', 'contextTokens', 'tools', 'streaming'])
      if (typeof row.tools !== 'boolean' || typeof row.streaming !== 'boolean') throw new Fault('REGISTRY', 'Invalid model capabilities')
      return { id: identifier(row.id), contextTokens: row.contextTokens === null ? null : integer(row.contextTokens),
        tools: row.tools, streaming: row.streaming }
    })
    if (new Set(models.map(model => model.id)).size !== models.length) throw new Fault('REGISTRY', 'Duplicate model')
    return { id, status: entry.status, verifiedAt, evidence, models, privacy: nullable(entry.privacy),
      regions: list(entry.regions, 200, identifier), retention: nullable(entry.retention), billing: nullable(entry.billing),
      freeTier: nullable(entry.freeTier), accountEligibility: nullable(entry.accountEligibility), resetRules: nullable(entry.resetRules),
      creditExpiry: nullable(entry.creditExpiry), requestLimits: nullable(entry.requestLimits), tokenLimits: nullable(entry.tokenLimits) }
  })
  if (!entries.length || new Set(entries.map(entry => entry.id)).size !== entries.length) {
    throw new Fault('REGISTRY', 'Missing or duplicate provider')
  }
  return { kind: 'nexcode-provider-registry', schema: 1, version: integer(snapshot.version), issued, expires, providers: entries }
}

export function installRegistry(store: Store, envelope: unknown, now = Date.now()) {
  const signed = fields(envelope, ['issuer', 'payload', 'signature'])
  const issuer = string(signed.issuer, 64)
  const key = store.issuer(issuer)
  const payload = string(signed.payload, 262144)
  const signature = Buffer.from(string(signed.signature, 128), 'base64')
  if (!key || signature.length !== 64 || !verify(null, Buffer.from(payload), key, signature)) {
    throw new Fault('REGISTRY', 'Registry issuer or signature is invalid')
  }
  const parsed = parseSnapshot(JSON.parse(payload), now)
  store.installRegistry(parsed.version, issuer, now, JSON.stringify(parsed),
    parsed.providers.filter(entry => entry.status === 'revoked').map(entry => entry.id))
  return { version: parsed.version, issuer, expires: parsed.expires, entries: parsed.providers.length }
}

export function registryAllows(store: Store, provider: string, model: string, now = Date.now()) {
  const current = store.currentRegistry()
  if (store.registryRevoked(provider)) return false
  if (!current) return provider === 'cloudflare' || provider === 'groq' // Existing signed permit still required.
  if (!store.issuer(String(current.issuer))) return false
  const snapshot = JSON.parse(String(current.body)) as Snapshot
  const entry = snapshot.providers.find(row => row.id === provider)
  return snapshot.expires > now && entry?.status === 'verified-metadata' &&
    entry.verifiedAt + 30 * 86400000 > now && entry.models.some(candidate => candidate.id === model && candidate.tools && candidate.streaming)
}

export function catalog(store: Store, now = Date.now()) {
  const current = store.currentRegistry()
  const snapshot = current ? JSON.parse(String(current.body)) as Snapshot : undefined
  const active = Boolean(current && store.issuer(String(current.issuer)) && snapshot && snapshot.expires > now)
  return { version: snapshot?.version ?? null, expires: snapshot?.expires ?? null, signatureCurrent: active,
    providers: Object.keys(profiles).filter(profileId).map(id => {
      const entry = snapshot?.providers.find(row => row.id === id)
      const status = store.registryRevoked(id) ? 'revoked' : !entry ? 'unverified' : !active ||
        entry.verifiedAt + 30 * 86400000 <= now ? 'expired' : entry.status
      return { ...entry, id, ...profiles[id], state: status, models: entry?.models ?? [], accountQualified: false }
    }) }
}
