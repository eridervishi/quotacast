// Rebuilds past quota from local logs, so the chart and drain rate have data before the
// collector has polled for long.
//
// Codex: every session log records the real rate-limit percentages, so its history is exact.
// Claude Code: logs only record tokens per message. Usage in the current weekly window is
// spread over time in proportion to token use (weighted roughly by price), scaled so it ends
// at today's real percentage. The previous week is estimated with the same tokens-per-percent
// ratio, so treat Claude's older history as an estimate.
// Antigravity: its conversation databases (the app's, the CLI's and T3 Code's) timestamp every
// step. Steps are spread the same way as Claude's tokens, so this is an estimate too.
import { execFile } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import type { Credential } from '../src/data/types'
import { agyTitles, codexUsage, spreadUsage, t3Titles, toUsage, type SessionFile, type SessionUsage } from './sessions.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const WEEK = 7 * DAY
const STEP = 30 * 60_000
const LOOKBACK = 15 * DAY

export interface Sample { t: number; v: Record<string, number> }

interface Event { t: number; w: number }
interface CodexEvent { t: number; used: number; resetsAt: number }
interface FileCache {
  size: number
  offset: number
  events: Event[] | CodexEvent[]
  seen?: string[]
  /** first prompt and working folder, to name the session */
  title?: string
  cwd?: string
}
type Cache = Record<string, FileCache>

const num = (s: string, key: string) => Number(new RegExp(`"${key}":(\\d+)`).exec(s)?.[1] ?? 0)

/** price-ish weight so an Opus token counts more than a Haiku token */
function modelWeight(model: string) {
  if (/opus|fable/i.test(model)) return 5
  if (/haiku/i.test(model)) return 1
  return 3
}

/** pull the usage of one assistant message out of a Claude Code log line, without a full parse */
function claudeLine(line: string): { id: string; ev: Event } | null {
  if (!line.includes('"type":"assistant"') || !line.includes('"usage":{')) return null
  const ts = /"timestamp":"([^"]+)"/.exec(line)?.[1]
  const id = /"id":"(msg_[^"]+)"/.exec(line)?.[1]
  if (!ts || !id) return null
  const u = line.slice(line.indexOf('"usage":{'))
  const model = /"model":"([^"]+)"/.exec(line)?.[1] ?? ''
  const cc1h = num(u, 'ephemeral_1h_input_tokens')
  const cc = num(u, 'cache_creation_input_tokens')
  const tokens =
    num(u, 'input_tokens') + 1.25 * (cc - cc1h) + 2 * cc1h + 0.1 * num(u, 'cache_read_input_tokens') + 5 * num(u, 'output_tokens')
  return { id, ev: { t: Date.parse(ts), w: tokens * modelWeight(model) } }
}

/** a JSON string body from a regex match, unescaped and copied (a match is a slice that keeps
 *  its whole, possibly multi-MB, line alive) */
function text(raw: string) {
  try {
    return Buffer.from(JSON.parse(`"${raw}"`) as string, 'utf8').toString('utf8')
  } catch {
    return Buffer.from(raw, 'utf8').toString('utf8')
  }
}

