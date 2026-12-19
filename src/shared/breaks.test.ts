import { describe, expect, it } from 'vitest'
import { isSunday, restViolations, sundayWorkDays } from './breaks'

const M = 60000
const H = 60 * M
// Local times, so day boundaries match the local-date keys.
const at = (d: number, h: number, m = 0): number => new Date(2026, 10, d, h, m).getTime()
const s = (startTs: number, endTs: number | null) => ({ startTs, endTs })

describe('restViolations (§5)', () => {
  it('flags a next-day start less than 11 h after the last end', () => {
    const v = restViolations([s(at(2, 9), at(2, 12)), s(at(2, 13), at(2, 22)), s(at(3, 7), at(3, 15))])
    expect(v).toEqual([{ date: '2026-11-03', restMin: 9 * 60, from: at(2, 22), to: at(3, 7) }])
  })
  it('accepts 11 h exactly and ignores gaps within a day', () => {
    expect(restViolations([s(at(2, 8), at(2, 20)), s(at(3, 7), at(3, 12)), s(at(3, 12, 30), at(3, 16))])).toEqual([])
  })
  it('counts a shift past midnight for the day it started', () => {
    const v = restViolations([s(at(2, 18), at(3, 2)), s(at(3, 9), at(3, 17))])
    expect(v).toEqual([{ date: '2026-11-03', restMin: 7 * 60, from: at(3, 2), to: at(3, 9) }])
  })
  it('takes a custom minimum and a running session up to now', () => {
    const v = restViolations([s(at(2, 9), at(2, 23)), s(at(3, 8), null)], 10 * 60, at(3, 10))
    expect(v.map((x) => x.restMin)).toEqual([9 * 60])
  })
  it('skips days off in between', () => {
    expect(restViolations([s(at(6, 9), at(6, 23)), s(at(9, 6), at(9, 14))])).toEqual([])
  })
})

describe('sundayWorkDays (§9/§10)', () => {
  it('knows Sundays', () => {
    expect(isSunday('2026-11-08')).toBe(true)
    expect(isSunday('2026-11-09')).toBe(false)
  })
  it('lists Sunday work, also from a Saturday shift past midnight, and holidays', () => {
    const list = [s(at(7, 20), at(8, 2)), s(at(8, 10), at(8, 12)), s(at(9, 9), at(9, 10)), s(at(11, 9), at(11, 13))]
    expect(sundayWorkDays(list)).toEqual([{ date: '2026-11-08', kind: 'sunday', workedMin: 4 * 60 }])
    expect(sundayWorkDays(list, (d) => d === '2026-11-11').map((x) => [x.date, x.kind, x.workedMin])).toEqual([
      ['2026-11-08', 'sunday', 4 * 60],
      ['2026-11-11', 'holiday', 4 * 60]
    ])
    expect(sundayWorkDays([s(at(8, 10), null)], undefined, at(8, 10) + H)[0].workedMin).toBe(60)
  })
})
