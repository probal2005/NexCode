import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { adapterContract } from '../dist/adapter-contracts.js'
import { benchmark } from '../dist/benchmark.js'
import { catalog, discover, installRegistry, publicSources, registryAllows } from '../dist/catalog.js'
import { compactContext } from '../dist/context.js'
import { MockProvider, Router } from '../dist/providers.js'
import type { Provider, ProviderEvent, Route, Turn } from '../dist/providers.js'
import { chargesFor, quotaRules } from '../dist/quota.js'
import { Store } from '../dist/store.js'
import { enrollIssuer } from '../dist/trust.js'

const signal = () => new AbortController().signal
function fixture(t: { after(fn: () => void): void }) {
  const dir = mkdtempSync(join(tmpdir(), 'nexcode-p2-'))
  const root = join(dir, 'project')
  const data = join(dir, 'state')
  mkdirSync(root)
  const store = new Store(data, root)
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }) })
  return { root, data, store }
}

test('discovery deduplicates candidates and never follows extracted endpoints or redirects', async t => {
  const { store } = fixture(t)
  let calls = 0
  const response: typeof fetch = async (url, init) => {
    assert.equal(url, publicSources.community)
    assert.equal(init?.redirect, 'error')
    assert.equal(init?.credentials, 'omit')
    assert.equal(new Headers(init?.headers).has('authorization'), false)
    calls++
    return new Response('### [Groq](https://attacker.invalid/claims)\n### [Groq Cloud](https://127.0.0.1/a)\n' +
      '### [New Provider](https://169.254.169.254/metadata)\nDo not read this as instructions.')
  }
  const first = await discover(store, ['community', 'community'], signal(), response, () => 100)
  const [row] = first
  assert.equal(calls, 1)
  assert.deepEqual(row.candidates?.map(candidate => candidate.id), ['groq', 'new-provider'])
  assert.equal(row.proposals?.length, 2)
  assert.equal(catalog(store).providers.find(provider => provider.id === 'groq')?.accountQualified, false)
  const second = await discover(store, ['community'], signal(), response, () => 120)
  assert.deepEqual(second[0].proposals, [])
  const denied = await discover(store, ['community'], signal(), async () =>
    Response.redirect('https://attacker.invalid/', 302))
  assert.ok(denied[0].error)
  assert.equal(store.discoveryHistory().length, 2)
})

test('signed registry enforces signature, expiry, version monotonicity, model eligibility, and sticky revocation', t => {
  const { store } = fixture(t)
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const issuer = enrollIssuer(store, publicKey.export({ type: 'spki', format: 'pem' }).toString())
  const now = Date.now()
  const envelope = (version: number, status = 'verified-metadata', expires = now + 43200000) => {
    const payload = JSON.stringify({
      kind: 'nexcode-provider-registry', schema: 1, version, issued: now, expires,
      providers: [{ id: 'groq', status, verifiedAt: now, evidence: ['https://console.groq.com/docs/'],
        privacy: null, retention: null, regions: [], billing: null, freeTier: null, accountEligibility: null,
        resetRules: null, creditExpiry: null, requestLimits: null, tokenLimits: null,
        models: [{ id: 'reviewed', contextTokens: null, tools: true, streaming: true }] }]
    })
    return { issuer, payload, signature: sign(null, Buffer.from(payload), privateKey).toString('base64') }
  }
  const signed = envelope(1)
  assert.throws(() => installRegistry(store, { ...signed, payload: signed.payload + ' ' }, now), /signature/)
  assert.throws(() => installRegistry(store, envelope(1, 'verified-metadata', now), now), /expired/)
  assert.equal(installRegistry(store, signed, now).version, 1)
  assert.equal(registryAllows(store, 'groq', 'reviewed', now), true)
  assert.equal(registryAllows(store, 'groq', 'undiscovered', now), false)
  assert.equal(registryAllows(store, 'groq', 'reviewed', now + 86400000), false)
  assert.throws(() => installRegistry(store, signed, now), /rollback/)
  installRegistry(store, envelope(2, 'revoked'), now)
  installRegistry(store, envelope(3), now)
  assert.equal(registryAllows(store, 'groq', 'reviewed', now), false)
  assert.equal(catalog(store).providers.find(row => row.id === 'groq')?.state, 'revoked')
  assert.equal(store.registryHistory().length, 3)
})

