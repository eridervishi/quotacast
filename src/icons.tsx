import type { ProviderId } from './data/types'

// Simple hand-drawn stand-ins for each provider, sized to sit next to a label.
type P = { size?: number }

export function AllIcon({ size = 14 }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3 3 8l9 5 9-5-9-5Z" />
      <path d="m3 13 9 5 9-5" />
    </svg>
  )
}

export function ClaudeIcon({ size = 14 }: P) {
  const rays = 12
  const lines = Array.from({ length: rays }, (_, i) => {
    const a = (i / rays) * Math.PI * 2 + 0.13
    const r1 = 1.6
    const r2 = i % 2 ? 10.2 : 11.2
    return <line key={i} x1={12 + Math.cos(a) * r1} y1={12 + Math.sin(a) * r1} x2={12 + Math.cos(a) * r2} y2={12 + Math.sin(a) * r2} />
  })
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" stroke="#d97757" strokeWidth="2.1" strokeLinecap="round">
      {lines}
    </svg>
  )
}

export function AntigravityIcon({ size = 14 }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24">
      <defs>
        <linearGradient id="ag" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stopColor="#3b82f6" />
          <stop offset="0.45" stopColor="#22c55e" />
          <stop offset="0.75" stopColor="#facc15" />
          <stop offset="1" stopColor="#ef4444" />
        </linearGradient>
      </defs>
      <path d="M2.5 21.5C5.5 20 8.5 3 12 3s6.5 17 9.5 18.5c-2.5.6-4.6-1.6-6-5.2-.9-2.3-2-3.4-3.5-3.4s-2.6 1.1-3.5 3.4c-1.4 3.6-3.5 5.8-6 5.2z" fill="url(#ag)" />
    </svg>
  )
}

export function CodexIcon({ size = 14 }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24">
      <rect x="0.5" y="0.5" width="23" height="23" rx="5.5" fill="#fff" />
      <circle cx="12" cy="12.4" r="8" fill="#6366f1" />
      <circle cx="10.5" cy="11" r="6" fill="#818cf8" opacity="0.8" />
      <path d="M8.6 9.8l2.3 2.1-2.3 2.1M12.4 14.6h3" stroke="#fff" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** the app's mark: a gauge on a gradient tile (also public/logo.svg and the app icon) */
export function Logo({ size = 22 }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden>
      <defs>
        <linearGradient id="logo-bg" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#5cc8ff" />
          <stop offset="1" stopColor="#7b6cff" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="15" fill="url(#logo-bg)" />
      <path d="M16.7 43.2a18 18 0 1 1 30.6 0" fill="none" stroke="#fff" strokeOpacity="0.35" strokeWidth="6" strokeLinecap="round" />
      <path d="M16.7 43.2a18 18 0 0 1 22.3-25.8" fill="none" stroke="#fff" strokeWidth="6" strokeLinecap="round" />
      <path d="M32 34 41 24" stroke="#fff" strokeWidth="4.5" strokeLinecap="round" />
      <circle cx="32" cy="34" r="4" fill="#fff" />
    </svg>
  )
}

export function ProviderIcon({ id, size }: { id: ProviderId | 'all'; size?: number }) {
  switch (id) {
    case 'all': return <AllIcon size={size} />
    case 'claude': return <ClaudeIcon size={size} />
    case 'antigravity': return <AntigravityIcon size={size} />
    case 'codex': return <CodexIcon size={size} />
  }
}

/** chart and accent color per provider; "all" is a neutral light tone */
export const providerColor: Record<ProviderId | 'all', string> = {
  all: '#e8eaee',
  claude: '#e17c60',
  antigravity: '#4cc38a',
  codex: '#8b8ffb',
}

export const providerLabel: Record<ProviderId, string> = {
  claude: 'Claude',
  antigravity: 'Antigravity',
  codex: 'Codex',
}
