import { isHolidayRegion } from './holidays'
import { normalizeChanges, type HoursChange } from './hours'
import { TRACK_ROUNDINGS, type TrackRounding } from './slots'
import {
  CSV_FORMATS,
  DEFAULT_SETTINGS,
  EXPORT_ROUNDING,
  EXPORT_ROUNDING_MODES,
  GLOBAL_SHORTCUTS,
  TIME_STEPS,
  type DayKind,
  type Settings,
  type WorkPlace
} from './types'

const KINDS: DayKind[] = ['holiday', 'vacation', 'sick', 'custom']
type Key = keyof Settings

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const num = (v: unknown, min: number, max: number): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : undefined)
const int = (v: unknown, min: number, max: number): number | undefined => {
  const n = num(v, min, max)
  return n !== undefined && Number.isInteger(n) ? n : undefined
}
const strings = (v: unknown): string[] | undefined => (Array.isArray(v) && v.every((x) => typeof x === 'string') ? v : undefined)
const record = <T>(v: unknown, ok: (x: unknown) => x is T): Record<string, T> | undefined =>
  isObj(v) && Object.values(v).every(ok) ? (v as Record<string, T>) : undefined
const isString = (x: unknown): x is string => typeof x === 'string'
const isMinutes = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/
const isId = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x) && x > 0

/** Keeps the well-formed places, trimmed, one per name. */
const places = (v: unknown): WorkPlace[] | undefined => {
  if (!Array.isArray(v)) return undefined
  const out: WorkPlace[] = []
  for (const p of v) {
    if (!isObj(p) || typeof p.name !== 'string') continue
    const name = p.name.trim()
    const lat = num(p.lat, -90, 90)
    const lon = num(p.lon, -180, 180)
    const radius = num(p.radius, 10, 10000)
    if (!name || lat === undefined || lon === undefined || radius === undefined) continue
    if (out.some((x) => x.name.toLowerCase() === name.toLowerCase())) continue
    out.push({ name, lat, lon, radius })
  }
  return out
}

/** Checks one value; undefined means it is not acceptable for that key. */
const CHECK: { [K in Key]: (v: unknown) => Settings[K] | undefined } = {
  theme: (v) => (v === 'system' || v === 'light' || v === 'dark' ? v : undefined),
  weekStart: (v) => (v === 0 || v === 6 ? v : undefined),
  workSsids: (v) =>
    strings(v)
      ?.map((s) => s.trim())
      .filter(Boolean),
  graceMinutes: (v) => num(v, 0, 240),
  autoTrack: (v) => (typeof v === 'boolean' ? v : undefined),
  launchAtLogin: (v) => (typeof v === 'boolean' ? v : undefined),
  creditKinds: (v) => strings(v)?.filter((k): k is DayKind => (KINDS as string[]).includes(k)),
  defaultProjectId: (v) => (v === null || isId(v) ? v : undefined),
  networkRouters: (v) => record(v, isString),
  workPlaces: places,
  ssidProjects: (v) => record(v, isId),
  startingBalance: (v) => num(v, -1e7, 1e7),
  exportName: (v) => (typeof v === 'string' ? v.slice(0, 200) : undefined),
  projectHours: (v) => {
    if (!isObj(v)) return undefined
    const out: Settings['projectHours'] = {}
    for (const [id, list] of Object.entries(v)) {
      if (!Array.isArray(list)) return undefined
      const ok = list.every((c) => isObj(c) && (c.from === null || (typeof c.from === 'string' && MONTH.test(c.from))) && isMinutes(c.min) && c.min <= 744 * 60)
      if (!ok) return undefined
      out[id] = normalizeChanges(list as HoursChange[])
    }
    return out
  },
  onboarded: (v) => (typeof v === 'boolean' ? v : undefined),
  autoCheckUpdates: (v) => (typeof v === 'boolean' ? v : undefined),
  skippedUpdate: (v) => (typeof v === 'string' ? v : undefined),
  trackRounding: (v) => ((TRACK_ROUNDINGS as unknown[]).includes(v) ? (v as TrackRounding) : undefined),
  timeStep: (v) => ((TIME_STEPS as readonly unknown[]).includes(v) ? (v as number) : undefined),
  breakRules: (v) => (typeof v === 'boolean' ? v : undefined),
  deductBreaks: (v) => (typeof v === 'boolean' ? v : undefined),
  idleMinutes: (v) => int(v, 0, 240),
  maxSessionHours: (v) => int(v, 0, 24),
  notifications: (v) => {
    if (!isObj(v)) return undefined
    const out = { ...DEFAULT_SETTINGS.notifications }
    for (const k of Object.keys(out) as (keyof typeof out)[]) if (typeof v[k] === 'boolean') out[k] = v[k]
    return out
  },
  exportRoundMin: (v) => ((EXPORT_ROUNDING as readonly unknown[]).includes(v) ? (v as number) : undefined),
  exportRounding: (v) => ((EXPORT_ROUNDING_MODES as readonly unknown[]).includes(v) ? (v as Settings['exportRounding']) : undefined),
  csvFormat: (v) => ((CSV_FORMATS as readonly unknown[]).includes(v) ? (v as Settings['csvFormat']) : undefined),
  holidayRegion: (v) => (v === null || isHolidayRegion(v) ? v : undefined),
  globalShortcut: (v) => (typeof v === 'string' && GLOBAL_SHORTCUTS.some((s) => s.value === v) ? v : undefined)
}

/** Keeps the acceptable keys of a patch and drops the rest (unknown keys, wrong types, out of range). */
export function cleanPatch(patch: Record<string, unknown>): {
  clean: Partial<Settings>
  rejected: string[]
} {
  const clean: Record<string, unknown> = {}
  const rejected: string[] = []
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue
    const check = (CHECK as Record<string, (v: unknown) => unknown>)[k]
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- Record lookup: a key with no checker is undefined at runtime
    const ok = check?.(v)
    if (ok === undefined) rejected.push(k)
    else clean[k] = ok
  }
  return { clean, rejected }
}

/** Full settings from stored values: anything missing or broken falls back to its default. */
export function readSettings(stored: Record<string, unknown>): Settings {
  return { ...DEFAULT_SETTINGS, ...cleanPatch(stored).clean }
}

/**
 * Settings from an import: like cleanPatch, but the monthly hours are checked per project, so one
 * broken history only loses that project's hours (it then asks for them) instead of everyone's.
 * Rejected project hours are named `projectHours.<id>`.
 */
export function cleanImportedSettings(stored: Record<string, unknown>): { clean: Partial<Settings>; rejected: string[] } {
  const { projectHours, ...rest } = stored
  const { clean, rejected } = cleanPatch(rest)
  if (projectHours === undefined) return { clean, rejected }
  if (!isObj(projectHours)) return { clean, rejected: [...rejected, 'projectHours'] }
  const hours: Settings['projectHours'] = {}
  for (const [id, list] of Object.entries(projectHours)) {
    const ok = /^[1-9]\d*$/.test(id) ? CHECK.projectHours({ [id]: list }) : undefined
    if (ok) hours[id] = ok[id]
    else rejected.push(`projectHours.${id}`)
  }
  return { clean: { ...clean, projectHours: hours }, rejected }
}
