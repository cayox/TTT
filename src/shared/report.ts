import { addDays, dateKey, dayBalance, deductionsByDay, shiftsByDay, splitSessionsByDay, startOfDay, weekdayIndex, type Targets } from './time'
import { formatClock, formatDelta, formatDuration } from './format'
import { MIN_REST_MIN, checkBreaks, restViolations, sundayWorkDays } from './breaks'
import { exclusiveParts, unionLength } from './intervals'
import type { DayKind, DayOverride, Project, ProjectColor, Schedule, Session, Settings } from './types'

export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
export const KIND_NAMES: Record<DayKind, string> = { vacation: 'Vacation', sick: 'Sick', holiday: 'Holiday', custom: 'Custom' }

export interface ReportSegment {
  startTs: number
  endTs: number
  running: boolean
  project: string | null
  note: string
  /** The session this part of the day comes from. */
  sessionId: number
}

export interface ReportDay {
  date: string
  /** 0 = Monday */
  weekday: number
  segments: ReportSegment[]
  /** Time actually tracked, in whole minutes. */
  trackedMin: number
  /** Time counted toward the target, in whole minutes like the app (credited days count as at least the expected time). */
  countedMin: number
  expectedMin: number
  /** countedMin - expectedMin; for today while under its target 0 (see pendingMin). */
  deltaMin: number
  /** Today only: what is still missing to the target, not counted yet (the running balance rule). */
  pendingMin: number
  credited: boolean
  kind: DayKind | null
  /** After today: shown blank on the sheet. */
  future: boolean
  /** Breaks of at least 15 min between sessions on this calendar day. */
  breakMin: number
  /** Missed legal break taken off the counted time (with deductBreaks), judged per shift. */
  deductedMin: number
  /** Why the shift that began on this day breaks the German break rules; null when it does not (or the rules are off). */
  breakIssue: string | null
  /** §5: the rest before this day was too short; null when it was not (or the rules are off). */
  restIssue: string | null
  /** §9: work on a Sunday or a public holiday; null when there was none (or the rules are off). */
  restDayWork: 'sunday' | 'holiday' | null
}

export interface MonthReport {
  year: number
  /** 0-based */
  month: number
  title: string
  name: string
  days: ReportDay[]
  trackedMin: number
  countedMin: number
  /** Target of the days so far (the whole month once it is over). */
  expectedMin: number
  /** Target of the whole month from the monthly hours, also while the month is running. */
  monthTargetMin: number
  /** Sum of the days' deltaMin: countedMin - expectedMin + pendingMin. */
  deltaMin: number
  /** Today's target still to go, left out of deltaMin and the balance until the day is over. */
  pendingMin: number
  /** Tracked time per project; time two sessions share counts once, for the one that started first. */
  byProject: { name: string | null; color: ProjectColor | null; minutes: number }[]
  /**
   * Running balance at the end of the month (or today), starting balance included. With roundMin,
   * the caller adds what rounding changed this month, so Balance counts the same times as the sheet.
   */
  balanceAtEnd: number
  generatedAt: number
  /** Session times were rounded to this many minutes; 0 = exact. */
  roundMin: number
  /** How they were rounded (see Settings.exportRounding). */
  rounding: 'nearest' | 'employer'
  /** Days with a break-rule issue. */
  breakIssues: number
  /** Days that start with too little rest after the previous working day (§5). */
  restIssues: number
  /** Days with work on a Sunday or a public holiday (§9). */
  restDayWork: number
  /** Days marked off on what the weekly schedule has as workdays, per kind (a holiday on a Sunday is no day off). */
  daysOff: Record<DayKind, number>
}

/** ts rounded to `step` minutes of local time: to the nearest step, or up or down. */
export function roundTs(ts: number, step: number, how: 'nearest' | 'up' | 'down' = 'nearest'): number {
  if (step <= 1) return ts
  const day = startOfDay(ts)
  const ms = step * 60000
  const f = how === 'up' ? Math.ceil : how === 'down' ? Math.floor : Math.round
  return day + f((ts - day) / ms) * ms
}

/** What a day's break check says, in a few words; null when all is well. */
export function breakIssueText(c: ReturnType<typeof checkBreaks>): string | null {
  if (c.overMax) return 'Over 10 h'
  if (c.missingMin > 0.5) return `${Math.round(c.missingMin)} min break missing`
  if (c.stretchTooLong) return 'Over 6 h without a break'
  return null
}

const pad = (n: number): string => String(n).padStart(2, '0')

