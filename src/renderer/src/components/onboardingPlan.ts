/** What the welcome tour saves, worked out apart from the component so it can be tested. */
import type { Project, ProjectColor, Settings } from '../../../shared/types'
import { setHoursAt, type ProjectHours } from '../../../shared/hours'

export interface DraftProject {
  /** Set once the project exists, so saving again updates it instead of creating another. */
  id?: number
  name: string
  color: ProjectColor
  /** Monthly hours in minutes; required (0 is fine), null = not set yet. */
  hoursMin: number | null
}

export type ProjectStep =
  { kind: 'add'; index: number; name: string; color: ProjectColor } | { kind: 'update'; index: number; id: number; name: string; color: ProjectColor }

/** The calls that save the project drafts: new ones are added, changed ones updated, unnamed and unchanged ones left alone. */
export function planProjects(drafts: DraftProject[], projects: Project[]): ProjectStep[] {
  const steps: ProjectStep[] = []
  drafts.forEach((d, index) => {
    const name = d.name.trim()
    if (!name) return
    if (d.id === undefined) return void steps.push({ kind: 'add', index, name, color: d.color })
    const cur = projects.find((p) => p.id === d.id)
    if (cur?.name !== name || cur.color !== d.color) steps.push({ kind: 'update', index, id: d.id, name, color: d.color })
  })
  return steps
}

/** The named drafts after saving, trimmed; `created` maps a draft's index to the id it was given. */
export function savedDrafts(drafts: DraftProject[], created: Record<number, number>): DraftProject[] {
  return (
    drafts
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- created is a Record: a draft that was not saved has no id, so the lookup is undefined at runtime
      .map((d, i) => (created[i] !== undefined ? { ...d, id: created[i] } : d))
      .filter((d) => d.name.trim())
      .map((d) => ({ ...d, name: d.name.trim() }))
  )
}

/** The saved projects' monthly hours set from `month` on; earlier changes in their history stay as they are. */
export function draftHours(drafts: DraftProject[], hours: ProjectHours, month: string): ProjectHours {
  const out = { ...hours }
  for (const d of drafts) if (d.id !== undefined && d.hoursMin !== null) out[String(d.id)] = setHoursAt(out[String(d.id)], month, d.hoursMin)
  return out
}

/** Settings the automatic-tracking step shows and may change. */
const AUTO_STEP_KEYS = ['workSsids', 'networkRouters', 'launchAtLogin'] as const

/**
 * What the automatic-tracking step saves: only what changed from the settings the tour started
 * with, so replaying the tour leaves the rest alone. Tracking stays on while there is a work
 * network or a work place to watch (places are not shown in the tour, but they count).
 */
export function autoStepPatch(before: Settings, draft: Settings): Partial<Settings> {
  const out: Partial<Settings> = {}
  for (const k of AUTO_STEP_KEYS) if (JSON.stringify(before[k]) !== JSON.stringify(draft[k])) Object.assign(out, { [k]: draft[k] })
  const autoTrack = draft.autoTrack && (draft.workSsids.length > 0 || draft.workPlaces.length > 0)
  if (autoTrack !== before.autoTrack) out.autoTrack = autoTrack
  return out
}
