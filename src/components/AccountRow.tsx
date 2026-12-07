import { RotateCw } from 'lucide-react'
import type { Credential, QuotaWindow } from '../data/types'
import { dayClock, lastSeen, span, usableIn } from '../format'
import { ProviderIcon, providerLabel } from '../icons'

function Bar({ w, now, dim }: { w: QuotaWindow; now: number; dim: boolean }) {
  return (
    <div className={`quota${dim ? ' dim' : ''}${w.secondary ? ' secondary' : ''}`}>
      <div className="quota-head">
        <span className="quota-label">{w.label}</span>
        <span className="quota-pct">{Math.round(w.remaining)}%</span>
      </div>
      <div className="track">
        <div className="fill" style={{ width: `${w.remaining}%` }} />
      </div>
      <div className="quota-reset">
        {w.resetsAt ? (
          <>
            <span className="rel">resets in {span(w.resetsAt, now)}</span>
            <span className="stamp"> · {dayClock(w.resetsAt)}</span>
          </>
        ) : (
          <span className="none">Not started</span>
        )}
      </div>
    </div>
  )
}

export function AccountRow({ c, now, showEmail, onRefresh }: { c: Credential; now: number; showEmail: boolean; onRefresh?: () => void }) {
  const blocked = c.cooldownUntil != null && c.cooldownUntil > now
  return (
    <div className={`row${blocked ? ' blocked' : ''}`}>
      <div className="row-id">
        <div className="row-name">
          <span className="row-icon">
            <ProviderIcon id={c.provider} size={13} />
          </span>
          <span className="mono name">{showEmail && c.email ? c.email : c.name}</span>
        </div>
        <div className="row-sub">
          {providerLabel[c.provider]}
          {blocked && (
            <>
              <span className="sep"> · </span>
              <span className="red">{usableIn(c.cooldownUntil!, now)}</span>
            </>
          )}
        </div>
        <div className="row-sub">
          Checked {lastSeen(c.lastSeen)}
          {c.loaded && c.note && <span className="warn" title={c.note}> · {c.note}</span>}
        </div>
      </div>
      <div className="row-bars">
        {c.loaded ? (
          c.windows.map((w) => (
            // a cooled-down account only highlights the window that blocks it
            <Bar key={w.label} w={w} now={now} dim={blocked && w.remaining > 0} />
          ))
        ) : (
          <div className="row-unloaded">{c.note ?? 'Not loaded'}</div>
        )}
      </div>
      <div className="row-actions">
        <div className="actions">
          <button className="link" onClick={onRefresh}>
            <RotateCw size={12} strokeWidth={1.75} /> Recheck
          </button>
        </div>
      </div>
    </div>
  )
}