export function buildMonthReport(o: {
  year: number
  month: number
  /**
   * The month's sessions, with a few days either side: a shift that began before the month or runs
   * into the next one is judged as a whole (break deduction and rules), and rest periods across the
   * month's start are checked.
   */
  sessions: Session[]
  /** Daily targets from the monthly hours (see makeTargets). */
  targets: Targets
  /** Days off in the month, for their labels. */
  overrides: DayOverride[]
  /** The weekly schedule, to count days off only on workdays. */
  schedule: Schedule
  settings: Pick<Settings, 'creditKinds' | 'exportName'> & Partial<Pick<Settings, 'deductBreaks' | 'breakRules' | 'exportRoundMin' | 'exportRounding'>>
  projects: Project[]
  balanceAtEnd: number
  now: number
  /** Public holidays, for the §9 flags; without it only Sundays are flagged. */
  isHoliday?: (date: string) => boolean
}): MonthReport {
  const first = `${o.year}-${pad(o.month + 1)}-01`
  const next = dateKey(new Date(o.year, o.month + 1, 1).getTime())
  const today = dateKey(o.now)
  const ov = new Map(o.overrides.map((x) => [x.date, x]))
  const names = new Map(o.projects.map((p) => [p.id, p.name]))
  const colors = new Map(o.projects.map((p) => [p.name, p.color]))
  const byProject = new Map<string | null, number>()
  const days: ReportDay[] = []
  const step = o.settings.exportRoundMin ?? 0
  const employer = o.settings.exportRounding === 'employer'
  let monthTargetMin = 0
  // The other ArbZG checks, on the exact times like the break check. Only with the rules on.
  const rules = !!o.settings.breakRules
  const rest = new Map(rules ? restViolations(o.sessions, MIN_REST_MIN, o.now).map((v) => [v.date, v]) : [])
  const restDays = new Map(rules ? sundayWorkDays(o.sessions, o.isHoliday, o.now).map((x) => [x.date, x.kind]) : [])

  /** A day's parts of the sessions, with start and end rounded as the sheet shows them. */
  const daySegments = (d: string): ReportSegment[] => {
    const a = startOfDay(d)
    const b = startOfDay(addDays(d, 1))
    const segments: ReportSegment[] = []
    for (const s of o.sessions) {
      const end = s.endTs ?? o.now
      const running = s.endTs === null && Math.min(end, b) === end
      // In the employer's favour: start up, end down, so the sheet never shows more than was worked.
      const from = roundTs(Math.max(s.startTs, a), step, employer ? 'up' : 'nearest')
      const to = running ? Math.min(end, b) : roundTs(Math.min(end, b), step, employer ? 'down' : 'nearest')
      if (to <= from) continue
      const project = s.projectId != null ? (names.get(s.projectId) ?? null) : null
      segments.push({ startTs: from, endTs: to, running, project, note: s.note, sessionId: s.id })
    }
    return segments.sort((x, y) => x.startTs - y.startTs)
  }
  // Every day with work, also around the month, so breaks are judged per shift (see shifts in
  // time.ts) on the times the sheet shows. With exact times this is workedMinutesByDay's deduction.
  const segsByDay = new Map<string, ReportSegment[]>()
  for (const x of splitSessionsByDay(o.sessions, o.now)) if (!segsByDay.has(x.date)) segsByDay.set(x.date, daySegments(x.date))
  const spans = [...segsByDay.values()].flat()
  const perDay: Record<string, number> = {}
  for (const [d, segs] of segsByDay) {
    const min = unionLength(segs.map((x) => ({ a: x.startTs, b: x.endTs }))) / 60000
    if (min > 0) perDay[d] = min
  }
  const deductions = o.settings.deductBreaks ? deductionsByDay(spans, o.now, perDay) : {}
  const shiftWork = rules ? shiftsByDay(spans, o.now) : {}

  for (let d = first; d < next; d = addDays(d, 1)) {
    const segments = segsByDay.get(d) ?? daySegments(d)
    // Time covered twice (overlapping sessions) counts once: in Worked, and in By project for the session that started first.
    for (const { item, ms } of exclusiveParts(segments.map((x) => ({ a: x.startTs, b: x.endTs, project: x.project }))))
      if (ms > 0) byProject.set(item.project, (byProject.get(item.project) ?? 0) + ms / 60000)
    const check = checkBreaks(segments.map((x) => ({ a: x.startTs, b: x.endTs })))
    // A missed break is judged per shift: a night shift's comes off the day it began.
    const deductedMin = deductions[d] ?? 0
    // Whole minutes per day, like the app (workedMinutesByDay), so the totals are the sums of the rows.
    const trackedMin = Math.round(check.workedMin)
    const future = d > today
    const target = o.targets(d)
    monthTargetMin += target.expectedMin
    const stat = dayBalance(d, Math.round(check.workedMin - deductedMin), target)
    // Today counts once its target is met, like the running balance (runningBalance in time.ts).
    const pendingMin = d === today && stat.deltaMin < 0 ? -stat.deltaMin : 0
    days.push({
      date: d,
      weekday: weekdayIndex(d),
      segments,
      trackedMin,
      countedMin: future ? 0 : stat.workedMin,
      expectedMin: future ? 0 : stat.expectedMin,
      deltaMin: future ? 0 : stat.deltaMin + pendingMin,
      pendingMin,
      credited: stat.credited,
      kind: ov.get(d)?.kind ?? null,
      future,
      breakMin: check.breakMin,
      deductedMin,
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- Record lookup: undefined for a day without shift work
      breakIssue: rules && !future && shiftWork[d] ? breakIssueText(checkBreaks(shiftWork[d])) : null,
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- guarded by rest.has(d) in this same expression
      restIssue: !future && rest.has(d) ? `Only ${formatDuration(rest.get(d)!.restMin)} h rest before` : null,
      restDayWork: !future ? (restDays.get(d) ?? null) : null
    })
  }

  const sum = (f: (d: ReportDay) => number): number => days.reduce((acc, d) => acc + f(d), 0)
  const daysOff: Record<DayKind, number> = { vacation: 0, sick: 0, holiday: 0, custom: 0 }
  for (const d of days) if (d.kind && (o.schedule[d.weekday] ?? 0) > 0) daysOff[d.kind]++
  return {
    year: o.year,
    month: o.month,
    title: `${MONTH_NAMES[o.month]} ${o.year}`,
    name: o.settings.exportName.trim(),
    days,
    trackedMin: sum((d) => d.trackedMin),
    countedMin: sum((d) => d.countedMin),
    expectedMin: sum((d) => d.expectedMin),
    monthTargetMin,
    deltaMin: sum((d) => d.deltaMin),
    pendingMin: sum((d) => d.pendingMin),
    byProject: [...byProject.entries()]
      .map(([name, minutes]) => ({ name, color: name !== null ? (colors.get(name) ?? null) : null, minutes }))
      .sort((x, y) => y.minutes - x.minutes),
    balanceAtEnd: o.balanceAtEnd,
    generatedAt: o.now,
    roundMin: step,
    rounding: employer ? 'employer' : 'nearest',
    breakIssues: days.filter((d) => d.breakIssue).length,
    restIssues: days.filter((d) => d.restIssue).length,
    restDayWork: days.filter((d) => d.restDayWork).length,
    daysOff
  }
}

