import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { EditOverlay } from '../dist/changes.js'
import { QualifiedRoute, SessionCredentials } from '../dist/qualification.js'
import { CodingRehearsal } from '../dist/rehearsal.js'
import { launch, SandboxBroker } from '../dist/sandbox.js'
import { Store } from '../dist/store.js'
import { Router } from '../dist/providers.js'
import type { Route, Turn } from '../dist/providers.js'

const neverAbort = () => new AbortController().signal
const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
const secret = 'synthetic-fixture-token-abc'
const now = 60000

function fixture(t: { after(fn: () => void): void }) {
  const base = mkdtempSync(join(tmpdir(), 'nexcode-phase1b-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const root = join(base, 'fixture')
  mkdirSync(root)
  const db = new Store(join(base, 'state'), root)
  t.after(() => db.close())
  return { root, db, directory: join(base, 'state') }
}

function proof(workspace: string, credentials: SessionCredentials, options: Record<string, unknown> = {}) {
  const provider = options.provider === 'cloudflare' ? 'cloudflare' : 'groq'
  const payload = JSON.stringify({
    version: 1, provider, account: provider === 'cloudflare' ? '0'.repeat(32) : 'account',
    workspace, credentialSha256: credentials.fingerprint(provider), model: 'fixture-model',
    contextBytes: 12000, requestLimit: 2, windowMs: 3000, expires: now + 10000, scope: 'workspace',
    evidence: 'fixture-only', hardFree: true, privacyApproved: true, ...options
  })
  return { payload, signature: sign(null, Buffer.from(payload), privateKey).toString('base64') }
}

test('qualification refuses altered, expired, paid, wrong-workspace or wrong-credential grants', () => {
  const credentials = new SessionCredentials()
  credentials.set('groq', secret)
  const expected = { provider: 'groq' as const, workspace: '/fixture', credentials }
  for (const options of [
    { expires: now }, { hardFree: false }, { privacyApproved: false },
    { workspace: '/elsewhere' }, { credentialSha256: 'a'.repeat(64) }
  ]) assert.throws(() => QualifiedRoute.verify(proof('/fixture', credentials, options), pem, expected, now), /ineligible/)
  const original = proof('/fixture', credentials)
  assert.throws(() => QualifiedRoute.verify({ ...original, payload: original.payload + ' ' }, pem, expected, now), /signature/)
  const grant = QualifiedRoute.verify(original, pem, expected, now)
  credentials.remove('groq')
  assert.equal(grant.eligible('workspace', now), false)
  assert.doesNotMatch(JSON.stringify(credentials), /synthetic-fixture/)
})

test('cloudflare compatibility adapter uses official model-search path and normalizes authentication failure', async t => {
  const { root, db } = fixture(t)
  const credentials = new SessionCredentials()
  credentials.set('cloudflare', secret)
  const grant = QualifiedRoute.verify(proof(root, credentials, { provider: 'cloudflare', scope: 'synthetic', requestLimit: 3 }), pem,
    { provider: 'cloudflare', workspace: root, credentials }, now)
  let attempts = 0
  const adapter = grant.adapter(db, 'synthetic', async (input, init) => {
    const url = new URL(String(input))
    assert.match(url.pathname, /\/ai\/models\/search$/)
    assert.equal(new Headers(init?.headers).get('authorization') === 'Bearer ' + secret, true)
    assert.equal(init?.redirect, 'error')
    attempts++
    return attempts === 1 ? Response.json({ result: [{ id: 'catalog-uuid', name: 'fixture-model' }] }) :
      new Response('private provider response', { status: attempts === 2 ? 401 : 403 })
  }, () => now)
  assert.deepEqual(await adapter.discover(neverAbort()), [{ id: 'fixture-model', tools: false, contextBytes: 0 }])
  await assert.rejects(adapter.discover(neverAbort()), /refused authentication.*401/)
  await assert.rejects(adapter.discover(neverAbort()), /refused scope.*403/)
  await assert.rejects(adapter.discover(neverAbort()), /quota/)
  assert.equal(attempts, 3)
})

test('quota reservations and cooldown survive reopening and allow resumption after reset', t => {
  const { root, directory, db } = fixture(t)
  const other = new Store(directory, root)
  t.after(() => other.close())
  db.reserveQuota('shared', 100, 200, 1)
  assert.throws(() => other.reserveQuota('shared', 200, 100, 5), /quota/)
  db.throttleQuota('shared', 400)
  assert.throws(() => other.reserveQuota('shared', 301, 100, 5), /cooldown/)
  other.reserveQuota('shared', 400, 100, 5)
  assert.equal(db.quotas()[0].used, 1)
})

test('qualified fallback preserves tool context and redacts credential echoed across stream frames', async t => {
  const { root, db } = fixture(t)
  const credentials = new SessionCredentials()
  credentials.set('groq', secret)
  credentials.set('cloudflare', 'synthetic-cloudflare-secret')
  const groq = QualifiedRoute.verify(proof(root, credentials), pem, { provider: 'groq', workspace: root, credentials }, now)
  const cflare = QualifiedRoute.verify(proof(root, credentials, { provider: 'cloudflare' }), pem,
    { provider: 'cloudflare', workspace: root, credentials }, now)
  const first = groq.adapter(db, 'workspace', async () => new Response('', {
    status: 429, headers: { 'retry-after': '3' }
  }), () => now)
  const second = cflare.adapter(db, 'workspace', async (_url, init) => {
    const parsed = JSON.parse(String(init?.body))
    assert.equal(parsed.messages.at(-1).content, 'fixture tool result')
    const parts = [secret.slice(0, 11), secret.slice(11), ' done']
    return new Response(parts.map(content => 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n')
      .join('') + 'data: {"usage":{"total_tokens":30}}\n\ndata: [DONE]\n\n')
  }, () => now)
  const router = new Router(() => now, route => route.provider === first || route.provider === second)
  const base = { model: groq.model, workspace: root, evidenceUntil: groq.expires, hardFree: true,
    privacyApproved: true, remaining: 0, cooldownUntil: 0, failures: 0 } satisfies Omit<Route, 'provider'>
  router.register({ ...base, provider: first })
  router.register({ ...base, provider: second })
  const turns: Turn[] = [{ role: 'user', text: 'fixture' },
    { role: 'assistant', text: '', call: { id: 'a', name: 'map', arguments: {} } },
    { role: 'tool', id: 'a', text: 'fixture tool result' }]
  const seen: string[] = []
  assert.equal((await router.complete(root, turns, neverAbort(), (_, text) => seen.push(text))).text, '[redacted] done')
  assert.equal(seen.join(''), '[redacted] done')
  assert.ok(db.quotas().some(row => row.reportedLifetimeTokens === 30))
  assert.ok(db.quotas().some(row => row.cooldown === now + 3000))
})

test('overlay previews and rolls back approved multi-file patch, creation and deletion', () => {
  const overlay = new EditOverlay(new Map([['sample.txt', 'before\n'], ['remove.txt', 'remove\n']]))
  const preview = overlay.preview([
    { kind: 'patch', path: 'sample.txt', patch: '--- a/sample.txt\n+++ b/sample.txt\n@@ -1 +1 @@\n-before\n+after\n' },
    { kind: 'mkdir', path: 'new' },
    { kind: 'create', path: 'new/created.txt', text: 'created\n' },
    { kind: 'delete', path: 'remove.txt' }
  ])
  assert.match(preview.changes[0].diff, /-before\n\+after/)
  assert.throws(() => overlay.apply(preview.id), /state/)
  assert.throws(() => overlay.approve(preview.id, 'wrong'), /approval/)
  overlay.approve(preview.id, preview.digest)
  overlay.apply(preview.id)
  assert.equal(overlay.read('sample.txt'), 'after\n')
  assert.equal(overlay.read('remove.txt'), undefined)
  assert.equal(overlay.read('new/created.txt'), 'created\n')
  overlay.rollback(preview.id)
  assert.equal(overlay.read('sample.txt'), 'before\n')
  assert.equal(overlay.read('remove.txt'), 'remove\n')
  assert.equal(overlay.read('new/created.txt'), undefined)
})

test('stale previews and rollback refuse to overwrite a later change atomically', () => {
  const overlay = new EditOverlay(new Map([['a', 'a'], ['b', 'b']]))
  const first = overlay.preview([{ kind: 'replace', path: 'a', text: 'one' }])
  const stale = overlay.preview([{ kind: 'replace', path: 'b', text: 'bad' }, { kind: 'replace', path: 'a', text: 'bad' }])
  overlay.approve(first.id, first.digest)
  overlay.apply(first.id)
  overlay.approve(stale.id, stale.digest)
  assert.throws(() => overlay.apply(stale.id), /precondition/)
  assert.equal(overlay.read('b'), 'b')
  const newer = overlay.preview([{ kind: 'replace', path: 'a', text: 'newer' }])
  overlay.approve(newer.id, newer.digest)
  overlay.apply(newer.id)
  assert.throws(() => overlay.rollback(first.id), /precondition/)
  assert.equal(overlay.read('a'), 'newer')
  assert.throws(() => overlay.preview([{ kind: 'create', path: '../escaped', text: 'bad' }]), /excluded/)
})

test('sandbox refusal and failed self-check never dispatch an approved command', async () => {
  const request = { workspace: '/fixture', argv: ['/usr/bin/true'], timeout: 500, network: false }
  let calls = 0
  const blocked = new SandboxBroker(() => true, async () => {
    calls++
    return { code: 1, output: 'namespace failed' }
  })
  await assert.rejects(blocked.run(request, 'untrusted', neverAbort()), /one-time/)
  await assert.rejects(blocked.run(request, blocked.approve(request), neverAbort()), /self-check/)
  assert.equal(calls, 1)
  const defaults = new SandboxBroker()
  await assert.rejects(defaults.run(request, defaults.approve(request), neverAbort()), /acceptance/)
})

test('launcher cancels a local synthetic child without exposing inherited environment', async () => {
  const controller = new AbortController()
  const pending = launch('/usr/bin/sleep', ['10'], controller.signal, 5000)
  controller.abort()
  assert.equal((await pending).stopped, 'cancelled')
  const marker = 'NEXCODE_SYNTHETIC_PRIVATE'
  process.env[marker] = 'fixture'
  try {
    assert.doesNotMatch((await launch('/usr/bin/env', [], neverAbort(), 2000)).output, new RegExp(marker))
  } finally { delete process.env[marker] }
})

test('synthetic rehearsal pauses for approvals, repairs one failure and reports final diff', () => {
  const rehearsal = new CodingRehearsal()
  const first = rehearsal.status().preview
  assert.ok(first)
  const canceled = new AbortController()
  canceled.abort()
  assert.throws(() => rehearsal.approve(first.digest, canceled.signal), { name: 'AbortError' })
  assert.equal(rehearsal.status().attempts, 0)
  const repair = rehearsal.approve(first.digest, neverAbort())
  assert.ok(repair.preview)
  assert.ok(repair.events.includes('analyze_failure'))
  const outcome = rehearsal.approve(repair.preview.digest, neverAbort())
  assert.equal(outcome.state, 'complete')
  assert.match(outcome.diff?.at(-1) ?? '', /\+count=2/)
})

test('doctor and provider status expose gate states without network access', () => {
  const run = (command: string) => spawnSync(process.execPath, ['dist/cli.js', command], { encoding: 'utf8' })
  const doctor = run('doctor')
  assert.equal(doctor.status, 0, doctor.stderr)
  assert.equal(JSON.parse(doctor.stdout).checks.find((row: { check: string }) =>
    row.check === 'Live provider qualification').status, 'NOT TESTED')
  const status = run('provider-status')
  assert.equal(status.status, 0, status.stderr)
  assert.deepEqual(JSON.parse(status.stdout).map((row: { activated: boolean }) => row.activated), [false, false])
})

test('synthetic permit refuses workspace text and allows only the fixed multi-turn probe', async t => {
  const { root, db } = fixture(t)
  const credentials = new SessionCredentials()
  credentials.set('groq', secret)
  const grant = QualifiedRoute.verify(proof(root, credentials, { scope: 'synthetic' }), pem,
    { provider: 'groq', workspace: root, credentials }, now)
  const { probeInference } = await import('../dist/qualification.js')
  let calls = 0
  const adapter = grant.adapter(db, 'synthetic', async (_input, init) => {
    const parsed = JSON.parse(String(init?.body))
    assert.equal(parsed.messages.length, calls ? 3 : 1)
    const delta = calls++ ? { content: 'ready' } :
      { tool_calls: [{ index: 0, id: 'probe-id', function: { name: 'map', arguments: '{}' } }] }
    return new Response('data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\ndata: [DONE]\n\n')
  }, () => now)
  await assert.rejects(Array.fromAsync(adapter.stream(grant.model.id, [{ role: 'user', text: 'workspace data' }],
    128, neverAbort())), /outside model or scope/)
  assert.equal(calls, 0)
  assert.deepEqual(await probeInference(adapter, grant.model.id, neverAbort()),
    { streaming: true, toolCall: true, multiTurn: true, requests: 2 })
})

test('concurrent directory swaps cannot redirect workspace reads to external files', async t => {
  const { Worker } = await import('node:worker_threads')
  const { writeFileSync } = await import('node:fs')
  const { Workspace } = await import('../dist/workspace.js')
  const { root, directory } = fixture(t)
  const inside = join(root, 'directory')
  mkdirSync(inside)
  writeFileSync(join(inside, 'name'), 'inside')
  writeFileSync(join(directory, 'name'), 'outside')
  const ws = new Workspace(root)
  t.after(() => ws.close())
  assert.equal(await ws.read('directory/name'), 'inside')
  const worker = new Worker(`
    const { workerData, parentPort } = require('node:worker_threads')
    const { renameSync, symlinkSync, unlinkSync } = require('node:fs')
    const { inside, outside } = workerData
    const staging = inside + '-staging'
    parentPort.postMessage('started')
    for (let i = 0; i < 500; i++) {
      renameSync(inside, staging)
      symlinkSync(outside, inside)
      unlinkSync(inside)
      renameSync(staging, inside)
    }
  `, { eval: true, workerData: { inside, outside: directory } })
  t.after(() => worker.terminate())
  const stopped = new Promise<void>((resolve, reject) => {
    worker.once('error', reject)
    worker.once('exit', code => code === 0 ? resolve() : reject(new Error('Swap worker failed')))
  })
  await new Promise<void>((resolve, reject) => {
    worker.once('message', () => resolve())
    worker.once('error', reject)
  })
  for (let i = 0; i < 30; i++) {
    try { assert.equal(await ws.read('directory/name'), 'inside') }
    catch (error) { assert.match(String(error), /File unavailable under workspace read policy/) }
  }
  await stopped
  assert.equal(await ws.read('directory/name'), 'inside')
})

test('guided signing reuses an encrypted issuer, rejects tampering and expiry, and preserves existing files', async t => {
  const { root, directory } = fixture(t)
  const { createIssuerFiles, draftSynthetic, signSynthetic } = await import('../dist/onboarding.js')
  const key = join(directory, 'issuer.pem')
  const pub = join(directory, 'issuer.pub')
  const phrase = 'offline-fixture-passphrase'
  const pk = createIssuerFiles(key, pub, phrase)
  assert.throws(() => createIssuerFiles(key, pub, phrase), { code: 'EEXIST' })
  const credentials = new SessionCredentials()
  credentials.set('groq', secret)
  const account = 'test-account'
  assert.throws(() => draftSynthetic('groq', root, credentials, account, 'fixture-model', secret, now), /evidence/)
  const payload = draftSynthetic('groq', root, credentials, account, 'fixture-model', 'offline', now)
  assert.ok(!payload.includes(secret))
  assert.throws(() => signSynthetic(payload, key, root, 'wrong-passphrase'))
  const envelope = signSynthetic(payload, key, root, phrase)
  const expected = { provider: 'groq' as const, workspace: root, credentials }
  const grant = QualifiedRoute.verify(envelope, pk, expected, now)
  assert.equal(grant.eligible('workspace', now), false)
  assert.throws(() => QualifiedRoute.verify(envelope, pk, expected, grant.expires), /ineligible/)
  assert.throws(() => QualifiedRoute.verify(envelope, pk, expected, now, () => false), /signature/)
})

test('guided Cloudflare qualification stops for a missing model and accounts for each permitted request', async t => {
  const { root, db } = fixture(t)
  const { qualifySynthetic } = await import('../dist/onboarding.js')
  const credentials = new SessionCredentials()
  credentials.set('cloudflare', secret)
  const verify = (account: string) => {
    const clock = Date.now()
    const envelope = proof(root, credentials, { account, provider: 'cloudflare', scope: 'synthetic', expires: clock + 60000,
      requestLimit: 3, windowMs: 60000 })
    return QualifiedRoute.verify(envelope, pem, { provider: 'cloudflare', workspace: root, credentials }, clock)
  }
  const missing = verify('0'.repeat(32))
  await assert.rejects(qualifySynthetic(missing, db, neverAbort(), async (input, init) => {
    assert.equal(init?.method, 'GET')
    assert.equal(new URL(String(input)).searchParams.get('search'), 'fixture-model')
    return Response.json({ success: true, result: [{ name: 'other-model' }] })
  }), /exact permitted model/)
  assert.equal(db.accountQuota(missing.bucket)?.used, 1)
  const route = verify('1'.repeat(32))
  let sent = 0
  const transport: typeof fetch = async (input, init) => {
    sent++
    assert.equal(new URL(String(input)).origin, 'https://api.cloudflare.com')
    assert.equal(init?.redirect, 'error')
    if (sent === 1) return Response.json({ result: [{ id: 'catalog-uuid', name: 'fixture-model' }] })
    const body = JSON.parse(String(init?.body))
    assert.equal(body.messages.length, sent === 2 ? 1 : 3)
    assert.ok(!String(init?.body).includes(root))
    const delta = sent === 2 ? { tool_calls: [{ index: 0, id: 'fixture', function: { name: 'map', arguments: '{}' } }] } :
      { content: 'ready' }
    return new Response('data: ' + JSON.stringify({ choices: [{ delta }], usage: { total_tokens: 23 } }) + '\n\ndata: [DONE]\n\n')
  }
  const result = await qualifySynthetic(route, db, neverAbort(), transport)
  assert.equal(result.activated, false)
  assert.equal(result.quota?.used, 3)
  assert.equal(result.quota?.reportedLifetimeTokens, 46)
  await assert.rejects(qualifySynthetic(route, db, neverAbort(), transport), { code: 'QUOTA' })
  assert.equal(sent, 3)
  const cancelled = AbortSignal.abort()
  await assert.rejects(qualifySynthetic(route, db, cancelled, transport), { name: 'AbortError' })
  assert.equal(sent, 3)
})
