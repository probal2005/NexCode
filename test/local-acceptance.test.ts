import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { QualifiedRoute, SessionCredentials } from '../dist/qualification.js'

test('offline signer produces an engine-verifiable synthetic permit without overwriting', t => {
  const root = mkdtempSync(join(tmpdir(), 'nexcode-sign-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const workspace = join(root, 'workspace')
  mkdirSync(workspace)
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const key = join(root, 'issuer.pem')
  const payload = join(root, 'payload.json')
  const permit = join(root, 'permit.json')
  writeFileSync(key, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 })
  const credentials = new SessionCredentials()
  credentials.set('groq', 'synthetic-fixture-credential')
  const data = { version: 1, provider: 'groq', account: 'fixture', model: 'fixture', workspace,
    expires: Date.now() + 60000, credentialSha256: credentials.fingerprint('groq'),
    scope: 'synthetic', contextBytes: 1000, requestLimit: 4, windowMs: 60000,
    hardFree: true, privacyApproved: true, evidence: 'fixture-only' }
  const sign = () => spawnSync(process.execPath, ['scripts/sign-permit.mjs', payload, key, permit], { encoding: 'utf8' })
  writeFileSync(payload, JSON.stringify({ ...data, hardFree: false }), { mode: 0o600 })
  assert.equal(sign().status, 1)
  writeFileSync(payload, JSON.stringify(data))
  const signed = sign()
  assert.equal(signed.status, 0, signed.stderr)
  const original = readFileSync(permit, 'utf8')
  assert.equal(statSync(permit).mode & 0o777, 0o600)
  const route = QualifiedRoute.verify(JSON.parse(original),
    publicKey.export({ type: 'spki', format: 'pem' }).toString(), { provider: 'groq', workspace, credentials })
  assert.equal(route.eligible('synthetic'), true)
  assert.equal(route.eligible('workspace'), false)
  assert.equal(sign().status, 1)
  assert.equal(readFileSync(permit, 'utf8'), original)
})
