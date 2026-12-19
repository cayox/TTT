import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Settings, UpdateState } from '@shared/types'
import { DEFAULT_SETTINGS } from '@shared/types'

// These reach for electron and the network; the state machine is what is under test here.
const fetchReleases = vi.fn()
const downloadAsset = vi.fn()
const stageUpdate = vi.fn()
const installAndRestart = vi.fn()
const canInstall = vi.fn(() => true)
const appBundlePath = vi.fn(() => '/Applications/TTT.app')

vi.mock('./github', () => ({ fetchReleases: (...a: unknown[]): unknown => fetchReleases(...a) }))
vi.mock('./download', () => ({ downloadAsset: (...a: unknown[]): unknown => downloadAsset(...a) }))
vi.mock('./install', () => ({
  stageUpdate: (...a: unknown[]): unknown => stageUpdate(...a),
  installAndRestart: (...a: unknown[]): unknown => installAndRestart(...a),
  canInstall: () => canInstall(),
  appBundlePath: () => appBundlePath()
}))

const { createUpdater } = await import('./index')

const SHA = 'a'.repeat(64)
const release = (tag: string, digest: string | null = `sha256:${SHA}`) => ({
  tag_name: tag,
  body: '### Added\n- Something',
  published_at: '2026-09-20T10:00:00Z',
  html_url: `https://github.com/cayox/TTT/releases/tag/${tag}`,
  assets: [{ name: `TTT-${tag.slice(1)}-${process.arch}.zip`, browser_download_url: 'https://example.test/a.zip', size: 1000, digest }]
})

let temp: string

function setup(overrides: Partial<Settings> = {}) {
  let settings: Settings = { ...DEFAULT_SETTINGS, ...overrides }
  const states: UpdateState[] = []
  const quit = vi.fn()
  const updater = createUpdater({
    currentVersion: '1.0.0',
    tempDir: temp,
    logDir: join(temp, 'logs'),
    getSettings: () => settings,
    setSettings: (patch) => void (settings = { ...settings, ...patch }),
    onChange: (s) => void states.push(s),
    quit
  })
  return { updater, states, quit, settings: () => settings }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'info').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  temp = mkdtempSync(join(tmpdir(), 'ttt-updater-test-'))
  canInstall.mockReturnValue(true)
  appBundlePath.mockReturnValue('/Applications/TTT.app')
  downloadAsset.mockResolvedValue({ path: '/tmp/a.zip', sha256: SHA })
  // Unpacks into the real temporary directory the updater made, as the real one does.
  stageUpdate.mockImplementation(async (_zip: string, dir: string) => {
    const app = join(dir, 'TTT.app')
    mkdirSync(app, { recursive: true })
    return Promise.resolve(app)
  })
})
afterEach(() => {
  rmSync(temp, { recursive: true, force: true })
  vi.restoreAllMocks()
})

/** Directories the updater made for its downloads. */
const downloadDirs = (): string[] => (existsSync(temp) ? readdirSync(temp).filter((n: string) => n.startsWith('ttt-update-')) : [])

describe('check', () => {
  it('offers a newer release', async () => {
    fetchReleases.mockResolvedValue([release('v1.1.0')])
    const { updater } = setup()
    const s = await updater.check(true)
    expect(s.phase).toBe('available')
    expect(s.releases.map((r) => r.version)).toEqual(['1.1.0'])
    expect(s.lastCheck).toBeGreaterThan(0)
  })

  it('stays idle when up to date', async () => {
    fetchReleases.mockResolvedValue([release('v1.0.0')])
    expect((await setup().updater.check(true)).phase).toBe('idle')
  })

  it('reports a failed manual check', async () => {
    fetchReleases.mockRejectedValue(new Error('GitHub replied 500'))
    const s = await setup().updater.check(true)
    expect(s.phase).toBe('error')
    expect(s.error).toBe('GitHub replied 500')
  })

  it('keeps quiet about a failed background check', async () => {
    fetchReleases.mockRejectedValue(new Error('offline'))
    const s = await setup().updater.check(false)
    expect(s.phase).toBe('idle')
    expect(s.error).toBe('offline')
  })

  it('does not disturb an update that is ready to install', async () => {
    fetchReleases.mockResolvedValue([release('v1.1.0')])
    const { updater } = setup()
    await updater.check(true)
    await updater.download()
    fetchReleases.mockResolvedValue([release('v1.2.0')])
    expect((await updater.check(true)).phase).toBe('ready')
    expect(fetchReleases).toHaveBeenCalledTimes(1)
  })
})

