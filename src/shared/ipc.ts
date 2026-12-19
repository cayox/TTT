import type {
  BackupInfo,
  CurrentNetwork,
  ImportResult,
  DayOverride,
  LocationFix,
  LocationStatus,
  UpdateState,
  Project,
  ProjectColor,
  Schedule,
  Session,
  SessionSource,
  Settings
} from './types'
import type { DayTarget, ProjectTotal, Range, RangeStats } from './time'
import type { MonthHours, MonthTotal } from './hours'
import type { ChangelogEntry } from './changelog'

export interface NewSession {
  startTs: number
  endTs: number | null
  source: SessionSource
  note?: string
  /** undefined = default project */
  projectId?: number | null
}

/** Typed IPC contract: channel → [args, result]. */
export interface IpcContract {
  'app:ping': [[], string]
  /** App version, e.g. 0.1.0-beta.1. */
  'app:version': [[], string]
  /** The bundled CHANGELOG.md, parsed; newest release first. Empty when it is missing. */
  'app:changelog': [[], ChangelogEntry[]]
  /** Version, system, data counts and recent log lines, for a bug report. Contains no session data. */
  'app:diagnostics': [[], string]
  /** Shows the log file in Finder. */
  'app:revealLog': [[], void]

  'sessions:current': [[], Session | null]
  /** projectId undefined = default project. */
  'sessions:start': [[projectId?: number | null], Session]
  'sessions:stop': [[], Session | null]
  /** Clock out at endTs: now or earlier stops right away with that end; later schedules the stop. */
  'sessions:stopAt': [[endTs: number], Session | null]
  /** When the running session is set to stop; null = not planned. */
  'sessions:plannedStop': [[], number | null]
  'sessions:cancelPlannedStop': [[], void]
  'sessions:list': [[fromTs: number, toTs: number], Session[]]
  'sessions:add': [[NewSession], Session]
  'sessions:update': [[id: number, patch: Partial<Omit<Session, 'id'>>], Session | null]
  'sessions:remove': [[id: number], void]
  /** The project you usually work on at this weekday and hour; null when there is no habit. */
  'sessions:suggest': [[], number | null]

  'schedule:get': [[], Schedule]
  'schedule:set': [[Schedule], Schedule]

  'overrides:list': [[fromDate: string, toDate: string], DayOverride[]]
  'overrides:set': [[DayOverride], void]
  'overrides:remove': [[date: string], void]
  /** Removes the `remove` dates, then saves `set`, in one transaction: all or nothing (at most 400 days each). */
  'overrides:apply': [[{ set: DayOverride[]; remove: string[] }], void]

  'projects:list': [[], Project[]]
  'projects:add': [[{ name: string; color: ProjectColor }], Project]
  'projects:update': [[id: number, patch: Partial<Omit<Project, 'id'>>], Project | null]
  'projects:remove': [[id: number], void]
  /** Session count per project id. */
  'projects:usage': [[], Record<number, number>]

  /** Current network: SSID (often hidden by macOS) plus the router id used as a fallback. */
  'wifi:current': [[], CurrentNetwork]
  /** Location authorization, which macOS requires before any app may read the Wi-Fi name. Never prompts. */
  'wifi:locationStatus': [[], LocationStatus]
  /** Shows the system Location prompt if undecided, then reports the resulting status. */
  'wifi:requestLocation': [[], LocationStatus]
  /** Opens System Settings at Location Services, for when access was denied. */
  'wifi:openLocationSettings': [[], void]
  /** A fresh location fix, for saving a work place; null without access or a fix. */
  'wifi:location': [[], LocationFix | null]

  /** Month timesheet as PDF via a save dialog; returns the saved path, or null if cancelled. month is 0-based. */
  'export:pdf': [[year: number, month: number], string | null]
  /** Copies the WhatsApp-formatted month summary to the clipboard and returns it. */
  'export:copyText': [[year: number, month: number], string]
  /** Opens WhatsApp with the month summary prefilled; false if WhatsApp is not installed. */
  'export:openWhatsapp': [[year: number, month: number], boolean]
  /** The month's sessions as CSV via a save dialog; returns the path, or null if cancelled. */
  'export:csv': [[year: number, month: number], string | null]
  /** The month as one row per day (worked, break, target, difference) as CSV via a save dialog. */
  'export:csvDaily': [[year: number, month: number], string | null]
  /** The month's sessions as a calendar file (.ics) via a save dialog. */
  'export:ics': [[year: number, month: number], string | null]
  /** Act on the file the last export saved: PDF, CSV, calendar or JSON (main remembers the path; the renderer never passes one). */
  'export:openLast': [[], void]
  'export:revealLast': [[], void]
  'export:shareLast': [[], void]

