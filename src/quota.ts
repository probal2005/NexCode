import { Fault, fields, string } from './core.js'

export type QuotaRule = { id: string; scope: 'account' | 'model' | 'shared'; unit: string;
  period: 'minute' | 'day' | 'month'; limit: number; perRequest?: number }
export type QuotaCharge = { bucket: string; unit: string; reset: number; limit: number; amount: number }

export function quotaRules(value: unknown): QuotaRule[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > 16) throw new Fault('QUALIFICATION', 'Invalid quota rules')
  const ids = new Set<string>()
  return value.map(rule => {
    const row = fields(rule, ['id', 'scope', 'unit', 'period', 'limit', 'perRequest'])
    const id = string(row.id, 60), unit = string(row.unit, 30)
    if (!/^[a-z0-9_-]+$/.test(id) || !/^[a-z0-9_-]+$/.test(unit) || ids.has(id) ||
        (row.scope !== 'account' && row.scope !== 'model' && row.scope !== 'shared') ||
        (row.period !== 'minute' && row.period !== 'day' && row.period !== 'month') ||
        typeof row.limit !== 'number' || !Number.isSafeInteger(row.limit) || row.limit < 1 || row.limit > 10000000000 ||
        ((unit === 'requests' || unit === 'tokens') ? row.perRequest !== undefined :
          typeof row.perRequest !== 'number' || !Number.isSafeInteger(row.perRequest) || row.perRequest < 1 || row.perRequest > row.limit)) {
      throw new Fault('QUALIFICATION', 'Invalid quota rule')
    }
    ids.add(id)
    return { id, unit, scope: row.scope, period: row.period, limit: row.limit, perRequest: row.perRequest as number | undefined }
  })
}

export function chargesFor(rules: readonly QuotaRule[], provider: string, account: string, model: string, now: number, estimatedTokens: number) {
  return rules.map<QuotaCharge>(rule => {
    const date = new Date(now)
    const window = rule.period === 'day' ? 86400000 : 60000
    const reset = rule.period === 'month' ? Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) :
      (Math.floor(now / window) + 1) * window
    const identity = rule.scope === 'shared' ? [provider, 'shared', rule.id] :
      [provider, account, rule.scope, rule.scope === 'model' ? model : null, rule.id]
    return { bucket: JSON.stringify(identity), unit: rule.unit, reset, limit: rule.limit,
      amount: rule.unit === 'requests' ? 1 : rule.unit === 'tokens' ? estimatedTokens : rule.perRequest! }
  })
}
