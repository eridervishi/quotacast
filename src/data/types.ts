export type ProviderId = 'claude' | 'codex' | 'antigravity'

export interface QuotaWindow {
  /** "7-day limit", "5-hour limit", "7-day Fable 5" */
  label: string
  /** remaining percent, 0..100 */
  remaining: number
  /** epoch ms of next reset; null = "No reset pending" */
  resetsAt: number | null
  /** model-specific windows render dimmed */
  secondary?: boolean
}

export interface Credential {
  id: string
  /** account name shown in the row: the config folder or login it came from */
  name: string
  email?: string
  provider: ProviderId
  /** false = listed but quota not loaded */
  loaded: boolean
  lastSeen: number
  windows: QuotaWindow[]
  /** epoch ms the credential is usable again; shown as red "back in …" */
  cooldownUntil?: number | null
  /** why quota isn't loaded, e.g. an expired token */
  note?: string
}

export interface SeriesPoint {
  t: number
  v: number
}

export interface Snapshot {
  /** when the data was read (the demo pins its own) */
  now: number
  credentials: Credential[]
  /** total credential count, including ones that failed to load */
  totalCredentials: number
  /** pool history per provider (percent points summed across accounts) */
  history: Partial<Record<ProviderId, SeriesPoint[]>>
  /** per-session usage */
  sessions?: SessionUsage[]
  /** burn rate in percent-points per hour per provider, for each window */
  burn: Partial<Record<ProviderId, Partial<Record<BurnWindow, number>>>>
  tab: ProviderId | 'all'
  burnWindow: BurnWindow
}

export type BurnWindow = '1h' | '3h' | '6h' | '24h'

/** how much of an account's quota one session (T3 thread, CLI or app conversation) used */
export interface SessionUsage {
  id: string
  credId: string
  provider: ProviderId
  title: string
  /** working folder, when the log records it */
  project?: string
  source: 'T3' | 'CLI' | 'App'
  lastActive: number
  /** percentage points of the account's weekly quota, this weekly window */
  week: number
  /** the same over the last 24 hours */
  day: number
}

/** one hour of one account's use of one model:
 *  [hour start, credential id, provider, model, uncached input, cache write 5m, cache write 1h,
 *   cache read, output, messages (Antigravity: steps), active ms] */
export type UsageRow = [number, string, ProviderId, string, number, number, number, number, number, number, number]

/** token and time use over the last 90 days, from local logs (local mode only) */
export interface UsageData {
  now: number
  rows: UsageRow[]
  /** [credential id, provider, first active, last active] per session */
  sessions: [string, ProviderId, number, number][]
  /** true while the first scan is still running */
  building: boolean
}
