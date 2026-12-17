import type { Settings } from '../../../shared/types'

type AutoSettings = Pick<Settings, 'autoTrack' | 'workSsids' | 'workPlaces'>

/** The work networks and places automatic tracking watches; empty when it is off. */
export function autoTrackWhere(s: AutoSettings): string[] {
  return s.autoTrack ? [...s.workSsids, ...s.workPlaces.map((p) => p.name)] : []
}

/** What the Wi-Fi icon in the top bar says: whether automatic tracking can run, and where. */
export function autoTrackStatus(s: AutoSettings | null): { on: boolean; title: string } {
  if (!s?.autoTrack) return { on: false, title: 'Automatic tracking is off' }
  const where = autoTrackWhere(s)
  if (!where.length) return { on: false, title: 'Automatic tracking is on, but no work network or place is set' }
  return { on: true, title: `Automatic tracking on ${where.join(', ')}` }
}
