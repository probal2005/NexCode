import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Agent, mockRouter } from './agent.js'
import { ReadBroker } from './broker.js'
import { compactContext } from './context.js'
import { Store } from './store.js'
import { Workspace } from './workspace.js'
import { verifyEdits } from './verify-edits.js'

export async function benchmark(signal: AbortSignal) {
  const fixture = await mkdtemp(join(tmpdir(), 'nexcode-benchmark-'))
  const root = join(fixture, 'repo')
  const rows: { task: string; passed: boolean; calls: number; repairs?: number; approvalCheckpoints?: number }[] = []
  try {
    await mkdir(root)
    await writeFile(join(root, 'README.md'), 'Synthetic counter project\n')
    await writeFile(join(root, 'counter.ts'), 'export function counter() { return 2 }\n')
    const workspace = new Workspace(root)
    const store = new Store(join(fixture, 'state'), root)
    const broker = new ReadBroker(workspace)
    try {
      for (const [task, goal] of [
        ['repository-understanding', 'Inspect counter and README'],
        ['test-planning', 'Generate a test plan for counter'],
        ['documentation-planning', 'Plan README changes for counter'],
        ['review', 'Review counter and documentation']
      ]) {
        signal.throwIfAborted()
        const session = store.create(root, goal)
        let invalid = 0
        const result = await new Agent(store, broker, mockRouter(root)).run(session, event => {
          if (event.type === 'result' && 'error' in (event.data as object)) invalid++
        }, signal)
        rows.push({ task, passed: result.state === 'completed' && Boolean(result.answer?.includes('README.md')) &&
          result.turns.filter(turn => turn.role === 'tool').length === 2 && invalid === 0, calls: result.requestAttempts ?? 0 })
      }
      const workspaceMap = await workspace.map('Find counter', signal)
      rows.push({ task: 'symbol-retrieval', passed: workspaceMap.symbols.some(item => item.symbol === 'counter'), calls: 0 })
      const pair = (id: string) => [
        { role: 'assistant' as const, text: '', call: { id, name: 'read', arguments: { path: 'counter.ts' } } },
        { role: 'tool' as const, id, text: 'counter result'.repeat(50) }
      ]
      const packed = compactContext([{ role: 'user', text: 'Keep counter evidence' }, ...pair('1'), ...pair('2'), ...pair('3')], 950)
      rows.push({ task: 'duplicate-context-retention', passed: packed.summary.duplicates === 2 &&
        packed.turns.some(turn => turn.role === 'tool' && turn.id === '3') && packed.summary.sentBytes < packed.summary.originalBytes, calls: 0 })
      const edit = await verifyEdits(signal)
      rows.push({ task: 'synthetic-bug-repair-and-rollback', passed: edit.repair && edit.rollback && edit.reopenedJournal,
        calls: 3, repairs: 1, approvalCheckpoints: 2 })
      const successes = rows.filter(row => row.passed).length
      const requests = rows.reduce((sum, row) => sum + row.calls, 0)
      return { schema: 1, kind: 'deterministic-mock', tasks: rows, successes, requests,
        successRate: successes / rows.length, successesPerMockRequest: rows.filter(row => row.passed && row.calls > 0).length / requests,
        context: packed.summary, liveMetrics: 'unmeasured' }
    } finally {
      workspace.close()
      store.close()
    }
  } finally { await rm(fixture, { recursive: true, force: true }) }
}
