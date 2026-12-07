// Local collector: reads the logins Claude Code, Codex and Antigravity already keep on
// this Mac and asks each provider for current usage. Used by the Vite dev server
// (server/local.ts) and the desktop app (electron/main.ts).
//
// It never refreshes tokens. Claude and Codex rotate refresh tokens, so refreshing here
// would sign the real apps out. Instead it re-reads whatever token the app holds now; if
// that has expired, the credential shows as not loaded until the app is used again.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFile, chmod, copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { readdirSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Credential, QuotaWindow } from '../src/data/types'
import { createSeeder, type Sample } from './seed'
import type { SessionUsage } from './sessions'
import { createUsage } from './usage'

const run = promisify(execFile)
const HOME = homedir()
const POLL_MS = 5 * 60_000
const MIN_GAP_MS = 60_000
const TIMEOUT = 20_000

type Result = Credential

// ---- Claude ---------------------------------------------------------------

/** Claude Code stores ~/.claude in "Claude Code-credentials" and any other config dir in
 *  "Claude Code-credentials-<first 8 hex of sha256(dir)>". */
async function claudeLogins() {
  const dirs = (await readdir(HOME)).filter((n) => /^\.claude(-[\w.-]+)?$/.test(n))
  return dirs.map((n) => {
    const dir = join(HOME, n)
    const svc = n === '.claude' ? 'Claude Code-credentials' : `Claude Code-credentials-${createHash('sha256').update(dir).digest('hex').slice(0, 8)}`
    return { name: n === '.claude' ? 'default' : n.slice(1), svc, dir }
  })
}

async function keychain(svc: string): Promise<string | null> {
  try {
    return (await run('security', ['find-generic-password', '-s', svc, '-w'])).stdout.trim()
  } catch {
    return null
  }
}

interface ClaudeWindow { utilization: number; resets_at: string | null }
const claudeModelLabel = (k: string) =>
  '7-day ' + k.slice('seven_day_'.length).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())

/** last good reading per credential, and when a rate-limited one may be asked again */
const lastGood = new Map<string, Result>()
const backoff = new Map<string, number>()

/** a failed or rate-limited request keeps the last good reading (with its old lastSeen)
 *  instead of blanking the account */
function fallback(base: Result, note: string): Result {
  const prev = lastGood.get(base.id)
  return prev ? { ...prev, note } : { ...base, note }
}

/** on 429, wait what the server asks, and at least 10 minutes */
function rateLimited(base: Result, res: Response): Result {
  const after = Number(res.headers.get('retry-after')) || 0
  const until = Date.now() + Math.max(after * 1000, 10 * 60_000)
  backoff.set(base.id, until)
  return fallback(base, `Rate limited, retrying ${new Date(until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`)
}

function good(r: Result): Result {
  lastGood.set(r.id, r)
  backoff.delete(r.id)
  return r
}

