/** Minute grid for time pickers (Settings → time interval). */

const pad2 = (n: number): string => String(n).padStart(2, '0')

/** Minute values on the grid, e.g. step 15 -> [0, 15, 30, 45]. Invalid steps fall back to every minute. */
export function minuteOptions(step: number): number[] {
  const s = Number.isInteger(step) && step > 0 && step <= 60 && 60 % step === 0 ? step : 1
  return Array.from({ length: 60 / s }, (_, i) => i * s)
}

/** "HH:MM" rounded to the nearest grid slot (23:53 with step 15 stays on the same day as 23:45). */
export function snapClock(hhmm: string, step: number): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm)
  if (!m) return hhmm
  const opts = minuteOptions(step)
  const s = opts[1] ?? 60
  const total = Number(m[1]) * 60 + Number(m[2])
  const snapped = Math.min(23 * 60 + opts[opts.length - 1], Math.round(total / s) * s)
  return `${pad2(Math.floor(snapped / 60))}:${pad2(snapped % 60)}`
}

const MINUTE = 60000

/** Interval length in ms for a step (invalid steps: one hour, as minuteOptions offers only :00 then). */
const stepMs = (step: number): number => (minuteOptions(step)[1] ?? 60) * MINUTE

/**
 * The local time offset at ts in ms (UTC+1 = 3600000). Grid math runs on epoch ms shifted by it
 * instead of through local-time setters, which pick the wrong hour inside the hour repeated when
 * daylight saving time ends.
 */
const offsetAt = (ts: number): number => -new Date(ts).getTimezoneOffset() * MINUTE

/** Rounds ts on the local grid of `s` ms with `f`; the grid of an interval that divides an hour is the same on both sides of a DST change. */
const onGrid = (ts: number, s: number, f: (x: number) => number): number => {
  const off = offsetAt(ts)
  return f((ts + off) / s) * s - off
}

/** First grid slot at or after ts (local time), as epoch ms. */
export function nextSlot(ts: number, step: number): number {
  return onGrid(ts, stepMs(step), Math.ceil)
}

/** How tracked start and stop times are rounded to the interval. */
export type TrackRounding = 'off' | 'nearest' | 'up' | 'down'
export const TRACK_ROUNDINGS: TrackRounding[] = ['off', 'nearest', 'up', 'down']

/**
 * ts rounded to the interval grid of local time ('up' to the next slot, 'down' to the previous,
 * 'nearest' to the closest; 'off' leaves it). Works on the minute of ts, so 09:00:40 counts as
 * 09:00 and stays there when rounding up.
 */
export function roundToStep(ts: number, step: number, mode: TrackRounding): number {
  if (mode === 'off') return ts
  const minute = onGrid(ts, MINUTE, Math.floor)
  return onGrid(minute, stepMs(step), mode === 'up' ? Math.ceil : mode === 'down' ? Math.floor : Math.round)
}
