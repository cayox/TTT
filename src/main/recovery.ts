import type { Session } from '@shared/types'
import { HEARTBEAT_GAP_MS, interruptedSessionEnd } from './resume'

/**
 * Decide the end timestamp for an open session left over from a previous run.
 * Returns null if the session is not stale (started today or later). Startup asks startupSessionEnd,
 * which first lets a session with a fresh heartbeat go on.
 * Ends at the last heartbeat (clamped to [start, now]); falls back to start when no heartbeat, which
 * makes it empty, so sessions.stop removes it.
 */
export function staleSessionEnd(s: Session, heartbeat: number | null, dayStart: number, now: number): number | null {
  if (s.endTs !== null || s.startTs >= dayStart) return null
  const hb = heartbeat ?? s.startTs
  return Math.min(Math.max(hb, s.startTs), now)
}

export interface StartupEnd {
  /** When the session ends, before rounding. At or before its start, sessions.stop removes it. */
  end: number
  /** Why: it began on an earlier day and TTT was gone since, or TTT was not running for a while today. */
  reason: 'earlierDay' | 'interrupted'
}

/**
 * What startup does with a session left open by the previous run. A fresh heartbeat (within
 * HEARTBEAT_GAP_MS) means TTT was only restarted, an update or a quick quit, so the session goes on
 * whatever day it began: a night shift from 22:00 restarted at 00:30 keeps running. Otherwise it ends
 * at the last heartbeat, by staleSessionEnd for a session from an earlier day and by
 * interruptedSessionEnd for one from today. Null keeps it running.
 *
 * Sessions that run too long are not judged here: the away watcher (away.ts) still catches them.
 */
export function startupSessionEnd(s: Session, heartbeat: number | null, dayStart: number, now: number, maxGapMs = HEARTBEAT_GAP_MS): StartupEnd | null {
  if (s.endTs !== null) return null
  if (heartbeat !== null && now - Math.max(heartbeat, s.startTs) <= maxGapMs) return null
  const stale = staleSessionEnd(s, heartbeat, dayStart, now)
  if (stale !== null) return { end: stale, reason: 'earlierDay' }
  const interrupted = interruptedSessionEnd(s, heartbeat, now, maxGapMs)
  return interrupted === null ? null : { end: interrupted, reason: 'interrupted' }
}