async function claude(name: string, svc: string, emails: Map<string, string>): Promise<Result | null> {
  const raw = await keychain(svc)
  if (!raw) return null
  const base: Result = { id: `claude:${name}`, name, provider: 'claude', loaded: false, lastSeen: Date.now(), windows: [] }
  const oauth = JSON.parse(raw).claudeAiOauth
  if (!oauth?.accessToken) return { ...base, note: 'Not signed in' }
  if (oauth.expiresAt < Date.now()) return { ...base, note: 'Token expired, open this Claude Code once' }
  if ((backoff.get(base.id) ?? 0) > Date.now()) return fallback(base, lastGood.get(base.id)?.note ?? 'Rate limited')
  const headers = { Authorization: `Bearer ${oauth.accessToken}`, 'anthropic-beta': 'oauth-2025-04-20' }
  const res = await fetch('https://api.anthropic.com/api/oauth/usage', { headers, signal: AbortSignal.timeout(TIMEOUT) }).catch(() => null)
  if (!res) return fallback(base, 'Usage request failed (no response)')
  if (res.status === 429) return rateLimited(base, res)
  if (!res.ok) return fallback(base, `Usage request failed (${res.status})`)
  const u = (await res.json()) as Record<string, ClaudeWindow | null>

  if (!emails.has(base.id)) {
    const p = await fetch('https://api.anthropic.com/api/oauth/profile', { headers, signal: AbortSignal.timeout(TIMEOUT) }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
    if (p?.account?.email) emails.set(base.id, p.account.email)
  }

  const win = (label: string, w: ClaudeWindow | null, secondary = false): QuotaWindow => ({
    label,
    remaining: w ? Math.max(0, Math.round(100 - w.utilization)) : 100,
    // a window that hasn't started yet has nothing to reset
    resetsAt: w?.resets_at && w.utilization > 0 ? Date.parse(w.resets_at) : null,
    secondary,
  })
  const windows = [win('7-day limit', u.seven_day), win('5-hour limit', u.five_hour)]
  for (const [k, v] of Object.entries(u)) {
    if (k.startsWith('seven_day_') && k !== 'seven_day_oauth_apps' && v && typeof v === 'object' && 'utilization' in v) {
      windows.push(win(claudeModelLabel(k), v, true))
    }
  }
  return good({ ...base, email: emails.get(base.id), loaded: true, windows, cooldownUntil: blockedUntil(windows) })
}

// ---- Codex ----------------------------------------------------------------

interface CodexWindow { used_percent: number; reset_at: number }
async function codex(): Promise<Result | null> {
  let auth
  try {
    auth = JSON.parse(await readFile(join(HOME, '.codex', 'auth.json'), 'utf8'))
  } catch {
    return null
  }
  const base: Result = { id: 'codex:default', name: 'default', provider: 'codex', loaded: false, lastSeen: Date.now(), windows: [] }
  const t = auth.tokens
  if (!t?.access_token) return { ...base, note: 'Not signed in with ChatGPT' }
  if ((backoff.get(base.id) ?? 0) > Date.now()) return fallback(base, lastGood.get(base.id)?.note ?? 'Rate limited')
  const res = await fetch('https://chatgpt.com/backend-api/wham/usage', {
    headers: { Authorization: `Bearer ${t.access_token}`, 'ChatGPT-Account-Id': t.account_id },
    signal: AbortSignal.timeout(TIMEOUT),
  }).catch(() => null)
  if (!res) return fallback(base, 'Usage request failed (no response)')
  if (res.status === 401) return { ...base, note: 'Token expired, open Codex once' }
  if (res.status === 429) return rateLimited(base, res)
  if (!res.ok) return fallback(base, `Usage request failed (${res.status})`)
  const u = await res.json()
  const win = (label: string, w: CodexWindow | null): QuotaWindow => ({
    label,
    remaining: w ? Math.max(0, Math.round(100 - w.used_percent)) : 100,
    resetsAt: w && w.used_percent > 0 ? w.reset_at * 1000 : null,
  })
  const windows = [win('7-day limit', u.rate_limit?.secondary_window), win('5-hour limit', u.rate_limit?.primary_window)]
  return good({ ...base, email: u.email, loaded: true, windows, cooldownUntil: blockedUntil(windows) })
}

// ---- Antigravity ----------------------------------------------------------

/** Antigravity's CLI reports limits with `usage --json` (1.5.22+), the same way T3 Code
 *  reads them. The CLI only finds a file token, so like T3 we run it in a throwaway home
 *  folder holding a copy of the token, then delete the folder. */
async function antigravityCli(): Promise<string | null> {
  const root = join(HOME, '.t3', 'tools', 'antigravity-acp')
  const found: { path: string; mtime: number }[] = []
  for (const platform of await readdir(root).catch(() => [])) {
    const versions = join(root, platform, 'versions')
    for (const v of await readdir(versions).catch(() => [])) {
      const bin = join(versions, v, 'antigravity')
      const st = await stat(bin).catch(() => null)
      if (st?.isFile()) found.push({ path: bin, mtime: st.mtimeMs })
    }
  }
  found.sort((a, b) => b.mtime - a.mtime)
  return found[0]?.path ?? null
}

async function antigravityToken(): Promise<string | null> {
  const t3 = join(HOME, '.t3', 'userdata', 'providers', 'antigravity')
  const candidates = (await readdir(t3).catch(() => [])).map((id) => join(t3, id, 'antigravity-acp', 'antigravity-oauth-token'))
  candidates.push(join(HOME, '.gemini', 'antigravity-cli', 'antigravity-oauth-token'))
  for (const c of candidates) if (await stat(c).catch(() => null)) return c
  return null
}

interface AgyBucket { id: string; window?: string; remaining_fraction?: number; reset_time?: string }
interface AgyUsage { status: string; command?: { data?: { groups?: { name?: string; buckets?: AgyBucket[] }[] } } }

async function antigravity(): Promise<Result | null> {
  const [bin, token] = await Promise.all([antigravityCli(), antigravityToken()])
  if (!bin && !token) return null
  const base: Result = { id: 'antigravity:default', name: 'default', provider: 'antigravity', loaded: false, lastSeen: Date.now(), windows: [] }
  if (!bin) return { ...base, note: 'Antigravity CLI not found (install it from T3 Code)' }
  if (!token) return { ...base, note: 'No Antigravity token file, sign in to Antigravity in T3 Code' }
  // the CLI would refresh an expired token in the throwaway folder, which can sign T3 out
  const expiry = await readFile(token, 'utf8').then((t) => Date.parse(JSON.parse(t).token?.expiry ?? ''), () => NaN)
  if (!(expiry > Date.now() + 60_000)) return fallback(base, 'Token expired, open Antigravity in T3 Code once')

  const home = await mkdtemp(join(tmpdir(), 'agy-home-'))
  try {
    const dir = join(home, '.gemini', 'antigravity-cli')
    await mkdir(dir, { recursive: true, mode: 0o700 })
    await copyFile(token, join(dir, 'antigravity-oauth-token'))
    await chmod(join(dir, 'antigravity-oauth-token'), 0o600)
    const { stdout } = await run(bin, ['usage', '--json'], {
      cwd: home,
      timeout: 30_000,
      env: { HOME: home, PATH: '/usr/bin:/bin', AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1' },
    })
    const u = JSON.parse(stdout) as AgyUsage
    if (u.status !== 'SUCCESS') return { ...base, note: 'Antigravity did not return limits' }
    const windows: QuotaWindow[] = []
    for (const g of u.command?.data?.groups ?? []) {
      const group = (g.name ?? 'Antigravity').replace(/ models?$/i, '').replace('Claude and GPT', 'Claude/GPT')
      for (const b of g.buckets ?? []) {
        if (typeof b.remaining_fraction !== 'number') continue
        const reset = Date.parse(b.reset_time ?? '')
        windows.push({
          label: `${b.window === '5h' ? '5-hour' : b.window === 'weekly' ? '7-day' : b.id} ${group}`,
          remaining: Math.round(b.remaining_fraction * 100),
          resetsAt: reset > 0 && b.remaining_fraction < 1 ? reset : null,
          secondary: !/^gemini/i.test(group),
        })
      }
    }
    if (!windows.length) return { ...base, note: 'Antigravity did not return limits' }
    // Gemini before Claude/GPT, weekly before 5-hour; the forecast treats windows[0] as the pool
    windows.sort((a, b) => Number(!!a.secondary) - Number(!!b.secondary) || Number(b.label.startsWith('7-day')) - Number(a.label.startsWith('7-day')))
    return good({ ...base, loaded: true, windows, cooldownUntil: blockedUntil(windows) })
  } catch (e) {
    const msg = String((e as { stderr?: string }).stderr ?? e)
    return fallback(base, /sign in/i.test(msg) ? 'Sign in to Antigravity in T3 Code' : 'Could not read Antigravity limits')
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}

/** where the Antigravity app, its CLI and T3 Code's Antigravity profiles keep conversations */
export function antigravityConversationDirs() {
  const dirs = ['antigravity', 'antigravity-acp', 'antigravity-cli'].map((d) => join(HOME, '.gemini', d, 'conversations'))
  const t3 = join(HOME, '.t3', 'userdata', 'providers', 'antigravity')
  try {
    for (const profile of readdirSync(t3)) dirs.push(join(t3, profile, 'antigravity-acp', 'conversations'))
  } catch {}
  return dirs
}

function blockedUntil(windows: QuotaWindow[]) {
  // only the main windows block an account; a capped per-model window (Antigravity's
  // Claude/GPT) leaves the rest usable
  const hit = windows.filter((w) => !w.secondary && w.remaining <= 0 && w.resetsAt).map((w) => w.resetsAt!)
  return hit.length ? Math.max(...hit) : null
}

// ---- collection + history -------------------------------------------------

export interface Snapshot { now: number; credentials: Result[]; history: Sample[]; sessions: SessionUsage[] }

export function createCollector(dataDir: string) {
  const historyPath = join(dataDir, 'history.jsonl')
  const emails = new Map<string, string>()
  const claudeDirs = new Map<string, string>()
  const seeder = createSeeder(dataDir, { claudeDirs, codexDir: join(HOME, '.codex'), agyDirs: antigravityConversationDirs() })
  const usage = createUsage(dataDir, { claudeDirs, codexDir: join(HOME, '.codex'), agyDirs: antigravityConversationDirs() })
  let last: { at: number; credentials: Result[] } | null = null
  let inflight: Promise<Result[]> | null = null
  const listeners = new Set<(s: Snapshot) => void>()

  // keep the last good readings across restarts, so a rate-limited login still shows numbers
  const goodPath = join(dataDir, 'last-good.json')
  const restored = readFile(goodPath, 'utf8')
    .then((t) => {
      for (const r of JSON.parse(t) as Result[]) if (!lastGood.has(r.id)) lastGood.set(r.id, r)
    })
    .catch(() => {})

  async function collect(): Promise<Result[]> {
    await restored
    const logins = await claudeLogins()
    for (const l of logins) claudeDirs.set(`claude:${l.name}`, l.dir)
    const settled = await Promise.allSettled([
      ...logins.map((l) => claude(l.name, l.svc, emails)),
      codex(),
      antigravity(),
    ])
    const creds = settled.flatMap((s) => (s.status === 'fulfilled' && s.value ? [s.value] : []))
    last = { at: Date.now(), credentials: creds }
    // one history line per poll: each loaded credential's weekly remaining
    const v: Record<string, number> = {}
    // a kept reading from an earlier poll isn't new data
    for (const c of creds) if (c.loaded && c.lastSeen >= last.at - 60_000) v[c.id] = c.windows[0].remaining
    await mkdir(dataDir, { recursive: true })
    await writeFile(goodPath, JSON.stringify([...lastGood.values()]))
    if (Object.keys(v).length) {
      await appendFile(historyPath, JSON.stringify({ t: last.at, v } satisfies Sample) + '\n')
    }
    void snapshot().then((s) => listeners.forEach((l) => l(s)))
    return creds
  }

  async function current(force: boolean) {
    // never hit the providers more than once a minute, even on a forced refresh
    const age = last ? Date.now() - last.at : Infinity
    if (last && (age < MIN_GAP_MS || (!force && age < POLL_MS))) return last.credentials
    inflight ??= collect().finally(() => (inflight = null))
    return inflight
  }

  async function readHistory(): Promise<Sample[]> {
    try {
      return (await readFile(historyPath, 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l))
    } catch {
      return []
    }
  }

  /** polled history, with the rebuilt history filling in everything before the first poll */
  async function snapshot(force = false): Promise<Snapshot> {
    const credentials = await current(force)
    const polled = await readHistory()
    const firstPoll = polled[0]?.t ?? Date.now()
    const seeded = seeder.get(credentials).filter((s) => s.t < firstPoll)
    return { now: Date.now(), credentials, history: [...seeded, ...polled], sessions: seeder.sessions() }
  }

  let timer: ReturnType<typeof setInterval> | null = null
  return {
    snapshot,
    /** token and time use over 90 days, for the Usage view */
    async usage() {
      return usage.get(await current(false))
    },
    /** poll every 5 minutes; listeners get each new snapshot, including once the seed is ready */
    start() {
      timer ??= setInterval(() => void current(true).catch(() => {}), POLL_MS)
      void snapshot().then(() => seeder.ready()).then(() => snapshot()).then((s) => listeners.forEach((l) => l(s)))
    },
    stop() {
      if (timer) clearInterval(timer)
      timer = null
    },
    onUpdate(fn: (s: Snapshot) => void) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  }
}
