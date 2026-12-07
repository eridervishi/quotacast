// Token totals feed every number in the Usage view: each model call has to count once,
// though Claude logs a message once per content block and Codex repeats its token count.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createUsage } from '../server/usage.ts'

test('each model call is counted once', async () => {
  const root = await mkdtemp(join(tmpdir(), 'usage-test-'))
  try {
    const start = Math.floor(Date.now() / 60_000) * 60_000 - 60 * 60_000
    const at = (min: number) => new Date(start + min * 60_000).toISOString()
    const claudeMsg = (id: string, min: number) =>
      JSON.stringify({ type: 'assistant', timestamp: at(min), message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 5 } } })
    await mkdir(join(root, 'claude/projects/p'), { recursive: true })
    // msg_a is logged twice (two content blocks); msg_b once, 2 minutes later
    await writeFile(join(root, 'claude/projects/p/s.jsonl'), [claudeMsg('msg_a', 0), claudeMsg('msg_a', 0), claudeMsg('msg_b', 2)].join('\n') + '\n')

    const tokenCount = (total: number, min: number) =>
      JSON.stringify({ timestamp: at(min), type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { total_tokens: total }, last_token_usage: { input_tokens: 50, cached_input_tokens: 40, output_tokens: 7 } } } })
    await mkdir(join(root, 'codex/sessions/2026'), { recursive: true })
    await writeFile(join(root, 'codex/sessions/2026/rollout-00000000-0000-0000-0000-000000000001.jsonl'), [
      JSON.stringify({ timestamp: at(0), type: 'turn_context', payload: { model: 'gpt-6.2-sol' } }),
      tokenCount(57, 0),
      tokenCount(57, 1), // repeated when only the rate limits changed
      tokenCount(114, 3),
    ].join('\n') + '\n')

    const u = createUsage(join(root, 'data'), { claudeDirs: new Map([['claude:x', join(root, 'claude')]]), codexDir: join(root, 'codex'), agyDirs: [] })
    const creds = [
      { id: 'claude:x', provider: 'claude', loaded: true },
      { id: 'codex:x', provider: 'codex', loaded: true },
    ] as Parameters<typeof u.get>[0]
    u.get(creds)
    await u.ready()
    const d = u.get(creds)
    const sum = (p: string, i: number) => d.rows.filter((r) => r[2] === p).reduce((s, r) => s + (r[i] as number), 0)

    assert.equal(sum('claude', 9), 2) // messages
    assert.equal(sum('claude', 7), 2000) // cache read
    assert.equal(sum('claude', 10), 2 * 60_000) // active time: the 2-minute gap
    assert.equal(sum('codex', 9), 2)
    assert.equal(sum('codex', 4), 20) // uncached input: 2 × (50 − 40)
    assert.deepEqual([...new Set(d.rows.filter((r) => r[2] === 'codex').map((r) => r[3]))], ['gpt-6.2-sol'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
