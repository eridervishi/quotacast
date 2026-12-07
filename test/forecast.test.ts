// The forecast drives the headline: when the pool runs dry and what the next reset adds back.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { forecast } from '../src/data/forecast.ts'
import type { Credential } from '../src/data/types.ts'

const H = 3_600_000
const account = (id: string, remaining: number, resetsAt: number): Credential => ({
  id,
  name: id,
  provider: 'claude',
  loaded: true,
  lastSeen: 0,
  windows: [{ label: '7-day limit', remaining, resetsAt }],
})

test('the pool drains at the burn rate, runs dry, and comes back on the next reset', () => {
  const now = Date.UTC(2026, 0, 5, 12)
  // 30% left at 5%/h runs out in 6 hours; the blocked account resets a day from now
  const creds = [account('a', 30, now + 240 * H), account('b', 0, now + 24 * H)]
  const fc = forecast(creds, now, now + 7 * 24 * H, 5)
  assert.ok(Math.abs(fc.emptyAt! - (now + 6 * H)) < 5 * 60_000)
  assert.equal(fc.nextReset!.gain, 100)
  assert.equal(fc.nextReset!.at, now + 24 * H)
  // never below zero, and the reset shows up as a jump back up
  assert.ok(fc.points.every((p) => p.v >= 0))
  assert.ok(fc.points.some((p, i) => i > 0 && p.v - fc.points[i - 1].v >= 99))
})
