import type { Channel } from '@shared/ipc'
import { PROJECT_COLORS } from '@shared/types'

/**
 * Argument checks for every IPC channel, applied before a handler runs. The renderer is trusted
 * code, but a bug there (a NaN, a string where a number belongs) should be refused at the door
 * rather than reach Math.min, SQLite or a file path. Deeper rules (overlaps, settings ranges)
 * stay with the repos; this only checks shapes.
 */
type Check = (v: unknown) => boolean

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const int =
  (min: number, max: number): Check =>
  (v) =>
    Number.isSafeInteger(v) && (v as number) >= min && (v as number) <= max
const id = int(1, Number.MAX_SAFE_INTEGER)
/** Epoch milliseconds: finite, and not absurd (before 1970 or after 9999). */
const ts: Check = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 253402300800000
const finite: Check = (v) => typeof v === 'number' && Number.isFinite(v)
const str =
  (max: number): Check =>
  (v) =>
    typeof v === 'string' && v.length <= max
const date: Check = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
const oneOf =
  (list: readonly unknown[]): Check =>
  (v) =>
    list.includes(v)
const bool: Check = (v) => typeof v === 'boolean'
const nullable =
  (c: Check): Check =>
  (v) =>
    v === null || c(v)
const optional =
  (c: Check): Check =>
  (v) =>
    v === undefined || c(v)
const any: Check = () => true
/** An object with only the given keys, each optional unless listed in `required`. */
const shape =
  (fields: Record<string, Check>, required: string[] = []): Check =>
  (v) =>
    isObj(v) && required.every((k) => k in v) && Object.entries(v).every(([k, x]) => k in fields && (x === undefined || fields[k](x)))

const source = oneOf(['manual', 'wifi'])
/** Whole minutes in a day, as the schedule, days off and an imported file all store them. */
const minutesOfDay = int(0, 1440)
const range = oneOf(['7d', '30d', '90d', '1y', 'all'])
const year = int(1970, 9999)
const month = int(0, 11)
const override = shape({ date, kind: oneOf(['holiday', 'vacation', 'sick', 'custom']), expectedMinutes: nullable(minutesOfDay) }, [
  'date',
  'kind',
  'expectedMinutes'
])
/** An array of at most `max` items, each passing `c`. */
const listOf =
  (c: Check, max: number): Check =>
  (v) =>
    Array.isArray(v) && v.length <= max && v.every(c)
/** Most days one call may mark at once (a year and a bit). */
const MAX_DAYS = 400
const sessionFields = { startTs: ts, endTs: nullable(ts), source, note: str(10000), projectId: nullable(id) }

export const ARGS: Record<Channel, Check[]> = {
  'app:ping': [],
  'app:version': [],
  'app:changelog': [],
  'app:diagnostics': [],
  'app:revealLog': [],
  'sessions:current': [],
  'sessions:start': [optional(nullable(id))],
  'sessions:stop': [],
  'sessions:stopAt': [ts],
  'sessions:plannedStop': [],
  'sessions:cancelPlannedStop': [],
  'sessions:list': [finite, finite],
  'sessions:add': [shape(sessionFields, ['startTs', 'endTs', 'source'])],
  'sessions:update': [id, shape(sessionFields)],
  'sessions:remove': [id],
  'sessions:suggest': [],
  'schedule:get': [],
  'schedule:set': [(v) => Array.isArray(v) && v.length === 7 && v.every(minutesOfDay)],
  'overrides:list': [date, date],
  'overrides:set': [override],
  'overrides:remove': [date],
  'overrides:apply': [shape({ set: listOf(override, MAX_DAYS), remove: listOf(date, MAX_DAYS) }, ['set', 'remove'])],
  'projects:list': [],
  'projects:add': [shape({ name: str(200), color: oneOf(PROJECT_COLORS) }, ['name', 'color'])],
  'projects:update': [id, shape({ name: str(200), color: oneOf(PROJECT_COLORS), archived: bool })],
  'projects:remove': [id],
  'projects:usage': [],
  'wifi:current': [],
  'wifi:locationStatus': [],
  'wifi:requestLocation': [],
  'wifi:openLocationSettings': [],
  'wifi:location': [],
  'export:pdf': [year, month],
  'export:copyText': [year, month],
  'export:openWhatsapp': [year, month],
  'export:csv': [year, month],
  'export:csvDaily': [year, month],
  'export:ics': [year, month],
  'export:openLast': [],
  'export:revealLast': [],
  'export:shareLast': [],
  'update:state': [],
  'update:check': [],
  'update:download': [],
  'update:install': [],
  'update:skip': [str(100)],
  'update:dismiss': [],
  'update:openRelease': [optional(str(100))],
  'data:exportJson': [],
  'data:exportCsv': [],
  'data:import': [],
  'data:backups': [],
  'data:backupNow': [],
  'data:openBackups': [],
  'data:restore': [str(255)],
  'settings:get': [],
  // Every key and value is checked by the settings repo, which refuses the whole patch on any error.
  'settings:set': [(v) => isObj(v) && any(v)],
  'stats:range': [range],
  'stats:balance': [],
  'stats:month': [],
  'stats:months': [int(1, 1200)],
  'stats:projects': [range],
  'stats:targets': [date, date],
  'stats:missing': []
}

/** Why the arguments for a channel are refused, or null when they are fine. Trailing undefineds count as missing. */
export function badArgs(channel: Channel, args: unknown[]): string | null {
  const checks = ARGS[channel]
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the channel name comes from the renderer, so an unknown one is possible at runtime
  if (!checks) return `Unknown channel ${channel}`
  let n = args.length
  while (n > 0 && args[n - 1] === undefined) n--
  if (n > checks.length) return `${channel}: expected at most ${checks.length} arguments, got ${n}`
  for (let i = 0; i < checks.length; i++) if (!checks[i](args[i])) return `${channel}: argument ${i + 1} is invalid`
  return null
}