  /** Where the updater stands; also pushed to the renderer on every change. */
  'update:state': [[], UpdateState]
  /** Looks for newer releases now; a manual check reports its failures. */
  'update:check': [[], UpdateState]
  /** Downloads and unpacks the newest release, ready to install. */
  'update:download': [[], UpdateState]
  /** Replaces the app with the downloaded build and restarts it. */
  'update:install': [[], void]
  /** Stop offering this version until a newer one appears. */
  'update:skip': [[version: string], UpdateState]
  /** Put the offer away until the next check. */
  'update:dismiss': [[], UpdateState]
  /** Opens a release page on GitHub; the newest one by default. */
  'update:openRelease': [[version?: string], void]

  /** Everything as one JSON file (a full backup another Mac can import). */
  'data:exportJson': [[], string | null]
  /** Every session as CSV. */
  'data:exportCsv': [[], string | null]
  /** Replaces all data with a JSON export after confirming; false when cancelled. rejectedSettings lists settings that were not valid. */
  'data:import': [[], false | ImportResult]
  'data:backups': [[], BackupInfo]
  'data:backupNow': [[], string]
  'data:openBackups': [[], void]
  /** Restores a backup by file name after confirming, then restarts; false when cancelled. */
  'data:restore': [[name: string], boolean]

  'settings:get': [[], Settings]
  'settings:set': [[Partial<Settings>], Settings]

  /** Stats for a range, computed in main from live DB data. */
  'stats:range': [[Range], RangeStats]
  /** Running overtime balance (minutes) since first session. */
  'stats:balance': [[], number]
  /** Progress through this month's monthly hours (contractMin is 0 while no project has hours). */
  'stats:month': [[], MonthHours]
  /** Totals for the last `count` months, oldest first. */
  'stats:months': [[count: number], MonthTotal[]]
  /** Minutes per project within a range. */
  'stats:projects': [[Range], ProjectTotal[]]
  /** Each day's target from the monthly hours, for dates from..to (YYYY-MM-DD, at most 400 days). */
  'stats:targets': [[from: string, to: string], Record<string, DayTarget>]
  /** Recent past workdays with nothing tracked and no day off marked, oldest first. */
  'stats:missing': [[], string[]]
}
export type Channel = keyof IpcContract
export type Api = {
  [C in Channel]: (...args: IpcContract[C][0]) => Promise<IpcContract[C][1]>
}
export const CHANNELS: Channel[] = [
  'app:ping',
  'app:version',
  'app:changelog',
  'app:diagnostics',
  'app:revealLog',
  'sessions:current',
  'sessions:start',
  'sessions:stop',
  'sessions:stopAt',
  'sessions:plannedStop',
  'sessions:cancelPlannedStop',
  'sessions:list',
  'sessions:add',
  'sessions:update',
  'sessions:remove',
  'sessions:suggest',
  'schedule:get',
  'schedule:set',
  'overrides:list',
  'overrides:set',
  'overrides:remove',
  'overrides:apply',
  'projects:list',
  'projects:add',
  'projects:update',
  'projects:remove',
  'projects:usage',
  'wifi:current',
  'wifi:locationStatus',
  'wifi:requestLocation',
  'wifi:openLocationSettings',
  'wifi:location',
  'export:pdf',
  'export:copyText',
  'export:openWhatsapp',
  'export:csv',
  'export:csvDaily',
  'export:ics',
  'export:openLast',
  'export:revealLast',
  'export:shareLast',
  'update:state',
  'update:check',
  'update:download',
  'update:install',
  'update:skip',
  'update:dismiss',
  'update:openRelease',
  'data:exportJson',
  'data:exportCsv',
  'data:import',
  'data:backups',
  'data:backupNow',
  'data:openBackups',
  'data:restore',
  'settings:get',
  'settings:set',
  'stats:range',
  'stats:balance',
  'stats:projects',
  'stats:month',
  'stats:months',
  'stats:missing',
  'stats:targets'
]

/** Push events main → renderer. */
export const EVENT_SESSIONS_CHANGED = 'sessions:changed'
export const EVENT_PROJECTS_CHANGED = 'projects:changed'
/** Carries the new UpdateState. */
export const EVENT_UPDATE_CHANGED = 'update:changed'
/** All data was replaced (import): reload everything. */
export const EVENT_DATA_REPLACED = 'data:replaced'
/** Carries the page a ttt://open link asks for, as a plain string: 'today', 'history', 'stats' or 'settings'. */
export const EVENT_NAVIGATE = 'app:navigate'
