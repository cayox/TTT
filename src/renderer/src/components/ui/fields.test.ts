import { describe, expect, it } from 'vitest'
import { clampNumber, commitNumber, parseDuration, parseNumber, showDuration, showNumber } from './fields'

describe('parseNumber', () => {
  it('reads dots and commas', () => {
    expect(parseNumber('7')).toBe(7)
    expect(parseNumber('7.5')).toBe(7.5)
    expect(parseNumber(' 7,5 ')).toBe(7.5)
    expect(parseNumber('.5')).toBe(0.5)
    // Half-typed values still read, so a blur mid-typing does not lose them.
    expect(parseNumber('7.')).toBe(7)
  })
  it('rejects empty and junk', () => {
    expect(parseNumber('')).toBeNull()
    expect(parseNumber('abc')).toBeNull()
    expect(parseNumber('7.5h')).toBeNull()
    expect(parseNumber('1e3')).toBeNull()
  })
})

describe('commitNumber', () => {
  it('clamps into range', () => {
    expect(commitNumber('130', 0, 120)).toBe(120)
    expect(commitNumber('-3', 0, 120)).toBe(0)
    expect(commitNumber('7.5', 0, 24)).toBe(7.5)
  })
  it('gives null for something that is not a number, so the field reverts', () => {
    expect(commitNumber('', 0, 24)).toBeNull()
  })
})

describe('number display', () => {
  it('drops floating-point noise and shows the precision', () => {
    expect(clampNumber(0.1 + 0.2, 0, 1)).toBe(0.3)
    expect(showNumber(7.5, 1)).toBe('7.5')
    expect(showNumber(5, 0)).toBe('5')
    expect(showNumber(NaN, 1)).toBe('')
  })
})

describe('parseDuration', () => {
  it('reads H:MM and decimal hours', () => {
    expect(parseDuration('7:30')).toBe(450)
    expect(parseDuration('7.5')).toBe(450)
    expect(parseDuration('7,5')).toBe(450)
    expect(parseDuration('8')).toBe(480)
    // Monthly hours and balances go past two digits.
    expect(parseDuration('160:00')).toBe(9600)
  })
  it('rejects bad minutes, negatives and junk', () => {
    expect(parseDuration('7:75')).toBeNull()
    expect(parseDuration('-2')).toBeNull()
    expect(parseDuration('')).toBeNull()
    expect(parseDuration('x')).toBeNull()
  })
  it('shows minutes as H:MM', () => {
    expect(showDuration(450)).toBe('7:30')
    expect(showDuration(5)).toBe('0:05')
  })
})
