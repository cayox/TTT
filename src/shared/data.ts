import { formatClock } from './format'
import { dateKey } from './time'
import { KIND_NAMES, WEEKDAY_SHORT, type MonthReport } from './report'
import { PROJECT_COLORS, type CsvFormat, type DayOverride, type Project, type Schedule, type Session, type Settings } from './types'
import { EARLIEST_TS, MAX_SESSION_MS, SLACK_MS, overrideProblem, sessionProblem } from './validate'
import { intersects } from './intervals'

/**
 * Everything TTT stores, as one JSON file: a full backup that another Mac can import.
 *
 * Format 1, all versions so far. `settings` holds what the version that wrote it had; import
 * keeps what it knows and upgrades older shapes. Before 0.5.0 the monthly hours were one total
 * (`monthlyHoursMin`) or a map per project (`monthlyHoursByProject` + `projectMonthlyMin`); from
 * 0.5.0 they are `projectHours`, a history per project. Import keeps the old keys so the same
 * upgrade as at startup turns them into `projectHours` (settings.upgradeMonthlyHours). The
 * number only changes when an older TTT could not read a new file correctly.
 */
export interface DataDump {
  app: 'TTT'
  format: 1
  exportedAt: number
  version: string
  sessions: Session[]
  projects: Project[]
  schedule: Schedule
  overrides: DayOverride[]
  settings: Partial<Settings>
}

/**
 * sessionProblem, with a session allowed to be longer than 24 hours up to maxMs. The 24-hour limit
 * catches a mistyped time; it is not a rule TTT's own tracking keeps: a session runs as long as it
 * runs (with "forgotten session" off, or kept as work after a long sleep). Such a session must stay
 * editable and survive an export and import, so the paths that handle stored sessions pass a longer
 * limit: import any length, an edit up to the session's own length. All other rules still apply,
 * overlaps over the whole session.
 */
export function sessionProblemUpTo(
  s: { startTs: number; endTs: number | null },
  others: Session[],
  now: number,
  aheadMs = SLACK_MS,
  maxMs = MAX_SESSION_MS
): string | null {
  const end = s.endTs
  if (end === null || !Number.isFinite(s.startTs) || !Number.isFinite(end) || end - s.startTs <= MAX_SESSION_MS) return sessionProblem(s, others, now, aheadMs)
  if (end - s.startTs > maxMs)
    return maxMs <= MAX_SESSION_MS ? sessionProblem(s, others, now, aheadMs) : 'This session can only be made shorter: it is already longer than 24 hours'
  // Its last 24 hours carry every rule but overlaps: the end is checked, and the start lies before it.
  const own = sessionProblem({ startTs: end - MAX_SESSION_MS, endTs: end }, [], now, aheadMs)
  if (own) return own
  // Overlaps over the whole session, in sessionProblem's words: asked about the stretch that meets the first clash.
  const clash = others.filter((o) => intersects(s.startTs, end, o.startTs, o.endTs ?? Math.max(now, o.startTs + 1))).sort((x, y) => x.startTs - y.startTs)[0]
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- [0] is undefined when no session clashes
  if (!clash) return null
  const from = Math.max(s.startTs, clash.startTs)
  return sessionProblem({ startTs: from, endTs: Math.min(end, from + MAX_SESSION_MS) }, [clash], now, aheadMs) ?? 'It overlaps another session'
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v)
const isId = (v: unknown): v is number => isInt(v) && v > 0
/** How many problems an import error names before "and N more". */
const SHOW_PROBLEMS = 3

/** A checked dump, plus what import changed on the way that the user should hear about. */
export interface CheckedDump {
  dump: DataDump
  /** E.g. a running session that was ended at the export time. */
  notes: string[]
}

/**
 * Parses and checks a dump with the rules TTT applies to its own data: sessions end after they
 * start, do not overlap or lie in the future, start no earlier than 2000; at most one runs; days
 * are real dates with a known kind and 0–24 h. A session may be longer than 24 hours, since TTT can
 * track one that long and whatever it exports must import again (sessionProblemUpTo). A session
 * still running when the file was exported ends at the export time: it was tracked until then.
 * Throws one readable error naming the first problems, so a file imports whole or not at all.
 */
