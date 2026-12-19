import { describe, expect, it } from 'vitest'
import { staleSessionEnd, startupSessionEnd } from './recovery'
import { HEARTBEAT_GAP_MS } from './resume'

const s = (startTs: number, endTs: number | null = null) => ({ id: 1, startTs, endTs, source: 'manual' as const, note: '', projectId: null })
describe('staleSessionEnd', () => {
  it('ignores closed and today sessions', () => {
    expect(staleSessionEnd(s(1, 2), 5, 100, 200)).toBeNull()
    expect(staleSessionEnd(s(150), 160, 100, 200)).toBeNull()
  })
  it('ends at heartbeat, clamped', () => {
    expect(staleSessionEnd(s(10), 50, 100, 200)).toBe(50)
    expect(staleSessionEnd(s(10), 5, 100, 200)).toBe(10)
    expect(staleSessionEnd(s(10), 999, 100, 200)).toBe(200)
    expect(staleSessionEnd(s(10), null, 100, 200)).toBe(10)
  })
})

describe('startupSessionEnd', () => {
  const M = 60000
  const H = 60 * M
  // Midnight between two days; the session began the evening before.
  const midnight = 100 * H
  it('keeps a session from before midnight running through a quick restart', () => {
    // Started 22:00, TTT restarted (an update) at 00:30 with a heartbeat a few seconds old.
    expect(startupSessionEnd(s(midnight - 2 * H), midnight + 30 * M - 20000, midnight, midnight + 30 * M)).toBeNull()
    expect(startupSessionEnd(s(midnight - 2 * H), midnight + 30 * M - HEARTBEAT_GAP_MS, midnight, midnight + 30 * M)).toBeNull()
  })
  it('ends a session from an earlier day at its last heartbeat when TTT was gone', () => {
    expect(startupSessionEnd(s(midnight - 2 * H), midnight - H, midnight, midnight + 8 * H)).toEqual({ end: midnight - H, reason: 'earlierDay' })
    // Gone just past midnight, back in the morning.
    expect(startupSessionEnd(s(midnight - 2 * H), midnight + 10 * M, midnight, midnight + 8 * H)).toEqual({ end: midnight + 10 * M, reason: 'earlierDay' })
  })
  it('removes a session from an earlier day without any heartbeat', () => {
    expect(startupSessionEnd(s(midnight - 2 * H), null, midnight, midnight + 8 * H)).toEqual({ end: midnight - 2 * H, reason: 'earlierDay' })
  })
  it('ends a session from today after a long gap, and keeps it through a short one', () => {
    expect(startupSessionEnd(s(midnight + 9 * H), midnight + 12 * H, midnight, midnight + 15 * H)).toEqual({ end: midnight + 12 * H, reason: 'interrupted' })
    expect(startupSessionEnd(s(midnight + 9 * H), midnight + 12 * H, midnight, midnight + 12 * H + M)).toBeNull()
    // Today and no heartbeat at all: nothing says when it stopped, so it goes on as before.
    expect(startupSessionEnd(s(midnight + 9 * H), null, midnight, midnight + 15 * H)).toBeNull()
  })
  it('leaves closed sessions alone', () => {
    expect(startupSessionEnd(s(midnight - 2 * H, midnight - H), midnight - H, midnight, midnight + 8 * H)).toBeNull()
  })
})
