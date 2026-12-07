import { useEffect, useMemo, useState } from 'react'
import { ChevronDown, ChevronUp, Eye, EyeOff, RotateCw, Search } from 'lucide-react'
import { Chart, type Breakdown, type Mark } from './components/Chart'
import { providerSeries, sumSeries, valueAt } from './data/series'
import { AccountRow } from './components/AccountRow'
import { Sessions } from './components/Sessions'
import { Usage } from './components/Usage'
import { forecast, futureUsageLabels, poolOf, usageFactor, type FutureUsage } from './data/forecast'
import { demoSnapshot } from './data/demo'
import { loadLocal, localBase } from './data/local'
import type { BurnWindow, Credential, ProviderId, SeriesPoint, Snapshot } from './data/types'
import { DAY, HOUR, dayClock } from './format'
import { Logo, ProviderIcon, providerColor, providerLabel } from './icons'

type Mode = 'remaining' | 'drain'
type Sort = 'default' | 'remaining' | 'reset' | 'name'

const params = new URLSearchParams(location.search)
/** `?demo` shows made-up accounts instead of this Mac's logins */
const demo = params.has('demo')

const TABS: { id: ProviderId | 'all'; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'claude', label: 'Claude' },
  { id: 'codex', label: 'Codex' },
  { id: 'antigravity', label: 'Antigravity' },
]

function useSnapshot(): { snap: Snapshot; reload: () => void; error: string | null } {
  const [snap, setSnap] = useState<Snapshot>(() => (demo ? demoSnapshot() : localBase))
  const [error, setError] = useState<string | null>(null)
  const load = (refresh: boolean) => {
    if (demo) return setSnap(demoSnapshot())
    loadLocal(localBase, refresh).then((s) => (setError(null), setSnap(s))).catch((e) => setError(String(e)))
  }
  useEffect(() => {
    load(false)
    // the collector polls every 5 minutes; pick up its latest result each minute
    const t = setInterval(() => load(false), 60_000)
    // in the desktop app, reload as soon as the collector has something new (e.g. the seeded history)
    ;(window as { quotaApp?: { onDockStats(cb: () => void): void } }).quotaApp?.onDockStats(() => load(false))
    return () => clearInterval(t)
  }, [])
  return { snap, reload: () => load(true), error }
}

const ago = (t: number, now: number) => {
  const m = Math.max(0, Math.round((now - t) / 60_000))
  return m < 1 ? 'just now' : m < 60 ? `${m}m ago` : `${Math.floor(m / 60)}h ${m % 60}m ago`
}

