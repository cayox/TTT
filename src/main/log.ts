import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { format } from 'node:util'

const MAX_BYTES = 1024 * 1024
const RING = 300

const ring: string[] = []
let file: string | null = null

function write(level: string, args: unknown[]): void {
  const line = `${new Date().toISOString()} ${level.padEnd(5)} ${format(...args)}`
  ring.push(line)
  if (ring.length > RING) ring.shift()
  if (!file) return
  try {
    if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) > MAX_BYTES) renameSync(file, `${file}.1`)
  } catch {
    /* ignore */
  }
  try {
    appendFileSync(file, `${line}\n`)
  } catch {
    /* disk full or gone: the ring still has it */
  }
}

/** The same error again within this long is counted, not written again. */
const REPEAT_WINDOW_MS = 60000

/**
 * Decides whether an error is written: the first of a kind is, repeats within the window are only
 * counted, and the next one written after the window says how many were left out. Returns that
 * count (0 for none) when the error should be written, null when it should be dropped.
 */
export function createRepeatFilter(windowMs = REPEAT_WINDOW_MS, maxKeys = 50) {
  const seen = new Map<string, { at: number; dropped: number }>()
  return (key: string, now: number): number | null => {
    const prev = seen.get(key)
    if (prev && now - prev.at < windowMs) {
      prev.dropped++
      return null
    }
    seen.delete(key)
    seen.set(key, { at: now, dropped: 0 })
    // Oldest first: a Map keeps insertion order.
    if (seen.size > maxKeys) {
      const oldest = seen.keys().next().value
      if (oldest !== undefined) seen.delete(oldest)
    }
    return prev?.dropped ?? 0
  }
}

const repeats = createRepeatFilter()
const errorKey = (e: unknown): string => (e instanceof Error ? (e.stack ?? `${e.name}: ${e.message}`) : String(e))

/** For errors that may come in a loop (a failing timer, a stuck handler): one line per kind and minute at most. */
export function logRepeated(level: string, label: string, e: unknown): void {
  const dropped = repeats(`${label}\n${errorKey(e)}`, Date.now())
  if (dropped === null) return
  write(level, dropped ? [label, e, `(also ${dropped} more times since the last report)`] : [label, e])
}

let hooked = false

/**
 * Keeps a log in <userData>/logs/ttt.log (rotated at 1 MB) and the last lines in memory, for
 * Settings → Copy diagnostics. Console output still goes to the terminal.
 */
export function initLog(dir: string): string {
  mkdirSync(dir, { recursive: true })
  file = join(dir, 'ttt.log')
  if (hooked) return file
  hooked = true
  for (const level of ['warn', 'error', 'info'] as const) {
    const orig = console[level].bind(console)
    console[level] = (...args: unknown[]) => {
      write(level, args)
      orig(...args)
    }
  }
  // Handled, so one bad callback does not take the app down; rate-limited, so a loop cannot fill the log.
  process.on('uncaughtException', (e) => logRepeated('fatal', 'uncaught', e))
  process.on('unhandledRejection', (e) => logRepeated('error', 'unhandled rejection', e))
  return file
}

/** The log file, once initLog has run. */
export const logFile = (): string | null => file
export const logLine = (level: string, ...args: unknown[]): void => write(level, args)
export const recentLog = (): string[] => [...ring]
