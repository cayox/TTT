import { describe, expect, it } from 'vitest'
import { CHANNELS } from '@shared/ipc'
import { ARGS, badArgs } from './args'

describe('IPC argument checks', () => {
  it('covers every channel', () => {
    expect(Object.keys(ARGS).sort()).toEqual([...CHANNELS].sort())
  })
  it('refuses NaN, Infinity and strings where numbers belong', () => {
    expect(badArgs('stats:months', [6])).toBeNull()
    expect(badArgs('stats:months', [NaN])).not.toBeNull()
    expect(badArgs('stats:months', ['6'])).not.toBeNull()
    expect(badArgs('stats:months', [])).not.toBeNull()
    expect(badArgs('sessions:stopAt', [Infinity])).not.toBeNull()
    expect(badArgs('sessions:remove', [1.5])).not.toBeNull()
    expect(badArgs('export:pdf', [2026, 12])).not.toBeNull()
    expect(badArgs('export:pdf', [2026, 11])).toBeNull()
    expect(badArgs('export:csvDaily', [2026, 11])).toBeNull()
    expect(badArgs('export:csvDaily', [2026, -1])).not.toBeNull()
  })
  it('checks strings and their format', () => {
    expect(badArgs('stats:targets', ['2026-01-01', '2026-02-01'])).toBeNull()
    expect(badArgs('stats:targets', ['2026-1-1', '2026-02-01'])).not.toBeNull()
    expect(badArgs('stats:range', ['30d'])).toBeNull()
    expect(badArgs('stats:range', ['forever'])).not.toBeNull()
    expect(badArgs('update:skip', [{}])).not.toBeNull()
  })
  it('allows optional arguments to be left out, but no extra ones', () => {
    expect(badArgs('sessions:start', [])).toBeNull()
    expect(badArgs('sessions:start', [null])).toBeNull()
    expect(badArgs('sessions:start', [3])).toBeNull()
    expect(badArgs('sessions:start', ['3'])).not.toBeNull()
    expect(badArgs('update:openRelease', [undefined])).toBeNull()
    expect(badArgs('app:ping', [1])).not.toBeNull()
  })
  it('checks the shape of objects', () => {
    expect(badArgs('sessions:add', [{ startTs: 1, endTs: null, source: 'manual' }])).toBeNull()
    expect(badArgs('sessions:add', [{ startTs: 1, endTs: null, source: 'manual', note: 'x', projectId: 2 }])).toBeNull()
    expect(badArgs('sessions:add', [{ startTs: 1, endTs: null, source: 'hack' }])).not.toBeNull()
    expect(badArgs('sessions:add', [{ startTs: NaN, endTs: null, source: 'manual' }])).not.toBeNull()
    expect(badArgs('sessions:update', [1, { projectId: null }])).toBeNull()
    expect(badArgs('sessions:update', [1, { id: 9 }])).not.toBeNull()
    expect(badArgs('schedule:set', [[480, 480, 480, 480, 480, 0, 0]])).toBeNull()
    expect(badArgs('schedule:set', [[480, 480]])).not.toBeNull()
    // Whole minutes only, like an import: a fraction would be stored as it came.
    expect(badArgs('schedule:set', [[480.5, 480, 480, 480, 480, 0, 0]])).not.toBeNull()
    expect(badArgs('schedule:set', [[1441, 480, 480, 480, 480, 0, 0]])).not.toBeNull()
    expect(badArgs('overrides:set', [{ date: '2026-12-24', kind: 'custom', expectedMinutes: 90.5 }])).not.toBeNull()
    expect(badArgs('overrides:set', [{ date: '2026-01-01', kind: 'sick', expectedMinutes: null }])).toBeNull()
    expect(badArgs('overrides:set', [{ date: '2026-01-01', kind: 'party', expectedMinutes: null }])).not.toBeNull()
    const day = { date: '2026-01-01', kind: 'vacation', expectedMinutes: null }
    expect(badArgs('overrides:apply', [{ set: [day], remove: ['2026-01-02'] }])).toBeNull()
    expect(badArgs('overrides:apply', [{ set: [], remove: [] }])).toBeNull()
    expect(badArgs('overrides:apply', [{ set: [{ ...day, kind: 'party' }], remove: [] }])).not.toBeNull()
    expect(badArgs('overrides:apply', [{ set: [day] }])).not.toBeNull()
    expect(badArgs('overrides:apply', [{ set: Array(401).fill(day), remove: [] }])).not.toBeNull()
    expect(badArgs('overrides:apply', [{ set: [], remove: ['tomorrow'] }])).not.toBeNull()
    expect(badArgs('settings:set', [{ anything: 1 }])).toBeNull()
    expect(badArgs('settings:set', [null])).not.toBeNull()
  })
})