export default function App() {
  const { snap, reload, error } = useSnapshot()
  const [tab, setTab] = useState<ProviderId | 'all'>(snap.tab)
  // the menu bar popover opens the dashboard on a provider's tab
  useEffect(() => {
    ;(window as { quotaApp?: { onSelectTab?(cb: (t: string) => void): void } }).quotaApp?.onSelectTab?.((t) => setTab(t as ProviderId | 'all'))
  }, [])
  const [mode, setMode] = useState<Mode>('remaining')
  const [burn, setBurn] = useState<BurnWindow>(snap.burnWindow)
  const [usage, setUsage] = useState<FutureUsage>('same')
  const [days, setDays] = useState(7)
  const [past, setPast] = useState(3)
  const [chartOpen, setChartOpen] = useState(true)
  const [settingsOpen, setSettingsOpen] = useState(params.get('settings') === '1')
  const [showEmails, setShowEmails] = useState(false)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<Sort>('default')
  const [page, setPage] = useState<'quota' | 'usage'>(params.get('view') === 'usage' ? 'usage' : 'quota')

  const creds = snap.credentials
  const count = (id: ProviderId | 'all') => (id === 'all' ? snap.totalCredentials : creds.filter((c) => c.provider === id).length)
  const loaded = creds.filter((c) => c.loaded).length
  const providers = new Set(creds.map((c) => c.provider)).size
  const lastPoll = Math.max(0, ...creds.map((c) => c.lastSeen))
  const visible = useMemo(() => {
    let list = creds.filter((c) => tab === 'all' || c.provider === tab)
    const q = query.trim().toLowerCase()
    if (q) list = list.filter((c) => c.name.toLowerCase().includes(q) || c.email?.toLowerCase().includes(q))
    // unloaded accounts have no windows and sort last
    const rem = (c: Credential) => c.windows[0]?.remaining ?? -1
    const reset = (c: Credential) => c.windows[0]?.resetsAt ?? Infinity
    if (sort === 'remaining') list = [...list].sort((a, b) => rem(b) - rem(a))
    if (sort === 'reset') list = [...list].sort((a, b) => reset(a) - reset(b))
    if (sort === 'name') list = [...list].sort((a, b) => a.name.localeCompare(b.name))
    return list
  }, [creds, tab, query, sort])

  // providers that get a forecast: the selected one, or every loaded one under "All"
  const chartProviders = useMemo((): (ProviderId | 'all')[] => {
    const ids = [...new Set(creds.filter((c) => c.loaded && c.windows.length).map((c) => c.provider))]
    if (tab !== 'all') return ids.includes(tab) ? [tab] : []
    // one combined chart of every provider
    return ids.length ? ['all'] : []
  }, [creds, tab])

  const groups = useMemo(() => {
    const m = new Map<ProviderId, Credential[]>()
    for (const c of visible) m.set(c.provider, [...(m.get(c.provider) ?? []), c])
    return [...m.entries()]
  }, [visible])

  const burnOptions: [BurnWindow, string][] = [['1h', '1h'], ['3h', '3h'], ['6h', '6h'], ['24h', '24h']]
  const settings = (
    <div className="toolbar">
      <span className="tb-label">Rate from the last</span>
      <Seg value={burn} onChange={setBurn} options={burnOptions} />
      <span className="tb-label">Going forward</span>
      <label className="tb-select">
        <select value={usage} onChange={(e) => setUsage(e.target.value as FutureUsage)}>
          {Object.entries(futureUsageLabels).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </select>
        <span className="tb-select-text">{futureUsageLabels[usage]}</span>
        <ChevronDown size={14} strokeWidth={2} />
      </label>
    </div>
  )

  return (
    <div className="page">
      <header className="topbar">
        <div className="brand">
          <Logo size={30} />
          <div>
            <h1>Quotacast</h1>
            <div className="brand-sub">
              {providers} {providers === 1 ? 'provider' : 'providers'} · {loaded} of {snap.totalCredentials} accounts loaded
              {lastPoll > 0 && <> · updated {ago(lastPoll, snap.now)}</>}
            </div>
          </div>
        </div>
        <div className="top-actions">
          {demo && <span className="demo-badge">Demo data</span>}
          <button className="icon-btn" title={showEmails ? 'Hide emails' : 'Show emails'} onClick={() => setShowEmails((v) => !v)}>
            {showEmails ? <EyeOff size={15} strokeWidth={1.8} /> : <Eye size={15} strokeWidth={1.8} />}
          </button>
          <button className="btn-accent" onClick={reload}>
            <RotateCw size={13} strokeWidth={2.2} /> Refresh
          </button>
        </div>
      </header>
      {error && <div className="error">Collector: {error}</div>}

      <nav className="tabs">
        <div className="ptabs">
          {TABS.map((t) => {
            const n = count(t.id)
            return (
              <button key={t.id} className={`ptab${tab === t.id ? ' active' : ''}${n === 0 ? ' empty' : ''}`} onClick={() => setTab(t.id)}>
                <ProviderIcon id={t.id} size={13} />
                <span>{t.label}</span>
                <span className="count">{n}</span>
              </button>
            )
          })}
        </div>
        {!demo && (
          <div className="viewswitch">
            <Seg value={page} onChange={setPage} options={[['quota', 'Quota'], ['usage', 'Usage']]} />
          </div>
        )}
      </nav>

      {page === 'usage' && <Usage tab={tab} creds={creds} />}
      {page === 'quota' && (
      <>

      {chartProviders.map((p) => (
        <ProviderForecast
          key={p}
          provider={p}
          snap={snap}
          mode={mode}
          setMode={setMode}
          burn={burn}
          setBurn={setBurn}
          burnOptions={burnOptions}
          past={past}
          setPast={setPast}
          usage={usage}
          days={days}
          setDays={setDays}
          open={chartOpen}
          setOpen={setChartOpen}
          settingsOpen={settingsOpen}
          setSettingsOpen={setSettingsOpen}
          settings={settings}
        />
      ))}

      {snap.sessions && <Sessions sessions={snap.sessions} tab={tab} creds={creds} now={snap.now} />}

      <div className="filters">
        <label className="search">
          <Search size={13} strokeWidth={2} />
          <input placeholder="Search accounts" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <Dropdown value={sort} onChange={(v) => setSort(v as Sort)} options={[['default', 'Default'], ['remaining', 'Most remaining'], ['reset', 'Resets soonest'], ['name', 'Name']]} />
      </div>

      {groups.map(([p, list]) => (
        <section key={p} className="group" style={{ '--c': providerColor[p] } as React.CSSProperties}>
          <SummaryCard provider={p} list={list} />
          {list.map((c) => (
            <AccountRow key={c.id} c={c} now={snap.now} showEmail={showEmails} onRefresh={reload} />
          ))}
        </section>
      ))}
      </>
      )}
    </div>
  )
}

function Seg<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <div className="seg">
      {options.map(([k, label]) => (
        <button key={k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{label}</button>
      ))}
    </div>
  )
}

