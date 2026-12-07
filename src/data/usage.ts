// Aggregations for the Usage view over the rows the collector sends (/api/usage).
import { cacheSavings, costOf } from './pricing'
import type { ProviderId, UsageData, UsageRow } from './types'

export const HOUR = 3_600_000
export const DAY = 24 * HOUR

export type Metric = 'tokens' | 'cost' | 'time'
export type Range = '24h' | '7d' | '30d' | '90d'
export const RANGE_MS: Record<Range, number> = { '24h': DAY, '7d': 7 * DAY, '30d': 30 * DAY, '90d': 90 * DAY }
/** chart bucket size per range */
export const BUCKET_MS: Record<Range, number> = { '24h': HOUR, '7d': 4 * HOUR, '30d': DAY, '90d': DAY }

export async function loadUsage(): Promise<UsageData> {
  const res = await fetch('/api/usage')
  if (!res.ok) throw new Error(`usage: ${res.status}`)
  return res.json()
}

/** totals of a set of rows */
export interface Totals {
  input: number
  write: number
  read: number
  output: number
  tokens: number
  cost: number
  /** tokens whose model has no known price */
  unpriced: number
  savings: number
  ms: number
  messages: number
}

export const empty = (): Totals => ({ input: 0, write: 0, read: 0, output: 0, tokens: 0, cost: 0, unpriced: 0, savings: 0, ms: 0, messages: 0 })

export function addRow(t: Totals, r: UsageRow) {
  const [, , , model, input, w5, w1, read, output, n, ms] = r
  const tokens = input + w5 + w1 + read + output
  t.input += input
  t.write += w5 + w1
  t.read += read
  t.output += output
  t.tokens += tokens
  const c = costOf(model, [input, w5, w1, read, output])
  if (c == null) t.unpriced += tokens
  else t.cost += c
  t.savings += cacheSavings(model, read)
  t.ms += ms
  t.messages += n
  return t
}

export const metricOf = (t: Totals, m: Metric) => (m === 'tokens' ? t.tokens : m === 'cost' ? t.cost : t.ms / HOUR)

export function rowValue(r: UsageRow, m: Metric) {
  if (m === 'time') return r[10] / HOUR
  if (m === 'tokens') return r[4] + r[5] + r[6] + r[7] + r[8]
  return costOf(r[3], [r[4], r[5], r[6], r[7], r[8]]) ?? 0
}

export function inRange(data: UsageData, tab: ProviderId | 'all', from: number, to: number) {
  return data.rows.filter((r) => r[0] >= from && r[0] < to && (tab === 'all' || r[2] === tab))
}

// ---- formatting ----

export function fmtTokens(n: number) {
  if (n >= 1e9) return `${(n / 1e9).toFixed(n >= 1e10 ? 1 : 2)}B`
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 1 : 2)}M`
  if (n >= 1e3) return `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}K`
  return String(Math.round(n))
}

export function fmtCost(n: number) {
  if (n >= 1000) return `$${Math.round(n).toLocaleString('en-US')}`
  if (n >= 10) return `$${n.toFixed(0)}`
  return `$${n.toFixed(2)}`
}

export function fmtHours(h: number) {
  const m = Math.round(h * 60)
  if (m < 60) return `${m}m`
  if (m < 600) return `${Math.floor(m / 60)}h ${m % 60}m`
  return `${Math.round(h)}h`
}

export const fmtMetric = (v: number, m: Metric) => (m === 'tokens' ? fmtTokens(v) : m === 'cost' ? fmtCost(v) : fmtHours(v))