/** "Mon 01" */
export const dayLabel = (d: ReportDay): string => `${WEEKDAY_SHORT[d.weekday]} ${d.date.slice(8)}`

/**
 * Month summary for a chat message. Uses WhatsApp formatting: *bold*, _italic_ and a ``` block
 * so the day lines stay aligned. Days with nothing tracked and no day-off marker are skipped.
 */
export function whatsappText(r: MonthReport): string {
  const lines: string[] = [`*Timesheet ${r.title}*`]
  if (r.name) lines.push(`_${r.name}_`)
  lines.push('')

  const rows = r.days.filter((d) => !d.future && (d.trackedMin >= 1 || d.kind))
  if (rows.length) {
    lines.push('```')
    for (const d of rows) {
      const span = d.segments.length
        ? `${formatClock(d.segments[0].startTs)}–${d.segments[d.segments.length - 1].running ? 'now  ' : formatClock(d.segments[d.segments.length - 1].endTs)}`
        : d.kind
          ? KIND_NAMES[d.kind]
          : ''
      const delta = d.expectedMin > 0 || d.countedMin > 0 ? formatDelta(d.deltaMin) : ''
      lines.push(`${dayLabel(d)}  ${span.padEnd(11)}  ${formatDuration(d.countedMin).padStart(5)}  ${delta.padStart(6)}`.trimEnd())
    }
    lines.push('```')
  } else {
    lines.push('_Nothing tracked this month._')
  }

  lines.push('')
  lines.push(`*Worked:* ${formatDuration(r.countedMin)} of ${formatDuration(r.monthTargetMin)}`)
  lines.push(`*This month:* ${formatDelta(r.deltaMin)}`)
  lines.push(`*Balance:* ${formatDelta(r.balanceAtEnd)}`)
  if (r.roundMin > 1) lines.push(`_Times rounded to ${r.roundMin} minutes${r.rounding === 'employer' ? ' (start up, end down)' : ''}._`)
  const named = r.byProject.filter((p) => p.minutes >= 1)
  if (named.length > 1 || (named.length === 1 && named[0].name)) {
    lines.push('')
    lines.push('*By project*')
    for (const p of named) lines.push(`• ${p.name ?? 'No project'}: ${formatDuration(p.minutes)}`)
  }
  return lines.join('\n')
}
