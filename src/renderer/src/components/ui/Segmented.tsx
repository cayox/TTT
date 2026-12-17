import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import { cx } from './cx'
import { nextIndex } from '../../lib/keys'

export interface SegmentedOption<T extends string> {
  value: T
  label: ReactNode
}
export interface SegmentedProps<T extends string> {
  options: SegmentedOption<T>[]
  value: T
  onChange: (v: T) => void
  label?: string
  size?: 'sm' | 'md'
}

/**
 * Picks one option and moves focus to it, as native radio buttons do: one Tab stop for the group,
 * arrow keys, Home and End within it.
 */
export function radioKeyDown<T>(e: ReactKeyboardEvent<HTMLElement>, values: readonly T[], current: number, select: (v: T) => void): void {
  const to = nextIndex(e.key, current, values.length)
  if (to === null) return
  e.preventDefault()
  // Stops page shortcuts (e.g. ←/→ switching months in History) from also acting on the key.
  e.stopPropagation()
  select(values[to])
  const radios = e.currentTarget.closest('[role="radiogroup"]')?.querySelectorAll<HTMLElement>('[role="radio"]')
  radios?.[to]?.focus()
}

export function Segmented<T extends string>({ options, value, onChange, label, size = 'md' }: SegmentedProps<T>) {
  const selected = options.findIndex((o) => o.value === value)
  const values = options.map((o) => o.value)
  return (
    <div role="radiogroup" aria-label={label} className={cx('no-drag inline-flex gap-0.5 rounded-md bg-sunken p-0.5', size === 'sm' ? 'h-7' : 'h-8')}>
      {options.map((o, i) => {
        const on = i === selected
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            // With nothing picked yet the first option takes the group's Tab stop.
            tabIndex={on || (selected === -1 && i === 0) ? 0 : -1}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => radioKeyDown(e, values, selected === -1 ? i : selected, onChange)}
            className={cx(
              'rounded-[5px] px-3 text-xs font-medium transition-[background-color,color,box-shadow] duration-150',
              on ? 'bg-raised text-fg shadow-card' : 'text-muted hover:text-fg'
            )}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}
