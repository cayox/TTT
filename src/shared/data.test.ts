import { describe, expect, it } from 'vitest'
import { sessionProblemUpTo } from './data'
import { MAX_SESSION_MS } from './validate'
import type { Session } from './types'

const H = 3600000
const now = 1000 * H
const other = (startTs: number, endTs: number | null): Session => ({ id: 9, startTs, endTs, source: 'manual', note: '', projectId: null })

describe('sessionProblemUpTo', () => {
  it('keeps the 24-hour limit by default', () => {
    expect(sessionProblemUpTo({ startTs: now - 30 * H, endTs: now - H }, [], now)).toMatch(/24 hours/)
    expect(sessionProblemUpTo({ startTs: now - 20 * H, endTs: now - H }, [], now)).toBeNull()
  })
  it('allows a longer session up to the limit given', () => {
    expect(sessionProblemUpTo({ startTs: now - 30 * H, endTs: now - H }, [], now, undefined, 29 * H)).toBeNull()
    expect(sessionProblemUpTo({ startTs: now - 30 * H, endTs: now - H }, [], now, undefined, 28 * H)).toMatch(/only be made shorter/)
    expect(sessionProblemUpTo({ startTs: now - 300 * H, endTs: now - H }, [], now, undefined, Infinity)).toBeNull()
  })
  it('still checks the end and overlaps over the whole of a long session', () => {
    const long = { startTs: now - 100 * H, endTs: now - H }
    // An overlap far from either end of it.
    expect(sessionProblemUpTo(long, [other(now - 60 * H, now - 59 * H)], now, undefined, Infinity)).toMatch(/overlaps/)
    expect(sessionProblemUpTo(long, [other(now - 200 * H, now - 100 * H)], now, undefined, Infinity)).toBeNull()
    expect(sessionProblemUpTo({ startTs: now - 100 * H, endTs: now + 5 * H }, [], now, undefined, Infinity)).toMatch(/future/)
  })
  it('defers to sessionProblem for anything within 24 hours', () => {
    expect(sessionProblemUpTo({ startTs: now - H, endTs: now - 2 * H }, [], now, undefined, Infinity)).toMatch(/after the start/)
    expect(sessionProblemUpTo({ startTs: now - H, endTs: null }, [other(now - 5 * H, null)], now)).toMatch(/already running/)
    expect(sessionProblemUpTo({ startTs: now - MAX_SESSION_MS, endTs: now }, [], now)).toBeNull()
  })
})
