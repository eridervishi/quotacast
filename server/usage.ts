// Token and time use over the last 90 days, per hour, account and model, for the Usage view.
//
// Claude Code logs each assistant message's token usage and model. Codex logs a token_count
// event after each model call, with the model in the turn's turn_context line. Antigravity's
// databases record each step's time and, for model calls, the model and token use.
// Active time is the sum of gaps of up to 5 minutes between a session's events.
//
// Like the seeder, each file is read once and then only from where the last scan stopped.
import { readFile, readdir, stat, writeFile, mkdir } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'
import { join } from 'node:path'
import type { Credential, ProviderId, UsageData, UsageRow } from '../src/data/types'
import { agyCalls, jsonlFiles } from './seed.ts'
import { sessionKey } from './sessions.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const LOOKBACK = 90 * DAY
const GAP = 5 * 60_000

/** [uncached input, cache write 5m, cache write 1h, cache read, output, messages, active ms] */
type Cell = number[]
interface FileState {
  size: number
  offset: number
  /** `${hour}|${model}` → cell */
  b: Record<string, Cell>
  first: number
  last: number
  model?: string
  total?: number
  seen?: string[]
}
type Cache = Record<string, FileState>

export interface UsageSource {
  claudeDirs: Map<string, string>
  codexDir: string
  agyDirs: string[]
}

const num = (s: string, key: string) => Number(new RegExp(`"${key}":(\\d+)`).exec(s)?.[1] ?? 0)
const copy = (s: string) => Buffer.from(s, 'latin1').toString('latin1')

function add(f: FileState, t: number, model: string, tokens: number[]) {
  const key = `${Math.floor(t / HOUR) * HOUR}|${model}`
  const c = (f.b[key] ??= [0, 0, 0, 0, 0, 0, 0])
  for (let i = 0; i < 5; i++) c[i] += tokens[i] ?? 0
  c[5] += 1
  if (f.last && t > f.last && t - f.last <= GAP) c[6] += t - f.last
  if (!f.first || t < f.first) f.first = t
  if (t > f.last) f.last = t
}

function claudeLine(line: string, f: FileState) {
  if (!line.includes('"type":"assistant"') || !line.includes('"usage":{')) return
  const ts = /"timestamp":"([^"]+)"/.exec(line)?.[1]
  const id = /"id":"(msg_[^"]+)"/.exec(line)?.[1]
  const model = /"model":"([^"]+)"/.exec(line)?.[1]
  if (!ts || !id || !model || model.startsWith('<')) return
  // one message is logged once per content block; count it once
  f.seen ??= []
  if (f.seen.includes(id)) return
  f.seen.push(copy(id))
  if (f.seen.length > 200) f.seen.splice(0, f.seen.length - 200)
  const u = line.slice(line.indexOf('"usage":{'))
  const cc = num(u, 'cache_creation_input_tokens')
  const cc1h = Math.min(cc, num(u, 'ephemeral_1h_input_tokens'))
  add(f, Date.parse(ts), copy(model.replace(/\[.*\]$/, '')), [
    num(u, 'input_tokens'), cc - cc1h, cc1h, num(u, 'cache_read_input_tokens'), num(u, 'output_tokens'),
  ])
}

function codexLine(line: string, f: FileState) {
  if (line.includes('"type":"turn_context"')) {
    const m = /"model":"([^"]+)"/.exec(line)?.[1]
    if (m) f.model = copy(m)
    return
  }
  if (!line.includes('"token_count"') || !line.includes('"last_token_usage"')) return
  try {
    const d = JSON.parse(line)
    const info = d.payload?.info
    const total = info?.total_token_usage?.total_tokens
    const u = info?.last_token_usage
    // the same count is logged again when only the rate limits change
    if (!u || typeof total !== 'number' || total <= (f.total ?? 0)) return
    f.total = total
    const cached = u.cached_input_tokens ?? 0
    const write = u.cache_write_input_tokens ?? 0
    add(f, Date.parse(d.timestamp), f.model ?? 'unknown', [Math.max(0, (u.input_tokens ?? 0) - cached - write), write, 0, cached, u.output_tokens ?? 0])
  } catch {}
}

async function scanLogs(dir: string, cache: Cache, parse: (line: string, f: FileState) => void, since: number, keep: Set<string>) {
  for await (const path of jsonlFiles(dir, since)) {
    keep.add(path)
    const size = (await stat(path)).size
    let f = cache[path]
    if (!f || size < f.offset) f = cache[path] = { size: 0, offset: 0, b: {}, first: 0, last: 0 }
    if (size <= f.offset) continue
    const rl = createInterface({ input: createReadStream(path, { start: f.offset, end: size - 1 }), crlfDelay: Infinity })
    let read = f.offset
    for await (const line of rl) {
      read += Buffer.byteLength(line) + 1
      if (read > size) break // partial last line: re-read it next time
      parse(line, f)
      f.offset = read
    }
    f.size = size
  }
}

