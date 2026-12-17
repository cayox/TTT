import { readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'

export const DOWNLOAD_PREFIX = 'ttt-update-'

/**
 * Removes update downloads that earlier runs left in the temp folder (a crash, a power cut). Only
 * ones older than an hour: a swap script that has not finished yet may still be using a fresh one.
 * Returns how many were removed.
 */
export async function removeLeftoverDownloads(tempDir: string, now = Date.now(), minAgeMs = 3600000): Promise<number> {
  let removed = 0
  const names = await readdir(tempDir).catch(() => [] as string[])
  for (const name of names) {
    if (!name.startsWith(DOWNLOAD_PREFIX)) continue
    const p = join(tempDir, name)
    try {
      const st = await stat(p)
      if (!st.isDirectory() || now - st.mtimeMs < minAgeMs) continue
      await rm(p, { recursive: true, force: true })
      removed++
    } catch {
      /* gone already, or not ours to remove */
    }
  }
  return removed
}
