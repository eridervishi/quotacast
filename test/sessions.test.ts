// The per-session split has to add up to the account's real usage, or the list misleads.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { codexUsage, spreadUsage } from '../server/sessions.ts'

const H = 3_600_000
const now = Date.parse('2026-12-06T12:00:00Z')

test('session shares add up to the used quota', () => {
  // Claude-style: 60% used this window, split 2:1 by activity; activity before the window is ignored
  const resetsAt = now + 3 * 24 * H
  const spread = spreadUsage('claude', [
    { path: '/p/a.jsonl', events: [{ t: now - 2 * H, w: 20 }, { t: now - 1 * H, w: 20 }] },
    { path: '/p/b.jsonl', events: [{ t: now - 3 * H, w: 20 }, { t: now - 5 * 24 * H, w: 1000 }] },
    { path: '/p/a/subagents/agent-1.jsonl', events: [] },
  ], 40, resetsAt, now)
  assert.equal(Math.round(spread.get('a')!.week), 40)
  assert.equal(Math.round(spread.get('b')!.week), 20)

  // Codex: each rise in the logged percentage goes to the session that logged it, and a new
  // weekly window starts from scratch
  const id = (n: number) => `/s/rollout-x-0000000${n}-0000-0000-0000-000000000000.jsonl`
  const codex = codexUsage([
    { path: id(1), events: [{ t: now - 5 * H, used: 90, resetsAt: now - 4 * H }, { t: now - 3 * H, used: 2, resetsAt: now + 160 * H }, { t: now - 2 * H, used: 10, resetsAt: now + 160 * H }] },
    { path: id(2), events: [{ t: now - 1 * H, used: 25, resetsAt: now + 160 * H }] },
  ], now)
  assert.equal(codex.get('00000001-0000-0000-0000-000000000000')!.week, 10)
  assert.equal(codex.get('00000002-0000-0000-0000-000000000000')!.week, 15)
})
