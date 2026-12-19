import { useMemo } from 'react'
import { CaretUpDownIcon } from '@phosphor-icons/react'
import { HOLIDAY_REGIONS, publicHolidays, type HolidayRegion } from '../../../shared/holidays'
import { dayShort } from '../lib/dates'
import { cx } from './ui'

const OFF = ''

/**
 * Picks the German state whose public holidays count as days off, and lists that year's holidays
 * under it so the choice can be checked (Bayern and Augsburg differ, for example).
 */
export function HolidayRegionPicker({
  value,
  onChange,
  className
}: {
  value: HolidayRegion | null
  onChange: (r: HolidayRegion | null) => void
  className?: string
}) {
  const year = new Date().getFullYear()
  const list = useMemo(() => (value ? publicHolidays(year, value) : []), [value, year])
  const label = HOLIDAY_REGIONS.find((r) => r.value === value)?.label ?? 'None'
  return (
    <div className={className}>
      <div className="no-drag relative flex h-8 w-60 items-center gap-1.5 rounded-md border border-line-strong bg-raised-solid pl-2.5 pr-2 transition-colors focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/25">
        <span className={cx('min-w-0 flex-1 truncate text-[13px]', !value && 'text-faint')}>{label}</span>
        <CaretUpDownIcon size={12} className="shrink-0 text-faint" />
        <select
          aria-label="Public holidays of"
          value={value ?? OFF}
          onChange={(e) => onChange(e.target.value === OFF ? null : (e.target.value as HolidayRegion))}
          className="absolute inset-0 cursor-default opacity-0"
        >
          <option value={OFF}>None</option>
          {HOLIDAY_REGIONS.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </select>
      </div>
      {value && (
        <div className="mt-3">
          <p className="mb-1.5 text-[11px] font-medium text-faint">
            {list.length} public holidays in {year}
          </p>
          <ul className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-xs">
            {list.map((h) => (
              <li key={h.date} className="contents">
                <span className="tnum text-muted">{dayShort(h.date)}</span>
                <span className="min-w-0 truncate">{h.name}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
