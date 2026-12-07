// Which sessions used the quota. The seeder already reads one log file per session
// (Claude Code, Codex) or one database per conversation (Antigravity); this splits each
// account's used percentage between them, and names them from T3 Code's threads where
// they ran in T3.
import { execFile } from 'node:child_process'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import type { ProviderId, SessionUsage } from '../src/data/types'

export type { SessionUsage }

const run = promisify(execFile)
const HOUR = 3_600_000
const DAY = 24 * HOUR
const WEEK = 7 * DAY

export interface SessionFile {
  path: string
  events: { t: number; w?: number; used?: number; resetsAt?: number }[]
  title?: string
  cwd?: string
}

/** the session a log file belongs to: Claude subagent logs count toward their parent session */
export function sessionKey(provider: ProviderId, path: string) {
  if (provider === 'claude') {
    const parts = path.split('/')
    const i = parts.lastIndexOf('subagents')
    return i > 0 ? parts[i - 1] : basename(path, '.jsonl')
  }
  if (provider === 'codex') return /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/.exec(path)?.[1] ?? basename(path)
  return basename(path, '.db')
}

interface Agg { week: number; day: number; last: number; title?: string; cwd?: string; app: boolean }

function group(provider: ProviderId, files: SessionFile[]) {
  const m = new Map<string, { files: SessionFile[]; title?: string; cwd?: string; app: boolean }>()
  for (const f of files) {
    const k = sessionKey(provider, f.path)
    const g = m.get(k) ?? { files: [], app: provider === 'antigravity' && !f.path.includes('/.t3/') && !f.path.includes('antigravity-cli') }
    g.files.push(f)
    // the main log names the session; subagent logs start with the subagent's own prompt
    if (!f.path.includes('/subagents/') || !g.title) g.title = f.title ?? g.title
    g.cwd ??= f.cwd
    // the Claude desktop app runs Claude Code in its own scratch folders
    if (provider === 'claude' && g.cwd?.includes('/Library/Application Support/Claude/')) g.app = true
    m.set(k, g)
  }
  return m
}

/** Claude and Antigravity: split the used percentage in proportion to each session's
 *  weighted activity in the current weekly window */
export function spreadUsage(provider: ProviderId, files: SessionFile[], remaining: number, resetsAt: number | null, now: number) {
  const out = new Map<string, Agg>()
  if (resetsAt == null) return out
  // Anthropic rounds resets up to the hour, so a window that just began can look like it
  // starts in the future
  const start = Math.min(resetsAt - WEEK, now - HOUR)
  const groups = group(provider, files)
  let total = 0
  for (const g of groups.values()) for (const f of g.files) for (const e of f.events) if (e.t >= start && e.t <= now) total += e.w ?? 1
  if (total <= 0) return out
  const perUnit = (100 - remaining) / total
  for (const [k, g] of groups) {
    const a: Agg = { week: 0, day: 0, last: 0, title: g.title, cwd: g.cwd, app: g.app }
    for (const f of g.files) {
      for (const e of f.events) {
        const w = (e.w ?? 1) * perUnit
        if (e.t >= start && e.t <= now) a.week += w
        if (e.t >= now - DAY && e.t <= now) a.day += w
        a.last = Math.max(a.last, e.t)
      }
    }
    if (a.week > 0 || a.day > 0) out.set(k, a)
  }
  return out
}

/** Codex: its logs record the real used percentage, so each rise goes to the session that
 *  logged it */