async function scanAgy(dirs: string[], cache: Cache, since: number, keep: Set<string>) {
  for (const dir of dirs) {
    for (const name of await readdir(dir).catch(() => [] as string[])) {
      if (!name.endsWith('.db')) continue
      const path = join(dir, name)
      const st = await stat(path).catch(() => null)
      const wal = await stat(`${path}-wal`).catch(() => null)
      const changed = Math.max(st?.mtimeMs ?? 0, wal?.mtimeMs ?? 0)
      if (!st || changed < since) continue
      keep.add(path)
      const sig = Math.round(changed) + st.size + (wal?.size ?? 0)
      if (cache[path]?.size === sig) continue
      const f: FileState = { size: sig, offset: 0, b: {}, first: 0, last: 0 }
      const steps = (await agyCalls(path).catch(() => [])).sort((a, b) => a.t - b.t)
      // steps between model calls (tool runs) count toward the conversation's latest model
      let model = steps.find((s) => s.model)?.model ?? 'antigravity'
      for (const s of steps) {
        if (s.model) model = s.model
        const [input, cached, output] = s.tokens ?? []
        add(f, s.t, model, s.tokens ? [input, 0, 0, cached, output] : [])
      }
      cache[path] = f
    }
  }
}

export function createUsage(dataDir: string, src: UsageSource) {
  const cachePath = join(dataDir, 'usage-cache-v1.json')
  let cache: Record<string, Cache> | null = null
  let result: UsageData | null = null
  let running: Promise<void> | null = null

  async function build(creds: Credential[], now: number) {
    cache ??= await readFile(cachePath, 'utf8').then(JSON.parse).catch(() => ({}))
    const since = now - LOOKBACK
    const rows: UsageRow[] = []
    const sessions = new Map<string, [string, ProviderId, number, number]>()
    const collect = (credId: string, provider: ProviderId, c: Cache) => {
      for (const [path, f] of Object.entries(c)) {
        for (const [key, cell] of Object.entries(f.b)) {
          const i = key.indexOf('|')
          const t = Number(key.slice(0, i))
          if (t >= since) rows.push([t, credId, provider, key.slice(i + 1), ...(cell as [number, number, number, number, number, number, number])])
        }
        if (f.last < since) continue
        const k = `${credId}|${sessionKey(provider, path)}`
        const s = sessions.get(k)
        if (s) (s[2] = Math.min(s[2], f.first)), (s[3] = Math.max(s[3], f.last))
        else sessions.set(k, [credId, provider, f.first, f.last])
      }
    }
    const done = new Set<string>()
    for (const c of creds) {
      const keep = new Set<string>()
      const dir = src.claudeDirs.get(c.id)
      let root: string | null = null
      if (c.provider === 'claude' && dir) {
        root = dir
        await scanLogs(join(dir, 'projects'), (cache![root] ??= {}), claudeLine, since, keep)
      } else if (c.provider === 'codex' && !done.has('codex')) {
        root = src.codexDir
        await scanLogs(join(src.codexDir, 'sessions'), (cache![root] ??= {}), codexLine, since, keep)
      } else if (c.provider === 'antigravity' && !done.has('antigravity')) {
        // keyed apart from the older steps-only scan, which a cache may still hold
        root = 'antigravity-calls'
        delete cache!.antigravity
        await scanAgy(src.agyDirs, (cache![root] ??= {}), since, keep)
      }
      if (!root) continue
      done.add(c.provider === 'claude' ? root : c.provider)
      for (const p of Object.keys(cache![root])) if (!keep.has(p)) delete cache![root][p]
      collect(c.id, c.provider, cache![root])
      // let the first, long scan show what it has so far
      result = { now, rows: [...rows], sessions: [...sessions.values()], building: true }
    }
    await mkdir(dataDir, { recursive: true })
    await writeFile(cachePath, JSON.stringify(cache))
    result = { now, rows, sessions: [...sessions.values()], building: false }
  }

  return {
    /** latest scan; rescans in the background at most every 15 minutes */
    get(creds: Credential[]): UsageData {
      const now = Date.now()
      if (!running && (!result || result.building || now - result.now > 15 * 60_000) && creds.length) {
        running = build(creds, now)
          .catch((e) => console.error('usage scan failed', e))
          .finally(() => (running = null))
      }
      return result ?? { now, rows: [], sessions: [], building: true }
    },
    ready: () => running ?? Promise.resolve(),
  }
}
