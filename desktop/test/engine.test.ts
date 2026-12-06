import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const project = fileURLToPath(new URL('../../', import.meta.url))

test('engine cancellation pauses and a new stdio process resumes the persisted session', t => {
  const fixture = mkdtempSync(join(tmpdir(), 'nexcode-desktop-rpc-'))
  t.after(() => rmSync(fixture, { recursive: true, force: true }))
  const workspace = join(fixture, 'workspace')
  mkdirSync(workspace)
  writeFileSync(join(workspace, 'README.md'), 'Recovery fixture')
  function engine(requests: unknown[]) {
    const run = spawnSync(process.execPath, [join(project, 'dist', 'cli.js'), '--workspace', workspace,
      '--data-dir', join(fixture, 'state'), 'rpc'], { encoding: 'utf8', timeout: 10000,
      input: requests.map(request => JSON.stringify(request)).join('\n') + '\n' })
    assert.equal(run.status, 0, run.stderr)
    return run.stdout.trim().split('\n').map(line => JSON.parse(line))
  }
  const output = engine([
    { jsonrpc: '2.0', id: 'plan', method: 'v1.plan', params: { goal: 'Inspect README' } },
    { jsonrpc: '2.0', id: 'cancel', method: 'v1.cancel', params: { id: 'plan' } }
  ])
  assert.equal(output.find(frame => frame.id === 'cancel').result.cancelled, true)
  const paused = output.find(frame => frame.id === 'plan').result
  assert.equal(paused.state, 'paused')
  const recovered = engine([{ jsonrpc: '2.0', id: 'resume', method: 'v1.resume', params: { id: paused.id } }])
  assert.equal(recovered.find(frame => frame.id === 'resume').result.state, 'completed')
})
