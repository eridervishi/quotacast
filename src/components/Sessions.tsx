import { useState } from 'react'
import type { Credential, ProviderId, SessionUsage } from '../data/types'
import { ProviderIcon, providerColor, providerLabel } from '../icons'

const ago = (t: number, now: number) => {
  const m = Math.max(0, Math.round((now - t) / 60_000))
  if (m < 60) return `${m}m ago`
  if (m < 48 * 60) return `${Math.floor(m / 60)}h ago`
  return `${Math.floor(m / 1440)}d ago`
}

const CLI: Partial<Record<ProviderId, string>> = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity CLI' }
const sourceLabel = (s: SessionUsage) =>
  s.source === 'T3' ? 'T3 thread' : s.source === 'App' ? `${providerLabel[s.provider]} app` : CLI[s.provider] ?? providerLabel[s.provider]

/** which T3 threads / CLI sessions / app conversations used the quota */
export function Sessions({ sessions, tab, creds, now }: { sessions: SessionUsage[]; tab: ProviderId | 'all'; creds: Credential[]; now: number }) {
  const [period, setPeriod] = useState<'week' | 'day'>('week')
  const [all, setAll] = useState(false)
  const list = sessions
    .filter((s) => (tab === 'all' || s.provider === tab) && s[period] >= 0.1)
    .sort((a, b) => b[period] - a[period])
  const top = list[0]?.[period] ?? 1
  const shown = all ? list : list.slice(0, 8)
  // name the account only when a provider has more than one
  const multi = new Set(creds.map((c) => c.provider).filter((p, i, a) => a.indexOf(p) !== i))
  const account = (s: SessionUsage) => creds.find((c) => c.id === s.credId)?.name
  const estimated = list.some((s) => s.provider !== 'codex')

  return (
    <section className="sessions">
      <div className="sessions-head">
        <span className="sessions-title">Usage by session</span>
        <div className="seg">
          <button className={period === 'week' ? 'on' : ''} onClick={() => setPeriod('week')}>This week</button>
          <button className={period === 'day' ? 'on' : ''} onClick={() => setPeriod('day')}>Last 24h</button>
        </div>
        {estimated && <span className="sessions-hint">Claude and Antigravity are split by activity; Codex is exact</span>}
      </div>
      {!list.length && <div className="sessions-empty">No usage recorded {period === 'week' ? 'this week' : 'in the last 24 hours'}.</div>}
      {shown.map((s) => (
        <div key={`${s.credId}:${s.id}`} className="session" style={{ '--c': providerColor[s.provider] } as React.CSSProperties}>
          <span className="session-icon"><ProviderIcon id={s.provider} size={13} /></span>
          <div className="session-main">
            <div className="session-title" title={s.title}>{s.title}</div>
            <div className="session-sub">
              {[s.project, sourceLabel(s), multi.has(s.provider) ? account(s) : null, ago(s.lastActive, now)]
                .filter((x, i, all) => x && all.indexOf(x) === i)
                .join(' · ')}
            </div>
          </div>
          <div className="session-use">
            <span className="session-pct">{s[period].toFixed(1)}%</span>
            <span className="session-bar"><i style={{ width: `${Math.max(2, (s[period] / top) * 100)}%` }} /></span>
          </div>
        </div>
      ))}
      {list.length > 8 && (
        <button className="sessions-more" onClick={() => setAll(!all)}>{all ? 'Show top 8' : `Show all ${list.length}`}</button>
      )}
    </section>
  )
}