export function checkDump(text: string, now = Date.now()): CheckedDump {
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    throw new Error('The file is not valid JSON')
  }
  if (!isObj(v) || v.app !== 'TTT') throw new Error('This is not a TTT data export')
  if (v.format !== 1) throw new Error(`Unknown export format ${String(v.format)}; update TTT and try again`)
  const problems: string[] = []
  const notes: string[] = []
  const exportedAt = isInt(v.exportedAt) && v.exportedAt > 0 ? v.exportedAt : 0

  if (!Array.isArray(v.projects)) problems.push('the project list is missing')
  const projects: Project[] = []
  for (const [i, p] of (Array.isArray(v.projects) ? v.projects : []).entries()) {
    if (!isObj(p) || !isId(p.id) || typeof p.name !== 'string') {
      problems.push(`project ${i + 1} is broken`)
      continue
    }
    if (projects.some((x) => x.id === p.id)) problems.push(`project id ${p.id} appears twice`)
    projects.push({
      id: p.id,
      name: p.name.trim() || 'Untitled',
      color: (PROJECT_COLORS as readonly unknown[]).includes(p.color) ? (p.color as Project['color']) : 'brass',
      archived: !!p.archived
    })
  }
  const ids = new Set(projects.map((p) => p.id))

  if (!Array.isArray(v.sessions)) problems.push('the session list is missing')
  const sessions: Session[] = []
  const inRange = (ts: unknown): ts is number => isInt(ts) && ts >= EARLIEST_TS && ts <= now + SLACK_MS
  if (Array.isArray(v.sessions) && v.sessions.filter((s) => isObj(s) && s.endTs === null).length > 1) problems.push('more than one session is running')
  for (const [i, s] of (Array.isArray(v.sessions) ? v.sessions : []).entries()) {
    const label = isObj(s) && isId(s.id) ? `session ${s.id}` : `session ${i + 1}`
    if (!isObj(s) || !isId(s.id) || !(s.endTs === null || isInt(s.endTs)) || !isInt(s.startTs)) {
      problems.push(`${label} is broken`)
      continue
    }
    if (!inRange(s.startTs) || (s.endTs !== null && !inRange(s.endTs))) {
      problems.push(`${label} has a time before 2000 or in the future`)
      continue
    }
    let endTs = s.endTs
    if (endTs === null) {
      if (exportedAt > s.startTs) {
        endTs = Math.min(exportedAt, now)
        notes.push(`The session that was running when the file was exported ends at the export time, ${new Date(endTs).toLocaleString()}.`)
      } else {
        const why = !exportedAt ? 'the file has no export time' : 'it starts after the export time'
        problems.push(`${label} is still running and ${why}`)
        continue
      }
    }
    if (sessions.some((x) => x.id === s.id)) problems.push(`${label} appears twice`)
    const problem = sessionProblemUpTo({ startTs: s.startTs, endTs }, [], now, SLACK_MS, Infinity)
    if (problem) problems.push(`${label}: ${problem.toLowerCase()}`)
    sessions.push({
      id: s.id,
      startTs: s.startTs,
      endTs,
      source: s.source === 'wifi' ? 'wifi' : 'manual',
      note: typeof s.note === 'string' ? s.note : '',
      projectId: isInt(s.projectId) && ids.has(s.projectId) ? s.projectId : null
    })
  }
  // Overlaps, in start order: each session against the latest end so far.
  let last: Session | null = null
  for (const s of [...sessions].sort((a, b) => a.startTs - b.startTs || a.id - b.id)) {
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- every stored session got an end time above, so it is set here
    if (last && s.startTs < last.endTs!) problems.push(`session ${s.id} overlaps session ${last.id}`)
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- every stored session got an end time above, so it is set here
    if (!last || s.endTs! > last.endTs!) last = s
  }

  const schedule =
    Array.isArray(v.schedule) && v.schedule.length === 7 && v.schedule.every((n) => isInt(n) && n >= 0 && n <= 1440) ? (v.schedule as Schedule) : null
  if (!schedule) problems.push('the weekly schedule is broken')

  if (!Array.isArray(v.overrides)) problems.push('the list of days off is missing')
  const overrides: DayOverride[] = []
  for (const [i, o] of (Array.isArray(v.overrides) ? v.overrides : []).entries()) {
    const day = {
      date: isObj(o) ? o.date : undefined,
      kind: isObj(o) ? o.kind : undefined,
      expectedMinutes: isObj(o) ? (o.expectedMinutes ?? null) : undefined
    }
    const problem = isObj(o) ? overrideProblem(day) : 'it is broken'
    const label = isObj(o) && typeof o.date === 'string' ? `day ${o.date.slice(0, 20)}` : `day ${i + 1}`
    if (problem) problems.push(`${label}: ${problem.toLowerCase()}`)
    else if (overrides.some((x) => x.date === day.date)) problems.push(`${label} appears twice`)
    else overrides.push(day as DayOverride)
  }

  if (problems.length) {
    const more = problems.length > SHOW_PROBLEMS ? `, and ${problems.length - SHOW_PROBLEMS} more` : ''
    throw new Error(`This export cannot be imported: ${problems.slice(0, SHOW_PROBLEMS).join('; ')}${more}. Nothing was changed.`)
  }
  return {
    dump: {
      app: 'TTT',
      format: 1,
      exportedAt,
      version: typeof v.version === 'string' ? v.version : '',
      sessions,
      projects,
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- a null schedule always adds a problem above, so the throw comes first
      schedule: schedule!,
      overrides,
      settings: isObj(v.settings) ? v.settings : {}
    },
    notes
  }
}