function Dropdown({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <label className="dropdown">
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
      <span>{options.find(([k]) => k === value)?.[1]}</span>
      <ChevronDown size={19} strokeWidth={1.4} />
    </label>
  )
}

function SummaryCard({ provider, list }: { provider: ProviderId; list: Credential[] }) {
  const [show, setShow] = useState(false)
  const sums = new Map<string, number>()
  for (const c of list) for (const w of c.windows) sums.set(w.label, (sums.get(w.label) ?? 0) + w.remaining)
  const secondary = list[0]?.windows.find((w) => w.secondary)?.label ?? list[0]?.windows[0]?.label
  return (
    <div className="summary">
      <div className="summary-head">
        <span className="summary-icon"><ProviderIcon id={provider} size={13} /></span>
        <span className="summary-name">{providerLabel[provider]}</span>
        <span className="summary-count">{list.length} {list.length === 1 ? 'account' : 'accounts'}</span>
      </div>
      <div className="summary-body">
        <div className="summary-stats">
          {(show ? [...sums.keys()] : [secondary]).filter(Boolean).map((k) => (
            <span key={k} className="stat">
              {k} <b>{Math.round(sums.get(k!) ?? 0)}%</b>
            </span>
          ))}
        </div>
        <button className="summary-show" onClick={() => setShow((v) => !v)}>{show ? 'Fewer' : 'All windows'}</button>
      </div>
    </div>
  )
}

interface PFProps {
  provider: ProviderId | 'all'
  snap: Snapshot
  mode: Mode
  setMode: (m: Mode) => void
  burn: BurnWindow
  setBurn: (b: BurnWindow) => void
  burnOptions: [BurnWindow, string][]
  usage: FutureUsage
  days: number
  setDays: (n: number) => void
  past: number
  setPast: (n: number) => void
  open: boolean
  setOpen: (b: boolean) => void
  settingsOpen: boolean
  setSettingsOpen: (b: boolean) => void
  settings: React.ReactNode
}

