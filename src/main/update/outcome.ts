import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

/** Where the swap script leaves its log and its outcome: next to the app's own log. */
export const updateLogFile = (logDir: string): string => join(logDir, 'update.log')
export const updateResultFile = (logDir: string): string => join(logDir, 'update-result')

export interface InstallOutcome {
  /** installed, rolled-back, aborted or failed (see script.ts). */
  result: string
  detail: string
}

/**
 * The outcome of the last install, which the swap script wrote after this app had quit; null when
 * there was none. Read once: the file is removed, so each outcome is reported at one launch only.
 */
export function takeInstallOutcome(logDir: string): InstallOutcome | null {
  const file = updateResultFile(logDir)
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return null
  }
  rmSync(file, { force: true })
  const [result = '', detail = ''] = text.split('\n')
  return result.trim() ? { result: result.trim(), detail: detail.trim() } : null
}