/** Parses and checks a dump; throws with a readable reason when it is not one (see checkDump). */
export function parseDump(text: string, now = Date.now()): DataDump {
  return checkDump(text, now).dump
}

/** How a CSV file separates fields and writes decimals (Settings.csvFormat). */
export interface CsvStyle {
  sep: ',' | ';'
  decimal: '.' | ','
}

/**
 * The CSV flavour for a setting: 'comma' is the usual one; 'semicolon' is what Excel expects with
 * German (and most other European) settings: ';' between fields and a decimal comma.
 */
export function csvStyle(format: CsvFormat): CsvStyle {
  return format === 'semicolon' ? { sep: ';', decimal: ',' } : { sep: ',', decimal: '.' }
}

const COMMA: CsvStyle = { sep: ',', decimal: '.' }

/** A number already written for the file (e.g. a decimal comma): never taken for a formula. */
interface Num {
  num: string
}
type Cell = string | number | Num

/**
 * One CSV field, quoted when needed (RFC 4180). Text starting with = + - @ (or a tab or carriage
 * return) gets a leading apostrophe, so a spreadsheet shows it instead of running it as a formula.
 */
const csv = (v: Cell, style: CsvStyle): string => {
  // A decimal comma needs no quotes between semicolons; text is quoted on either separator.
  if (typeof v === 'object') return v.num.includes(style.sep) ? `"${v.num}"` : v.num
  const s = typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v)
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
const row = (cells: Cell[], style: CsvStyle = COMMA): string => cells.map((c) => csv(c, style)).join(style.sep)

/** Minutes as decimal hours with two places, e.g. 7.50 or 7,50 (what payroll spreadsheets add up). */
export const csvHours = (min: number, style: CsvStyle = COMMA): Num => {
  const h = (Math.round(min) / 60).toFixed(2)
  return { num: style.decimal === ',' ? h.replace('.', ',') : h }
}

/** Every session as CSV, one row each, for spreadsheets. */
export function sessionsCsv(sessions: Session[], projects: Project[], now: number, style: CsvStyle = COMMA): string {
  const names = new Map(projects.map((p) => [p.id, p.name]))
  const lines = [row(['Date', 'Start', 'End', 'Minutes', 'Project', 'Note', 'Source'], style)]
  for (const s of [...sessions].sort((a, b) => a.startTs - b.startTs)) {
    const end = s.endTs ?? now
    lines.push(
      row(
        [
          dateKey(s.startTs),
          formatClock(s.startTs),
          s.endTs === null ? '' : `${dateKey(end) !== dateKey(s.startTs) ? `${dateKey(end)} ` : ''}${formatClock(end)}`,
          Math.round((end - s.startTs) / 60000),
          s.projectId != null ? (names.get(s.projectId) ?? '') : '',
          s.note,
          s.source
        ],
        style
      )
    )
  }
  return `${lines.join('\r\n')}\r\n`
}

