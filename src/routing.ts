import { Fault } from './core.js'

export const taskKinds = ['repository', 'generation', 'bugfix', 'architecture', 'review', 'tests',
  'documentation', 'summary', 'error-analysis'] as const
export type TaskKind = typeof taskKinds[number]
export type RouteWeights = { preference: number; latency: number; reliability: number; taskSuccess: number; quota: number }
export const defaultWeights: RouteWeights = { preference: 4, latency: 1, reliability: 2, taskSuccess: 2, quota: 1 }
export type Measurements = { completions?: number; attempts?: number; latencyMs?: number;
  tasks?: Partial<Record<TaskKind, { passed: number; total: number }>> }
export type CandidateSignals = { preferred?: boolean; measurements?: Measurements; headroom?: number }

export function classifyTask(goal: string): TaskKind {
  if (/\b(review|audit)\b/i.test(goal)) return 'review'
  if (/\b(fix|bug|repair)\b/i.test(goal)) return 'bugfix'
  if (/\b(error|diagnos|traceback)/i.test(goal)) return 'error-analysis'
  if (/\b(test|tests|coverage)\b/i.test(goal)) return 'tests'
  if (/\b(document|readme|docs)\b/i.test(goal)) return 'documentation'
  if (/\b(architect|architecture|plan|design)\b/i.test(goal)) return 'architecture'
  if (/\b(summary|summari[sz]e|compact)\b/i.test(goal)) return 'summary'
  if (/\b(implement|generate|create|add)\b/i.test(goal)) return 'generation'
  return 'repository'
}

function ratio(numerator?: number, denominator?: number) {
  return typeof numerator === 'number' && typeof denominator === 'number' && Number.isFinite(numerator) &&
    Number.isFinite(denominator) && numerator >= 0 && denominator > 0 && numerator <= denominator ? numerator / denominator : undefined
}

export function scoreRoute(signals: CandidateSignals, task: TaskKind, weights: RouteWeights = defaultWeights) {
  if (Object.keys(defaultWeights).some(key => !Number.isFinite(weights[key as keyof RouteWeights]) ||
      weights[key as keyof RouteWeights] < 0 || weights[key as keyof RouteWeights] > 100)) {
    throw new Fault('INVALID_INPUT', 'Invalid routing weights')
  }
  const observed = signals.measurements
  const result = observed?.tasks?.[task]
  const latency = observed?.latencyMs
  const components = {
    preference: signals.preferred ? 1 : 0,
    latency: typeof latency === 'number' && Number.isFinite(latency) && latency >= 0 ? 1000 / (1000 + latency) : undefined,
    reliability: ratio(observed?.completions, observed?.attempts),
    taskSuccess: ratio(result?.passed, result?.total),
    quota: ratio(signals.headroom, 1)
  }
  // Observations only. An unmeasured candidate has no invented quality score.
  const score = (Object.keys(components) as (keyof RouteWeights)[]).reduce((sum, key) =>
    sum + (components[key] ?? 0) * weights[key], 0)
  return { score, components, task }
}
