/** Optimistic settings changes and how to take one back when saving it fails. */

/** The values `obj` has now for the keys `patch` touches. */
export function pickKeys<T extends object>(obj: T, patch: Partial<T>): Partial<T> {
  const out: Partial<T> = {}
  for (const k of Object.keys(patch) as (keyof T)[]) out[k] = obj[k]
  return out
}

/**
 * Undoes a change that could not be saved. Each key the change set goes back to its value from
 * before, unless something newer has replaced it in the meantime: that newer change stays.
 */
export function revertPatch<T extends object>(current: T, applied: Partial<T>, before: Partial<T>): T {
  const out = { ...current }
  for (const k of Object.keys(applied) as (keyof T)[]) if (Object.is(current[k], applied[k])) out[k] = before[k] as T[keyof T]
  return out
}
