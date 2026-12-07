// Series helpers shared by the dashboard chart and the menu bar popover.
import { forecast, poolOf, type FutureUsage } from './forecast'
import type { BurnWindow, ProviderId, SeriesPoint, Snapshot } from './types'

/** value of a step/line series at t; with two points at the same t (a reset), the later one wins */
export function valueAt(pts: SeriesPoint[], t: number): number | null {
  if (!pts.length || t < pts[0].t || t > pts[pts.length - 1].t) return null
  let i = 0
  while (i + 1 < pts.length && pts[i + 1].t <= t) i++
  const a = pts[i], b = pts[i + 1]
  if (!b || b.t === a.t) return a.v
  return a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t)
}


/** one provider's pool, its recorded history and its forecast */
export function providerSeries(snap: Snapshot, id: ProviderId, burn: BurnWindow, usage: FutureUsage, t1: number) {
  const creds = snap.credentials.filter((c) => c.provider === id && c.loaded && c.windows.length)
  const pool = poolOf(creds)
  const rate = snap.burn[id]?.[burn] ?? 0
  const fc = forecast(creds, snap.now, t1, rate, usage)
  const history = snap.history[id] ?? [{ t: snap.now, v: pool }]
  return { id, creds, pool, max: creds.length * 100, rate, fc, history }
}

/** add up step series that sample at different times; each holds its value between
 *  points (and its first/last value outside its range), and jumps stay sharp */
export function sumSeries(list: SeriesPoint[][]): SeriesPoint[] {
  const series = list.filter((s) => s.length)
  const times = [...new Set(series.flatMap((s) => s.map((p) => p.t)))].sort((a, b) => a - b)
  const at = (s: SeriesPoint[], t: number, left: boolean) => {
    if (t <= s[0].t) return s[0].v
    if (t >= s[s.length - 1].t) return s[s.length - 1].v
    if (left) {
      const i = s.findIndex((p) => p.t >= t)
      if (s[i].t === t) return s[i].v
    }
    return valueAt(s, t) ?? 0
  }
  const out: SeriesPoint[] = []
  for (const t of times) {
    const before = series.reduce((sum, s) => sum + at(s, t, true), 0)
    const after = series.reduce((sum, s) => sum + at(s, t, false), 0)
    out.push({ t, v: before })
    if (after !== before) out.push({ t, v: after })
  }
  return out
}

