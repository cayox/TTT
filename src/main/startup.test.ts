import { describe, expect, it, vi } from 'vitest'
import { guardStartup, launchedHidden, startupErrorText } from './startup'

const paths = { log: '/Users/me/Library/Application Support/TTT/logs/ttt.log', data: '/Users/me/Library/Application Support/TTT' }

function deps(over: Partial<Parameters<typeof guardStartup>[1]> = {}) {
  const shown = vi.fn<(title: string, body: string) => void>()
  return { log: vi.fn(), paths: () => paths, exit: vi.fn(), showError: shown, ...over, shown }
}

describe('startup guard', () => {
  it('does nothing when startup succeeds', async () => {
    const d = deps()
    await guardStartup(async () => Promise.resolve(undefined), d)
    expect(d.shown).not.toHaveBeenCalled()
    expect(d.exit).not.toHaveBeenCalled()
  })
  it('logs, explains with the log and data paths, and exits', async () => {
    const d = deps()
    const err = new Error('The database was made by a newer TTT')
    await guardStartup(async () => Promise.reject(err), d)
    expect(d.log).toHaveBeenCalledWith(err)
    const [title, body] = d.shown.mock.calls[0]
    expect(title).toBe('TTT could not start')
    expect(body).toContain('The database was made by a newer TTT')
    expect(body).toContain(paths.log)
    expect(body).toContain(paths.data)
    expect(d.exit).toHaveBeenCalledWith(1)
  })
  it('still shows the message and exits when logging fails', async () => {
    const d = deps({
      log: () => {
        throw new Error('disk full')
      },
      paths: () => ({ log: null, data: '/data' })
    })
    // A non-Error rejection on purpose: the guard must still show it.
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the test needs a plain string rejection
    await guardStartup(async () => Promise.reject('plain string'), d)
    expect(d.shown.mock.calls[0][1]).toMatch(/plain string[\s\S]*could not be written/)
    expect(d.exit).toHaveBeenCalledWith(1)
  })
  it('exits even when the message cannot be shown', async () => {
    const d = deps({
      showError: () => {
        throw new Error('no display')
      }
    })
    await expect(guardStartup(async () => Promise.reject(new Error('x')), d)).rejects.toThrow('no display')
    expect(d.exit).toHaveBeenCalledWith(1)
  })
  it('keeps the message short', () => {
    expect(startupErrorText(new Error('x'.repeat(5000)), paths).body.length).toBeLessThan(1000)
  })
})

describe('launchedHidden', () => {
  it('starts quietly when the login item opened TTT, or with --hidden', () => {
    expect(launchedHidden(['/Applications/TTT.app/Contents/MacOS/TTT'], 'darwin', () => true)).toBe(true)
    expect(launchedHidden(['TTT', '--hidden'], 'darwin', () => false)).toBe(true)
  })
  it('opens the window when started by hand or from a link', () => {
    expect(launchedHidden(['/Applications/TTT.app/Contents/MacOS/TTT'], 'darwin', () => false)).toBe(false)
    expect(launchedHidden(['TTT'], 'linux', () => true)).toBe(false)
  })
})
