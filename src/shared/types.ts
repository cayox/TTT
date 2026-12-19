import type { HolidayRegion } from './holidays'
import type { ChangelogGroup } from './changelog'
import type { TrackRounding } from './slots'

export type SessionSource = 'manual' | 'wifi'

export interface Session {
  id: number
  startTs: number // epoch ms
  endTs: number | null // null while running
  source: SessionSource
  note: string
  projectId: number | null
}

/** Palette keys; each maps to a theme-aware CSS color (--p-<key>). */
export const PROJECT_COLORS = ['brass', 'sage', 'clay', 'slate', 'teal', 'plum', 'rose', 'ochre'] as const
export type ProjectColor = (typeof PROJECT_COLORS)[number]

export interface Project {
  id: number
  name: string
  color: ProjectColor
  archived: boolean
}

/** What the Mac can see of the current network. ssid is null when macOS hides it (no Location permission). */
export interface CurrentNetwork {
  ssid: string | null
  /** MAC address of the default router; identifies the network without the SSID. */
  routerId: string | null
  gateway: string | null
}

/** macOS Location authorization for TTT; 'unknown' when it cannot be read (no helper, or not macOS). */
/** A location fix from macOS (derived from nearby Wi-Fi on a Mac). */
export interface LocationFix {
  lat: number
  lon: number
  /** Radius of uncertainty in meters. */
  accuracy: number
}

/** A place where auto-tracking runs, matched by location instead of by network. */
export interface WorkPlace {
  name: string
  lat: number
  lon: number
  /** Meters around the point that count as being there. */
  radius: number
}

/** Radii offered for a work place, in meters. */
export const PLACE_RADII = [100, 250, 500, 1000] as const

export type LocationStatus = 'granted' | 'denied' | 'restricted' | 'notDetermined' | 'unknown'

/** A release on GitHub that is newer than the running app. */
export interface UpdateRelease {
  /** Without a leading `v`. */
  version: string
  /** Release notes, parsed into changelog groups. */
  groups: ChangelogGroup[]
  publishedAt: string | null
  /** Release page on GitHub. */
  url: string
  prerelease: boolean
  /** The downloadable build for this Mac; null when the release has none. */
  asset: {
    name: string
    url: string
    size: number
    sha256: string | null
  } | null
}

export type UpdatePhase = 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'error'

export interface UpdateState {
  phase: UpdatePhase
  currentVersion: string
  /** Releases newer than the running version, newest first; empty when up to date. */
  releases: UpdateRelease[]
  /** 0..1 while downloading. */
  progress: number
  error: string | null
  /** When the last check finished, epoch ms. */
  lastCheck: number | null
  /** Version the user chose to skip; '' = none. The dialog stays closed for it, Settings still shows it. */
  skipped: string
  /** False when TTT cannot replace itself (unpackaged, or installed somewhere read-only). */
  canInstall: boolean
}

export type DayKind = 'holiday' | 'vacation' | 'sick' | 'custom'

export interface DayOverride {
  date: string // YYYY-MM-DD (local)
  kind: DayKind
  expectedMinutes: number | null // null = use weekly schedule
}

/** Expected minutes per weekday, index 0 = Monday … 6 = Sunday */
export type Schedule = number[]

