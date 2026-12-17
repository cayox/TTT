import type { Session } from '@shared/types'

/** The heartbeat is written every 30 s while a session runs; a gap this long means TTT was not running. */
export const HEARTBEAT_GAP_MS = 5 * 60000

/**
 * The end for a session left open by a run that ended unexpectedly (a crash, a power cut, a forced
 * restart): when TTT last wrote its heartbeat, if that is longer ago than a few missed beats. TTT
 * cannot know you worked while it was not running, so the gap does not count. Null keeps the session
 * running: a quick restart (an update) does not cut it.
 *
 * Complements staleSessionEnd (recovery.ts), which handles sessions from an earlier day.
 */
export function interruptedSessionEnd(s: Session, heartbeat: number | null, now: number, maxGapMs = HEARTBEAT_GAP_MS): number | null {
  if (s.endTs !== null || heartbeat === null) return null
  // A start rounded ahead of the last heartbeat: the session itself is the last sign of life.
  const alive = Math.max(heartbeat, s.startTs)
  if (now - alive <= maxGapMs) return null
  return Math.min(alive, now)
}
