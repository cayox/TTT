import { describe, expect, it } from 'vitest'
import { isDayOff } from './dayOff'
import type { DayOverride } from '@shared/types'

const repo = (list: DayOverride[]) => ({ list: (a: string, b: string) => list.filter((o) => o.date >= a && o.date <= b) })

describe('isDayOff', () => {
  it('treats vacation, sick and holiday markers as off, custom as a workday', () => {
    const off = isDayOff({
      overrides: repo([
        { date: '2026-11-02', kind: 'vacation', expectedMinutes: null },
        { date: '2026-11-03', kind: 'sick', expectedMinutes: null },
        { date: '2026-11-04', kind: 'holiday', expectedMinutes: null },
        { date: '2026-11-05', kind: 'custom', expectedMinutes: 240 }
      ])
    })
    expect(['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06'].map(off)).toEqual([true, true, true, false, false])
  })
  it('asks the holiday calendar, and a weekend alone is not off', () => {
    const off = isDayOff({ overrides: repo([]), isHoliday: (d) => d === '2026-12-25' })
    expect(off('2026-12-25')).toBe(true)
    expect(off('2026-11-08')).toBe(false) // a Sunday
  })
  it('lets a marker of your own win over a public holiday', () => {
    const off = isDayOff({ overrides: repo([{ date: '2026-12-25', kind: 'custom', expectedMinutes: 480 }]), isHoliday: (d) => d === '2026-12-25' })
    expect(off('2026-12-25')).toBe(false)
  })
})
