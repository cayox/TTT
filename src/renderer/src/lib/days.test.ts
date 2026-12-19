import { describe, expect, it } from 'vitest'
import { MAX_RANGE_DAYS, daysSpanned, timeOffProblem, workdaysInRange } from './days'

const MON_FRI = [480, 480, 480, 480, 480, 0, 0]

describe('workdaysInRange', () => {
  it('skips days with no expected work', () => {
    // 2026-03-05 is a Thursday.
    expect(workdaysInRange('2026-03-05', '2026-03-10', MON_FRI)).toEqual(['2026-03-05', '2026-03-06', '2026-03-09', '2026-03-10'])
  })
  it('handles a single day and refuses a range backwards', () => {
    expect(workdaysInRange('2026-03-09', '2026-03-09', MON_FRI)).toEqual(['2026-03-09'])
    expect(workdaysInRange('2026-03-07', '2026-03-07', MON_FRI)).toEqual([])
    expect(workdaysInRange('2026-03-10', '2026-03-09', MON_FRI)).toEqual([])
  })
  it('crosses DST and month ends', () => {
    expect(workdaysInRange('2026-03-27', '2026-04-01', MON_FRI)).toEqual(['2026-03-27', '2026-03-30', '2026-03-31', '2026-04-01'])
    expect(workdaysInRange('2026-10-23', '2026-10-26', MON_FRI)).toEqual(['2026-10-23', '2026-10-26'])
  })
  it('refuses malformed or huge ranges', () => {
    expect(workdaysInRange('', '2026-03-01', MON_FRI)).toEqual([])
    expect(workdaysInRange('2026-01-01', '2030-01-01', MON_FRI)).toEqual([])
    expect(workdaysInRange('2026-01-01', '2026-12-31', MON_FRI)).toHaveLength(261)
    expect(daysSpanned('2028-01-01', '2028-12-31')).toBe(MAX_RANGE_DAYS)
    expect(workdaysInRange('2028-01-01', '2028-12-31', MON_FRI)).toHaveLength(260)
  })
})

describe('timeOffProblem', () => {
  it('says what is wrong', () => {
    expect(timeOffProblem('', '2026-03-01', MON_FRI)).toMatch(/first and the last/)
    expect(timeOffProblem('2026-03-10', '2026-03-09', MON_FRI)).toMatch(/before the first/)
    expect(timeOffProblem('2026-01-01', '2027-06-01', MON_FRI)).toMatch(/at most 366/)
    expect(timeOffProblem('2026-03-07', '2026-03-08', MON_FRI)).toMatch(/no workdays/)
    expect(timeOffProblem('2026-03-09', '2026-03-13', MON_FRI)).toBeNull()
  })
})
