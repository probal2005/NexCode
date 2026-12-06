import { EditOverlay } from './changes.js'
import type { Change, Preview } from './changes.js'
import { Fault } from './core.js'

// Fixed synthetic project and verifier. No host workspace, shell, or provider network.
export class CodingRehearsal {
  readonly overlay = new EditOverlay(new Map([
    ['src/count.txt', 'count=0\n'], ['tests/expected.txt', 'count=2\n']
  ]))
  readonly events = ['inspect', 'plan']
  private pending: Preview
  private attempts = 0
  private readonly checkpoints: string[] = []
  private state: 'approval' | 'complete' | 'rolled-back' = 'approval'
  private finalDiff?: string[]

  constructor() { this.pending = this.propose(1) }

  status() {
    return { state: this.state, attempts: this.attempts, events: [...this.events],
      preview: this.state === 'approval' ? structuredClone(this.pending) : undefined,
      diff: this.finalDiff }
  }

  approve(digest: string, signal: AbortSignal) {
    signal.throwIfAborted()
    if (this.state !== 'approval') throw new Fault('STATE', 'Rehearsal has completed')
    this.overlay.approve(this.pending.id, digest)
    this.overlay.apply(this.pending.id)
    this.checkpoints.push(this.pending.id)
    this.events.push('apply', 'test')
    this.attempts++
    if (this.overlay.read('src/count.txt') !== this.overlay.read('tests/expected.txt')) {
      if (this.attempts >= 2) throw new Fault('STATE', 'Repair budget exhausted')
      this.events.push('analyze_failure', 'repair')
      this.pending = this.propose(2)
    } else {
      const baseline = new EditOverlay(new Map([['src/count.txt', 'count=0\n'], ['tests/expected.txt', 'count=2\n']]))
      this.finalDiff = baseline.preview(this.changes(2)).changes.map(change => change.diff)
      this.events.push('review', 'report')
      this.state = 'complete'
    }
    return this.status()
  }

  rollback(signal: AbortSignal) {
    signal.throwIfAborted()
    if (!this.checkpoints.length) throw new Fault('STATE', 'No applied rehearsal checkpoint')
    while (this.checkpoints.length) {
      this.overlay.rollback(this.checkpoints.at(-1)!)
      this.checkpoints.pop()
    }
    this.finalDiff = undefined
    this.state = 'rolled-back'
    this.events.push('rollback')
    return this.status()
  }

  private changes(count: number): Change[] {
    const source: Change = { kind: 'replace', path: 'src/count.txt', text: `count=${count}\n` }
    return count === 1 ? [source] : [
      { kind: 'create', path: 'tests/regression.txt', text: 'Verify the count is 2 after the repair.\n' }, source
    ]
  }

  private propose(count: number) {
    const preview = this.overlay.preview(this.changes(count))
    this.events.push('request_approval')
    return preview
  }
}
