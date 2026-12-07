import type { Snapshot } from '../server/collector'
import type { ProviderId } from '../src/data/types'
import { usableIn } from '../src/format'

const SHORT: Partial<Record<ProviderId, string>> = { claude: 'CC', codex: 'CX', antigravity: 'AG' }
const NAME: Partial<Record<ProviderId, string>> = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' }

export interface DockRow { provider: ProviderId; short: string; pct: number; blocked: boolean }
export interface Summary {
  trayTitle: string
  accounts: { line: string }[]
  dock: DockRow[]
}

const shortLabel = (label: string) => label.replace('7-day limit', '7d').replace('5-hour limit', '5h').replace('7-day ', '7d ').replace('5-hour ', '5h ')

/** Each provider's weekly pool as a share of its capacity, e.g. two Claude accounts at
 *  31% and 100% → 66%. */
export function summarize(snap: Snapshot): Summary {
  const loaded = snap.credentials.filter((c) => c.loaded && c.windows.length)
  const byProvider = new Map<ProviderId, typeof loaded>()
  for (const c of loaded) byProvider.set(c.provider, [...(byProvider.get(c.provider) ?? []), c])

  const dock: DockRow[] = [...byProvider].map(([p, list]) => {
    const usable = list.filter((c) => !(c.cooldownUntil && c.cooldownUntil > snap.now))
    return {
      provider: p,
      short: SHORT[p] ?? p.slice(0, 2).toUpperCase(),
      pct: Math.round(list.reduce((s, c) => s + c.windows[0].remaining, 0) / list.length),
      // every account of this provider is cooling down
      blocked: usable.length === 0,
    }
  })

  const accounts = snap.credentials.map((c) => {
    const head = `${NAME[c.provider] ?? c.provider} · ${c.name}`
    if (!c.loaded) return { line: `${head}  —  ${c.note ?? 'not loaded'}` }
    const wins = c.windows.slice(0, 2).map((w) => `${shortLabel(w.label)} ${w.remaining}%`).join(' · ')
    const cool = c.cooldownUntil && c.cooldownUntil > snap.now ? ` · ${usableIn(c.cooldownUntil, snap.now)}` : ''
    return { line: `${head}  —  ${wins}${cool}` }
  })

  return {
    trayTitle: dock.map((d) => `${d.short} ${d.blocked ? '⏸' : ''}${d.pct}%`).join('  '),
    accounts,
    dock,
  }
}

/** the main window that blocked an account: the one at 0% that resets last */
function blockingWindow(c: Snapshot['credentials'][number]) {
  const hit = c.windows.filter((w) => !w.secondary && w.remaining <= 0 && w.resetsAt).sort((a, b) => b.resetsAt! - a.resetsAt!)
  return hit[0]?.label ?? 'limit'
}

export interface Event { title: string; body: string; provider: ProviderId }

/** what changed between two snapshots that is worth a notification */
export function events(prev: Snapshot, next: Snapshot): Event[] {
  const out: Event[] = []
  const blocked = (c: Snapshot['credentials'][number], now: number) => c.cooldownUntil != null && c.cooldownUntil > now
  for (const c of next.credentials) {
    const p = prev.credentials.find((x) => x.id === c.id)
    if (!p) continue
    const name = `${NAME[c.provider] ?? c.provider} · ${c.name}`
    if (p.loaded && !c.loaded) out.push({ provider: c.provider, title: `${name} stopped loading`, body: c.note ?? 'Its login may have expired.' })
    if (!p.loaded || !c.loaded) continue
    if (blocked(p, prev.now) && !blocked(c, next.now)) out.push({ provider: c.provider, title: `${name} is usable again`, body: `Its ${blockingWindow(p)} has reset.` })
    const was = p.windows[0]?.remaining ?? 0, now = c.windows[0]?.remaining ?? 0
    if (now - was >= 30) out.push({ provider: c.provider, title: `${name} weekly limit reset`, body: `${Math.round(now)}% available.` })
  }
  const before = new Map(summarize(prev).dock.map((d) => [d.provider, d.pct]))
  for (const d of summarize(next).dock) {
    const was = before.get(d.provider)
    if (was != null && was >= 20 && d.pct < 20) {
      out.push({ provider: d.provider, title: `${NAME[d.provider] ?? d.provider} is running low`, body: `${d.pct}% of its weekly quota left.` })
    }
  }
  return out
}
