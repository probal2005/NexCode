import { randomUUID } from 'node:crypto'
import type { TaskMode } from './intelligence.js'
import { taskSteps } from './intelligence.js'
import { compactContext } from './context.js'
import { Fault, publicFault, transition } from './core.js'
import type { Emit, Event, State } from './core.js'
import type { ReadBroker } from './broker.js'
import { MockProvider, Router, validateCall } from './providers.js'
import type { Call, Turn } from './providers.js'
import type { Session, Store } from './store.js'

export function mockRouter(workspace: string, mode?: TaskMode) {
  const router = new Router()
  const provider = new MockProvider('mock', mode)
  router.register({ provider, workspace, model: provider.model, hardFree: true,
    privacyApproved: true, remaining: 16000, evidenceUntil: Infinity, cooldownUntil: 0, failures: 0 })
  return router
}

export function context(turns: Turn[], budget = 12000) {
  return compactContext(turns, budget).turns
}

export class Agent {
  constructor(private readonly store: Store, private readonly broker: ReadBroker, private readonly router: Router) {}

  async run(session: Session, emit: Emit, signal: AbortSignal) {
    if (session.state === 'completed' || session.state === 'failed') return session
    const publish = (type: Event['type'], data: unknown) => {
      emit({ version: 1, session: session.id, sequence: ++session.sequence, type, data })
    }
    const state = (to: State, journal?: Parameters<Store['save']>[1]) => {
      session.state = transition(session.state, to)
      session.sequence++
      this.store.save(session, journal)
      emit({ version: 1, session: session.id, sequence: session.sequence, type: 'state', data: { state: to } })
    }
    try {
      if (session.state === 'queued' || session.state === 'paused') {
        state(session.answer ? 'verification' : 'planning')
      }
      if (session.pending) {
        if (session.state === 'planning') state('tool')
        await this.finishRead(session, session.pending, signal, state)
      }
      while (session.state === 'planning' && session.steps < 8) {
        signal.throwIfAborted()
        const packed = compactContext(session.turns, 12000)
        session.contextSummary = packed.summary
        const response = await this.router.complete(session.workspace, packed.turns, signal,
          (provider, text) => publish('delta', { provider, text }), provider => {
            if ((session.requestAttempts ?? 0) >= 24) throw new Fault('LIMIT', 'Task request budget exhausted')
            session.requestAttempts = (session.requestAttempts ?? 0) + 1
            this.store.save(session)
            publish('route', { provider })
          }, {
            validate: call => this.broker.validate(call),
            fit: limit => compactContext(session.turns, Math.min(limit, 12000)).turns,
            audit: entry => this.store.recordRoute(session.workspace, session.id, entry)
          })
        session.steps++
        if (!response.call) {
          if (!response.text.trim()) throw new Fault('PROVIDER', 'Provider returned an empty plan')
          session.answer = response.text
          session.turns.push({ role: 'assistant', text: response.text })
          state('verification')
          break
        }
        const call = validateCall(response.call)
        call.id = `${session.steps}-${call.id}`
        this.broker.validate(call)
        session.turns.push({ role: 'assistant', text: response.text, call })
        session.pending = call
        state('tool', { id: call.id, state: 'intent' })
        publish('tool', { name: call.name, operation: randomUUID() })
        await this.finishRead(session, call, signal, state)
      }
      signal.throwIfAborted()
      if (session.state === 'verification') {
        if (!session.answer?.trim() || session.pending) throw new Fault('STATE', 'Plan has incomplete evidence')
        state('completed')
        publish('result', { answer: session.answer, verification: 'plan structure only', ...(session.mode ? { mode: session.mode, plan: taskSteps(session.mode) } : {}) })
      } else if (session.state === 'planning') {
        throw new Fault('LIMIT', 'Task turn budget exhausted')
      }
    } catch (error) {
      if (error instanceof Fault && error.code === 'CONFLICT') throw error
      const info = publicFault(error)
      const pause = signal.aborted || info.code === 'PROVIDER_PAUSE'
      if ((session.state as State) !== 'completed' && session.state !== 'paused') state(pause ? 'paused' : 'failed')
      publish('result', { error: info })
    }
    this.store.save(session)
    return session
  }

  private async finishRead(session: Session, call: Call, signal: AbortSignal,
    state: (to: State, journal?: Parameters<Store['save']>[1]) => void) {
    signal.throwIfAborted()
    const entry = this.store.journal(session, call.id)
    if (entry?.state !== 'intent') throw new Fault('STATE', 'Expected an unresolved read intent')
    let result: string
    try {
      const value = await this.broker.run(call, session.goal, signal)
      const serialized = JSON.stringify(value)
      result = Buffer.byteLength(serialized) > 8000 ? JSON.stringify({ unavailable: true, reason: 'Tool result exceeds context budget' }) : serialized
    } catch (error) {
      if (signal.aborted || !(error instanceof Fault)) throw error
      result = JSON.stringify({ unavailable: true, error: publicFault(error) })
    }
    signal.throwIfAborted()
    session.turns.push({ role: 'tool', id: call.id, text: result })
    session.pending = undefined
    state('planning', { id: call.id, state: 'done', result })
  }
}
