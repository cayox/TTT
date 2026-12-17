/** Parsing and display for the typed number fields; kept apart from the components so it can be tested. */

const pad2 = (n: number): string => String(n).padStart(2, '0')

/** Minutes as "H:MM" (a duration, not a clock time). */
export const showDuration = (min: number): string => `${Math.floor(min / 60)}:${pad2(min % 60)}`

/** Accepts "7:30", "7.5", "7,5" or "7" (hours). Returns minutes, or null when it is not a duration. */
export function parseDuration(v: string): number | null {
  const t = v.trim()
  const hm = /^(\d{1,4}):(\d{1,2})$/.exec(t)
  if (hm) return Number(hm[2]) < 60 ? Number(hm[1]) * 60 + Number(hm[2]) : null
  const n = Number(t.replace(',', '.'))
  return t !== '' && Number.isFinite(n) && n >= 0 ? Math.round(n * 60) : null
}

/** Accepts "7", "7.5" or "7,5". Returns the number, or null for anything else (including ""). */
export function parseNumber(v: string): number | null {
  const t = v.trim().replace(',', '.')
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(t)) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

/** Keeps a value within min..max and drops floating-point noise (0.1 + 0.2). */
export const clampNumber = (n: number, min: number, max: number): number => Math.min(max, Math.max(min, Math.round(n * 1000) / 1000))

/** What a number field shows for a value. */
export const showNumber = (v: number, precision: number): string => (Number.isFinite(v) ? v.toFixed(precision) : '')

/**
 * The value a typed draft commits: the parsed number kept within bounds, or null when the draft
 * is not a number (the field then goes back to the last value).
 */
export function commitNumber(draft: string, min: number, max: number): number | null {
  const n = parseNumber(draft)
  return n === null ? null : clampNumber(n, min, max)
}
