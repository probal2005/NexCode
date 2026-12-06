import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { existsSync, chmodSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync, statSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { generateKeyPairSync, sign } from 'node:crypto'
import { NativeEdits } from '../dist/native-edits.js'
import { Store } from '../dist/store.js'
import { enrollIssuer } from '../dist/trust.js'
import { Keyring } from '../dist/keyring.js'
import { SessionCredentials, QualifiedRoute } from '../dist/qualification.js'
import { SandboxBroker } from '../dist/sandbox.js'
import { Workspace } from '../dist/workspace.js'

const signal = () => new AbortController().signal
function fixture(t: { after(fn: () => void): void }) {
  const base = mkdtempSync(join(tmpdir(), 'nexcode-phase1c-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const root = join(base, 'project')
  mkdirSync(root)
  const data = join(base, 'state')
  const store = new Store(data, root)
  t.after(() => store.close())
  const backend = new NativeEdits(root, store)
  t.after(() => backend.close())
  return { base, root, data, store, backend }
}

test('native edit batch creates nested files, applies patches, parks deletions and rolls back original inodes', async t => {
  const { root, backend } = fixture(t)
  const file = join(root, 'file')
  const removed = join(root, 'remove')
  writeFileSync(file, 'before\n', { mode: 0o750 })
  chmodSync(file, 0o750)
  writeFileSync(removed, 'keep recovery bytes')
  const inode = statSync(file).ino
  const preview = await backend.preview([
    { kind: 'patch', path: 'file', patch: '--- a/file\n+++ b/file\n@@ -1 +1 @@\n-before\n+after\n' },
    { kind: 'mkdir', path: 'new' }, { kind: 'create', path: 'new/file', text: 'created' },
    { kind: 'delete', path: 'remove' }
  ])
  assert.equal(existsSync(join(root, '.nexcode-edits')), false)
  await assert.rejects(backend.apply(preview.id, 'wrong'), /approval/)
  await backend.apply(preview.id, preview.digest)
  assert.equal(readFileSync(file, 'utf8'), 'after\n')
  assert.equal(statSync(file).mode & 0o777, 0o750)
  assert.equal(readFileSync(join(root, 'new/file'), 'utf8'), 'created')
  assert.equal(existsSync(removed), false)
  const workspace = new Workspace(root)
  t.after(() => workspace.close())
  await assert.rejects(workspace.read(`.nexcode-edits/${preview.id}-0-b`), /excluded/)
  await backend.rollback(preview.id, preview.digest)
  assert.equal(statSync(file).ino, inode)
  assert.equal(readFileSync(file, 'utf8'), 'before\n')
  assert.equal(readFileSync(removed, 'utf8'), 'keep recovery bytes')
  assert.equal(existsSync(join(root, 'new')), false)
})

test('native edit paths reject traversal, outside symlinks and stale user edits', async t => {
  const { base, root, backend } = fixture(t)
  const outside = join(base, 'outside')
  mkdirSync(outside)
  writeFileSync(join(outside, 'file'), 'outside sentinel')
  symlinkSync(outside, join(root, 'link'))
  await assert.rejects(backend.preview([{ kind: 'replace', path: 'link/file', text: 'bad' }]), /conflict/)
  await assert.rejects(backend.preview([{ kind: 'replace', path: '../outside/file', text: 'bad' }]), /excluded/)
  const file = join(root, 'file')
  writeFileSync(file, 'before')
  const staged = await backend.preview([{ kind: 'replace', path: 'file', text: 'after' }])
  writeFileSync(file, 'user change')
  await assert.rejects(backend.apply(staged.id, staged.digest), /conflict/)
  assert.equal(readFileSync(file, 'utf8'), 'user change')
  const current = await backend.preview([{ kind: 'replace', path: 'file', text: 'approved' }])
  await backend.apply(current.id, current.digest)
  writeFileSync(file, 'later user change')
  await assert.rejects(backend.rollback(current.id, current.digest), /conflict/)
  assert.equal(readFileSync(file, 'utf8'), 'later user change')
  assert.equal(readFileSync(join(outside, 'file'), 'utf8'), 'outside sentinel')
})

for (const interruptedAt of ['parked', 'published']) {
  test(`SQLite recovery resumes a hard crash after the file was ${interruptedAt}`, async t => {
    const { root, data, backend } = fixture(t)
    const file = join(root, 'source')
    writeFileSync(file, 'original')
    const { id, digest } = await backend.preview([
      { kind: 'replace', path: 'source', text: 'changed' }, { kind: 'create', path: 'second', text: 'new' }
    ])
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { Store } from './dist/store.js'
      import { NativeEdits } from './dist/native-edits.js'
      const [root, data, id, digest, interruptedAt] = process.argv.slice(1)
      const db = new Store(data, root)
      const backend = new NativeEdits(root, db, event => {
        if (event === interruptedAt) process.kill(process.pid, 'SIGKILL')
      })
      await backend.apply(id, digest)
    `, root, data, id, digest, interruptedAt], { encoding: 'utf8', timeout: 10000 })
    assert.equal(child.signal, 'SIGKILL', child.stderr)
    assert.deepEqual(backend.list().map(row => row.state), ['applying'])
    const reopened = new Store(data, root)
    const recovered = new NativeEdits(root, reopened)
    try {
      await recovered.apply(id, digest)
      assert.equal(readFileSync(file, 'utf8'), 'changed')
      assert.equal(readFileSync(join(root, 'second'), 'utf8'), 'new')
      await recovered.rollback(id, digest)
      assert.equal(readFileSync(file, 'utf8'), 'original')
      assert.equal(existsSync(join(root, 'second')), false)
    } finally {
      recovered.close()
      reopened.close()
    }
  })
}

test('a racing create in the park-to-publish gap is preserved and aborts recovery', async t => {
  const { root, store } = fixture(t)
  const path = join(root, 'file')
  writeFileSync(path, 'original')
  const backend = new NativeEdits(root, store, event => {
    if (event === 'parked') writeFileSync(path, 'racing writer', { flag: 'wx' })
  })
  t.after(() => backend.close())
  const preview = await backend.preview([{ kind: 'replace', path: 'file', text: 'approved' }])
  await assert.rejects(backend.apply(preview.id, preview.digest), /conflict/)
  assert.equal(readFileSync(path, 'utf8'), 'racing writer')
  assert.equal(readFileSync(join(root, '.nexcode-edits', `${preview.id}-0-b`), 'utf8'), 'original')
  await assert.rejects(backend.rollback(preview.id, preview.digest), /conflict/)
  assert.equal(readFileSync(path, 'utf8'), 'racing writer')
})

test('activation is invalidated by issuer revocation from another database connection', async t => {
  const { root, data, store } = fixture(t)
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
  const id = enrollIssuer(store, pem)
  const credentials = new SessionCredentials()
  credentials.set('groq', 'synthetic-credential-only')
  const now = Date.now()
  const payload = JSON.stringify({
    version: 1, provider: 'groq', account: 'fixture', model: 'fixture', workspace: root,
    expires: now + 60000, credentialSha256: credentials.fingerprint('groq'), scope: 'synthetic',
    contextBytes: 12000, requestLimit: 4, windowMs: 60000, hardFree: true, privacyApproved: true, evidence: 'fixture-only'
  })
  const envelope = { payload, signature: sign(null, Buffer.from(payload), privateKey).toString('base64') }
  const route = QualifiedRoute.verify(envelope, pem, { provider: 'groq', workspace: root, credentials },
    now, () => Boolean(store.issuer(id)))
  const other = new Store(data, root)
  t.after(() => other.close())
  assert.equal(other.revokeIssuer(id), true)
  let requests = 0
  await assert.rejects(route.adapter(store, 'synthetic', async () => {
    requests++
    return Response.json({ data: [] })
  }).discover(signal()), /revoked/)
  assert.equal(requests, 0)
  assert.throws(() => enrollIssuer(other, pem), /revoked/)
})

test('keyring uses stdin and scoped attributes without serializing key material', async () => {
  const calls: string[][] = []
  const secret = 'synthetic-test-only-secret'
  const keyring = new Keyring('/private/workspace', async (args, input) => {
    calls.push(args)
    if (args[0] === 'store') assert.equal(input, secret)
    else assert.equal(input, undefined)
    return args[0] === 'lookup' ? secret + '\n' : ''
  })
  await keyring.save('groq', secret, signal())
  assert.equal(await keyring.load('groq', signal()) === secret, true)
  await keyring.remove('groq', signal())
  assert.doesNotMatch(JSON.stringify(calls), /synthetic-test-only-secret|private\/workspace/)
  assert.deepEqual(calls[0].slice(-6), calls[1].slice(-6))
})

test('sandbox dispatch passes an open directory descriptor and rejects a changed approval identity', async t => {
  const { root, base } = fixture(t)
  let dispatches = 0
  const broker = new SandboxBroker(() => true, async (command, args, _signal, _timeout, fd) => {
    if (command.endsWith('/bwrap')) return { code: 0, output: 'nexcode-sandbox-probe-ok' }
    dispatches++
    assert.ok(fd !== undefined)
    assert.ok(args.includes('--ro-bind-fd'))
    assert.ok(!args.includes(root))
    return { code: 0, output: 'fixture only' }
  })
  const request = { workspace: root, argv: ['/usr/bin/true'], timeout: 500, network: false }
  await broker.run(request, broker.approve(request), signal())
  const approval = broker.approve(request)
  renameSync(root, join(base, 'prior'))
  mkdirSync(root)
  await assert.rejects(broker.run(request, approval, signal()), /identity changed/)
  assert.equal(dispatches, 1)
})
