import { holidayChecker, holidaysBetween, withHolidays } from '../../../shared/holidays'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import {
  CalendarPlusIcon,
  CaretDownIcon,
  CaretLeftIcon,
  CaretRightIcon,
  MagnifyingGlassIcon,
  PencilSimpleIcon,
  PlusIcon,
  TrashIcon,
  XIcon
} from '@phosphor-icons/react'
import { Badge, Button, Card, IconButton, Input, NumberField, Page, ProjectLabel, ProjectSelect, Segmented, cx } from '../components/ui'
import { SessionEditor } from '../components/SessionEditor'
import { ExportMenu } from '../components/ExportMenu'
import { TimeOffDialog } from '../components/TimeOffDialog'
import { errorText, useToast } from '../lib/toast'
import { useSessionActions } from '../lib/sessions'
import { useTracker } from '../lib/tracker'
import { isTyping, modalOpen } from '../lib/keys'
import { dayShort, monthYear, WEEKDAYS_SHORT } from '../lib/dates'
import type { Tone } from '../components/ui'
import { addDays, dateKey, runningBalance, shiftsByDay, startOfDay, weekdayIndex, workedMinutesByDay, type DayTarget } from '../../../shared/time'
import { calendarRows, groupWeeks, monthDays, moveDay, pastDays } from './history/month'
import { overlappingIds } from '../../../shared/intervals'
import { MIN_REST_MIN, checkBreaks, restViolations, sundayWorkDays } from '../../../shared/breaks'
import { breakIssueText } from '../../../shared/report'
import { takePendingDay } from '../lib/nav'
import type { DayStat } from '../../../shared/time'
import { formatClock, formatDelta, formatDuration } from '../../../shared/format'
import { DEFAULT_SCHEDULE, DEFAULT_SETTINGS } from '../../../shared/types'
import type { DayKind, DayOverride, Schedule, Session, Settings } from '../../../shared/types'

const pad = (n: number): string => String(n).padStart(2, '0')
const KIND_LABEL: Record<DayKind, string> = { vacation: 'Vacation', sick: 'Sick', holiday: 'Holiday', custom: 'Custom' }

const fmtDay = dayShort
/** How far ahead History goes, so days off can be planned. */
const MONTHS_AHEAD = 12
const monthIndex = (y: number, m: number): number => y * 12 + m
const deltaTone = (n: number): Tone => (n > 0 ? 'over' : n < 0 ? 'under' : 'neutral')

/** ArbZG flags on a day besides the break rules: too little rest before it (§5), Sunday or holiday work (§9). */
interface RestFlags {
  restMin?: number
  restDay?: 'sunday' | 'holiday'
}

function OverrideControl({
  date,
  override,
  schedule,
  onSet,
  onClear
}: {
  date: string
  override?: DayOverride
  schedule: Schedule
  onSet: (o: DayOverride) => Promise<void>
  onClear: () => Promise<void>
}) {
  const base = schedule[weekdayIndex(date)] ?? 0
  const [hours, setHours] = useState((override?.expectedMinutes ?? base) / 60)
  const kind = override?.kind
  const options = (['vacation', 'sick', 'holiday', 'custom'] as DayKind[]).map((k) => ({ value: k, label: KIND_LABEL[k] }))
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-muted">Mark day as</span>
        <Segmented<DayKind>
          label="Mark day as"
          options={options}
          value={kind ?? ('' as DayKind)}
          onChange={async (k) => onSet({ date, kind: k, expectedMinutes: k === 'custom' ? Math.round(hours * 60) : null })}
        />
      </div>
      {kind === 'custom' && (
        <>
          <div className="w-36">
            <NumberField label="Expected hours" value={hours} onChange={setHours} suffix="h" />
          </div>
          <Button onClick={async () => onSet({ date, kind: 'custom', expectedMinutes: Math.round(hours * 60) })}>Apply</Button>
        </>
      )}
      {override && (
        <Button variant="ghost" onClick={onClear}>
          Clear
        </Button>
      )}
    </div>
  )
}

