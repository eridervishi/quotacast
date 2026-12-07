// The Usage view: tokens, API-price cost and agent time from local logs, over 24h–90d.
import { useEffect, useMemo, useRef, useState } from 'react'
import { modelLabel } from '../data/pricing'
import type { Credential, ProviderId, UsageData, UsageRow } from '../data/types'
import {
  BUCKET_MS, DAY, HOUR, RANGE_MS, addRow, empty, fmtCost, fmtHours, fmtMetric, fmtTokens, inRange, loadUsage, metricOf, rowValue,
  type Metric, type Range, type Totals,
} from '../data/usage'
import { ProviderIcon, providerColor, providerLabel } from '../icons'

type Group = 'provider' | 'model'
type Scale = 'abs' | 'share'
type TableBy = 'model' | 'day' | 'account'

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

/** mix a hex color toward white (k > 0) or black (k < 0) */
function shade(hex: string, k: number) {
  const n = parseInt(hex.slice(1), 16)
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.round(k >= 0 ? c + (255 - c) * k : c * (1 + k)))
  return `rgb(${ch.join(',')})`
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

/** local midnight for day buckets, so days line up with the calendar */
function bucketStart(t: number, size: number) {
  if (size < DAY) return Math.floor(t / size) * size
  const d = new Date(t)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

export function Usage({ tab, creds }: { tab: ProviderId | 'all'; creds: Credential[] }) {
  const [data, setData] = useState<UsageData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [range, setRange] = useState<Range>('7d')
  const [metric, setMetric] = useState<Metric>('tokens')
  const [group, setGroup] = useState<Group>('provider')
  const [scale, setScale] = useState<Scale>('abs')
  const [tableBy, setTableBy] = useState<TableBy>('model')

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const load = () =>
      loadUsage()
        .then((d) => (setError(null), setData(d), (timer = setTimeout(load, d.building ? 10_000 : 60_000))))
        .catch((e) => (setError(String(e)), (timer = setTimeout(load, 30_000))))
    void load()
    return () => clearTimeout(timer)
  }, [])

  const now = data?.now ?? Date.now()
  const from = now - RANGE_MS[range]
  const rows = useMemo(() => (data ? inRange(data, tab, from, now + HOUR) : []), [data, tab, from, now])
  const prevRows = useMemo(() => (data && range !== '90d' ? inRange(data, tab, from - RANGE_MS[range], from) : []), [data, tab, from, range])
  const total = useMemo(() => rows.reduce(addRow, empty()), [rows])
  const prev = useMemo(() => prevRows.reduce(addRow, empty()), [prevRows])
  const credName = (id: string) => creds.find((c) => c.id === id)?.name ?? id.split(':').slice(1).join(':')
  const multi = new Set(creds.map((c) => c.provider).filter((p, i, a) => a.indexOf(p) !== i))
  const sessionsIn = (cred?: string) =>
    data?.sessions.filter((s) => s[3] >= from && (tab === 'all' || s[1] === tab) && (!cred || s[0] === cred)).length ?? 0

  if (!data) return <section className="usage"><div className="usage-empty">{error ?? 'Loading usage…'}</div></section>

  const value = metricOf(total, metric)
  const before = metricOf(prev, metric)
  const delta = range !== '90d' && before > 0 ? (value - before) / before : null

  return (
    <section className="usage">
      <div className="usage-controls">
        <Seg value={range} onChange={setRange} options={[['24h', '24h'], ['7d', '7d'], ['30d', '30d'], ['90d', '90d']]} />
        <Seg value={metric} onChange={setMetric} options={[['tokens', 'Tokens'], ['cost', 'Cost'], ['time', 'Time']]} />
        {data.building && <span className="usage-building">Reading logs… totals fill in as the first scan runs</span>}
      </div>

      <div className="usage-card usage-hero">
        <div className="hero-main">
          <div className="hero-label">{metric === 'tokens' ? 'Tokens processed' : metric === 'cost' ? 'API value' : 'Agent time'} · last {range}</div>
          <div className="hero-value">{fmtMetric(value, metric)}</div>
          <div className="hero-sub">
            {metric !== 'tokens' && <span>{fmtTokens(total.tokens)} tokens</span>}
            {metric !== 'cost' && <span>{fmtCost(total.cost)} at API prices</span>}
            {metric !== 'time' && <span>{fmtHours(total.ms / HOUR)} agent time</span>}
            <span>{sessionsIn()} sessions</span>
            {delta != null && (
              <span className={delta >= 0 ? 'up' : 'down'}>
                {delta >= 0 ? '▲' : '▼'} {Math.abs(delta * 100).toFixed(0)}% vs previous {range}
              </span>
            )}
          </div>
        </div>
        <Accounts rows={rows} metric={metric} total={value} label={(id, p) => (multi.has(p) ? `${providerLabel[p]} · ${credName(id)}` : providerLabel[p])} sessions={sessionsIn} />
      </div>

      <div className="usage-card">
        <div className="card-head">
          <span className="card-title">Over time</span>
          <Seg value={group} onChange={setGroup} options={[['provider', 'Provider'], ['model', 'Model']]} />
          <Seg value={scale} onChange={setScale} options={[['abs', 'Total'], ['share', 'Share']]} />
        </div>
        <Stacked rows={rows} metric={metric} group={group} scale={scale} from={from} now={now} range={range} />
      </div>

      <div className="usage-grid">
        <div className="usage-card">
          <div className="card-head"><span className="card-title">Token mix</span></div>
          <Mix t={total} />
        </div>
        <div className="usage-card">
          <div className="card-head"><span className="card-title">When you work</span><span className="card-note">{metric === 'cost' ? 'API value' : metric} by hour, local time</span></div>
          <Heatmap rows={rows} metric={metric} color={tab === 'all' ? providerColor.all : providerColor[tab]} />
        </div>
      </div>

      <div className="usage-card">
        <div className="card-head">
          <span className="card-title">Breakdown</span>
          <Seg value={tableBy} onChange={setTableBy} options={[['model', 'Model'], ['day', 'Day'], ['account', 'Account']]} />
        </div>
        <Table rows={rows} by={tableBy} metric={metric} credName={(id) => credName(id)} />
      </div>

      <p className="usage-foot">
        Cost is what the same tokens would cost at API list prices; subscriptions don't bill per token. Gemini is priced from
        third-party trackers, since Google doesn't list it yet. Agent time adds up every session, so sessions running at the
        same time each count.
      </p>
    </section>
  )
}

