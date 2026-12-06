export class Fault extends Error {
  constructor(readonly code: string, message: string) { super(message) }
}

export function fields(value: unknown, allowed: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !allowed.includes(key))) {
    throw new Fault('INVALID_INPUT', 'Unexpected argument shape')
  }
  return value as Record<string, unknown>
}

export function string(value: unknown, max = 4096): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || value.includes('\0')) {
    throw new Fault('INVALID_INPUT', 'Invalid text argument')
  }
  return value
}

export const states = {
  queued: ['planning', 'paused', 'failed'],
  planning: ['tool', 'verification', 'paused', 'failed'],
  tool: ['planning', 'paused', 'failed'],
  verification: ['completed', 'paused', 'failed'],
  paused: ['planning', 'verification', 'failed'],
  failed: [],
  completed: []
} as const

export type State = keyof typeof states
export function transition(from: State, to: State): State {
  if (!(states[from] as readonly State[]).includes(to)) {
    throw new Fault('STATE', 'Invalid task state transition')
  }
  return to
}

export type Event = {
  version: 1
  session: string
  sequence: number
  type: 'state' | 'delta' | 'tool' | 'route' | 'result'
  data: unknown
}
export type Emit = (event: Event) => void

export function publicFault(error: unknown) {
  if (error instanceof Fault) return { code: error.code, message: error.message }
  if (error instanceof Error && error.name === 'AbortError') {
    return { code: 'CANCELLED', message: 'Operation cancelled' }
  }
  return { code: 'INTERNAL', message: 'Operation failed' }
}

// Logs accept only fixed metadata. Task text, paths, tool values and exceptions stay out.
export function log(write: (line: string) => void, event: 'request_failed' | 'startup_failed') {
  write(JSON.stringify({ version: 1, event }))
}
