import type { HoursChange } from '../../../../shared/hours'

/**
 * A project can be deleted only while nothing refers to it: no sessions and no monthly hours in
 * its history (deleting those would rewrite past targets). The rest can only be archived. The
 * main process enforces the same rule; `used` is null while the session counts are unknown.
 */
export function canDelete(used: number | null, hours: HoursChange[] | undefined): boolean {
  return used === 0 && !(hours ?? []).some((c) => c.min > 0)
}

/** The project's id taken out of the work-network and work-place mappings, or null when none pointed to it. */
export function withoutProject(map: Record<string, number>, id: number): Record<string, number> | null {
  const entries = Object.entries(map)
  const kept = entries.filter(([, v]) => v !== id)
  return kept.length === entries.length ? null : Object.fromEntries(kept)
}
