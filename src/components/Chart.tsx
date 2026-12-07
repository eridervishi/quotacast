import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { SeriesPoint } from '../data/types'
import { DAY, dayClock, monthDay } from '../format'
import { valueAt } from '../data/series'

/** a labelled checkpoint on the chart: a projected reset, the pool running dry, ... */
export interface Mark {
  t: number
  v: number
  label: string
  kind: 'reset' | 'empty' | 'low' | 'past-reset'
}

/** one extra series to read out in the hover tooltip (e.g. each provider under All) */
export interface Breakdown {
  label: string
  color: string
  history: SeriesPoint[]
  projection: SeriesPoint[]
}

interface Props {
  history: SeriesPoint[]
  projection: SeriesPoint[]
  now: number
  t0: number
  t1: number
  yMax: number
  /** draw drain rate instead of remaining */
  mode: 'remaining' | 'drain'
  /** line color; defaults to the accent */
  color?: string
  /** checkpoints and hover readout */
  annotate?: boolean
  marks?: Mark[]
  breakdown?: Breakdown[]
}

const GEOM = { h: 220, left: 40, right: 12, top: 10, bottom: 28, yLabelX: 32 }
// annotated charts get a taller plot and a rail above it for checkpoint labels
const RAIL = 30

export function Chart(p: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const uid = useId().replace(/:/g, '')
  const [w, setW] = useState(776)
  const [hoverX, setHoverX] = useState<number | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    setW(el.clientWidth)
    return () => ro.disconnect()
  }, [])

  const g = p.annotate ? { ...GEOM, h: GEOM.h + 70, top: GEOM.top + RAIL } : GEOM
  const pw = w - g.left - g.right
  const ph = g.h - g.top - g.bottom
  const x = (t: number) => g.left + ((t - p.t0) / (p.t1 - p.t0)) * pw
  const tAt = (px: number) => p.t0 + ((px - g.left) / pw) * (p.t1 - p.t0)
  const y = (v: number) => g.top + ph - (Math.max(0, v) / p.yMax) * ph
  const path = (pts: SeriesPoint[]) =>
    pts.map((pt, i) => `${i ? 'L' : 'M'}${x(pt.t).toFixed(2)},${y(pt.v).toFixed(2)}`).join('')

  const hist = p.history.filter((pt) => pt.t >= p.t0 && pt.t <= p.now)
  const proj = p.projection.filter((pt) => pt.t <= p.t1)
  const all = [...hist, ...proj]
  const area = all.length
    ? `${path(all)}L${x(all[all.length - 1].t).toFixed(2)},${y(0)}L${x(all[0].t).toFixed(2)},${y(0)}Z`
    : ''

  const yTicks = [0, 0.25, 0.5, 0.75, 1]

  // x ticks: every half day, day or two days depending on the span, edge labels pinned inside
  const xLabels: { x: number; text: string; anchor: 'start' | 'middle' | 'end' }[] = []
  const span = (p.t1 - p.t0) / DAY
  const stepDays = span <= 2 ? 0.5 : span <= 4 ? 1 : 2
  const n = Math.round(span / stepDays)
  for (let i = 0; i <= n; i++) {
    const t = p.t0 + i * stepDays * DAY
    xLabels.push({ x: x(t), text: stepDays < 1 ? dayClock(t) : monthDay(t), anchor: i === 0 ? 'start' : i === n ? 'end' : 'middle' })
  }

  const nowX = x(p.now)
  const nowV = hist.length ? hist[hist.length - 1].v : proj[0]?.v ?? 0
  const gid = `fill-${uid}`
  const lineStyle = p.color ? ({ '--line': p.color } as React.CSSProperties) : undefined

  // checkpoint labels sit on two rows of the rail, left to right, skipping a row when it would overlap
  const placed: { m: Mark; x: number; row: number; w: number }[] = []
  if (p.annotate && p.mode === 'remaining') {
    const rowEnd = [nowX + 32, -Infinity]
    for (const m of [...(p.marks ?? [])].filter((m) => m.t >= p.t0 && m.t <= p.t1).sort((a, b) => a.t - b.t)) {
      const mw = m.label.length * 5.6 + 8
      let lx = Math.min(Math.max(x(m.t), g.left + mw / 2), g.left + pw - mw / 2)
      const row = rowEnd.findIndex((end) => lx - mw / 2 > end + 6)
      if (row < 0) continue
      rowEnd[row] = lx + mw / 2
      placed.push({ m, x: lx, row, w: mw })
    }
  }

  // hover readout
  const ht = hoverX == null ? null : tAt(hoverX)
  const readout = (h: SeriesPoint[], pr: SeriesPoint[], t: number) => (t <= p.now ? valueAt(h, t) : valueAt(pr, t))
  const hv = ht == null ? null : readout(p.history, proj, ht)
  const fmt = (v: number) => (p.mode === 'remaining' ? `${Math.round(v)}%` : `${v.toFixed(1)}%/h`)

  const onMove = (e: React.PointerEvent) => {
    if (!p.annotate) return
    const r = (e.currentTarget as SVGElement).getBoundingClientRect()
    const px = e.clientX - r.left
    setHoverX(px < g.left || px > g.left + pw ? null : px)
  }

  return (
    <div ref={ref} className={`chart${p.annotate ? ' annotated' : ''}`} style={{ height: g.h, ...lineStyle }}>
      <svg width={w} height={g.h} onPointerMove={onMove} onPointerLeave={() => setHoverX(null)}>
        <defs>
          <linearGradient id={gid} x1="0" y1={g.top} x2="0" y2={g.top + ph} gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="var(--line)" stopOpacity={0.28} />
            <stop offset="1" stopColor="var(--line)" stopOpacity={0} />
          </linearGradient>
        </defs>
        {yTicks.map((f) => (
          <g key={f}>
            <line className="grid" x1={g.left} x2={g.left + pw} y1={y(f * p.yMax)} y2={y(f * p.yMax)} />
            <text className="axis" x={g.yLabelX} y={y(f * p.yMax)} textAnchor="end" dominantBaseline="central">
              {p.mode === 'drain' && p.annotate ? `${Math.round(f * p.yMax)}/h` : `${Math.round(f * p.yMax)}%`}
            </text>
          </g>
        ))}
        {xLabels.map((l) => (
          <text key={l.text + l.x} className="axis xaxis" x={l.x} y={g.h - 8.5} textAnchor={l.anchor} dominantBaseline="central">
            {l.text}
          </text>
        ))}
        {area && <path d={area} fill={`url(#${gid})`} />}
        <path d={path(hist)} className="line" />
        <path d={path(proj)} className="line proj" />
        <line className="now-line" x1={nowX} x2={nowX} y1={g.top - 3 - (p.annotate ? RAIL : 0)} y2={g.top + ph} />
        <text className="now-label" x={nowX + 5.5} y={g.top + 7.5 - (p.annotate ? RAIL : 0)} dominantBaseline="central">Now</text>
        {p.annotate && <circle cx={nowX} cy={y(nowV)} r={3.5} className="now-dot" />}
        {placed.map(({ m, x: lx, row }) => {
          const ly = g.top - RAIL + 7 + row * 13
          return (
            <g key={`${m.kind}${m.t}`} className={`mark mark-${m.kind}`}>
              <line x1={x(m.t)} x2={x(m.t)} y1={ly + 6} y2={y(m.v)} />
              <circle cx={x(m.t)} cy={y(m.v)} r={3.2} />
              <text x={lx} y={ly} textAnchor="middle" dominantBaseline="central">{m.label}</text>
            </g>
          )
        })}
        {hoverX != null && ht != null && (
          <g className="scrub">
            <line x1={hoverX} x2={hoverX} y1={g.top} y2={g.top + ph} />
            {hv != null && <circle cx={hoverX} cy={y(hv)} r={4} />}
            {p.mode === 'remaining' && p.breakdown?.map((b) => {
              const v = readout(b.history, b.projection, ht)
              return v == null ? null : <circle key={b.label} cx={hoverX} cy={y(v)} r={2.6} style={{ fill: b.color }} />
            })}
          </g>
        )}
      </svg>
      {hoverX != null && ht != null && (
        <div className={`tip${hoverX > w - 200 ? ' left' : ''}`} style={{ left: hoverX, top: g.top }}>
          <div className="tip-time">
            {dayClock(ht)} · {monthDay(ht)}
            <span className="tip-tag">{ht <= p.now ? 'recorded' : 'projected'}</span>
          </div>
          {hv != null && <div className="tip-value">{fmt(hv)}<span>{p.mode === 'remaining' ? ` of ${p.yMax}%` : ' burn'}</span></div>}
          {p.mode === 'remaining' &&
            p.breakdown?.map((b) => {
              const v = readout(b.history, b.projection, ht)
              return v == null ? null : (
                <div key={b.label} className="tip-row">
                  <i style={{ background: b.color }} />
                  {b.label}
                  <b>{Math.round(v)}%</b>
                </div>
              )
            })}
        </div>
      )}
    </div>
  )
}