/** The month's sessions as CSV, split at midnight and rounded like the timesheet. */
export function reportCsv(r: MonthReport, style: CsvStyle = COMMA): string {
  const lines = [row(['Date', 'Start', 'End', 'Minutes', 'Project', 'Note'], style)]
  for (const d of r.days)
    for (const s of d.segments)
      lines.push(
        row([d.date, formatClock(s.startTs), s.running ? '' : formatClock(s.endTs), Math.round((s.endTs - s.startTs) / 60000), s.project ?? '', s.note], style)
      )
  return `${lines.join('\r\n')}\r\n`
}

/**
 * The month as one row per day up to today, with the numbers of the PDF timesheet: worked,
 * break, target and +/- in whole minutes (which add up to the total row exactly) and worked in
 * decimal hours for payroll (two places per row, so a column sum of those can be a hundredth off
 * the total). Today, while under its target, shows +/- 0 like the sheet.
 */
export function reportDailyCsv(r: MonthReport, style: CsvStyle = COMMA): string {
  const lines = [row(['Date', 'Weekday', 'Day', 'Start', 'End', 'Break (min)', 'Worked (min)', 'Target (min)', 'Difference (min)', 'Worked (h)'], style)]
  for (const d of r.days) {
    if (d.future) continue
    const first = d.segments[0]
    const last = d.segments[d.segments.length - 1]
    lines.push(
      row(
        [
          d.date,
          WEEKDAY_SHORT[d.weekday],
          d.kind ? KIND_NAMES[d.kind] : '',
          // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- segments[0] is undefined for a day without segments
          first ? formatClock(first.startTs) : '',
          // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- segments[length - 1] is undefined for a day without segments
          last && !last.running ? formatClock(last.endTs) : '',
          Math.round(d.breakMin),
          d.countedMin,
          d.expectedMin,
          d.deltaMin,
          csvHours(d.countedMin, style)
        ],
        style
      )
    )
  }
  lines.push(row(['Total', '', '', '', '', '', r.countedMin, r.expectedMin, r.deltaMin, csvHours(r.countedMin, style)], style))
  return `${lines.join('\r\n')}\r\n`
}

const icsDate = (ts: number): string =>
  new Date(ts)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '')
/** Escapes text for an iCalendar value. */
const icsText = (s: string): string =>
  s
    .replace(/\\/g, '\\\\')
    .replace(/\r\n?|\n/g, '\\n')
    .replace(/[,;]/g, (c) => `\\${c}`)

/** Folds a content line at 75 octets (RFC 5545 3.1), never inside a UTF-8 character. */
export function icsFold(line: string): string {
  const enc = new TextEncoder()
  const out: string[] = []
  let cur = ''
  let size = 0
  for (const ch of line) {
    const n = enc.encode(ch).length
    // Continuation lines start with a space, which counts toward their 75.
    if (size + n > 75) (out.push(cur), (cur = ' '), (size = 1))
    cur += ch
    size += n
  }
  out.push(cur)
  return out.join('\r\n')
}

/** The month's sessions as calendar events (.ics), e.g. to see them next to meetings. One event per session and day. */
export function reportIcs(r: MonthReport): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//TTT//Time Tracking Tool//EN', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${icsText(`TTT ${r.title}`)}`]
  for (const d of r.days)
    for (const s of d.segments) {
      if (s.running) continue
      lines.push(
        'BEGIN:VEVENT',
        `UID:ttt-${s.sessionId}-${d.date}@ttt.local`,
        `DTSTAMP:${icsDate(r.generatedAt)}`,
        `DTSTART:${icsDate(s.startTs)}`,
        `DTEND:${icsDate(s.endTs)}`,
        `SUMMARY:${icsText(s.project ? `Work: ${s.project}` : 'Work')}`,
        ...(s.note.trim() ? [`DESCRIPTION:${icsText(s.note.trim())}`] : []),
        'TRANSP:TRANSPARENT',
        'END:VEVENT'
      )
    }
  lines.push('END:VCALENDAR')
  return `${lines.map(icsFold).join('\r\n')}\r\n`
}