export interface Settings {
  theme: 'system' | 'light' | 'dark'
  weekStart: 0 | 6 // 0 = Monday, 6 = Sunday
  workSsids: string[]
  graceMinutes: number
  autoTrack: boolean
  launchAtLogin: boolean
  creditKinds: DayKind[] // kinds credited with expected worktime
  /** Project new sessions go to; null = first active project. */
  defaultProjectId: number | null
  /** Work network name -> router MAC, to recognize it when macOS hides the SSID. */
  networkRouters: Record<string, string>
  /** Work places matched by location, for when the Wi-Fi alone does not tell where you are. */
  workPlaces: WorkPlace[]
  /** Work network or work place name -> project for auto-started sessions; missing = default project. */
  ssidProjects: Record<string, number>
  /** Overtime (+) or undertime (−) in minutes carried over from before tracking; added to the running balance. */
  startingBalance: number
  /** Name printed on exported timesheets. */
  exportName: string
  /**
   * Project id -> its monthly hours from the work contract over time, oldest first. Required for
   * every active project (0 h is allowed); a month's target is the sum of the hours in effect in
   * that month, spread over its days like the weekly schedule.
   */
  projectHours: Record<string, { from: string | null; min: number }[]>
  /** First-run welcome flow finished or skipped. */
  onboarded: boolean
  /** Look for new releases on GitHub in the background. */
  autoCheckUpdates: boolean
  /** Version the user chose to skip; '' = none. */
  skippedUpdate: string
  /** Minute interval offered when picking a time (1 = every minute). */
  timeStep: number
  /** Round the times of starting and stopping (by hand or automatically) to timeStep. */
  trackRounding: TrackRounding
  /** Watch the German break rules (ArbZG): remind about breaks, flag days that break them. */
  breakRules: boolean
  /** Take a missed legal break off the counted time, the way payroll does. */
  deductBreaks: boolean
  /** Ask what to do with time away from the Mac (idle or asleep) once it is this long; 0 = never. */
  idleMinutes: number
  /** A session running this long is probably forgotten: ask, or stop it when you are away; 0 = never. */
  maxSessionHours: number
  /** Which macOS notifications TTT sends. */
  notifications: NotificationSettings
  /** Round session times on exports to this many minutes; 0 = exact. */
  exportRoundMin: number
  /**
   * How exportRoundMin rounds: 'nearest' moves start and end to the nearest step; 'employer'
   * rounds the start up and the end down, so a sheet never shows more than was worked.
   */
  exportRounding: ExportRounding
  /** CSV exports: 'comma' (comma between fields, decimal point) or 'semicolon' (semicolon and decimal comma, for Excel set to German). */
  csvFormat: CsvFormat
  /**
   * German state whose public holidays count as days off (like a day marked 'holiday'); null = none,
   * so only the days you mark count. A day you marked yourself always wins over a public holiday.
   */
  holidayRegion: HolidayRegion | null
  /** Start or pause from anywhere; an Electron accelerator, '' = off. */
  globalShortcut: string
}

export interface NotificationSettings {
  /** Wi-Fi started or stopped tracking. */
  autoTrack: boolean
  /** Today's expected hours are done. */
  target: boolean
  /** A legal break is due, or the day gets too long. */
  breaks: boolean
  /** A planned clock-out is coming up or happened. */
  clockOut: boolean
  /** A session has been running for very long. */
  forgotten: boolean
}

/** Offered in Settings; the value is an Electron accelerator. */
export const GLOBAL_SHORTCUTS: { value: string; label: string }[] = [
  { value: '', label: 'Off' },
  { value: 'Control+Alt+Space', label: '⌃⌥Space' },
  { value: 'Control+Alt+Command+T', label: '⌃⌥⌘T' },
  { value: 'Alt+Shift+T', label: '⌥⇧T' }
]

export const EXPORT_ROUNDING = [0, 5, 10, 15, 30] as const

export const EXPORT_ROUNDING_MODES = ['nearest', 'employer'] as const
export type ExportRounding = (typeof EXPORT_ROUNDING_MODES)[number]

export const CSV_FORMATS = ['comma', 'semicolon'] as const
export type CsvFormat = (typeof CSV_FORMATS)[number]

/** Minute intervals offered in Settings. */
export const TIME_STEPS = [1, 5, 10, 15, 30] as const

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  weekStart: 0,
  workSsids: [],
  graceMinutes: 5,
  autoTrack: false,
  launchAtLogin: false,
  creditKinds: ['vacation', 'sick', 'holiday'],
  defaultProjectId: null,
  networkRouters: {},
  workPlaces: [],
  ssidProjects: {},
  startingBalance: 0,
  exportName: '',
  projectHours: {},
  onboarded: false,
  autoCheckUpdates: true,
  skippedUpdate: '',
  timeStep: 15,
  trackRounding: 'off',
  breakRules: true,
  deductBreaks: false,
  idleMinutes: 15,
  maxSessionHours: 12,
  notifications: { autoTrack: true, target: true, breaks: true, clockOut: true, forgotten: true },
  exportRoundMin: 0,
  exportRounding: 'nearest',
  csvFormat: 'comma',
  holidayRegion: null,
  globalShortcut: ''
}

export const DEFAULT_SCHEDULE: Schedule = [480, 480, 480, 480, 480, 0, 0]

/** A database backup in the backups folder. */
export interface BackupEntry {
  name: string
  /** Epoch ms. */
  at: number
  size: number
  kind: 'daily' | 'migration' | 'manual' | 'import'
}

export interface BackupInfo {
  dir: string
  backups: BackupEntry[]
}

/** What a JSON import brought in. */
export interface ImportResult {
  sessions: number
  projects: number
  /**
   * Settings in the file that were not valid (or not known to this version) and kept their
   * defaults; one project's broken monthly hours show as `projectHours.<id>`. Missing when none.
   */
  rejectedSettings?: string[]
  /** What the import changed on the way, e.g. a running session ended at the export time. */
  notes?: string[]
}