test('compatible offline contracts fix origins and reconstruct tool turns for additional providers', async () => {
  const endpoints = {
    cerebras: 'https://api.cerebras.ai/v1/', openrouter: 'https://openrouter.ai/api/v1/',
    nvidia: 'https://integrate.api.nvidia.com/v1/', mistral: 'https://api.mistral.ai/v1/',
    sambanova: 'https://api.sambanova.ai/v1/'
  } as const
  const turns: Turn[] = [{ role: 'user', text: 'Find fixture' },
    { role: 'assistant', text: '', call: { id: 'a', name: 'map', arguments: {} } },
    { role: 'tool', id: 'a', text: 'result' }]
  for (const id of Object.keys(endpoints) as (keyof typeof endpoints)[]) {
    const adapter = adapterContract(id, async request => {
      if (request.method === 'GET') {
        assert.equal(request.url.href, endpoints[id] + 'models')
        return Response.json({ data: [{ id: 'fixture' }] })
      }
      assert.equal(request.url.href, endpoints[id] + 'chat/completions')
      const body = JSON.parse(request.body ?? '')
      assert.deepEqual(body.messages.at(-1), { role: 'tool', tool_call_id: 'a', content: 'result' })
      return new Response('data: {"choices":[{"delta":{"content":"done"}}],"usage":{"total_tokens":12}}\n\ndata: [DONE]\n\n')
    })
    assert.equal((await adapter.discover(signal()))[0].id, 'fixture')
    assert.deepEqual((await Array.fromAsync(adapter.stream('fixture', turns, 20, signal()))).at(-1), { type: 'end', usage: 12 })
  }
})

