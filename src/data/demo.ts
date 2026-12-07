// A made-up snapshot for trying the dashboard without any logins (`?demo`), and for the
// screenshots in docs/. Accounts, numbers and sessions are fake; times are relative to when
// the page loads, so it always looks current.
import { burnFor } from './local'
import type { Credential, ProviderId, QuotaWindow, SeriesPoint, SessionUsage, Snapshot } from './types'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const STEP = 15 * MIN

interface Plan {
  id: string
  name: string
  provider: ProviderId
  /** weekly remaining now, % */
  week: number
  /** hours until the weekly window resets */
  resetIn: number
  /** 5-hour remaining now, % */
  short: number
  /** weekly points burned per busy hour */
  burn: number
  /** the weekly window that ended before this one, so the chart shows a reset */
  before?: number
  extra?: QuotaWindow[]
}

const plans: Plan[] = [
  { id: 'claude:work', name: 'work', provider: 'claude', week: 34, resetIn: 61, short: 58, burn: 2.6 },
  { id: 'claude:personal', name: 'personal', provider: 'claude', week: 77, resetIn: 130, short: 100, burn: 0.9, before: 12 },
  { id: 'claude:side', name: 'side-project', provider: 'claude', week: 0, resetIn: 19, short: 100, burn: 1.8 },
  { id: 'codex:main', name: 'main', provider: 'codex', week: 52, resetIn: 85, short: 91, burn: 1.7 },
  { id: 'antigravity:default', name: 'default', provider: 'antigravity', week: 68, resetIn: 102, short: 87, burn: 1.1, before: 30 },
]

/** share of an hour spent working: weekdays 9–19 busy, evenings light, nights idle */
function busy(t: number) {
  const d = new Date(t)
  const h = d.getHours() + d.getMinutes() / 60
  const weekend = d.getDay() === 0 || d.getDay() === 6
  const base = h >= 9 && h < 19 ? 1 : h >= 19 && h < 23 ? 0.35 : 0.02
  // a little texture so the line isn't a perfect ramp
  const wobble = 0.75 + 0.5 * Math.abs(Math.sin(t / (37 * MIN)))
  return base * wobble * (weekend ? 0.3 : 1)
}

/** weekly remaining over the last `span`, walking back from today's value */
function accountHistory(p: Plan, now: number, span: number): SeriesPoint[] {
  const out: SeriesPoint[] = []
  const lastReset = now + p.resetIn * HOUR - 7 * DAY
  let v = p.week
  for (let t = now; t >= now - span; t -= STEP) {
    out.push({ t, v: Math.round(v * 10) / 10 })
    const used = busy(t) * p.burn * (STEP / HOUR)
    if (t > lastReset && t - STEP <= lastReset) v = p.before ?? 0 // before the reset: last week's leftovers
    else v = Math.min(100, v + used)
  }
  return out.reverse()
}

function sumSeries(lists: SeriesPoint[][]): SeriesPoint[] {
  return lists[0].map((pt, i) => ({ t: pt.t, v: lists.reduce((s, l) => s + l[i].v, 0) }))
}

function credential(p: Plan, now: number): Credential {
  const weekly: QuotaWindow = { label: p.provider === 'antigravity' ? '7-day Gemini' : '7-day limit', remaining: p.week, resetsAt: now + p.resetIn * HOUR }
  const short: QuotaWindow = {
    label: p.provider === 'antigravity' ? '5-hour Gemini' : '5-hour limit',
    remaining: p.short,
    resetsAt: p.short < 100 ? now + 3.2 * HOUR : null,
  }
  return {
    id: p.id,
    name: p.name,
    email: `${p.name}@example.com`,
    provider: p.provider,
    loaded: true,
    lastSeen: now - 2 * MIN,
    windows: [weekly, short, ...(p.extra ?? [])],
    cooldownUntil: p.week <= 0 ? weekly.resetsAt : null,
  }
}

const session = (id: string, credId: string, provider: ProviderId, title: string, project: string, source: SessionUsage['source'], minsAgo: number, week: number, day: number, now: number): SessionUsage =>
  ({ id, credId, provider, title, project, source, lastActive: now - minsAgo * MIN, week, day })

export function demoSnapshot(now = Date.now()): Snapshot {
  const span = 7 * DAY
  const byProvider = new Map<ProviderId, SeriesPoint[][]>()
  for (const p of plans) byProvider.set(p.provider, [...(byProvider.get(p.provider) ?? []), accountHistory(p, now, span)])
  const history: Snapshot['history'] = {}
  for (const [id, lists] of byProvider) history[id] = sumSeries(lists)
  const credentials = plans.map((p) => credential(p, now))
  return {
    now,
    tab: 'all',
    burnWindow: '24h',
    credentials,
    totalCredentials: credentials.length,
    history,
    burn: burnFor(history, now),
    sessions: [
      session('s1', 'claude:work', 'claude', 'Migrate billing service to the new queue', 'billing', 'CLI', 12, 18.4, 9.1, now),
      session('s2', 'claude:work', 'claude', 'Fix flaky checkout tests', 'storefront', 'T3', 95, 11.2, 6.3, now),
      session('s3', 'codex:main', 'codex', 'Add dark mode to settings page', 'dashboard-web', 'CLI', 40, 14, 7, now),
      session('s4', 'claude:personal', 'claude', 'Plan a weekend trip itinerary', '', 'App', 300, 6.5, 0.8, now),
      session('s5', 'antigravity:default', 'antigravity', 'Prototype a recipe search app', 'recipes', 'CLI', 180, 9.3, 3.9, now),
      session('s6', 'claude:side', 'claude', 'Write release notes generator', 'notes-bot', 'CLI', 1500, 22, 0, now),
      session('s7', 'codex:main', 'codex', 'Review PR: rate limiter rewrite', 'api', 'T3', 620, 8.1, 2.2, now),
    ],
  }
}