function Accounts({ rows, metric, total, label, sessions }: {
  rows: UsageRow[]; metric: Metric; total: number; label: (id: string, p: ProviderId) => string; sessions: (cred: string) => number
}) {
  const by = new Map<string, { p: ProviderId; t: Totals }>()
  for (const r of rows) {
    const e = by.get(r[1]) ?? { p: r[2], t: empty() }
    addRow(e.t, r)
    by.set(r[1], e)
  }
  const list = [...by].sort((a, b) => metricOf(b[1].t, metric) - metricOf(a[1].t, metric))
  if (!list.length) return <div className="usage-empty">No use in this range.</div>
  return (
    <div className="accts">
      {list.map(([id, { p, t }]) => {
        const v = metricOf(t, metric)
        const share = total > 0 ? v / total : 0
        // conversations from before Antigravity logged usage only have steps
        const noTokens = !t.tokens && t.messages > 0
        return (
          <div key={id} className="acct" style={{ '--c': providerColor[p] } as React.CSSProperties}>
            <span className="acct-icon"><ProviderIcon id={p} size={13} /></span>
            <span className="acct-name">{label(id, p)}</span>
            <span className="acct-dim">{sessions(id)} sessions</span>
            <span className="acct-bar"><i style={{ width: `${share * 100}%` }} /></span>
            <span className="acct-share">{(share * 100).toFixed(0)}%</span>
            <span className="acct-num" title={noTokens ? 'No token counts logged' : undefined}>{noTokens ? `${t.messages.toLocaleString("en-US")} steps` : fmtTokens(t.tokens)}</span>
            <span className="acct-num">{t.tokens && t.unpriced < t.tokens ? fmtCost(t.cost) : '—'}</span>
            <span className="acct-num">{fmtHours(t.ms / HOUR)}</span>
          </div>
        )
      })}
    </div>
  )
}