describe('download', () => {
  it('downloads, stages and becomes ready', async () => {
    fetchReleases.mockResolvedValue([release('v1.1.0')])
    const { updater, states } = setup()
    await updater.check(true)
    const s = await updater.download()
    expect(s.phase).toBe('ready')
    expect(stageUpdate).toHaveBeenCalledWith(expect.stringContaining('.zip'), expect.stringContaining('staged'), '1.1.0')
    expect(states.some((x) => x.phase === 'downloading')).toBe(true)
  })

  it('refuses a download that does not match its checksum', async () => {
    fetchReleases.mockResolvedValue([release('v1.1.0', `sha256:${'b'.repeat(64)}`)])
    const { updater } = setup()
    await updater.check(true)
    const s = await updater.download()
    expect(s.phase).toBe('error')
    expect(s.error).toBe('The download did not match its checksum')
    expect(stageUpdate).not.toHaveBeenCalled()
  })

  it('refuses a release without a checksum before downloading anything', async () => {
    fetchReleases.mockResolvedValue([release('v1.1.0', null)])
    const { updater } = setup()
    await updater.check(true)
    const s = await updater.download()
    expect(s.phase).toBe('error')
    expect(s.error).toMatch(/no checksum/)
    expect(downloadAsset).not.toHaveBeenCalled()
  })

  it('can be retried after a failed download, and leaves nothing behind', async () => {
    fetchReleases.mockResolvedValue([release('v1.1.0')])
    downloadAsset.mockRejectedValueOnce(new Error('The download stalled. Check your connection and try again.'))
    const { updater } = setup()
    await updater.check(true)
    expect((await updater.download()).phase).toBe('error')
    expect(downloadDirs()).toEqual([])
    expect((await updater.download()).phase).toBe('ready')
  })

  it('cancels a download in flight when stopped', async () => {
    fetchReleases.mockResolvedValue([release('v1.1.0')])
    downloadAsset.mockImplementation(
      async (_u: string, _d: string, _s: number, _p: unknown, opts: { signal: AbortSignal }) =>
        new Promise((_res, rej) => {
          opts.signal.addEventListener('abort', () => rej(new Error('The download was cancelled')))
        })
    )
    const { updater } = setup()
    await updater.check(true)
    const pending = updater.download()
    await vi.waitFor(() => expect(downloadAsset).toHaveBeenCalled())
    updater.stop()
    expect((await pending).error).toBe('The download was cancelled')
  })

  it('accepts a download that matches its checksum', async () => {
    fetchReleases.mockResolvedValue([release('v1.1.0', `sha256:${'A'.repeat(64)}`)])
    const { updater } = setup()
    await updater.check(true)
    expect((await updater.download()).phase).toBe('ready')
  })

  it('reports a staging failure and keeps nothing half-done', async () => {
    fetchReleases.mockResolvedValue([release('v1.1.0')])
    stageUpdate.mockRejectedValue(new Error('The download says it is 1.0.9, not 1.1.0'))
    const { updater } = setup()
    await updater.check(true)
    const s = await updater.download()
    expect(s.phase).toBe('error')
    expect(s.error).toBe('The download says it is 1.0.9, not 1.1.0')
  })

  it('says so when the app cannot replace itself', async () => {
    canInstall.mockReturnValue(false)
    fetchReleases.mockResolvedValue([release('v1.1.0')])
    const { updater } = setup()
    await updater.check(true)
    const s = await updater.download()
    expect(s.phase).toBe('error')
    expect(downloadAsset).not.toHaveBeenCalled()
  })
})