export function codexUsage(files: SessionFile[], now: number) {
  const out = new Map<string, Agg>()
  const groups = group('codex', files)
  const all: { t: number; used: number; resetsAt: number; k: string }[] = []
  for (const [k, g] of groups) for (const f of g.files) for (const e of f.events) all.push({ t: e.t, used: e.used ?? 0, resetsAt: e.resetsAt ?? 0, k })
  all.sort((a, b) => a.t - b.t)
  // the latest window seen; if it has already reset, nothing has been used in the current one
  const lastReset = all.at(-1)?.resetsAt ?? 0
  const windowStart = lastReset <= now ? lastReset : lastReset - WEEK
  for (let i = 1; i < all.length; i++) {
    const a = all[i - 1], b = all[i]
    // a new weekly window starts from 0 (reset times jitter by a few seconds between events)
    const d = b.used - (Math.abs(a.resetsAt - b.resetsAt) > 60_000 ? 0 : a.used)
    if (d <= 0) continue
    const g = groups.get(b.k)!
    const agg = out.get(b.k) ?? { week: 0, day: 0, last: 0, title: g.title, cwd: g.cwd, app: false }
    if (b.t >= windowStart) agg.week += d
    if (b.t >= now - DAY) agg.day += d
    agg.last = Math.max(agg.last, b.t)
    out.set(b.k, agg)
  }
  return out
}

/** Codex's automatic approval reviews run as their own sessions, opening with the history
 *  they review */
const readable = (title?: string) =>
  title?.startsWith('The following is the Codex agent history') ? 'Codex approval review (automatic)' : title

export function toUsage(credId: string, provider: ProviderId, agg: Map<string, Agg>, t3: Map<string, string>): SessionUsage[] {
  return [...agg].map(([id, a]) => ({
    id,
    credId,
    provider,
    title: t3.get(id) ?? readable(a.title) ?? 'Untitled session',
    project: a.cwd ? basename(a.cwd) : undefined,
    source: t3.has(id) ? 'T3' : a.app ? 'App' : 'CLI',
    lastActive: a.last,
    week: Math.round(a.week * 10) / 10,
    day: Math.round(a.day * 10) / 10,
  }))
}

/** T3 Code thread titles by the provider's own session id. T3's database is large and open,
 *  so it is read in place, read-only. */
export async function t3Titles(since: number): Promise<Map<string, string>> {
  const db = join(homedir(), '.t3', 'userdata', 'statev2.sqlite')
  const sql = `select json_extract(pt.payload_json, '$.nativeThreadRef.nativeId') as id, t.title as title
    from orchestration_v2_projection_provider_threads pt
    join orchestration_v2_projection_threads t on t.thread_id = pt.thread_id
    where pt.updated_at >= '${new Date(since).toISOString()}'`
  const out = new Map<string, string>()
  for (const uri of [`file:${db}?mode=ro`, `file:${db}?immutable=1`]) {
    try {
      const { stdout } = await run('/usr/bin/sqlite3', ['-readonly', '-json', uri, sql], { maxBuffer: 32 << 20 })
      for (const r of JSON.parse(stdout || '[]') as { id: string | null; title: string }[]) if (r.id) out.set(r.id, r.title)
      return out
    } catch {}
  }
  return out
}

/** Antigravity conversation titles and folders, from each profile's summaries database */
export async function agyTitles(conversationDirs: string[]): Promise<Map<string, { title: string; cwd?: string }>> {
  const out = new Map<string, { title: string; cwd?: string }>()
  for (const dir of conversationDirs) {
    const db = join(dirname(dir), 'conversation_summaries.db')
    const tmp = await mkdtemp(join(tmpdir(), 'quota-agy-'))
    try {
      await copyFile(db, join(tmp, 'c.db'))
      await copyFile(`${db}-wal`, join(tmp, 'c.db-wal')).catch(() => {})
      const { stdout } = await run('/usr/bin/sqlite3', ['-json', join(tmp, 'c.db'), 'select conversation_id as id, title, workspace_uris as ws from conversation_summaries'], { maxBuffer: 32 << 20 })
      for (const r of JSON.parse(stdout || '[]') as { id: string; title: string; ws: string }[]) {
        const ws = /file:\/\/([^",\]\s]+)/.exec(r.ws ?? '')?.[1]
        out.set(r.id, { title: r.title, cwd: ws ? decodeURIComponent(ws) : undefined })
      }
    } catch {
      // no summaries for this profile
    } finally {
      await rm(tmp, { recursive: true, force: true })
    }
  }
  return out
}
