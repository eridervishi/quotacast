import type { BurnWindow, Credential, ProviderId, SeriesPoint, SessionUsage, Snapshot } from './types'

interface Sample { t: number; v: Record<string, number> }
interface LocalResponse { now: number; credentials: Credential[]; history: Sample[]; sessions?: SessionUsage[] }

const HOUR = 3_600_000
const windows: Record<BurnWindow, number> = { '1h': 1, '3h': 3, '6h': 6, '24h': 24 }

/** Pool history per provider: sum of each credential's weekly remaining, carrying the
 *  last known value forward when a poll missed a credential. */
function poolHistory(samples: Sample[], creds: Credential[]) {
  const out: Partial<Record<ProviderId, SeriesPoint[]>> = {}
  const providerOf = new Map(creds.filter((c) => c.loaded).map((c) => [c.id, c.provider]))
  const lastSeen: Record<string, number> = {}
  for (const s of samples) {
    Object.assign(lastSeen, s.v)
    const sums = new Map<ProviderId, number>()
    for (const [id, v] of Object.entries(lastSeen)) {
      const p = providerOf.get(id)
      if (p) sums.set(p, (sums.get(p) ?? 0) + v)
    }
    for (const [p, v] of sums) (out[p] ??= []).push({ t: s.t, v })
  }
  return out
}

/** percent-points burned per hour over the trailing window; resets (increases) don't count */
function burnRate(series: SeriesPoint[], now: number, hours: number) {
  const from = now - hours * HOUR
  const pts = series.filter((p) => p.t >= from)
  if (pts.length < 2) return 0
  let burned = 0
  for (let i = 1; i < pts.length; i++) burned += Math.max(0, pts[i - 1].v - pts[i].v)
  // at least an hour in the denominator, so one drop right after waking doesn't read as a spike
  return burned / Math.max((pts[pts.length - 1].t - pts[0].t) / HOUR, Math.min(hours, 1))
}

export async function loadLocal(base: Snapshot, refresh = false): Promise<Snapshot> {
  const res = await fetch(`/api/local${refresh ? '?refresh=1' : ''}`)
  if (!res.ok) throw new Error(`collector: ${res.status}`)
  const data = (await res.json()) as LocalResponse
  const history = poolHistory(data.history, data.credentials)
  return {
    ...base,
    now: data.now,
    credentials: data.credentials,
    totalCredentials: data.credentials.length,
    history,
    burn: burnFor(history, data.now),
    sessions: data.sessions ?? [],
  }
}

/** burn rate per provider over each averaging window */
export function burnFor(history: Snapshot['history'], now: number): Snapshot['burn'] {
  const burn: Snapshot['burn'] = {}
  for (const [p, series] of Object.entries(history) as [ProviderId, SeriesPoint[]][]) {
    burn[p] = {}
    for (const w of Object.keys(windows) as BurnWindow[]) burn[p]![w] = burnRate(series, now, windows[w])
  }
  return burn
}

/** Local mode: the collector reads this Mac's Claude Code / Codex / Antigravity logins. */
export const localBase: Snapshot = { now: Date.now(), tab: 'all', burnWindow: '24h', credentials: [], totalCredentials: 0, history: {}, burn: {} }