function DayRow({
  stat,
  sessions,
  override,
  schedule,
  open,
  onToggle,
  refetch,
  overlaps,
  breakIssue,
  rest,
  future,
  holiday
}: {
  stat: DayStat
  sessions: Session[]
  override?: DayOverride
  schedule: Schedule
  open: boolean
  onToggle: () => void
  refetch: () => Promise<void>
  /** Ids of sessions that overlap another one. */
  overlaps: Set<number>
  /** Break-rule problem on this day, or null. */
  breakIssue: string | null
  /** After today: it can only be marked as a day off. */
  future: boolean
  /** Rest-period and Sunday or holiday flags. */
  rest: RestFlags
  /** Name of the public holiday on this day (settings.holidayRegion), if any. */
  holiday?: string
}) {
  const hasOverlap = sessions.some((s) => overlaps.has(s.id))
  const { projectById } = useTracker()
  const [editing, setEditing] = useState<number | 'new' | null>(null)
  const act = useSessionActions(refetch)
  const toast = useToast()
  const quiet = future ? !override && !holiday : stat.expectedMin === 0 && stat.workedMin === 0 && !override && !holiday
  const run = async (fn: () => Promise<unknown>, fail: string): Promise<boolean> => {
    try {
      await fn()
      await refetch()
      return true
    } catch (e) {
      toast.error(fail, { description: errorText(e) })
      return false
    }
  }
  // Day markers: apply, then offer Undo back to whatever was there before.
  const restore = (prev: DayOverride | undefined) => () =>
    void run(async () => (prev ? window.api['overrides:set'](prev) : window.api['overrides:remove'](stat.date)), "Couldn't undo")
  const setMarker = async (o: DayOverride): Promise<void> => {
    if (await run(async () => window.api['overrides:set'](o), "Couldn't mark the day"))
      toast.success(`${fmtDay(stat.date)} marked as ${KIND_LABEL[o.kind].toLowerCase()}`, {
        id: `marker-${stat.date}`,
        actions: [{ label: 'Undo', onClick: restore(override) }]
      })
  }
  const clearMarker = async (): Promise<void> => {
    if (await run(async () => window.api['overrides:remove'](stat.date), "Couldn't clear the day"))
      toast.success(`${fmtDay(stat.date)} is a normal day again`, { id: `marker-${stat.date}`, actions: [{ label: 'Undo', onClick: restore(override) }] })
  }
  return (
    <div id={`day-${stat.date}`} className={cx('scroll-mt-24 border-t border-line first:border-t-0', quiet && !open && 'opacity-55', open && 'bg-sunken/60')}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="no-drag flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-sunken"
      >
        <CaretDownIcon size={14} className={cx('shrink-0 text-faint transition-transform duration-150', !open && '-rotate-90')} />
        <span className="w-28 shrink-0 text-[13px] font-medium">{fmtDay(stat.date)}</span>
        <span className="tnum flex-1 text-[13px] text-muted">
          {future ? (
            <span className="text-faint">{override ? 'Planned' : 'Ahead'}</span>
          ) : (
            <>
              {formatDuration(stat.workedMin)} <span className="text-faint">of {formatDuration(stat.expectedMin)}</span>
            </>
          )}
        </span>
        {hasOverlap && <Badge tone="under">Overlap</Badge>}
        {breakIssue && (
          <span title={`German break rules (ArbZG): ${breakIssue}`}>
            <Badge tone="under">{breakIssue}</Badge>
          </span>
        )}
        {rest.restMin !== undefined && (
          <span
            title={`Only ${formatDuration(rest.restMin)} h of rest before this day. The German Working Hours Act (ArbZG §5) asks for 11 hours between working days.`}
          >
            <Badge tone="under">Short rest</Badge>
          </span>
        )}
        {rest.restDay && (
          <span
            title={`Work on a ${rest.restDay === 'sunday' ? 'Sunday' : 'public holiday'}. The German Working Hours Act (ArbZG §9) allows it only in exceptions, with a day off in lieu (§11).`}
          >
            <Badge tone="under">{rest.restDay === 'sunday' ? 'Sunday work' : 'Holiday work'}</Badge>
          </span>
        )}
        {holiday && !override && (
          <span title="Public holiday. Mark the day as Custom with your usual hours to work it as a normal day.">
            <Badge tone="accent">{holiday}</Badge>
          </span>
        )}
        {override && (
          <Badge tone="accent">
            {KIND_LABEL[override.kind]}
            {override.kind === 'custom' ? ` ${formatDuration(override.expectedMinutes ?? 0)}` : ''}
          </Badge>
        )}
        {!future && !quiet && !stat.credited && <Badge tone={deltaTone(stat.deltaMin)}>{formatDelta(stat.deltaMin)}</Badge>}
      </button>
      {open && (
        <div className="flex flex-col gap-3 px-4 pb-4 pl-11">
          {future && (
            <p className="text-[13px] text-muted">This day is still ahead. You can mark it as time off now; sessions can be added once it has started.</p>
          )}
          {!future && sessions.length === 0 && editing !== 'new' && (
            <p className="text-[13px] text-muted">
              No sessions recorded{stat.credited ? `; the day counts as ${formatDuration(stat.expectedMin)}, credited` : ''}.
            </p>
          )}
          {sessions.map((s) =>
            editing === s.id ? (
              <SessionEditor
                key={s.id}
                date={stat.date}
                initial={s}
                onCancel={() => setEditing(null)}
                onSave={async (d) => {
                  if (await act.update(s.id, d, false, s)) setEditing(null)
                }}
              />
            ) : (
              <div key={s.id} className="flex items-center gap-3 text-[13px]">
                <span className="tnum w-28 shrink-0">
                  {formatClock(s.startTs)}–{s.endTs ? formatClock(s.endTs) : 'running'}
                </span>
                <span className="tnum w-14 shrink-0 text-muted">{s.endTs ? formatDuration((s.endTs - s.startTs) / 60000) : ''}</span>
                <ProjectLabel project={projectById(s.projectId)} className="w-36 shrink-0" />
                {s.source === 'wifi' && <Badge>Auto</Badge>}
                {overlaps.has(s.id) && (
                  <span title="This session overlaps another one. The time is only counted once; edit or delete one of them.">
                    <Badge tone="under">Overlaps</Badge>
                  </span>
                )}
                <span className="min-w-0 flex-1 truncate text-muted" title={s.note || undefined}>
                  {s.note}
                </span>
                <span className="flex">
                  <IconButton size="sm" label="Edit session" onClick={() => setEditing(s.id)}>
                    <PencilSimpleIcon size={14} />
                  </IconButton>
                  <IconButton size="sm" label="Delete session" onClick={() => void act.remove(s)}>
                    <TrashIcon size={14} />
                  </IconButton>
                </span>
              </div>
            )
          )}
          {future ? null : editing === 'new' ? (
            <SessionEditor
              date={stat.date}
              onCancel={() => setEditing(null)}
              onSave={async (d) => {
                if (await act.add({ ...d, endTs: d.endTs ?? null, source: 'manual' })) setEditing(null)
              }}
            />
          ) : (
            <div>
              <Button size="sm" icon={<PlusIcon size={13} />} onClick={() => setEditing('new')}>
                Add session
              </Button>
            </div>
          )}
          <div className={cx(!future && 'border-t border-line pt-3')}>
            <OverrideControl date={stat.date} override={override} schedule={schedule} onSet={setMarker} onClear={clearMarker} />
          </div>
        </div>
      )}
    </div>
  )
}

