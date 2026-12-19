import { useEffect, useId, useState } from 'react'
import { MinusIcon, PlusIcon } from '@phosphor-icons/react'
import type { InputHTMLAttributes, ReactNode, Ref } from 'react'
import { cx } from './cx'
import { minuteOptions } from '../../../../shared/slots'
import { clampNumber, commitNumber, parseDuration, showDuration, showNumber } from './fields'

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  label?: string
  /** Marks the field invalid (red border). Explain the problem in a toast, not under the field. */
  error?: boolean
  suffix?: ReactNode
  /** Right-align + tabular numerals, for hours/time values. */
  numeric?: boolean
  /** Red border without message text (the message goes to a toast). */
  invalid?: boolean
  ref?: Ref<HTMLInputElement>
}

export function Input({ label, error, suffix, numeric, invalid, className, id, ref, ...rest }: InputProps) {
  const auto = useId()
  const fid = id ?? auto
  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label htmlFor={fid} className="text-xs font-medium text-muted">
          {label}
        </label>
      )}
      <div
        className={cx(
          'no-drag flex h-8 items-center rounded-md border bg-raised px-2.5 transition-colors',
          'focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/25',
          error || invalid ? 'border-danger' : 'border-line-strong'
        )}
      >
        <input
          ref={ref}
          id={fid}
          aria-invalid={!!error || !!invalid}
          {...rest}
          className={cx('min-w-0 flex-1 bg-transparent text-[13px] text-fg outline-none placeholder:text-faint', numeric && 'tnum text-right', className)}
        />
        {suffix && <span className="ml-1.5 text-xs text-faint">{suffix}</span>}
      </div>
    </div>
  )
}

export interface NumberFieldProps {
  label?: string
  /** Accessible name when there is no visible label. */
  ariaLabel?: string
  value: number
  onChange: (v: number) => void
  min?: number
  max?: number
  step?: number
  suffix?: ReactNode
  /** Marks the field invalid (red border). Explain the problem in a toast, not under the field. */
  error?: boolean
  /** Decimals shown, default 1. */
  precision?: number
}

/** Stepper number input, e.g. hours per weekday. Typing commits on blur or Enter; the buttons and arrow keys commit at once. */
export function NumberField({ label, ariaLabel, value, onChange, min = 0, max = 24, step = 0.5, suffix, error, precision = 1 }: NumberFieldProps) {
  const id = useId()
  const [draft, setDraft] = useState(showNumber(value, precision))
  useEffect(() => {
    setDraft(showNumber(value, precision))
  }, [value, precision])
  const set = (n: number): void => {
    const v = clampNumber(n, min, max)
    if (v !== value) onChange(v)
    else setDraft(showNumber(value, precision))
  }
  const commit = (): void => {
    const n = commitNumber(draft, min, max)
    if (n === null) setDraft(showNumber(value, precision))
    else set(n)
  }
  const btn = 'grid h-full w-7 place-items-center text-muted transition-colors hover:bg-sunken hover:text-fg'
  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label htmlFor={id} className="text-xs font-medium text-muted">
          {label}
        </label>
      )}
      <div
        className={cx(
          'no-drag flex h-8 items-center overflow-hidden rounded-md border bg-raised',
          'focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/25',
          error ? 'border-danger' : 'border-line-strong'
        )}
      >
        <button type="button" aria-label="Decrease" onClick={() => set(value - step)} className={btn}>
          <MinusIcon size={12} />
        </button>
        <input
          id={id}
          aria-label={label ? undefined : ariaLabel}
          inputMode="decimal"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit()
            if (e.key === 'Escape') setDraft(showNumber(value, precision))
            if (e.key === 'ArrowUp') {
              e.preventDefault()
              set(value + step)
            }
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              set(value - step)
            }
          }}
          className="tnum min-w-0 w-14 flex-1 bg-transparent text-center text-[13px] outline-none"
        />
        {suffix && <span className="pr-1 text-xs text-faint">{suffix}</span>}
        <button type="button" aria-label="Increase" onClick={() => set(value + step)} className={btn}>
          <PlusIcon size={12} />
        </button>
      </div>
    </div>
  )
}

export interface TimeFieldProps {
  label?: string
  /** "HH:MM" 24h */
  value: string
  onChange: (v: string) => void
  /** Marks the field invalid (red border). Explain the problem in a toast, not under the field. */
  error?: boolean
  invalid?: boolean
  ariaLabel?: string
  /** Minute interval (Settings → time interval). 1 = free typing; larger = hour and minute menus on that grid. */
  step?: number
}

const two = (n: number): string => String(n).padStart(2, '0')
const HOURS = Array.from({ length: 24 }, (_, i) => i)

