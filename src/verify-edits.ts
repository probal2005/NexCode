import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Agent, mockRouter } from './agent.js'
import { ReadBroker } from './broker.js'
import { Fault } from './core.js'
import { NativeEdits } from './native-edits.js'
import { Store } from './store.js'
import { Workspace } from './workspace.js'

export async function verifyEdits(signal: AbortSignal) {
  const fixture = await mkdtemp(join(tmpdir(), 'nexcode-native-verification-'))
  const root = join(fixture, 'project')
  const directory = join(fixture, 'state')
  const content = (count: number) => `count=${count}\n`
  try {
    await mkdir(root)
    await writeFile(join(root, 'count.txt'), content(0))
    await writeFile(join(root, 'expected.txt'), content(2))
    let store = new Store(directory, root)
    const workspace = new Workspace(root)
    let backend = new NativeEdits(root, store)
    try {
      const session = store.create(root, 'Inspect count and the synthetic expectation')
      await new Agent(store, new ReadBroker(workspace), mockRouter(root)).run(session, () => {}, signal)
      if (session.state !== 'completed') throw new Fault('VERIFY', 'Mock planning failed')
      const first = await backend.preview([{ kind: 'replace', path: 'count.txt', text: content(1) }])
      await backend.apply(first.id, first.digest, signal)
      if (await workspace.read('count.txt', signal) === await workspace.read('expected.txt', signal)) {
        throw new Fault('VERIFY', 'Expected first verification to fail')
      }
      const repair = await backend.preview([{ kind: 'patch', path: 'count.txt',
        patch: '--- a/count.txt\n+++ b/count.txt\n@@ -1 +1 @@\n-count=1\n+count=2\n' }])
      backend.close()
      store.close()
      store = new Store(directory, root)
      backend = new NativeEdits(root, store)
      await backend.apply(repair.id, repair.digest, signal)
      if (await workspace.read('count.txt', signal) !== await workspace.read('expected.txt', signal)) {
        throw new Fault('VERIFY', 'Repaired fixture failed verification')
      }
      await backend.rollback(repair.id, repair.digest, signal)
      await backend.rollback(first.id, first.digest, signal)
      if (await readFile(join(root, 'count.txt'), 'utf8') !== content(0)) {
        throw new Fault('VERIFY', 'Rollback did not restore the fixture')
      }
      return { status: 'PASS', mockPlan: true, nativeWrite: true, failedInitialCheck: true,
        reopenedJournal: true, repair: true, rollback: true, diff: repair.changes[0].diff }
    } finally {
      backend.close()
      workspace.close()
      store.close()
    }
  } finally { await rm(fixture, { recursive: true, force: true }) }
}
