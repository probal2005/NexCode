import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, linkSync, renameSync, rmSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Agent, context, mockRouter } from '../dist/agent.js'
import { ReadBroker } from '../dist/broker.js'
import { log, publicFault, transition } from '../dist/core.js'
import { CompatibleCandidate, MockProvider, RateLimit, Router } from '../dist/providers.js'
import type { Provider, ProviderEvent, Route, Turn } from '../dist/providers.js'
import { Store } from '../dist/store.js'
import { Workspace } from '../dist/workspace.js'

const signal = () => new AbortController().signal
function fixture(t: { after(fn: () => void): void }) {
  const base = mkdtempSync(join(tmpdir(), 'nexcode-test-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const root = join(base, 'repo')
  mkdirSync(root)
  const data = join(base, 'state')
  return { base, root, data }
}

test('state transitions and logging expose no internal exception details', () => {
  assert.equal(transition('planning', 'tool'), 'tool')
  assert.equal(transition('verification', 'completed'), 'completed')
  assert.throws(() => transition('completed', 'tool'), /Invalid task state/)
  const secret = 'sample-private-key-123'
  const lines: string[] = []
  log(line => lines.push(line), 'request_failed')
  lines.push(JSON.stringify(publicFault(new Error(secret))))
  assert.doesNotMatch(lines.join(''), /sample-private-key/)
})

test('native workspace read keeps its root descriptor, excludes secrets and rejects links', async t => {
  const { base, root } = fixture(t)
  writeFileSync(join(root, 'AGENTS.md'), 'fixture instructions')
  writeFileSync(join(root, '.env.local'), 'secret=mock')
  writeFileSync(join(root, 'sample.ts'), 'const uniqueFixture = 1\n')
  writeFileSync(join(root, 'huge.txt'), 'a'.repeat(32769))
  mkdirSync(join(root, 'secrets'))
  writeFileSync(join(root, 'secrets', 'sample'), 'secret')
  const outside = join(base, 'outside')
  mkdirSync(outside)
  writeFileSync(join(outside, 'sample.ts'), 'outside sentinel')
  symlinkSync(outside, join(root, 'nested'))
  symlinkSync(join(outside, 'sample.ts'), join(root, 'link'))
  linkSync(join(outside, 'sample.ts'), join(root, 'hard'))
  const ws = new Workspace(root)
  t.after(() => ws.close())
  assert.deepEqual(await ws.inventory(), ['AGENTS.md', 'huge.txt', 'sample.ts'])
  assert.equal(await ws.read('sample.ts'), 'const uniqueFixture = 1\n')
  for (const ref of ['../outside/sample.ts', '/etc/passwd', 'nested/sample.ts', 'link', 'hard', '.env.local', 'secrets/sample', 'huge.txt']) {
    await assert.rejects(ws.read(ref), /excluded|read policy/)
  }
  assert.deepEqual((await ws.search('uniqueFixture')).matches.map(result => result.path), ['sample.ts'])
  assert.deepEqual((await ws.map('sample')).instructions, ['AGENTS.md'])
  renameSync(root, join(base, 'original'))
  symlinkSync(outside, root)
  assert.equal(await ws.read('sample.ts'), 'const uniqueFixture = 1\n')
})

test('read-only Git inspection reports staged, changed and untracked files', async t => {
  const { root } = fixture(t)
  function git(...args: string[]) {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
  }
  git('init', '-q')
  writeFileSync(join(root, 'code.txt'), 'one\n')
  git('add', '--', 'code.txt')
  writeFileSync(join(root, 'code.txt'), 'two\n')
  writeFileSync(join(root, 'new.txt'), 'untracked')
  const ws = new Workspace(root)
  t.after(() => ws.close())
  const info = await ws.gitInfo()
  assert.ok(info.repository)
  assert.deepEqual(info.staged, [{ status: 'A', path: 'code.txt' }])
  assert.deepEqual(info.worktree, [{ status: 'content_changed', path: 'code.txt' }])
  assert.deepEqual(info.untracked, ['new.txt'])
  assert.match(await ws.stagedDiff('code.txt'), /\+one/)
  assert.match(await ws.worktreeDiff('code.txt'), /-one[\s\S]*\+two/)
  assert.equal(readFileSync(join(root, 'code.txt'), 'utf8'), 'two\n')
})

test('broker rejects shell, patches, and malformed arguments', async t => {
  const { root } = fixture(t)
  const ws = new Workspace(root)
  t.after(() => ws.close())
  const broker = new ReadBroker(ws)
  for (const name of ['shell', 'patch', 'write', 'push']) {
    await assert.rejects(broker.run({ id: '1', name, arguments: {} }, 'goal', signal()), /read-only/)
  }
  assert.throws(() => broker.validate({ id: '1', name: 'read', arguments: { path: 'x', extra: true } }), /argument shape/)
})

test('real CLI runs a mock plan and exposes versioned JSON-RPC responses', t => {
  const { root, data } = fixture(t)
  writeFileSync(join(root, 'README.md'), 'workspace evidence')
  const run = (...args: string[]) => spawnSync(process.execPath,
    ['dist/cli.js', '--workspace', root, '--data-dir', data, ...args], { encoding: 'utf8' })
  const plan = run('--events', 'plan', 'Review workspace')
  assert.equal(plan.status, 0, plan.stderr)
  const rows = plan.stdout.trim().split('\n').map(line => JSON.parse(line))
  const session = rows.at(-1)
  assert.equal(session.state, 'completed')
  assert.match(session.answer, /README.md/)
  assert.deepEqual(rows.filter(row => row.type === 'state').map(row => row.data.state),
    ['planning', 'tool', 'planning', 'tool', 'planning', 'verification', 'completed'])
  assert.ok(rows.slice(0, -1).every(row => row.version === 1))
  assert.equal(JSON.parse(run('session', session.id).stdout).id, session.id)
  assert.equal(statSync(join(data, 'sessions.sqlite')).mode & 0o077, 0)
  const rpc = spawnSync(process.execPath, ['dist/cli.js', '-w', root, 'rpc'], {
    encoding: 'utf8',
    input: '{"jsonrpc":"2.0","id":1,"method":"v1.inventory"}\n{"jsonrpc":"2.0","id":2,"method":"unknown"}\n'
  })
  assert.equal(rpc.status, 0, rpc.stderr)
  const responses = rpc.stdout.trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(responses.find(row => row.id === 1).result, ['README.md'])
  assert.equal(responses.find(row => row.id === 2).error.code, -32601)
  assert.equal(run('read', '../secret').status, 1)
})

test('cancellation and reopening SQLite recover a pending read without duplicate journal completion', async t => {
  const { root, data } = fixture(t)
  writeFileSync(join(root, 'README.md'), 'fixture')
  const ws = new Workspace(root)
  t.after(() => ws.close())
  const broker = new ReadBroker(ws)
  const control = new AbortController()
  let db = new Store(data, root)
  const session = db.create(root, 'Review README')
  await new Agent(db, broker, mockRouter(root)).run(session, event => {
    if (event.type === 'tool') control.abort()
  }, control.signal)
  assert.equal(session.state, 'paused')
  assert.equal(db.journal(session, '1-map')?.state, 'intent')
  const memo = db.remember(root, 'searchable project memory')
  db.close()
  db = new Store(data, root)
  t.after(() => db.close())
  const resumed = db.load(root, session.id)
  assert.equal(db.memory(root, 'searchable').length, 1)
  assert.ok(db.forget(root, memo))
  assert.throws(() => db.load('/elsewhere', session.id), /unavailable/)
  await new Agent(db, broker, mockRouter(root)).run(resumed, () => {}, signal())
  assert.equal(resumed.state, 'completed')
  assert.equal(resumed.turns.filter(turn => turn.role === 'tool' && turn.id === '1-map').length, 1)
  assert.equal(db.journal(resumed, '1-map')?.state, 'done')
  assert.equal(db.memory(root).length, 0)
  assert.throws(() => new Store(join(root, 'inner'), root), /outside the workspace/)
})

test('context clipping keeps the user goal and complete tool associations', () => {
  const turns: Turn[] = [
    { role: 'user', text: 'goal' },
    { role: 'assistant', text: '', call: { name: 'map', id: 'old', arguments: {} } },
    { role: 'tool', id: 'old', text: 'x'.repeat(2000) },
    { role: 'assistant', text: '', call: { name: 'read', id: 'new', arguments: { path: 'a' } } },
    { role: 'tool', id: 'new', text: 'evidence' }
  ]
  const result = context(turns, 600)
  assert.equal(result[1].text, 'goal')
  assert.deepEqual(result.slice(2), turns.slice(3))
})

test('router refuses remote and ineligible routes, then falls back with intact context', async () => {
  const mock = new MockProvider()
  const model = mock.model
  const defaults = { workspace: '/fixture', model, evidenceUntil: 9000, hardFree: true,
    privacyApproved: true, remaining: 2000, cooldownUntil: 0, failures: 0 }
  const router = new Router(() => 100)
  const register = (provider: Provider, changes: Partial<Route> = {}) => router.register({ ...defaults, ...changes, provider })
  let attempts = 0
  const forbidden = new CompatibleCandidate('groq', async () => { attempts++; throw new Error('no network') })
  register(forbidden)
  register(new MockProvider('paid'), { hardFree: false })
  register(new MockProvider('old'), { evidenceUntil: 99 })
  register(new MockProvider('other'), { workspace: '/other' })
  register(new MockProvider('private'), { privacyApproved: false })
  register(new MockProvider('quota'), { remaining: 1 })
  const history: Turn[] = [{ role: 'user', text: 'preserve this' }]
  await assert.rejects(router.complete('/fixture', history, signal(), () => {}), /No eligible/)
  const throttled: Provider = { id: 'throttled', kind: 'mock', discover: s => mock.discover(s),
    async *stream(): AsyncIterable<ProviderEvent> { throw new RateLimit(3000) } }
  const fallback: Provider = { id: 'fallback', kind: 'mock', discover: s => mock.discover(s),
    async *stream(_model, seen): AsyncIterable<ProviderEvent> {
      assert.deepEqual(seen, history)
      yield { type: 'delta', text: 'result' }
      yield { type: 'end', usage: 20 }
    } }
  register(throttled)
  register(fallback)
  const delta: string[] = []
  assert.equal((await router.complete('/fixture', history, signal(), (_, text) => delta.push(text))).text, 'result')
  assert.deepEqual(delta, ['result'])
  assert.equal(attempts, 0)
  const health = router.health('/fixture')
  assert.equal(health.find(row => row.provider === 'throttled')?.cooldownUntil, 3100)
  assert.equal(health.find(row => row.provider === 'fallback')?.remaining, 1980)
})

test('candidate adapters decode offline SSE, keep origins fixed, and respect Retry-After', async () => {
  const call = { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call', function: { name: 'read', arguments: '{"path":"a"}' } }] } }] }
  const candidate = new CompatibleCandidate('cloudflare', async request => {
    assert.equal(request.url.origin, 'https://api.cloudflare.com')
    assert.match(request.url.pathname, /\/ai\/v1\/chat\/completions$/)
    assert.equal(request.method, 'POST')
    assert.equal(JSON.parse(request.body ?? '').model, 'fixture')
    const wire = Buffer.from('data: ' + JSON.stringify(call) + '\r\n\r\ndata: [DONE]\r\n\r\n')
    return new Response(new ReadableStream({ start(controller) {
      controller.enqueue(wire.subarray(0, 11))
      controller.enqueue(wire.subarray(11))
      controller.close()
    } }))
  }, '0'.repeat(32))
  const events = await Array.fromAsync(candidate.stream('fixture', [{ role: 'user', text: 'goal' }], 100, signal()))
  assert.deepEqual(events[0], { type: 'call', call: { id: 'call', name: 'read', arguments: { path: 'a' } } })
  assert.equal(events[1].type, 'end')
  const groq = new CompatibleCandidate('groq', async request => {
    assert.equal(request.url.href, 'https://api.groq.com/openai/v1/models')
    return new Response('', { status: 429, headers: { 'Retry-After': '2' } })
  })
  await assert.rejects(groq.discover(signal()), error => error instanceof RateLimit && error.retryMs === 2000)
})

test('process interruption after intent commit leaves a recoverable checkpoint', async t => {
  const { root, data } = fixture(t)
  writeFileSync(join(root, 'README.md'), 'recovery fixture')
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { Agent, mockRouter } from './dist/agent.js'
    import { ReadBroker } from './dist/broker.js'
    import { Store } from './dist/store.js'
    import { Workspace } from './dist/workspace.js'
    const [root, data] = process.argv.slice(1)
    const ws = new Workspace(root)
    const store = new Store(data, root)
    const session = store.create(root, 'Review README')
    process.stdout.write(session.id + '\\n')
    await new Agent(store, new ReadBroker(ws), mockRouter(root)).run(session, event => {
      if (event.type === 'tool') process.kill(process.pid, 'SIGKILL')
    }, new AbortController().signal)
  `, root, data], { encoding: 'utf8' })
  assert.equal(child.signal, 'SIGKILL', child.stderr)
  assert.match(child.stdout.trim(), /^[0-9a-f-]{36}$/)
  const resume = spawnSync(process.execPath, ['dist/cli.js', '-w', root, '--data-dir', data, 'resume', child.stdout.trim()],
    { encoding: 'utf8' })
  assert.equal(resume.status, 0, resume.stderr)
  const result = JSON.parse(resume.stdout)
  assert.equal(result.state, 'completed')
  assert.equal(result.turns.filter((turn: Turn) => turn.role === 'tool' && turn.id === '1-map').length, 1)
})