export function TimeField({ label, value, onChange, error, invalid, ariaLabel, step = 1 }: TimeFieldProps) {
  const id = useId()
  const minutes = minuteOptions(step)
  if (minutes.length === 60)
    return (
      <Input
        type="time"
        numeric
        label={label}
        aria-label={ariaLabel}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        error={error}
        invalid={invalid}
        className="[color-scheme:inherit]"
      />
    )

  const [h, m] = /^\d{1,2}:\d{2}$/.test(value) ? value.split(':').map(Number) : [NaN, NaN]
  // A time off the grid (e.g. recorded by Wi-Fi at 08:07) stays visible and selectable until changed.
  const mins = Number.isNaN(m) || minutes.includes(m) ? minutes : [...minutes, m].sort((a, b) => a - b)
  const set = (hh: number, mm: number): void => onChange(`${two(hh)}:${two(mm)}`)
  const sel = 'tnum cursor-default appearance-none bg-transparent text-center text-[13px] text-fg outline-none'
  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label htmlFor={id} className="text-xs font-medium text-muted">
          {label}
        </label>
      )}
      <div
        role="group"
        aria-label={ariaLabel ?? label}
        className={cx(
          'no-drag flex h-8 items-center justify-center gap-0.5 rounded-md border bg-raised px-1.5 transition-colors',
          'focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/25',
          error || invalid ? 'border-danger' : 'border-line-strong'
        )}
      >
        <select
          id={id}
          aria-label="Hour"
          value={Number.isNaN(h) ? '' : h}
          onChange={(e) => set(Number(e.target.value), Number.isNaN(m) ? minutes[0] : m)}
          className={cx(sel, 'w-7')}
        >
          {Number.isNaN(h) && <option value="">--</option>}
          {HOURS.map((x) => (
            <option key={x} value={x}>
              {two(x)}
            </option>
          ))}
        </select>
        <span className="text-[13px] text-faint">:</span>
        <select
          aria-label="Minute"
          value={Number.isNaN(m) ? '' : m}
          onChange={(e) => set(Number.isNaN(h) ? 9 : h, Number(e.target.value))}
          className={cx(sel, 'w-7')}
        >
          {Number.isNaN(m) && <option value="">--</option>}
          {mins.map((x) => (
            <option key={x} value={x}>
              {two(x)}
            </option>
          ))}
        </select>
      </div>
    </div>
  )
}

export interface DurationFieldProps {
  /** Minutes; null shows an empty field, for a value that is not set yet. */
  value: number | null
  onChange: (min: number) => void
  label?: string
  /** Accessible name when there is no visible label. */
  ariaLabel?: string
  step?: number
  max?: number
}

/** Duration stepper shown as H:MM (not a clock time). Typing commits on blur or Enter. */
export function DurationField({ value, onChange, label, ariaLabel, step = 15, max = 24 * 60 }: DurationFieldProps) {
  const id = useId()
  const show = (v: number | null): string => (v === null ? '' : showDuration(v))
  const [draft, setDraft] = useState(show(value))
  useEffect(() => {
    setDraft(show(value))
  }, [value])
  const clamp = (m: number): number => clampNumber(m, 0, max)
  const base = value ?? 0
  const commit = (): void => {
    const m = parseDuration(draft)
    if (m === null) setDraft(show(value))
    else if (clamp(m) !== value) onChange(clamp(m))
    else setDraft(show(value))
  }
  const btn = 'grid h-full w-6 place-items-center text-muted transition-colors hover:bg-sunken hover:text-fg'
  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label htmlFor={id} className="text-xs font-medium text-muted">
          {label}
        </label>
      )}
      <div className="no-drag flex h-7 w-[7.5rem] items-center overflow-hidden rounded-md border border-line-strong bg-raised-solid focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/25">
        <button type="button" tabIndex={-1} aria-label="Decrease" onClick={() => onChange(clamp(base - step))} className={btn}>
          <MinusIcon size={11} />
        </button>
        <input
          id={id}
          aria-label={ariaLabel}
          inputMode="decimal"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit()
            if (e.key === 'ArrowUp') {
              e.preventDefault()
              onChange(clamp(base + step))
            }
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              onChange(clamp(base - step))
            }
          }}
          placeholder={value === null ? '–:––' : undefined}
          className={cx('tnum min-w-0 flex-1 bg-transparent text-center text-[13px] outline-none placeholder:text-faint', value === 0 && 'text-faint')}
        />
        <button type="button" tabIndex={-1} aria-label="Increase" onClick={() => onChange(clamp(base + step))} className={btn}>
          <PlusIcon size={11} />
        </button>
      </div>
    </div>
  )
}