function ProviderForecast(p: PFProps) {
  const { snap } = p
  const all = p.provider === 'all'
  // drain looks back a week and a day ahead; the quota chart uses the chosen range
  const drain = p.mode === 'drain'
  const t0 = snap.now - (drain ? 7 : p.past) * DAY
  const t1 = snap.now + (drain ? 1 : p.days) * DAY
  const ids = all
    ? [...new Set(snap.credentials.filter((c) => c.loaded && c.windows.length).map((c) => c.provider))]
    : [p.provider as ProviderId]
  const parts = ids.map((id) => providerSeries(snap, id, p.burn, p.usage, snap.now + p.days * DAY))
  // under All every provider drains its own accounts; the totals are their sums
  const pool = parts.reduce((s, x) => s + x.pool, 0)
  const max = parts.reduce((s, x) => s + x.max, 0)
  const rate = parts.reduce((s, x) => s + x.rate, 0)
  const history = all ? sumSeries(parts.map((x) => x.history)) : parts[0].history
  const projection = all ? sumSeries(parts.map((x) => x.fc.points)) : parts[0].fc.points
  const fc = all ? null : parts[0].fc
  const color = providerColor[p.provider]

  const drainHist = toDrain(history, BURN_HOURS[p.burn])
  const futureRate = rate * usageFactor[p.usage]
  const drainProj = drainForecast(history, snap.now, BURN_HOURS[p.burn], usageFactor[p.usage], drainHist[drainHist.length - 1]?.v ?? futureRate)
  const drainMax = Math.max(10, ...drainHist.filter((d) => d.t >= t0).map((d) => d.v), ...drainProj.map((d) => d.v)) * 1.2

  // checkpoints: resets that happened, projected resets and the pool running dry
  const marks: Mark[] = []
  const name = (id: ProviderId) => (all ? `${providerLabel[id]} ` : '')
  for (const x of parts) {
    for (const r of x.fc.resets) {
      marks.push({ t: r.at, v: valueAt(projection, r.at) ?? 0, kind: 'reset', label: `${name(x.id)}+${r.gain}% · ${dayClock(r.at)}` })
    }
    if (x.fc.emptyAt) {
      const label = all ? `${providerLabel[x.id]} runs out · ${dayClock(x.fc.emptyAt)}` : `Runs out · ${dayClock(x.fc.emptyAt)}`
      marks.push({ t: x.fc.emptyAt, v: valueAt(projection, x.fc.emptyAt) ?? 0, kind: 'empty', label })
    }
  }
  for (let i = 1; i < history.length; i++) {
    const jump = history[i].v - history[i - 1].v
    if (jump >= 15) marks.push({ t: history[i].t, v: history[i].v, kind: 'past-reset', label: `+${Math.round(jump)}% reset` })
  }
  const breakdown: Breakdown[] | undefined = all
    ? parts.map((x) => ({ label: providerLabel[x.id], color: providerColor[x.id], history: x.history, projection: x.fc.points }))
    : undefined

  const chart = (
    <Chart
      history={p.mode === 'remaining' ? history : drainHist}
      projection={p.mode === 'remaining' ? projection : drainProj}
      now={snap.now}
      t0={t0}
      t1={t1}
      yMax={p.mode === 'remaining' ? max : Math.ceil(drainMax / 4) * 4}
      mode={p.mode}
      color={color}
      annotate
      marks={marks}
      breakdown={breakdown}
    />
  )

  const emptyAt = fc?.emptyAt ?? null
  // the reset gain includes the use projected before it, matching the chart label
  const nextReset = fc?.resets[0] ?? fc?.nextReset ?? null
  return (
    <section className="forecast" style={{ '--accent': color, '--line': color } as React.CSSProperties}>
      <div className="headline">
        <span className="big">{Math.round(pool)}%</span>
        <span className="of">of {max}% left</span>
        <span className="rate">using {rate.toFixed(1)}%/h</span>
        <button className="collapse" onClick={() => p.setOpen(!p.open)} aria-label="Toggle chart">
          {p.open ? <ChevronUp size={14} strokeWidth={2} /> : <ChevronDown size={14} strokeWidth={2} />}
        </button>
      </div>
      {p.open && (
        <>
          <div className="subtabs">
            <button className={p.mode === 'remaining' ? 'on' : ''} onClick={() => p.setMode('remaining')}>Quota left</button>
            <button className={p.mode === 'drain' ? 'on' : ''} onClick={() => p.setMode('drain')}>Drain</button>
          </div>
          <div className="legend-row">
            <span className="legend">
              <span className="ldot" /> {p.mode === 'remaining' ? 'Left' : 'Drain'}
              <span className="ldash">---</span> <span className="lproj">Forecast</span>
            </span>
            {p.mode === 'drain' && (
              <span className="drain-window">
                <span>Over the last</span>
                <Seg value={p.burn} onChange={p.setBurn} options={p.burnOptions} />
              </span>
            )}
            {drain && <span className="range-note">Last 7 days · next 24h from your usual hours</span>}
            {!drain && (
            <>
            <label className="range past">
              <span>History</span>
              <span className="range-box">
                <select value={p.past} onChange={(e) => p.setPast(Number(e.target.value))}>
                  {[1, 3, 7].map((n) => <option key={n} value={n}>{n} {n === 1 ? 'day' : 'days'}</option>)}
                </select>
                <span>{p.past} {p.past === 1 ? 'day' : 'days'}</span>
                <ChevronDown size={13} strokeWidth={1.75} />
              </span>
            </label>
            <label className="range">
              <span>Ahead</span>
              <span className="range-box">
                <select value={p.days} onChange={(e) => p.setDays(Number(e.target.value))}>
                  {[1, 3, 7, 14].map((n) => <option key={n} value={n}>{n} days</option>)}
                </select>
                <span>{p.days} days</span>
                <ChevronDown size={13} strokeWidth={1.75} />
              </span>
            </label>
            </>
            )}
          </div>
          {chart}
          <div className="chart-foot">
            {emptyAt && p.mode === 'remaining' && <span>Runs out {dayClock(emptyAt)}</span>}
            {nextReset && <span>Back up +{nextReset.gain}% · {dayClock(nextReset.at)}</span>}
            {all && <span className="foot-legend">{parts.map((x) => <span key={x.id}><i style={{ background: providerColor[x.id] }} />{providerLabel[x.id]} {Math.round(x.pool)}%</span>)}</span>}
            <button className="disclosure" onClick={() => p.setSettingsOpen(!p.settingsOpen)}>
              <span className={`tri${p.settingsOpen ? ' open' : ''}`}>▶</span> Forecast options
            </button>
          </div>
          {p.settingsOpen && <div className="settings-panel">{p.settings}</div>}
        </>
      )}
    </section>
  )
}

