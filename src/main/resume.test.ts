import { describe, expect, it } from 'vitest'
import { HEARTBEAT_GAP_MS, interruptedSessionEnd } from './resume'
import type { Session } from '@shared/types'

const H = 3600000
const at = (h: number, m = 0): number => h * H + m * 60000
const s = (startTs: number, endTs: number | null = null, source: Session['source'] = 'manual'): Session => ({
  id: 1,
  startTs,
  endTs,
  source,
  note: '',
  projectId: null
})

describe('interruptedSessionEnd', () => {
  it('ends a session at the last heartbeat when TTT was gone for hours', () => {
    // Started 09:00, power lost 12:00, back at 15:00: 12:00 to 15:00 is not work.
    expect(interruptedSessionEnd(s(at(9)), at(12), at(15))).toBe(at(12))
    expect(interruptedSessionEnd(s(at(9), null, 'wifi'), at(12), at(15))).toBe(at(12))
  })
  it('keeps the session through a quick restart', () => {
    expect(interruptedSessionEnd(s(at(9)), at(12), at(12, 1))).toBeNull()
    expect(interruptedSessionEnd(s(at(9)), at(12), at(12) + HEARTBEAT_GAP_MS)).toBeNull()
  })
  it('leaves closed sessions and a missing heartbeat alone', () => {
    expect(interruptedSessionEnd(s(at(9), at(10)), at(12), at(15))).toBeNull()
    expect(interruptedSessionEnd(s(at(9)), null, at(15))).toBeNull()
  })
  it('counts from the start when the heartbeat is older than the session', () => {
    // Start rounded up to 09:15 at 09:01; the old heartbeat is from yesterday's session.
    expect(interruptedSessionEnd(s(at(9, 15)), at(9, 1), at(9, 16))).toBeNull()
    expect(interruptedSessionEnd(s(at(9, 15)), at(9, 1), at(11))).toBe(at(9, 15))
  })
  it('ignores a heartbeat from the future (a clock that was set back)', () => {
    expect(interruptedSessionEnd(s(at(9)), at(20), at(15))).toBeNull()
  })
})
