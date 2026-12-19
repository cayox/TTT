import { describe, expect, it } from 'vitest'
import { pickKeys, revertPatch } from './patch'
import { releaseNote } from './about'
import { canDelete, withoutProject } from './projects'

describe('settings patches', () => {
  interface S {
    a: number
    b: string[]
    c: boolean
  }
  const base: S = { a: 1, b: ['x'], c: false }

  it('remembers the values a patch replaces', () => {
    expect(pickKeys(base, { a: 2, c: true })).toEqual({ a: 1, c: false })
  })

  it('takes a failed patch back', () => {
    const p = { a: 2, b: ['x', 'y'] }
    const applied = { ...base, ...p }
    expect(revertPatch(applied, p, pickKeys(base, p))).toEqual(base)
  })

  it('keeps a newer change made while the failed one was saving', () => {
    const p1 = { b: ['x', 'y'] }
    const after1 = { ...base, ...p1 }
    const p2 = { b: [...after1.b, 'z'], c: true }
    const after2 = { ...after1, ...p2 }
    // p1 fails after p2 was applied: p2's list stays, nothing else is touched.
    expect(revertPatch(after2, p1, pickKeys(base, p1))).toEqual(after2)
  })
})

describe('releaseNote', () => {
  it('shows a badge for pre-releases only', () => {
    expect(releaseNote('0.5.0-beta.1')).toEqual({ badge: 'Beta', text: expect.stringMatching(/^TTT is in beta\./) as string })
    expect(releaseNote('1.0.0-rc.2').badge).toBe('RC')
    expect(releaseNote('1.0.0-alpha').badge).toBe('Alpha')
    expect(releaseNote('1.0.0-nightly.3').badge).toBe('Pre-release')
    expect(releaseNote('1.0.0').badge).toBeNull()
    expect(releaseNote('').badge).toBeNull()
  })
})

describe('project deletion', () => {
  it('allows deleting only a project nothing refers to', () => {
    expect(canDelete(0, undefined)).toBe(true)
    expect(canDelete(0, [{ from: '2026-09', min: 0 }])).toBe(true)
    expect(canDelete(3, undefined)).toBe(false)
    expect(
      canDelete(0, [
        { from: null, min: 0 },
        { from: '2026-01', min: 600 }
      ])
    ).toBe(false)
    // Unknown session counts: archive, to be safe.
    expect(canDelete(null, undefined)).toBe(false)
  })

  it('drops mappings to a deleted project', () => {
    expect(withoutProject({ Office: 1, Client: 2 }, 2)).toEqual({ Office: 1 })
    expect(withoutProject({ Office: 1 }, 2)).toBeNull()
  })
})
