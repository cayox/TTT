import type { ReactNode } from 'react'
import { cx } from './cx'
import type { Tone } from './Stat'

/** aria-valuenow stays within 0..100 as ARIA requires; past 100 % (overtime) the text says how far. */
function progressAria(value: number) {
  const pct = Math.round(Math.max(0, value) * 100)
  return { 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.min(100, pct), 'aria-valuetext': `${pct}%` }
}

const stroke: Record<Tone, string> = { neutral: 'var(--muted)', over: 'var(--over)', under: 'var(--under)', accent: 'var(--accent)' }

export interface ProgressRingProps {
  /** 0..1, values above 1 render a full ring */
  value: number
  size?: number
  thickness?: number
  tone?: Tone
  label?: string
  /** Soft breathing glow behind the arc, e.g. while tracking. */
  live?: boolean
  children?: ReactNode
}

export function ProgressRing({ value, size = 220, thickness = 10, tone = 'accent', label = 'Progress', live, children }: ProgressRingProps) {
  const v = Math.max(0, Math.min(1, value))
  const r = (size - thickness) / 2
  const c = 2 * Math.PI * r
  return (
    <div className="relative inline-grid place-items-center" style={{ width: size, height: size }}>
      {/* Glow is its own element blurred as a whole: a blur inside the ring's SVG is clipped to its viewport. */}
      {live && v > 0 && (
        <svg
          aria-hidden
          width={size}
          height={size}
          className="absolute inset-0 -rotate-90 overflow-visible"
          style={{ filter: `blur(${thickness}px)`, animation: 'ttt-breathe 3.2s ease-in-out infinite' }}
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={stroke[tone]}
            strokeWidth={thickness * 2.2}
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={c * (1 - v)}
          />
        </svg>
      )}
      <svg width={size} height={size} role="progressbar" aria-label={label} {...progressAria(value)} className="relative -rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--sunken)" strokeWidth={thickness} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--line)" strokeWidth={1} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={stroke[tone]}
          strokeWidth={thickness}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - v)}
          style={{ transition: 'stroke-dashoffset 600ms cubic-bezier(0.16,1,0.3,1), stroke 200ms' }}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">{children}</div>
    </div>
  )
}

export interface ProgressBarProps {
  value: number
  tone?: Tone
  label?: string
  className?: string
}
export function ProgressBar({ value, tone = 'accent', label = 'Progress', className }: ProgressBarProps) {
  const v = Math.max(0, Math.min(1, value))
  return (
    <div role="progressbar" aria-label={label} {...progressAria(value)} className={cx('h-1.5 overflow-hidden rounded-full bg-sunken', className)}>
      <div className="h-full rounded-full transition-[width] duration-500 ease-out-expo" style={{ width: `${v * 100}%`, background: stroke[tone] }} />
    </div>
  )
}