function Stacked({ rows, metric, group, scale, from, now, range }: {
  rows: UsageRow[]; metric: Metric; group: Group; scale: Scale; from: number; now: number; range: Range
}) {
  const [hover, setHover] = useState<number | null>(null)
  const svg = useRef<SVGSVGElement>(null)
  const size = BUCKET_MS[range]
  const { buckets, keys, colors, labels } = useMemo(() => {
    // series: providers, or the top models (the rest grouped)
    const totals = new Map<string, number>()
    const keyOf = (r: UsageRow) => (group === 'provider' ? r[2] : r[3])
    for (const r of rows) totals.set(keyOf(r), (totals.get(keyOf(r)) ?? 0) + rowValue(r, metric))
    let keys = [...totals].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([k]) => k)
    const other = group === 'model' && keys.length > 7
    if (other) keys = [...keys.slice(0, 6), 'other']
    const top = new Set(keys)
    const providerOf = new Map(rows.map((r) => [r[3], r[2]]))
    // models take shades of their provider's color
    const colors: Record<string, string> = {}
    const seen: Record<string, number> = {}
    for (const k of keys) {
      if (group === 'provider') colors[k] = providerColor[k as ProviderId]
      else if (k === 'other') colors[k] = '#6b6964'
      else {
        const p = providerOf.get(k)!
        const i = (seen[p] = (seen[p] ?? -1) + 1)
        colors[k] = shade(providerColor[p], [0, 0.35, -0.3, 0.6, -0.5][i % 5])
      }
    }
    const labels: Record<string, string> = Object.fromEntries(keys.map((k) => [k, group === 'provider' ? providerLabel[k as ProviderId] : k === 'other' ? 'Other' : modelLabel(k)]))
    const first = bucketStart(from, size)
    const buckets: { t: number; v: Record<string, number> }[] = []
    for (let t = first; t <= now; t = size < DAY ? t + size : bucketStart(t + DAY + 2 * HOUR, size)) buckets.push({ t, v: {} })
    const index = (t: number) => {
      let lo = 0, hi = buckets.length - 1
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1
        if (buckets[mid].t <= t) lo = mid
        else hi = mid - 1
      }
      return lo
    }
    for (const r of rows) {
      const k = top.has(keyOf(r)) ? keyOf(r) : 'other'
      const b = buckets[index(r[0])]
      b.v[k] = (b.v[k] ?? 0) + rowValue(r, metric)
    }
    return { buckets, keys, colors, labels }
  }, [rows, metric, group, from, now, size])

  const W = 1000, H = 190
  const n = buckets.length
  const sums = buckets.map((b) => keys.reduce((s, k) => s + (b.v[k] ?? 0), 0))
  const max = scale === 'share' ? 1 : Math.max(...sums, 0) || 1
  const x = (i: number) => (n <= 1 ? 0 : (i / (n - 1)) * W)
  const y = (v: number) => H - (v / max) * H
  // stack bottom to top in key order
  const layers = keys.map((k, ki) => {
    const lo: number[] = [], hi: number[] = []
    buckets.forEach((b, i) => {
      const norm = scale === 'share' ? sums[i] || 1 : 1
      const below = keys.slice(0, ki).reduce((s, kk) => s + (b.v[kk] ?? 0), 0) / norm
      lo.push(below)
      hi.push(below + (b.v[k] ?? 0) / norm)
    })
    const top = hi.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('')
    const bottom = lo.map((v, i) => `L${x(n - 1 - i).toFixed(1)},${y(lo[n - 1 - i]).toFixed(1)}`).join('')
    return { k, d: `${top}${bottom}Z` }
  })
  const tickFmt = (t: number) => {
    const d = new Date(t)
    if (range === '24h') return `${d.getHours()}:00`
    return `${d.getMonth() + 1}/${d.getDate()}`
  }
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(f * (n - 1)))
  const onMove = (e: React.MouseEvent) => {
    const r = svg.current!.getBoundingClientRect()
    setHover(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left) / r.width) * (n - 1)))))
  }
  const hb = hover != null ? buckets[hover] : null

  if (!keys.length) return <div className="usage-empty">No {metric === 'tokens' ? 'tokens' : metric === 'cost' ? 'priced tokens' : 'activity'} in this range.</div>
  return (
    <div className="stacked">
      <div className="stacked-legend">
        {keys.map((k) => <span key={k}><i style={{ background: colors[k] }} />{labels[k]}</span>)}
        <span className="stacked-max">{scale === 'share' ? '100%' : `peak ${fmtMetric(max, metric)} / ${size >= DAY ? 'day' : size === HOUR ? 'hour' : `${size / HOUR}h`}`}</span>
      </div>
      <div className="stacked-plot" onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        <svg ref={svg} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
          {[0.25, 0.5, 0.75].map((f) => <line key={f} x1={0} x2={W} y1={H * f} y2={H * f} className="grid" />)}
          {layers.map((l) => <path key={l.k} d={l.d} fill={colors[l.k]} fillOpacity={0.78} />)}
          {hover != null && <line x1={x(hover)} x2={x(hover)} y1={0} y2={H} className="cursor" />}
        </svg>
        {hb && (
          <div className="tip stacked-tip" style={{ left: `${(x(hover!) / W) * 100}%`, transform: `translateX(${hover! > n / 2 ? '-105%' : '5%'})` }}>
            <div className="tip-time">{size >= DAY ? new Date(hb.t).toDateString() : `${new Date(hb.t).toLocaleString([], { weekday: 'short', hour: 'numeric' })}`}</div>
            <div className="tip-value">{fmtMetric(sums[hover!], metric)}</div>
            {keys.filter((k) => hb.v[k]).map((k) => (
              <div key={k} className="tip-row">
                <i style={{ background: colors[k] }} />{labels[k]}
                <b>{scale === 'share' ? `${((hb.v[k] / (sums[hover!] || 1)) * 100).toFixed(0)}%` : fmtMetric(hb.v[k], metric)}</b>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="stacked-axis">{ticks.map((i, j) => <span key={j}>{tickFmt(buckets[i].t)}</span>)}</div>
    </div>
  )
}

function Mix({ t }: { t: Totals }) {
  const parts: [string, number, string][] = [
    ['Cache read', t.read, '#5d8fd6'],
    ['Cache write', t.write, '#b38ce0'],
    ['Uncached input', t.input, '#e0a458'],
    ['Output', t.output, '#4cc38a'],
  ]
  const sum = parts.reduce((s, p) => s + p[1], 0)
  const hit = t.read + t.write + t.input > 0 ? t.read / (t.read + t.write + t.input) : 0
  if (!sum) return <div className="usage-empty">No token counts in this range.</div>
  return (
    <div className="mix">
      <div className="mix-bar">{parts.map(([k, v, c]) => <i key={k} style={{ width: `${(v / sum) * 100}%`, background: c }} title={k} />)}</div>
      <div className="mix-legend">
        {parts.map(([k, v, c]) => (
          <div key={k}><span><i style={{ background: c }} />{k}</span><b>{fmtTokens(v)}</b><em>{((v / sum) * 100).toFixed(1)}%</em></div>
        ))}
      </div>
      <div className="mix-stats">
        <div><span>Cache hit rate</span><b>{(hit * 100).toFixed(1)}%</b></div>
        <div><span>Saved by caching</span><b>{fmtCost(t.savings)}</b></div>
        <div><span>Output per message</span><b>{t.messages ? fmtTokens(t.output / t.messages) : '—'}</b></div>
        {t.unpriced > 0 && <div><span>Tokens with no price</span><b>{fmtTokens(t.unpriced)}</b></div>}
      </div>
    </div>
  )
}

function Heatmap({ rows, metric, color }: { rows: UsageRow[]; metric: Metric; color: string }) {
  const grid = Array.from({ length: 7 }, () => new Array<number>(24).fill(0))
  for (const r of rows) {
    const d = new Date(r[0])
    grid[(d.getDay() + 6) % 7][d.getHours()] += rowValue(r, metric)
  }
  const max = Math.max(...grid.flat()) || 1
  return (
    <div className="heat">
      {grid.map((row, i) => (
        <div key={i} className="heat-row">
          <span className="heat-day">{WEEKDAYS[i]}</span>
          {row.map((v, h) => (
            <i key={h} title={`${WEEKDAYS[i]} ${h}:00 · ${fmtMetric(v, metric)}`} style={{ background: v ? color : undefined, opacity: v ? 0.15 + 0.85 * (v / max) : undefined }} />
          ))}
        </div>
      ))}
      <div className="heat-row heat-axis"><span className="heat-day" />{[0, 6, 12, 18].map((h) => <span key={h} style={{ gridColumn: `${h + 2} / span 6` }}>{h}:00</span>)}</div>
    </div>
  )
}

function Table({ rows, by, metric, credName }: { rows: UsageRow[]; by: TableBy; metric: Metric; credName: (id: string) => string }) {
  const [all, setAll] = useState(false)
  const m = new Map<string, { key: string; label: string; p: ProviderId; t: Totals; order: number }>()
  for (const r of rows) {
    const day = new Date(r[0])
    day.setHours(0, 0, 0, 0)
    const key = by === 'model' ? `${r[2]}:${modelLabel(r[3])}` : by === 'day' ? String(day.getTime()) : r[1]
    const label = by === 'model' ? modelLabel(r[3]) : by === 'day' ? day.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) : `${providerLabel[r[2]]} · ${credName(r[1])}`
    const e = m.get(key) ?? { key, label, p: r[2], t: empty(), order: by === 'day' ? -day.getTime() : 0 }
    addRow(e.t, r)
    m.set(key, e)
  }
  const list = [...m.values()].sort((a, b) => (by === 'day' ? a.order - b.order : metricOf(b.t, metric) - metricOf(a.t, metric)))
  const shown = all ? list : list.slice(0, 12)
  if (!list.length) return <div className="usage-empty">Nothing to break down.</div>
  return (
    <div className="utable">
      <div className="utable-row utable-head">
        <span>{by === 'model' ? 'Model' : by === 'day' ? 'Day' : 'Account'}</span>
        <span>Tokens</span><span>Cost</span><span>Time</span><span>Cache hit</span><span>Tokens / hour</span>
      </div>
      {shown.map((e) => {
        const inTok = e.t.read + e.t.write + e.t.input
        const hrs = e.t.ms / HOUR
        return (
          <div key={e.key} className="utable-row">
            <span className="utable-name">{by !== 'day' && <ProviderIcon id={e.p} size={12} />}{e.label}</span>
            <span>{e.t.tokens ? fmtTokens(e.t.tokens) : '—'}</span>
            <span>{e.t.tokens && e.t.unpriced < e.t.tokens ? fmtCost(e.t.cost) : '—'}</span>
            <span>{hrs ? fmtHours(hrs) : '—'}</span>
            <span>{inTok ? `${((e.t.read / inTok) * 100).toFixed(0)}%` : '—'}</span>
            <span>{hrs >= 0.1 && e.t.tokens ? fmtTokens(e.t.tokens / hrs) : '—'}</span>
          </div>
        )
      })}
      {list.length > 12 && <button className="sessions-more" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${list.length}`}</button>}
    </div>
  )
}
