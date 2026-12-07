// The menu bar popover in the desktop app: each provider's pool, where it is heading,
// and each account's windows, at a glance.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { RotateCw } from 'lucide-react'
import { demoSnapshot } from './data/demo'
import { loadLocal, localBase } from './data/local'
import { providerSeries } from './data/series'
import type { ProviderId, SeriesPoint, Snapshot } from './data/types'
import { DAY, dayClock, usableIn } from './format'
import { Logo, ProviderIcon, providerColor, providerLabel } from './icons'

interface PopoverApi {
  onDockStats(cb: () => void): void
  openDashboard(tab?: string): void
  resizePopover(height: number): void
  quit(): void
}
const api = () => (window as unknown as { quotaApp?: PopoverApi }).quotaApp

const ago = (t: number, now: number) => {
  const m = Math.round((now - t) / 60_000)
  return m < 1 ? 'just now' : m < 60 ? `${m}m ago` : `${Math.floor(m / 60)}h ${m % 60}m ago`
}

export function Popover() {
  const [snap, setSnap] = useState<Snapshot | null>(null)
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(Date.now())
  const root = useRef<HTMLDivElement>(null)

  const load = (refresh = false) => {
    if (refresh) setBusy(true)
    // `?demo#popover` shows the made-up accounts, for screenshots
    if (location.search.includes('demo')) return Promise.resolve(setSnap(demoSnapshot())).finally(() => setBusy(false))
    return loadLocal(localBase, refresh)
      .then(setSnap)
      .catch(() => {})
      .finally(() => setBusy(false))
  }
  useEffect(() => {
    void load()
    api()?.onDockStats(() => void load())
    const t = setInterval(() => setNow(Date.now()), 30_000)
    // the window is hidden, not closed, between clicks. Opening it doesn't ask the providers
    // again: the main process pushes every new poll (dock-stats), so only the clock moves
    const onShow = () => {
      if (document.visibilityState === 'visible') setNow(Date.now())
    }
    document.addEventListener('visibilitychange', onShow)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', onShow)
    }
  }, [])
  // fit the native window to the content
  useLayoutEffect(() => {
    if (root.current) api()?.resizePopover(Math.ceil(root.current.getBoundingClientRect().height))
  })

  const ids = snap ? [...new Set(snap.credentials.filter((c) => c.loaded && c.windows.length).map((c) => c.provider))] : []
  const unloaded = snap?.credentials.filter((c) => !c.loaded) ?? []
  const lastPoll = snap ? Math.max(0, ...snap.credentials.map((c) => c.lastSeen)) : 0
  const stale = snap && now - lastPoll > 15 * 60_000

  return (
    <div className="pop" ref={root}>
      <div className="pop-head">
        <span className="pop-title"><Logo size={16} /> Quotacast</span>
        <span className={`pop-age${stale ? ' stale' : ''}`}>{snap ? `updated ${ago(lastPoll, now)}` : 'loading…'}</span>
        <button className={`pop-icon${busy ? ' spin' : ''}`} title="Refresh now" onClick={() => void load(true)}>
          <RotateCw size={13} strokeWidth={2} />
        </button>
      </div>
      {snap && ids.map((id) => <ProviderCard key={id} snap={snap} id={id} now={now} />)}
      {unloaded.map((c) => (
        <div key={c.id} className="pop-unloaded">
          <ProviderIcon id={c.provider} size={12} /> {providerLabel[c.provider]} · {c.name}
          <span>{c.note ?? 'not loaded'}</span>
        </div>
      ))}
      <div className="pop-foot">
        <button className="pop-btn" onClick={() => api()?.openDashboard()}>Open Dashboard</button>
        <button className="pop-quit" onClick={() => api()?.quit()}>Quit</button>
      </div>
    </div>
  )
}

function ProviderCard({ snap, id, now }: { snap: Snapshot; id: ProviderId; now: number }) {
  const t1 = snap.now + 7 * DAY
  const s = providerSeries(snap, id, '24h', 'same', t1)
  const color = providerColor[id]
  const share = s.max ? s.pool / s.max : 0
  const reset = s.fc.resets[0]
  const empty = s.fc.emptyAt && (!reset || s.fc.emptyAt < reset.at) ? s.fc.emptyAt : null
  return (
    <button className="pop-card" style={{ '--c': color } as React.CSSProperties} onClick={() => api()?.openDashboard(id)}>
      <div className="pop-row">
        <ProviderIcon id={id} size={14} />
        <span className="pop-name">{providerLabel[id]}</span>
        <span className="pop-pct">{Math.round(s.pool)}%</span>
        <span className="pop-of">/ {s.max}%</span>
      </div>
      <div className="pop-bar"><i style={{ width: `${Math.min(100, share * 100)}%` }} /></div>
      <Spark history={s.history} projection={s.fc.points} now={snap.now} max={s.max} />
      <div className="pop-note">
        {s.pool <= 0 ? (
          <span className="red">Out until the next reset</span>
        ) : empty ? (
          <span className="red">Runs out {dayClock(empty)}</span>
        ) : s.rate > 0 ? (
          <span>Lasts until the next reset</span>
        ) : (
          <span>Not in use</span>
        )}
        {reset && <span>+{reset.gain}% {dayClock(reset.at)}</span>}
      </div>
      {s.creds.map((c) => {
        const blocked = c.cooldownUntil != null && c.cooldownUntil > now
        return (
          <div key={c.id} className="pop-acct">
            <span className="pop-acct-name">{c.name}</span>
            {c.windows.filter((w) => !w.secondary).slice(0, 2).map((w) => (
              <span key={w.label} className={`pop-win${w.remaining <= 0 ? ' red' : w.remaining < 20 ? ' warn' : ''}`}>
                {w.label.replace('7-day limit', '7d').replace('5-hour limit', '5h').replace(/^7-day /, '7d ').replace(/^5-hour /, '5h ')} <b>{Math.round(w.remaining)}%</b>
              </span>
            ))}
            {blocked && <span className="pop-back red">{usableIn(c.cooldownUntil!, now)}</span>}
          </div>
        )
      })}
    </button>
  )
}

/** last day recorded, next two days projected */
function Spark({ history, projection, now, max }: { history: SeriesPoint[]; projection: SeriesPoint[]; now: number; max: number }) {
  const W = 300, H = 34
  const t0 = now - DAY, t1 = now + 2 * DAY
  const x = (t: number) => ((t - t0) / (t1 - t0)) * W
  const y = (v: number) => H - 2 - (Math.max(0, v) / (max || 1)) * (H - 4)
  const hist = history.filter((p) => p.t >= t0 && p.t <= now)
  // keep the first point past the right edge so the line runs to it; the svg clips it
  const cut = projection.findIndex((p) => p.t > t1)
  const proj = cut < 0 ? projection : projection.slice(0, cut + 1)
  const d = (pts: SeriesPoint[]) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join('')
  const all = [...hist, ...proj]
  const area = all.length ? `${d(all)}L${x(all[all.length - 1].t)},${H}L${x(all[0].t)},${H}Z` : ''
  return (
    <svg className="pop-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
      <path d={area} className="area" />
      <path d={d(hist)} className="hist" />
      <path d={d(proj)} className="proj" />
      <line x1={x(now)} x2={x(now)} y1={0} y2={H} className="now" />
    </svg>
  )
}
