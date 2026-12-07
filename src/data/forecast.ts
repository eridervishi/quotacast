import type { Credential, ProviderId, SeriesPoint } from './types'

const HOUR = 3_600_000
const WEEK = 7 * 24 * HOUR

export type FutureUsage = 'same' | 'half' | 'double' | 'none'
export const futureUsageLabels: Record<FutureUsage, string> = {
  same: 'Same pace',
  half: 'Half the pace',
  double: 'Double the pace',
  none: 'Pause',
}
export const usageFactor: Record<FutureUsage, number> = { same: 1, half: 0.5, double: 2, none: 0 }

/** The weekly window is the one that gates the pool. */
export function weekly(c: Credential) {
  return c.windows[0]
}

export function poolOf(creds: Credential[]) {
  return creds.reduce((s, c) => s + (c.loaded ? weekly(c).remaining : 0), 0)
}

export interface Forecast {
  points: SeriesPoint[]
  /** first time the pool sits at 0 with no reset right behind it */
  emptyAt: number | null
  nextReset: { at: number; gain: number } | null
  /** every projected reset in the range, with the points it adds back at that time
   *  (nextReset counts only what is used so far) */
  resets: { at: number; gain: number }[]
}

/**
 * Burn the pool at a constant rate, spending each account's weekly quota in
 * order of its reset (use it before you lose it). On reset an account jumps
 * back to 100% and its next reset moves a week out.
 */
export function forecast(
  creds: Credential[],
  now: number,
  until: number,
  ratePerHour: number,
  usage: FutureUsage = 'same',
): Forecast {
  const rate = ratePerHour * usageFactor[usage]
  const accts = creds
    .filter((c) => c.loaded)
    .map((c) => ({ rem: weekly(c).remaining, reset: weekly(c).resetsAt ?? Infinity }))
  // a reset time already behind us means the data is stale: that reset has happened
  for (const a of accts) {
    while (a.reset <= now) {
      a.rem = 100
      a.reset += WEEK
    }
  }
  const total = () => accts.reduce((s, a) => s + a.rem, 0)

  // Next reset annotation: every account resetting in the same minute as the earliest.
  let nextReset: Forecast['nextReset'] = null
  const firstReset = Math.min(...accts.map((a) => a.reset))
  if (Number.isFinite(firstReset)) {
    const minute = (t: number) => Math.floor(t / 60_000)
    const group = accts.filter((a) => minute(a.reset) === minute(firstReset))
    nextReset = { at: firstReset, gain: Math.round(group.reduce((s, a) => s + (100 - a.rem), 0)) }
  }

  const pts: SeriesPoint[] = [{ t: now, v: total() }]
  let t = now
  let emptyAt: number | null = null
  const resets: Forecast['resets'] = []
  while (t < until) {
    const nextResetAt = Math.min(until, ...accts.map((a) => a.reset))
    const pool = total()
    if (pool <= 0 && emptyAt === null) emptyAt = t
    // drain until the next reset or the pool runs dry; at most a week at a time, so an
    // untouched account's first week (which starts mid-segment) ends on time
    if (rate > 0 && pool > 0) {
      const dryAt = t + (pool / rate) * HOUR
      const stop = Math.min(nextResetAt, dryAt, t + WEEK)
      drain(accts, (rate * (stop - t)) / HOUR, t, rate)
      t = stop
      pts.push({ t, v: total() })
      if (stop === dryAt && stop < nextResetAt) {
        if (emptyAt === null) emptyAt = t
      } else if (stop < nextResetAt) continue // a week went by with no reset: keep draining
    }
    if (t < nextResetAt) {
      t = nextResetAt
      pts.push({ t, v: total() })
    }
    if (t >= until) break
    let gain = 0
    for (const a of accts) {
      // accounts resetting within the same minute count as one reset
      if (a.reset <= t + 60_000) {
        gain += 100 - a.rem
        a.rem = 100
        a.reset += WEEK
      }
    }
    if (gain >= 0.5) resets.push({ at: t, gain: Math.round(gain) })
    pts.push({ t, v: total() })
  }
    return { points: pts, emptyAt, nextReset, resets }
}

function drain(accts: { rem: number; reset: number }[], amount: number, t: number, rate: number) {
  const order = [...accts].sort((a, b) => a.reset - b.reset)
  let used = 0
  for (const a of order) {
    if (amount <= 0) break
    const take = Math.min(a.rem, amount)
    // an untouched account's week starts with its first use
    if (take > 0 && !Number.isFinite(a.reset)) a.reset = t + (used / rate) * HOUR + WEEK
    a.rem -= take
    amount -= take
    used += take
  }
}

export function providerCreds(creds: Credential[], p: ProviderId) {
  return creds.filter((c) => c.provider === p)
}
