import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type Project, type Settings } from '../../../shared/types'
import { autoStepPatch, draftHours, planProjects, savedDrafts, type DraftProject } from './onboardingPlan'

const project = (id: number, name: string): Project => ({ id, name, color: 'brass', archived: false })
const place = { name: 'Client', lat: 0, lon: 0, radius: 250 }
const settings = (p: Partial<Settings>): Settings => ({ ...DEFAULT_SETTINGS, ...p })

describe('planProjects', () => {
  it('adds new drafts, updates changed ones and skips the rest', () => {
    const drafts: DraftProject[] = [
      { id: 1, name: 'Client', color: 'brass', hoursMin: 600 },
      { id: 2, name: ' Renamed ', color: 'sage', hoursMin: 0 },
      { name: 'New', color: 'clay', hoursMin: 60 },
      { name: '  ', color: 'slate', hoursMin: null }
    ]
    expect(planProjects(drafts, [project(1, 'Client'), project(2, 'Old')])).toEqual([
      { kind: 'update', index: 1, id: 2, name: 'Renamed', color: 'sage' },
      { kind: 'add', index: 2, name: 'New', color: 'clay' }
    ])
  })
  it('does not create a project again once it has an id (Continue after a failure)', () => {
    const drafts: DraftProject[] = [
      { name: 'A', color: 'brass', hoursMin: 0 },
      { name: 'B', color: 'sage', hoursMin: 0 }
    ]
    // The first add went through and was recorded; the second failed.
    const retried = drafts.map((d, i) => (i === 0 ? { ...d, id: 7 } : d))
    expect(planProjects(retried, [project(7, 'A')])).toEqual([{ kind: 'add', index: 1, name: 'B', color: 'sage' }])
  })
})

describe('savedDrafts and draftHours', () => {
  it('records ids, drops unnamed drafts and sets this month’s hours', () => {
    const done = savedDrafts(
      [
        { name: ' A ', color: 'brass', hoursMin: 600 },
        { name: '', color: 'sage', hoursMin: null },
        { id: 3, name: 'C', color: 'clay', hoursMin: null }
      ],
      { 0: 9 }
    )
    expect(done).toEqual([
      { id: 9, name: 'A', color: 'brass', hoursMin: 600 },
      { id: 3, name: 'C', color: 'clay', hoursMin: null }
    ])
    const hours = draftHours(done, { '3': [{ from: null, min: 100 }], '5': [{ from: null, min: 50 }] }, '2026-09')
    expect(hours['9']).toEqual([{ from: null, min: 600 }])
    // Unset hours and other projects stay as they are.
    expect(hours['3']).toEqual([{ from: null, min: 100 }])
    expect(hours['5']).toEqual([{ from: null, min: 50 }])
  })
})

describe('autoStepPatch', () => {
  it('keeps automatic tracking on for someone who only uses work places', () => {
    const s = settings({ autoTrack: true, workPlaces: [place] })
    expect(autoStepPatch(s, s)).toEqual({})
  })
  it('saves only what the step changed', () => {
    const before = settings({ autoTrack: false, workSsids: [], launchAtLogin: false })
    const after = { ...before, autoTrack: true, workSsids: ['Office'], networkRouters: { Office: 'aa:bb' } }
    expect(autoStepPatch(before, after)).toEqual({ autoTrack: true, workSsids: ['Office'], networkRouters: { Office: 'aa:bb' } })
  })
  it('turns tracking off when there is nowhere left to watch', () => {
    const before = settings({ autoTrack: true, workSsids: ['Office'] })
    expect(autoStepPatch(before, { ...before, workSsids: [] })).toEqual({ workSsids: [], autoTrack: false })
  })
  it('does not switch tracking on with nowhere to watch', () => {
    const before = settings({ autoTrack: false })
    expect(autoStepPatch(before, { ...before, autoTrack: true })).toEqual({})
  })
})
