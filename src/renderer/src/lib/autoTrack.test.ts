import { describe, expect, it } from 'vitest'
import { autoTrackStatus, autoTrackWhere } from './autoTrack'

const place = { name: 'Client', lat: 0, lon: 0, radius: 250 }

describe('autoTrackStatus', () => {
  it('is off when switched off', () => {
    expect(autoTrackStatus({ autoTrack: false, workSsids: ['Office'], workPlaces: [] }).on).toBe(false)
    expect(autoTrackStatus(null).on).toBe(false)
  })
  it('counts work places as somewhere to track', () => {
    const s = autoTrackStatus({ autoTrack: true, workSsids: [], workPlaces: [place] })
    expect(s).toEqual({ on: true, title: 'Automatic tracking on Client' })
  })
  it('says when there is nowhere to track', () => {
    expect(autoTrackStatus({ autoTrack: true, workSsids: [], workPlaces: [] }).title).toMatch(/no work network or place/)
  })
  it('lists networks then places', () => {
    expect(autoTrackWhere({ autoTrack: true, workSsids: ['Office'], workPlaces: [place] })).toEqual(['Office', 'Client'])
    expect(autoTrackWhere({ autoTrack: false, workSsids: ['Office'], workPlaces: [place] })).toEqual([])
  })
})