const BURN_HOURS: Record<BurnWindow, number> = { '1h': 1, '3h': 3, '6h': 6, '24h': 24 }

/** each interval's drop, spread evenly over the hours it spans (a laptop asleep for three
 *  hours reports one big drop on wake) */
function hourlyBurn(h: SeriesPoint[]) {
  const burned = new Map<number, number>()
  for (let i = 1; i < h.length; i++) {
    const a = h[i - 1], b = h[i]
    const drop = Math.max(0, a.v - b.v)
    if (!drop || b.t <= a.t) continue
    for (let k = Math.floor(a.t / HOUR); k * HOUR < b.t; k++) {
      const overlap = Math.min(b.t, (k + 1) * HOUR) - Math.max(a.t, k * HOUR)
      if (overlap > 0) burned.set(k, (burned.get(k) ?? 0) + (drop * overlap) / (b.t - a.t))
    }
  }
  return burned
}

/** the next 24 hours of drain, from the last week's burn at each hour of the day (so it
 *  follows when you usually work), averaged over the same window as the history line */
function drainForecast(h: SeriesPoint[], now: number, hours: number, factor: number, start: number): SeriesPoint[] {
  const nowH = Math.floor(now / HOUR)
  const burned = hourlyBurn(h)
  // average each hour of the day over the full hours of the last week that have data
  const firstH = h.length ? Math.max(nowH - 7 * 24, Math.ceil(h[0].t / HOUR)) : nowH
  const sum = new Array<number>(24).fill(0)
  const count = new Array<number>(24).fill(0)
  for (let k = firstH; k < nowH; k++) {
    const hod = new Date(k * HOUR).getHours()
    sum[hod] += burned.get(k) ?? 0
    count[hod]++
  }
  const profile = sum.map((v, i) => (count[i] ? v / count[i] : 0) * factor)
  const hod = (k: number) => new Date(k * HOUR).getHours()
  // the rest of the current hour is forecast too
  burned.set(nowH, (burned.get(nowH) ?? 0) + profile[hod(nowH)] * (1 - (now - nowH * HOUR) / HOUR))
  for (let k = nowH + 1; k <= nowH + 24; k++) burned.set(k, profile[hod(k)])
  const out: SeriesPoint[] = [{ t: now, v: start }]
  for (let k = nowH; k <= nowH + 24; k++) {
    let total = 0
    for (let j = k - hours + 1; j <= k; j++) total += burned.get(j) ?? 0
    out.push({ t: (k + 1) * HOUR, v: total / hours })
  }
  return out
}

/** rolling burn rate (percent-points per hour) over the trailing window at each sample;
 *  upward jumps are resets and don't count as negative burn */
function toDrain(h: SeriesPoint[], hours: number): SeriesPoint[] {
  const out: SeriesPoint[] = []
  for (let i = 1; i < h.length; i++) {
    const from = h[i].t - hours * HOUR
    let burned = 0
    for (let j = i; j > 0 && h[j].t > from; j--) {
      const a = h[j - 1], b = h[j]
      // an interval reaching back past the window counts only for its part inside it
      const share = a.t >= from ? 1 : (b.t - from) / (b.t - a.t)
      burned += Math.max(0, a.v - b.v) * share
    }
    // early in the history, average over what there is, but never less than an hour
    const span = Math.max(1, Math.min(hours, (h[i].t - h[0].t) / HOUR))
    out.push({ t: h[i].t, v: burned / span })
  }
  return out
}