/** the folder and first real prompt of a session, from whichever lines carry them */
function nameSession(line: string, f: FileCache, prompt: RegExp) {
  if (!f.cwd) {
    const m = /"cwd":"((?:[^"\\]|\\.)+)"/.exec(line)
    if (m) f.cwd = text(m[1])
  }
  if (!f.title) {
    const m = prompt.exec(line)
    if (m) {
      const t = text(m[1]).replace(/\s+/g, ' ').trim()
      if (t && !INJECTED.test(t)) f.title = t.slice(0, 120)
    }
  }
}
const CLAUDE_PROMPT = /"role":"user","content":(?:"|\[\{"type":"text","text":")((?:[^"\\]|\\.){1,400})/
const CODEX_PROMPT = /"role":"user","content":\[\{"type":"input_text","text":"((?:[^"\\]|\\.){1,400})/
/** messages the tools add on their own: context blocks, attachments, resumed-session summaries */
const INJECTED = /^(<|\[|# AGENTS\.md|This session is being continued|Another Claude session sent|Caveat:)/

function codexLine(line: string, f?: FileCache): CodexEvent | null {
  if (f) nameSession(line, f, CODEX_PROMPT)
  if (!line.includes('"token_count"') || !line.includes('"rate_limits"')) return null
  try {
    const d = JSON.parse(line)
    const s = d.payload?.rate_limits?.secondary
    if (!s || typeof s.used_percent !== 'number') return null
    return { t: Date.parse(d.timestamp), used: s.used_percent, resetsAt: s.resets_at * 1000 }
  } catch {
    return null
  }
}

export async function* jsonlFiles(dir: string, since: number): AsyncGenerator<string> {
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) {
    const p = join(dir, e.name)
    if (e.isDirectory()) yield* jsonlFiles(p, since)
    else if (e.name.endsWith('.jsonl')) {
      const st = await stat(p).catch(() => null)
      if (st && st.mtimeMs >= since) yield p
    }
  }
}

/** read only the part of each file appended since the last scan */
async function scan<T>(dir: string, cache: Cache, parse: (line: string, f: FileCache) => T | null, since: number) {
  const out: T[] = []
  const visited = new Set<string>()
  for await (const path of jsonlFiles(dir, since)) {
    visited.add(path)
    const size = (await stat(path)).size
    let f = cache[path]
    if (!f || size < f.offset) f = cache[path] = { size: 0, offset: 0, events: [] }
    if (size > f.offset) {
      const rl = createInterface({ input: createReadStream(path, { start: f.offset, end: size - 1 }), crlfDelay: Infinity })
      let read = f.offset
      for await (const line of rl) {
        read += Buffer.byteLength(line) + 1
        if (read > size) break // partial last line: re-read it next time
        const ev = parse(line, f)
        if (ev) (f.events as T[]).push(ev)
        f.offset = read
      }
      f.size = size
    }
    out.push(...(f.events as T[]))
  }
  // forget files that aged out of the lookback
  for (const p of Object.keys(cache)) if (!visited.has(p)) delete cache[p]
  return out
}

function claudeParser() {
  return (line: string, f: FileCache) => {
    nameSession(line, f, CLAUDE_PROMPT)
    const r = claudeLine(line)
    if (!r) return null
    // one message is logged once per content block (on nearby lines); count it once
    f.seen ??= []
    if (f.seen.includes(r.id)) return null
    // copy the id: a regex match is a slice that keeps its whole (multi-MB) log line alive
    f.seen.push(Buffer.from(r.id, 'latin1').toString('latin1'))
    if (f.seen.length > 200) f.seen.splice(0, f.seen.length - 200)
    return r.ev
  }
}

const run = promisify(execFile)

/** step times of one Antigravity conversation database. It is copied (with its write-ahead
 *  log) to a temp folder first: the apps keep it open, and a read-only open would skip the
 *  newest steps. Each step's metadata starts with its creation time as a protobuf Timestamp. */
export async function agySteps(path: string): Promise<number[]> {
  const dir = await mkdtemp(join(tmpdir(), 'quota-agy-'))
  try {
    const copy = join(dir, 'c.db')
    await copyFile(path, copy)
    await copyFile(`${path}-wal`, `${copy}-wal`).catch(() => {})
    const { stdout } = await run('/usr/bin/sqlite3', [copy, 'select hex(substr(metadata,1,16)) from steps'], { maxBuffer: 16 << 20 })
    const out: number[] = []
    for (const hex of stdout.split('\n')) {
      const b = Buffer.from(hex.trim(), 'hex')
      // 0a <len> 08 <varint seconds>
      if (b.length < 4 || b[0] !== 0x0a || b[2] !== 0x08) continue
      let v = 0, shift = 0
      for (let i = 3; i < b.length; i++) {
        v += (b[i] & 0x7f) * 2 ** shift
        shift += 7
        if (!(b[i] & 0x80)) break
      }
      if (v > 1.5e9 && v < 4e9) out.push(v * 1000)
    }
    return out
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** protobuf fields of a message: field number → last value (varint as number, else bytes) */
function pbFields(b: Buffer): Map<number, number | Buffer> {
  const out = new Map<number, number | Buffer>()
  let i = 0
  const varint = () => {
    let v = 0, shift = 0
    while (i < b.length) {
      const c = b[i++]
      v += (c & 0x7f) * 2 ** shift
      shift += 7
      if (!(c & 0x80)) break
    }
    return v
  }
  while (i < b.length) {
    const key = varint()
    const wire = key & 7
    if (wire === 0) out.set(key >>> 3, varint())
    else if (wire === 2) {
      const n = varint()
      out.set(key >>> 3, b.subarray(i, i + n))
      i += n
    } else if (wire === 1) i += 8
    else if (wire === 5) i += 4
    else break
  }
  return out
}
const pbSub = (m: Map<number, number | Buffer>, f: number) => {
  const v = m.get(f)
  return Buffer.isBuffer(v) ? pbFields(v) : new Map<number, number | Buffer>()
}
const pbNum = (m: Map<number, number | Buffer>, f: number) => (typeof m.get(f) === 'number' ? (m.get(f) as number) : 0)

export interface AgyStep {
  t: number
  /** set on model calls: the model and [uncached input, cached input, output incl. thinking] */
  model?: string
  tokens?: number[]
}

/** every step of a conversation with its time; model calls also carry their token use.
 *  gen_metadata has one row per model call (step_type 15), in step order, with the model
 *  and usage (field 1.4: 2 uncached input, 5 cached input, 3 output) but no time. */
export async function agyCalls(path: string): Promise<AgyStep[]> {
  const dir = await mkdtemp(join(tmpdir(), 'quota-agy-'))
  try {
    const copy = join(dir, 'c.db')
    await copyFile(path, copy)
    await copyFile(`${path}-wal`, `${copy}-wal`).catch(() => {})
    const sql = "select 's', step_type, hex(substr(metadata,1,16)) from steps order by idx; select 'g', hex(data) from gen_metadata order by idx;"
    const { stdout } = await run('/usr/bin/sqlite3', [copy, sql], { maxBuffer: 256 << 20 })
    const steps: AgyStep[] = []
    const calls: AgyStep[] = []
    const gens: Buffer[] = []
    for (const line of stdout.split('\n')) {
      const [kind, a, b] = line.trim().split('|')
      if (kind === 'g') gens.push(Buffer.from(a ?? '', 'hex'))
      if (kind !== 's') continue
      const t = pbNum(pbSub(pbFields(Buffer.from(b ?? '', 'hex')), 1), 1) * 1000
      if (t < 1.5e12 || t > 4e12) continue
      const step: AgyStep = { t }
      steps.push(step)
      if (a === '15') calls.push(step)
    }
    // a retried call can leave a gen_metadata row with no step of its own; pair in order
    // and give any extra calls to the last model step, so their tokens still count
    gens.forEach((g, k) => {
      const step = calls[Math.min(k, calls.length - 1)]
      if (!step) return
      const m = pbSub(pbFields(g), 1)
      const u = pbSub(m, 4)
      const model = m.get(19)
      if (Buffer.isBuffer(model)) step.model = model.toString('utf8')
      const t = (step.tokens ??= [0, 0, 0])
      t[0] += pbNum(u, 2)
      t[1] += pbNum(u, 5)
      t[2] += pbNum(u, 3)
    })
    return steps
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** every Antigravity step in the lookback, re-reading only databases that changed */
async function agyEvents(dirs: string[], cache: Cache, since: number): Promise<Event[]> {
  const out: Event[] = []
  const seen = new Set<string>()
  for (const dir of dirs) {
    for (const name of await readdir(dir).catch(() => [] as string[])) {
      if (!name.endsWith('.db')) continue
      const path = join(dir, name)
      const st = await stat(path).catch(() => null)
      const wal = await stat(`${path}-wal`).catch(() => null)
      const changed = Math.max(st?.mtimeMs ?? 0, wal?.mtimeMs ?? 0)
      if (!st || changed < since) continue
      seen.add(path)
      const sig = Math.round(changed) + st.size + (wal?.size ?? 0)
      let f = cache[path]
      if (!f || f.size !== sig) {
        const times = await agySteps(path).catch(() => [] as number[])
        f = cache[path] = { size: sig, offset: 0, events: times.map((t) => ({ t, w: 1 })) }
      }
      out.push(...(f.events as Event[]))
    }
  }
  for (const p of Object.keys(cache)) if (!seen.has(p)) delete cache[p]
  return out.filter((e) => e.t >= since)
}

/** weight-proportional back-calculation of one account's weekly remaining (Claude tokens,
 *  Antigravity steps) */
function spreadSeries(events: Event[], remaining: number, resetsAt: number | null, now: number, from: number) {
  const pts = new Map<number, number>()
  if (resetsAt == null) {
    // window not started: nothing used this week
    for (let t = from; t < now; t += STEP) pts.set(t, 100)
    return pts
  }
  // Anthropic rounds resets up to the hour, so a window that just began can look like it
  // starts in the future
  const start = Math.min(resetsAt - WEEK, now - HOUR)
  const used = 100 - remaining
  const sorted = events.filter((e) => e.t >= start - WEEK && e.t <= now).sort((a, b) => a.t - b.t)
  // prefix sums so each lookup is a binary search
  const prefix = [0]
  for (const e of sorted) prefix.push(prefix[prefix.length - 1] + e.w)
  const upTo = (t: number) => {
    let lo = 0, hi = sorted.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (sorted[mid].t < t) lo = mid + 1
      else hi = mid
    }
    return prefix[lo]
  }
  const cum = (a: number, b: number) => upTo(b) - upTo(a)
  const total = cum(start, now)
  // stay on the shared 30-minute grid, or the samples won't line up with other accounts'
  const first = from + Math.max(0, Math.ceil((start - WEEK - from) / STEP)) * STEP
  for (let t = first; t < now; t += STEP) {
    let v: number
    if (t >= start) v = total > 0 ? 100 - (used * cum(start, t)) / total : 100 - (used * (t - start)) / (now - start)
    else if (total > 0) v = 100 - (used / total) * cum(start - WEEK, t)
    else continue
    pts.set(t, Math.max(0, Math.round(v * 10) / 10))
  }
  return pts
}

function codexSeries(events: CodexEvent[], now: number, from: number) {
  const pts = new Map<number, number>()
  const sorted = [...events].sort((a, b) => a.t - b.t)
  let i = -1
  for (let t = from; t < now; t += STEP) {
    while (i + 1 < sorted.length && sorted[i + 1].t <= t) i++
    if (i < 0) continue
    const e = sorted[i]
    pts.set(t, t >= e.resetsAt ? 100 : Math.max(0, 100 - e.used))
  }
  return pts
}

export interface SeedSource {
  /** credential id → Claude config dir (e.g. ~/.claude) */
  claudeDirs: Map<string, string>
  codexDir: string
  /** folders of Antigravity conversation databases */
  agyDirs: string[]
}

export function createSeeder(dataDir: string, src: SeedSource) {
  // session names are read during the scan, so a change to how they are read needs a fresh
  // cache: bump the version and drop older files
  const cachePath = join(dataDir, 'seed-cache-v3.json')
  for (const old of ['seed-cache.json', 'seed-cache-v2.json']) void rm(join(dataDir, old), { force: true })
  let cache: Record<string, Cache> | null = null
  let result: { at: number; samples: Sample[]; sessions: SessionUsage[] } | null = null
  let running: Promise<void> | null = null

  async function build(creds: Credential[], now: number) {
    cache ??= await readFile(cachePath, 'utf8').then(JSON.parse).catch(() => ({}))
    const since = now - LOOKBACK
    const from = Math.ceil((now - 8 * DAY) / STEP) * STEP
    const series: [string, Map<number, number>][] = []
    const sessions: SessionUsage[] = []
    const t3 = await t3Titles(since)
    const files = (c: Cache): SessionFile[] => Object.entries(c).map(([path, f]) => ({ path, events: f.events, title: f.title, cwd: f.cwd }))
    for (const c of creds) {
      if (!c.loaded || !c.windows[0]) continue
      const dir = src.claudeDirs.get(c.id)
      if (c.provider === 'claude' && dir) {
        const events = await scan<Event>(join(dir, 'projects'), (cache![dir] ??= {}), claudeParser(), since)
        series.push([c.id, spreadSeries(events, c.windows[0].remaining, c.windows[0].resetsAt, now, from)])
        sessions.push(...toUsage(c.id, 'claude', spreadUsage('claude', files(cache![dir]), c.windows[0].remaining, c.windows[0].resetsAt, now), t3))
      } else if (c.provider === 'antigravity' && src.agyDirs.length) {
        const events = await agyEvents(src.agyDirs, (cache!.antigravity ??= {}), since)
        series.push([c.id, spreadSeries(events, c.windows[0].remaining, c.windows[0].resetsAt, now, from)])
        const names = await agyTitles(src.agyDirs)
        const list = files(cache!.antigravity).map((f) => {
          const n = names.get(basename(f.path, '.db'))
          return { ...f, title: n?.title || undefined, cwd: n?.cwd }
        })
        sessions.push(...toUsage(c.id, 'antigravity', spreadUsage('antigravity', list, c.windows[0].remaining, c.windows[0].resetsAt, now), t3))
      } else if (c.provider === 'codex') {
        const events = await scan<CodexEvent>(join(src.codexDir, 'sessions'), (cache![src.codexDir] ??= {}), codexLine, since)
        series.push([c.id, codexSeries(events, now, from)])
        sessions.push(...toUsage(c.id, 'codex', codexUsage(files(cache![src.codexDir]), now), t3))
      }
    }
    await mkdir(dataDir, { recursive: true })
    await writeFile(cachePath, JSON.stringify(cache))
    const samples: Sample[] = []
    for (let t = from; t < now; t += STEP) {
      const v: Record<string, number> = {}
      for (const [id, pts] of series) if (pts.has(t)) v[id] = pts.get(t)!
      if (Object.keys(v).length) samples.push({ t, v })
    }
    result = { at: now, samples, sessions: sessions.sort((a, b) => b.week - a.week).slice(0, 300) }
  }

  return {
    /** latest rebuilt history; refreshes in the background at most every 15 minutes */
    get(creds: Credential[]): Sample[] {
      const now = Date.now()
      if (!running && (!result || now - result.at > 15 * 60_000) && creds.some((c) => c.loaded)) {
        running = build(creds, now)
          .catch((e) => console.error('history seed failed', e))
          .finally(() => (running = null))
      }
      return result?.samples ?? []
    },
    /** per-session usage from the latest rebuild */
    sessions: () => result?.sessions ?? [],
    ready: () => running ?? Promise.resolve(),
  }
}