export function HistoryPage() {
  const now = new Date()
  // Opened from somewhere else at a given day (e.g. Today's "no entries" notice).
  const [pending] = useState(() => {
    const d = takePendingDay()
    if (d) {
      const [y, m] = d.split('-').map(Number)
      return { date: d, y, m: m - 1 }
    }
    return null
  })
  const [ym, setYm] = useState(() => (pending ? { y: pending.y, m: pending.m } : { y: now.getFullYear(), m: now.getMonth() }))
  const [data, setData] = useState<MonthData | null>(null)
  const [openDate, setOpenDate] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [projectFilter, setProjectFilter] = useState<number | null>(null)
  const [timeOff, setTimeOff] = useState(false)
  const { projects } = useTracker()

  const first = `${ym.y}-${pad(ym.m + 1)}-01`
  const nextFirst = dateKey(new Date(ym.y, ym.m + 1, 1).getTime())
  const last = addDays(nextFirst, -1)

  const toast = useToast()
  // Only the newest request may land: holding ← fires many, and an older month must not show up under a newer title.
  const request = useRef(0)
  const refetch = useCallback(async () => {
    const id = ++request.current
    try {
      const [s, o, sch, st, tg] = await Promise.all([
        // A week either side, so shifts across the month's edges are judged whole like in the balance.
        window.api['sessions:list'](startOfDay(addDays(first, -7)), startOfDay(addDays(nextFirst, 7))),
        window.api['overrides:list'](first, last),
        window.api['schedule:get'](),
        window.api['settings:get'](),
        window.api['stats:targets'](first, last)
      ])
      if (id !== request.current) return
      setData({ month: first, sessions: s, overrides: o, schedule: sch, settings: st, targets: tg })
      toast.dismiss('history-load')
    } catch (e) {
      if (id !== request.current) return
      toast.error("Couldn't load this month", {
        id: 'history-load',
        description: errorText(e),
        duration: null,
        actions: [{ label: 'Try again', onClick: () => void refetchRef.current() }]
      })
    }
  }, [first, nextFirst, last, toast])
  const refetchRef = useRef(refetch)
  refetchRef.current = refetch
  useEffect(() => {
    void refetch()
  }, [refetch])
  // Tracking started or stopped elsewhere (menu bar, Wi-Fi, a shortcut), or the window comes back: show it.
  useEffect(() => {
    const again = (): void => void refetchRef.current()
    const offS = window.events.onSessionsChanged(again)
    const offP = window.events.onProjectsChanged(again)
    window.addEventListener('focus', again)
    return () => {
      offS()
      offP()
      window.removeEventListener('focus', again)
    }
  }, [])

  // What is on screen belongs to the month in the title, or it is still loading.
  const loaded = data?.month === first
  const sessions = loaded ? data.sessions : NONE
  const overrides = loaded ? data.overrides : NO_OVERRIDES
  const schedule = loaded ? data.schedule : DEFAULT_SCHEDULE
  const targets = loaded ? data.targets : NO_TARGETS
  const settings = loaded ? data.settings : DEFAULT_SETTINGS
  const opened = useRef(false)
  useEffect(() => {
    if (!pending || opened.current || !loaded || ym.y !== pending.y || ym.m !== pending.m) return
    opened.current = true
    openDay(pending.date)
  }, [pending, loaded, ym])

  const today = dateKey(Date.now())
  const { days, weeks, monthWorked, monthExpected, monthDelta } = useMemo(() => {
    // Days ahead are listed once marked or opened; they never count toward the totals.
    const marked = new Set([...overrides.map((o) => o.date), ...holidaysBetween(settings.holidayRegion, first, last).keys()])
    const monthRows = monthDays(first, last, today, workedMinutesByDay(sessions, Date.now(), settings), targets, (d) => marked.has(d) || d === openDate)
    const counted = pastDays(monthRows, today)
    return {
      days: monthRows,
      weeks: groupWeeks(monthRows, settings.weekStart, today),
      monthWorked: counted.reduce((a, b) => a + b.workedMin, 0),
      monthExpected: counted.reduce((a, b) => a + b.expectedMin, 0),
      // Today only counts once its target is met, like the running balance.
      monthDelta: runningBalance(monthRows, today)
    }
  }, [sessions, targets, settings, overrides, first, last, today, openDate])

  const isCurrent = ym.y === now.getFullYear() && ym.m === now.getMonth()
  const atMax = monthIndex(ym.y, ym.m) >= monthIndex(now.getFullYear(), now.getMonth()) + MONTHS_AHEAD
  const future = first > today
  const shift = useCallback((n: number): void => {
    setOpenDate(null)
    setYm((c) => {
      const d = new Date(c.y, c.m + n, 1)
      const t = new Date()
      if (monthIndex(d.getFullYear(), d.getMonth()) > monthIndex(t.getFullYear(), t.getMonth()) + MONTHS_AHEAD) return c
      return { y: d.getFullYear(), m: d.getMonth() }
    })
  }, [])
  const ovMap = new Map(overrides.map((o) => [o.date, o]))
  // Public holidays of settings.holidayRegion: shown in the calendar and on their day, unless you marked the day yourself.
  const holidays = useMemo(() => holidaysBetween(settings.holidayRegion, first, last), [settings.holidayRegion, first, last])
  const gridMap = useMemo(
    () => new Map(withHolidays(overrides, settings.holidayRegion, first, last).map((o) => [o.date, o])),
    [overrides, settings.holidayRegion, first, last]
  )
  const overlaps = useMemo(() => overlappingIds(sessions, Date.now()), [sessions])
  const breakIssues = useMemo(() => {
    const out = new Map<string, string>()
    if (!settings.breakRules) return out
    // Per shift: a night shift is judged as a whole, on the day it began.
    for (const [date, work] of Object.entries(shiftsByDay(sessions, Date.now()))) {
      const issue = breakIssueText(checkBreaks(work))
      if (issue && date < today) out.set(date, issue)
    }
    return out
  }, [sessions, settings.breakRules, today])
  // Same rules as the timesheet: only with the break rules (ArbZG) on.
  const restFlags = useMemo(() => {
    const out = new Map<string, RestFlags>()
    if (!settings.breakRules) return out
    const nowMs = Date.now()
    for (const v of restViolations(sessions, MIN_REST_MIN, nowMs)) out.set(v.date, { restMin: v.restMin })
    const isHoliday = holidayChecker(settings.holidayRegion)
    for (const x of sundayWorkDays(sessions, isHoliday, nowMs)) out.set(x.date, { ...out.get(x.date), restDay: x.kind })
    return out
  }, [sessions, settings.breakRules, settings.holidayRegion])

  // Search notes and filter by project: only matching sessions and their days are shown, expanded.
  const q = query.trim().toLowerCase()
  const filtering = q !== '' || projectFilter !== null
  const matches = (s: Session): boolean =>
    (projectFilter === null || s.projectId === projectFilter) &&
    (q === '' ||
      s.note.toLowerCase().includes(q) ||
      (projects
        .find((p) => p.id === s.projectId)
        ?.name.toLowerCase()
        .includes(q) ??
        false))
  const daySessions = (date: string): Session[] =>
    sessions.filter((x) => dateKey(x.startTs) === date && (!filtering || matches(x))).sort((a, b) => a.startTs - b.startTs)
  const shownWeeks = filtering
    ? weeks.map((w) => ({ ...w, days: w.days.filter((d) => daySessions(d.date).length > 0) })).filter((w) => w.days.length > 0)
    : weeks
  const matchCount = filtering ? sessions.filter((x) => x.startTs >= startOfDay(first) && x.startTs < startOfDay(nextFirst) && matches(x)).length : 0

  const atMaxRef = useRef(atMax)
  atMaxRef.current = atMax

  // ←/→ switch months when nothing that uses the arrow keys itself has focus.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e) || modalOpen()) return
      if ((e.target as HTMLElement | null)?.closest('figure, [role="radiogroup"], [role="grid"], [role="menu"], [role="slider"]')) return
      if (e.key === 'ArrowLeft') shift(-1)
      if (e.key === 'ArrowRight' && !atMaxRef.current) shift(1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [shift])
  const openDay = (date: string): void => {
    setOpenDate(date)
    requestAnimationFrame(() => document.getElementById(`day-${date}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }

  // The dialog starts at the open day, or today in this month, or the 1st.
  const timeOffStart = openDate ?? (today >= first && today <= last ? today : first)

  return (
    <Page
      title={monthYear(ym.y, ym.m)}
      subtitle={
        future ? (
          'Ahead: mark vacation and other days off in advance'
        ) : (
          <>
            {formatDuration(monthWorked)} worked of {formatDuration(monthExpected)}
            {monthExpected > 0 || monthWorked > 0 ? (
              <>
                {' '}
                ·{' '}
                <span
                  title={isCurrent ? 'Today counts once its target is met' : undefined}
                  className={cx(monthDelta > 0 ? 'text-over' : monthDelta < 0 ? 'text-under' : '')}
                >
                  {formatDelta(monthDelta)}
                </span>
              </>
            ) : null}
          </>
        )
      }
      actions={
        <div className="flex items-center gap-1.5">
          <Button icon={<CalendarPlusIcon size={14} />} onClick={() => setTimeOff(true)}>
            Add time off…
          </Button>
          <ExportMenu year={ym.y} month={ym.m} label={monthYear(ym.y, ym.m)} />
          <span aria-hidden className="mx-1 h-5 w-px bg-line-strong" />
          <IconButton label="Previous month (←)" onClick={() => shift(-1)}>
            <CaretLeftIcon size={16} />
          </IconButton>
          <Button
            disabled={isCurrent}
            onClick={() => {
              setOpenDate(null)
              setYm({ y: now.getFullYear(), m: now.getMonth() })
            }}
          >
            This month
          </Button>
          <IconButton label="Next month (→)" disabled={atMax} onClick={() => shift(1)}>
            <CaretRightIcon size={16} />
          </IconButton>
        </div>
      }
    >
      {!loaded ? (
        <div className="flex animate-pulse flex-col gap-4" aria-busy="true">
          <div className="h-56 rounded-xl bg-sunken" />
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-11 rounded-md bg-sunken" />
          ))}
        </div>
      ) : weeks.length === 0 && !future ? (
        <Card>
          <p className="py-10 text-center text-[13px] text-muted">Nothing to show for this month yet.</p>
        </Card>
      ) : (
        <>
          <div className={cx('flex flex-wrap items-center gap-2', future && 'hidden')} role="search">
            <div className="relative w-64">
              <MagnifyingGlassIcon size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" aria-hidden />
              <Input
                aria-label="Search notes and projects this month"
                placeholder="Search notes"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="pl-5"
              />
            </div>
            <ProjectSelect
              className="w-48"
              ariaLabel="Filter by project"
              projects={projects}
              noneLabel="All projects"
              value={projectFilter}
              onChange={setProjectFilter}
            />
            {filtering && (
              <>
                <span className="text-xs text-muted" aria-live="polite">
                  {matchCount} {matchCount === 1 ? 'session' : 'sessions'}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<XIcon size={12} />}
                  onClick={() => {
                    setQuery('')
                    setProjectFilter(null)
                  }}
                >
                  Clear
                </Button>
              </>
            )}
          </div>
          <MonthGrid y={ym.y} m={ym.m} days={days} today={today} weekStart={settings.weekStart} overrides={gridMap} selected={openDate} onSelect={openDay} />
          <Card padded={false} className="overflow-clip">
            {weeks.length === 0 ? (
              <div className="grid place-items-center gap-2 px-6 py-10 text-center">
                <p className="text-sm font-medium">Nothing planned in {monthYear(ym.y, ym.m)} yet</p>
                <p className="max-w-[46ch] text-xs text-muted">
                  Pick a day in the calendar to mark it as vacation, sick or a holiday, or mark a whole stretch at once.
                </p>
                <Button size="sm" className="mt-1" icon={<CalendarPlusIcon size={13} />} onClick={() => setTimeOff(true)}>
                  Add time off…
                </Button>
              </div>
            ) : (
              filtering && shownWeeks.length === 0 && <p className="py-10 text-center text-[13px] text-muted">No sessions this month match.</p>
            )}
            {shownWeeks.map((w) => (
              <section key={w.weekStart} aria-label={`Week of ${fmtDay(w.weekStart)}`}>
                <header
                  className="sticky top-0 flex items-center justify-between border-b border-t border-line bg-raised-solid/95 px-4 py-2 backdrop-blur first:border-t-0"
                  style={{ zIndex: 1 }}
                >
                  <h2 className="text-xs font-medium text-muted">Week of {fmtDay(w.weekStart)}</h2>
                  {w.past && (
                    <span className="tnum flex items-center gap-2 text-xs text-muted">
                      {formatDuration(w.worked)} / {formatDuration(w.expected)}
                      <Badge tone={deltaTone(w.delta)}>{formatDelta(w.delta)}</Badge>
                    </span>
                  )}
                </header>
                {w.days.map((s) => (
                  <DayRow
                    key={s.date}
                    stat={s}
                    override={ovMap.get(s.date)}
                    holiday={holidays.get(s.date)}
                    schedule={schedule}
                    sessions={daySessions(s.date)}
                    overlaps={overlaps}
                    breakIssue={breakIssues.get(s.date) ?? null}
                    future={s.date > today}
                    rest={restFlags.get(s.date) ?? NO_FLAGS}
                    open={filtering || openDate === s.date}
                    onToggle={() => setOpenDate(openDate === s.date ? null : s.date)}
                    refetch={refetch}
                  />
                ))}
              </section>
            ))}
          </Card>
        </>
      )}
      <TimeOffDialog open={timeOff} onClose={() => setTimeOff(false)} initialDate={timeOffStart} schedule={schedule} onChanged={refetch} />
    </Page>
  )
}

/** Calendar heatmap: each day tinted by how far over or under target it landed. Arrow keys move between days. */
function MonthGrid({
  y,
  m,
  days,
  today,
  weekStart,
  overrides,
  selected,
  onSelect
}: {
  y: number
  m: number
  days: DayStat[]
  today: string
  weekStart: 0 | 6
  overrides: Map<string, DayOverride>
  selected: string | null
  onSelect: (date: string) => void
}) {
  const byDate = new Map(days.map((d) => [d.date, d]))
  const rows = calendarRows(y, m, weekStart)
  const heads = weekStart === 6 ? [WEEKDAYS_SHORT[6], ...WEEKDAYS_SHORT.slice(0, 6)] : WEEKDAYS_SHORT
  const maxAbs = Math.max(60, ...days.filter((d) => !d.credited && d.date <= today).map((d) => Math.abs(d.deltaMin)))
  const first = `${y}-${pad(m + 1)}-01`
  const lastDay = `${y}-${pad(m + 1)}-${pad(new Date(y, m + 1, 0).getDate())}`
  // Days ahead can be picked too, to plan time off.
  const last = lastDay
  // One Tab stop for the whole grid: the open day, else today, else the month's last pickable day.
  const [focusDay, setFocusDay] = useState<string | null>(null)
  const pick = (d: string | null): d is string => !!d && d >= first && d <= last
  const tabDay = [focusDay, selected, today, last].find(pick) ?? first
  const grid = useRef<HTMLDivElement>(null)

  const fill = (d: DayStat | undefined, date: string): { bg?: string; cls: string } => {
    if (overrides.has(date)) return { cls: 'bg-accent-soft text-accent' }
    if (!d || date > today) return { cls: date > today ? 'text-faint/60' : 'text-faint' }
    if (d.credited) return { cls: 'bg-accent-soft text-accent' }
    if (d.expectedMin === 0 && d.workedMin === 0) return { cls: 'text-faint' }
    const t = Math.min(1, Math.abs(d.deltaMin) / maxAbs)
    const col = d.deltaMin >= 0 ? 'var(--over)' : 'var(--under)'
    return { bg: `color-mix(in oklab, ${col} ${Math.round(14 + t * 46)}%, transparent)`, cls: 'text-fg' }
  }

  const onKey = (e: ReactKeyboardEvent<HTMLButtonElement>, date: string): void => {
    const to = moveDay(date, e.key, first, last, weekStart)
    if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') e.preventDefault()
    if (!to) return
    setFocusDay(to)
    grid.current?.querySelector<HTMLButtonElement>(`[data-date="${to}"]`)?.focus()
  }

  return (
    <Card>
      <div className="grid gap-6 md:grid-cols-[1fr_auto]">
        <div ref={grid} role="grid" aria-label="Month overview" className="flex flex-col gap-1.5">
          <div role="row" className="grid grid-cols-7 gap-1.5">
            {heads.map((h) => (
              <div key={h} role="columnheader" className="pb-1 text-center text-[11px] text-faint">
                {h}
              </div>
            ))}
          </div>
          {rows.map((row, r) => (
            <div key={r} role="row" className="grid grid-cols-7 gap-1.5">
              {row.map((date, i) => {
                if (!date) return <div key={`e${i}`} role="gridcell" />
                const d = byDate.get(date)
                const f = fill(d, date)
                const future = date > today
                const ov = overrides.get(date)
                return (
                  <div key={date} role="gridcell" aria-selected={selected === date}>
                    <button
                      type="button"
                      data-date={date}
                      tabIndex={date === tabDay ? 0 : -1}
                      onClick={() => {
                        setFocusDay(date)
                        onSelect(date)
                      }}
                      onKeyDown={(e) => onKey(e, date)}
                      aria-label={`${fmtDay(date)}${future ? (ov ? `, planned: ${KIND_LABEL[ov.kind]}` : ', ahead') : d ? `, ${formatDuration(d.workedMin)} worked, ${formatDelta(d.deltaMin)}` : ''}`}
                      title={
                        future
                          ? `${fmtDay(date)}${ov ? ` · ${KIND_LABEL[ov.kind]}` : ''}`
                          : d
                            ? `${fmtDay(date)} · ${formatDuration(d.workedMin)} (${formatDelta(d.deltaMin)})`
                            : fmtDay(date)
                      }
                      className={cx(
                        'no-drag tnum grid h-9 w-full place-items-center rounded-md text-xs font-medium transition-[transform,box-shadow] duration-150 enabled:hover:scale-105 enabled:active:scale-95',
                        f.cls,
                        date === today && 'ring-1 ring-accent',
                        selected === date && 'ring-2 ring-fg/70'
                      )}
                      style={f.bg ? { background: f.bg } : undefined}
                    >
                      {Number(date.slice(8))}
                    </button>
                  </div>
                )
              })}
            </div>
          ))}
        </div>
        <ul className="flex flex-row flex-wrap gap-x-5 gap-y-2 self-end text-xs text-muted md:flex-col">
          <li className="flex items-center gap-2">
            <span className="size-3 rounded-[3px] bg-over/60" />
            Over target
          </li>
          <li className="flex items-center gap-2">
            <span className="size-3 rounded-[3px] bg-under/60" />
            Under target
          </li>
          <li className="flex items-center gap-2">
            <span className="size-3 rounded-[3px] bg-accent-soft ring-1 ring-accent/40" />
            Day off
          </li>
          <li className="flex items-center gap-2">
            <span className="size-3 rounded-[3px] ring-1 ring-accent" />
            Today
          </li>
        </ul>
      </div>
    </Card>
  )
}

interface MonthData {
  /** First day of the month this data is for. */
  month: string
  sessions: Session[]
  overrides: DayOverride[]
  schedule: Schedule
  settings: Settings
  targets: Record<string, DayTarget>
}
const NONE: Session[] = []
const NO_FLAGS: RestFlags = {}
const NO_OVERRIDES: DayOverride[] = []
const NO_TARGETS: Record<string, DayTarget> = {}