describe('install', () => {
  it('swaps the bundle and quits', async () => {
    fetchReleases.mockResolvedValue([release('v1.1.0')])
    const { updater, quit } = setup()
    await updater.check(true)
    await updater.download()
    await updater.install()
    expect(installAndRestart).toHaveBeenCalledWith({
      staged: expect.stringContaining('TTT.app') as string,
      target: '/Applications/TTT.app',
      version: '1.1.0',
      scriptPath: expect.stringContaining('install.sh') as string,
      logDir: join(temp, 'logs')
    })
    expect(quit).toHaveBeenCalled()
  })

  it('leaves the download to the install script when the app quits', async () => {
    fetchReleases.mockResolvedValue([release('v1.1.0')])
    const { updater } = setup()
    await updater.check(true)
    await updater.download()
    await updater.install()
    const { staged, scriptPath } = installAndRestart.mock.calls[0][0] as { staged: string; scriptPath: string }
    // What before-quit does once install() has called quit.
    updater.stop()
    await new Promise((r) => {
      setTimeout(r, 20)
    })
    expect(existsSync(staged)).toBe(true)
    expect(existsSync(dirname(scriptPath))).toBe(true)
  })

  it('still cleans up on quit when nothing was handed over', async () => {
    fetchReleases.mockResolvedValue([release('v1.1.0')])
    const { updater } = setup()
    await updater.check(true)
    await updater.download()
    expect(downloadDirs()).toHaveLength(1)
    updater.stop()
    await vi.waitFor(() => expect(downloadDirs()).toEqual([]))
  })

  it('reports a failure to start the install and does not quit', async () => {
    fetchReleases.mockResolvedValue([release('v1.1.0')])
    installAndRestart.mockRejectedValueOnce(new Error('disk full'))
    const { updater, quit } = setup()
    await updater.check(true)
    await updater.download()
    await updater.install()
    expect(quit).not.toHaveBeenCalled()
    expect(updater.state().error).toMatch(/disk full/)
  })

  it('starts only one install script however often it is asked', async () => {
    fetchReleases.mockResolvedValue([release('v1.1.0')])
    let started: () => void = () => undefined
    installAndRestart.mockImplementationOnce(
      async () =>
        new Promise<void>((r) => {
          started = r
        })
    )
    const { updater, quit } = setup()
    await updater.check(true)
    await updater.download()
    // A double click: the second call arrives while the first is still writing the script.
    const first = updater.install()
    await updater.install()
    started()
    await first
    await updater.install()
    expect(installAndRestart).toHaveBeenCalledTimes(1)
    expect(quit).toHaveBeenCalledTimes(1)
  })

  it('can try again after the install failed to start', async () => {
    fetchReleases.mockResolvedValue([release('v1.1.0')])
    installAndRestart.mockRejectedValueOnce(new Error('disk full'))
    const { updater, quit } = setup()
    await updater.check(true)
    await updater.download()
    await updater.install()
    await updater.download()
    await updater.install()
    expect(installAndRestart).toHaveBeenCalledTimes(2)
    expect(quit).toHaveBeenCalledTimes(1)
  })

  it('does nothing when no download is ready', async () => {
    const { updater, quit } = setup()
    await updater.install()
    expect(installAndRestart).not.toHaveBeenCalled()
    expect(quit).not.toHaveBeenCalled()
    expect(updater.state().phase).toBe('error')
  })
})

it('skip remembers the version in settings', async () => {
  fetchReleases.mockResolvedValue([release('v1.1.0')])
  const { updater, settings } = setup()
  await updater.check(true)
  expect(updater.skip('1.1.0').skipped).toBe('1.1.0')
  expect(settings().skippedUpdate).toBe('1.1.0')
})

it('dismiss puts an offer away without forgetting the release', async () => {
  fetchReleases.mockResolvedValue([release('v1.1.0')])
  const { updater } = setup()
  await updater.check(true)
  const s = updater.dismiss()
  expect(s.phase).toBe('idle')
  expect(s.releases).toHaveLength(1)
})