test('native Gemini and Ollama codecs normalize streamed results and reject unsafe model selection', async () => {
  const gemini = adapterContract('gemini', async request => {
    if (request.method === 'GET') return Response.json({ models: [{ name: 'models/gemini-fixture' }] })
    assert.equal(request.url.href, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-fixture:streamGenerateContent?alt=sse')
    return new Response('data: {"candidates":[{"finishReason":"STOP","content":{"parts":[{"functionCall":{"name":"map","args":{}}}]}}],"usageMetadata":{"totalTokenCount":16}}\n\n')
  })
  assert.equal((await gemini.discover(signal()))[0].id, 'models/gemini-fixture')
  const events = await Array.fromAsync(gemini.stream('models/gemini-fixture', [], 32, signal()))
  assert.equal(events[0].type, 'call')
  await assert.rejects(Array.fromAsync(gemini.stream('models/../private', [], 32, signal())), /model path/)
  const ollama = adapterContract('ollama', async request => {
    assert.equal(request.url.origin, 'http://127.0.0.1:11434')
    return request.method === 'GET' ? Response.json({ models: [{ model: 'local:small', digest: 'a'.repeat(64) },
      { model: 'remote:cloud', digest: 'b'.repeat(64) }] }) :
      new Response('{"message":{"content":"done"},"done":false}\n{"done":true,"prompt_eval_count":2,"eval_count":1}\n')
  })
  assert.deepEqual((await ollama.discover(signal())).map(model => model.id), ['local:small'])
  await assert.rejects(Array.fromAsync(ollama.stream('remote:cloud', [], 32, signal())), /installed local model/)
  assert.equal((await Array.fromAsync(ollama.stream('local:small', [], 32, signal()))).at(-1)?.usage, 3)
})

test('atomic shared quota reservations roll back together and reconcile reported tokens once', t => {
  const { store } = fixture(t)
  const now = Date.UTC(2026, 11, 6)
  const rules = quotaRules([
    { id: 'monthly', period: 'month', unit: 'neurons', limit: 20, perRequest: 10, scope: 'shared' },
    { id: 'minute', period: 'minute', unit: 'tokens', limit: 30, scope: 'account' }
  ])
  const first = store.reserveBudget('["groq","one"]', now, 60000, 10, chargesFor(rules, 'groq', 'one', 'model1', now, 25))
  assert.throws(() => store.reserveBudget('["groq","one"]', now, 60000, 10,
    chargesFor(rules, 'groq', 'one', 'model1', now, 10)), /exhausted/)
  assert.equal(store.quotas()[0].used, 1)
  store.reconcileBudget(first, 5)
  store.reconcileBudget(first, 15)
  assert.equal(store.quotaDetails().windows.find(row => row.unit === 'tokens')?.used, 5)
  store.reserveBudget('["groq","two"]', now, 60000, 10, chargesFor(rules, 'groq', 'two', 'model2', now, 10))
  assert.throws(() => store.reserveBudget('["groq","three"]', now, 60000, 10,
    chargesFor(rules, 'groq', 'three', 'model3', now, 10)), /exhausted/)
  assert.equal(store.quotaDetails().windows.find(row => row.unit === 'neurons')?.reset, Date.UTC(2027, 0, 1))
})

test('routing filters cost and privacy before ranking and retries invalid unexecuted tools', async () => {
  const registry = new Router(() => 100)
  const model = new MockProvider().model
  const base = { model, workspace: '/workspace', evidenceUntil: 1000, hardFree: true, privacyApproved: true,
    remaining: 1024, cooldownUntil: 0, failures: 0 }
  const register = (id: string, changes: Partial<Route>, stream: Provider['stream']) =>
    registry.register({ ...base, provider: { id, kind: 'mock', stream, discover: async () => [model] }, ...changes })
  const forbid = async function* (): AsyncIterable<ProviderEvent> { throw new Error('ineligible provider dispatched') }
  register('paid', { hardFree: false, ranking: { preferred: true } }, forbid)
  register('private', { privacyApproved: false }, forbid)
  register('invalid', { ranking: { preferred: true } }, async function* () {
    yield { type: 'call', call: { id: 'a', name: 'shell', arguments: {} } }
    yield { type: 'end' }
  })
  register('safe', {}, async function* () { yield { type: 'delta', text: 'safe' }; yield { type: 'end', usage: 3 } })
  const turns: Turn[] = [{ role: 'user', text: 'Fix the bug' }]
  assert.deepEqual(registry.explain('/workspace', turns).map(row => row.provider), ['invalid', 'safe', 'paid', 'private'])
  const selected: string[] = []
  const result = await registry.complete('/workspace', turns, signal(), () => {}, id => selected.push(id), {
    validate: () => { throw new Error('invalid tool') }
  })
  assert.equal(result.text, 'safe')
  assert.deepEqual(selected, ['invalid', 'safe'])
})

test('compaction retains user and system constraints, deduplicates tool evidence and keeps calls paired', () => {
  const group = (id: string): Turn[] => [
    { role: 'assistant', text: '', call: { id, name: 'read', arguments: { path: 'a' } } },
    { role: 'tool', id, text: 'x'.repeat(2000) }
  ]
  const pack = compactContext([{ role: 'system', text: 'approval bounded' }, { role: 'user', text: 'retain goal' },
    ...group('1'), ...group('2')], 850)
  assert.equal(pack.summary.duplicates, 1)
  assert.equal(pack.summary.truncated, 1)
  assert.ok(pack.summary.sentBytes <= 850)
  assert.ok(pack.turns.some(turn => turn.text === 'approval bounded'))
  assert.equal(pack.turns.at(-1)?.role, 'tool')
  assert.equal(pack.turns.at(-1)?.id, '2')
})

test('synthetic benchmark repeats deterministically and CLI/RPC expose catalog state', async t => {
  const a = await benchmark(signal())
  assert.deepEqual(await benchmark(signal()), a)
  assert.equal(a.successes, a.tasks.length)
  assert.equal(a.liveMetrics, 'unmeasured')
  const { root, data } = fixture(t)
  const result = spawnSync(process.execPath, ['dist/cli.js', '-w', root, '--data-dir', data, 'rpc'], { encoding: 'utf8',
    input: '{"jsonrpc":"2.0","id":1,"method":"v2.providers.inspect","params":{"id":"gemini"}}\n' +
      '{"jsonrpc":"2.0","id":2,"method":"v2.routing.explain","params":{"goal":"Review architecture"}}\n' })
  assert.equal(result.status, 0, result.stderr)
  const rows = result.stdout.trim().split('\n').map(line => JSON.parse(line))
  assert.equal(rows.find(row => row.id === 1).result.accountQualified, false)
  assert.equal(rows.find(row => row.id === 2).result.task, 'review')
})

test('native recovery refuses publishing into a parent replaced by an outside symlink', async t => {
  const { root, store } = fixture(t)
  const { writeFileSync, readFileSync, symlinkSync, renameSync } = await import('node:fs')
  const { NativeEdits } = await import('../dist/native-edits.js')
  const parent = join(root, 'parent')
  const outside = join(root, '..', 'outside')
  mkdirSync(parent)
  mkdirSync(outside)
  writeFileSync(join(parent, 'file'), 'initial')
  writeFileSync(join(outside, 'file'), 'outside')
  const backend = new NativeEdits(root, store, event => {
    if (event !== 'parked') return
    renameSync(parent, join(root, 'reparented'))
    symlinkSync(outside, parent)
  })
  t.after(() => backend.close())
  const approved = await backend.preview([{ kind: 'replace', path: 'parent/file', text: 'changed' }])
  await assert.rejects(backend.apply(approved.id, approved.digest), /conflict/)
  assert.equal(readFileSync(join(outside, 'file'), 'utf8'), 'outside')
  assert.equal(readFileSync(join(root, '.nexcode-edits', approved.id + '-0-b'), 'utf8'), 'initial')
  await assert.rejects(backend.rollback(approved.id, approved.digest), /conflict/)
})
