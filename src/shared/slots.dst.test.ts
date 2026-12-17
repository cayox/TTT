// Daylight saving time only shows in a zone that has it: run this file in Berlin, whatever the machine's zone.
const previousTZ = process.env.TZ
process.env.TZ = 'Europe/Berlin'

import { afterAll, describe, expect, it } from 'vitest'
import { nextSlot, roundToStep } from './slots'

afterAll(() => {
  if (previousTZ === undefined) delete process.env.TZ
  else process.env.TZ = previousTZ
})

const utc = (d: number, h: number, m: number, sec = 0): number => Date.UTC(2026, 9, d, h, m, sec) // October 2026
const utcMar = (h: number, m: number): number => Date.UTC(2026, 2, 29, h, m)

describe('rounding across daylight saving time (Europe/Berlin)', () => {
  it('runs in Berlin', () => {
    // 25 Oct 2026: clocks go back from 03:00 CEST to 02:00 CET, so 02:00–03:00 happens twice.
    expect(new Date(utc(25, 0, 30)).getTimezoneOffset()).toBe(-120)
    expect(new Date(utc(25, 1, 30)).getTimezoneOffset()).toBe(-60)
  })
  it('stays in the second 02:xx when clocks go back', () => {
    // 01:07 UTC is 02:07 CET, the second time 02:07 happens.
    expect(roundToStep(utc(25, 1, 7), 15, 'nearest')).toBe(utc(25, 1, 0))
    expect(roundToStep(utc(25, 1, 7), 15, 'up')).toBe(utc(25, 1, 15))
    expect(roundToStep(utc(25, 1, 7, 40), 15, 'down')).toBe(utc(25, 1, 0))
    expect(nextSlot(utc(25, 1, 7), 15)).toBe(utc(25, 1, 15))
  })
  it('rounds in the first 02:xx as before', () => {
    // 00:07 UTC is 02:07 CEST.
    expect(roundToStep(utc(25, 0, 7), 15, 'nearest')).toBe(utc(25, 0, 0))
    expect(roundToStep(utc(25, 0, 52), 15, 'up')).toBe(utc(25, 1, 0)) // 02:52 CEST up to 02:00 CET = 03:00 CEST
  })
  it('rounds up over the missing hour when clocks go forward', () => {
    // 29 Mar 2026: 02:00 CET becomes 03:00 CEST. 01:55 CET (00:55 UTC) up to the next quarter is 03:00 CEST.
    expect(roundToStep(utcMar(0, 55), 15, 'up')).toBe(utcMar(1, 0))
    expect(new Date(utcMar(1, 0)).getHours()).toBe(3)
    expect(roundToStep(utcMar(1, 7), 15, 'nearest')).toBe(utcMar(1, 0)) // 03:07 CEST
  })
  it('keeps rounding on local quarters on an ordinary day', () => {
    expect(new Date(roundToStep(new Date(2026, 11, 8, 8, 8).getTime(), 15, 'nearest')).getMinutes()).toBe(15)
    expect(roundToStep(new Date(2026, 11, 8, 23, 50).getTime(), 15, 'up')).toBe(new Date(2026, 11, 9).getTime())
  })
})
