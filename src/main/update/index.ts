import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Settings, UpdateState } from '@shared/types'
import { fetchReleases } from './github'
import { parseReleases } from './releases'
import { downloadAsset } from './download'
import { appBundlePath, canInstall, installAndRestart, stageUpdate } from './install'
import { DOWNLOAD_PREFIX } from './leftovers'

export interface UpdaterDeps {
  currentVersion: string
  /** Directory for the download and the unpacked bundle; removed again after a failure. */
  tempDir: string
  /** The app's log directory, where the swap script logs the install and leaves its outcome. */
  logDir: string
  getSettings: () => Settings
  setSettings: (patch: Partial<Settings>) => void
  onChange: (state: UpdateState) => void
  quit: () => void
}

const HOUR = 3600000
/** Long enough that a launch is never held up by a network call. */
const FIRST_CHECK_DELAY = 20000
const EVERY = 6 * HOUR

export interface Updater {
  state: () => UpdateState
  check: (manual: boolean) => Promise<UpdateState>
  download: () => Promise<UpdateState>
  install: () => Promise<void>
  skip: (version: string) => UpdateState
  /** Forget an available update until the next check. */
  dismiss: () => UpdateState
  start: () => void
  stop: () => void
}

function message(e: unknown): string {
  const s = e instanceof Error ? e.message : String(e)
  return s.trim() || 'Something went wrong'
}

export function createUpdater(d: UpdaterDeps): Updater {
  let dir: string | null = null
  let staged: string | null = null
  let stagedVersion: string | null = null
  let timer: NodeJS.Timeout | null = null
  let first: NodeJS.Timeout | null = null
  let downloading: AbortController | null = null
  /**
   * Set once the swap script owns the download: from then on the script removes the directory
   * when it is done, and quitting (which is what lets the script start) must not.
   */
  let handedOff = false
  /**
   * Set from the first click on "Install and restart" until it fails. A second click (or a second
   * window) must not start a second script: two of them racing over the same bundle and backup can
   * leave no app at all.
   */
  let installing = false
  let s: UpdateState = {
    phase: 'idle',
    currentVersion: d.currentVersion,
    releases: [],
    progress: 0,
    error: null,
    lastCheck: null,
    skipped: d.getSettings().skippedUpdate,
    canInstall: canInstall()
  }
  const set = (patch: Partial<UpdateState>): UpdateState => {
    const before = s
    s = { ...s, ...patch }
    if (s.phase !== before.phase || (s.error && s.error !== before.error)) {
      const line = `[update] ${before.phase} -> ${s.phase}${s.phase === 'available' ? ` (${s.releases[0]?.version})` : ''}`
      if (s.error && s.phase === 'error') console.warn(line, s.error)
      else if (s.error && s.error !== before.error) console.info(line, `(quiet failure: ${s.error})`)
      else console.info(line)
    }
    d.onChange(s)
    return s
  }
  const cleanup = async (): Promise<void> => {
    if (handedOff) return
    const old = dir
    dir = null
    staged = null
    stagedVersion = null
    if (old) await rm(old, { recursive: true, force: true }).catch(() => undefined)
  }

  const check = async (manual: boolean): Promise<UpdateState> => {
    // A download in flight, or one waiting to be installed, outranks another look at the API.
    if (s.phase === 'downloading' || s.phase === 'ready') return s
    // Re-read where the app lives: it may have been moved since launch.
    set({ phase: 'checking', error: null, canInstall: canInstall() })
    try {
      const releases = parseReleases(await fetchReleases(), d.currentVersion, process.arch)
      return set({ phase: releases.length ? 'available' : 'idle', releases, lastCheck: Date.now(), error: null })
    } catch (e) {
      // A failed background check is not worth interrupting anyone over; a manual one says so.
      return set({ phase: manual ? 'error' : 'idle', error: message(e), lastCheck: Date.now() })
    }
  }

  /*
   * What the checks on a download prove, and what they do not:
   * - The SHA-256 must match the digest GitHub lists for the asset. That digest arrives in the same
   *   API response as the download URL, so it catches a corrupted or truncated download, not a
   *   tampered release: whoever can change the release can change its digest too. A release without
   *   a digest is refused rather than installed unchecked.
   * - stageUpdate checks the version in the bundle and runs `codesign --verify --strict`. TTT is
   *   signed ad hoc, not with a Developer ID, so this proves the bundle is internally consistent
   *   (nothing was lost or altered after it was signed), not who built it.
   * - The trust anchor is HTTPS to api.github.com and github.com plus the GitHub account that
   *   publishes the releases. There is no signature of our own on top of that.
   */
  const download = async (): Promise<UpdateState> => {
    const release = s.releases[0]
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- releases[0] is undefined when the list is empty, which the UI can reach
    if (!release?.asset) return set({ phase: 'error', error: 'This release has no download for your Mac' })
    if (!release.asset.sha256)
      return set({ phase: 'error', error: 'GitHub lists no checksum for this download, so it cannot be verified. Download it from the release page instead.' })
    if (!s.canInstall) return set({ phase: 'error', error: 'TTT can only update itself from a folder it can write to, such as Applications' })
    if (s.phase === 'downloading' || installing) return s
    set({ phase: 'downloading', progress: 0, error: null })
    const ctrl = new AbortController()
    downloading = ctrl
    try {
      await cleanup()
      handedOff = false
      dir = await mkdtemp(join(d.tempDir, DOWNLOAD_PREFIX))
      const zip = join(dir, release.asset.name)
      let last = 0
      const { sha256 } = await downloadAsset(
        release.asset.url,
        zip,
        release.asset.size,
        (p) => {
          // The renderer only needs a moving bar, not every chunk.
          const now = Date.now()
          if (p === 1 || now - last > 200) ((last = now), set({ progress: p }))
        },
        { signal: ctrl.signal }
      )
      if (release.asset.sha256 !== sha256) throw new Error('The download did not match its checksum')
      staged = await stageUpdate(zip, join(dir, 'staged'), release.version)
      stagedVersion = release.version
      return set({ phase: 'ready', progress: 1 })
    } catch (e) {
      // Back to a state the user can retry from: no directory, nothing staged.
      await cleanup()
      return set({ phase: 'error', progress: 0, error: message(e) })
    } finally {
      if (downloading === ctrl) downloading = null
    }
  }

  const install = async (): Promise<void> => {
    // Claimed before the first await, so a call that arrives meanwhile finds it taken.
    if (installing || handedOff) return
    installing = true
    const target = appBundlePath()
    const version = stagedVersion
    if (!staged || !dir || !target || !version || !existsSync(staged)) {
      installing = false
      set({ phase: 'error', error: 'The update is no longer ready to install' })
      return
    }
    try {
      await installAndRestart({ staged, target, version, scriptPath: join(dir, 'install.sh'), logDir: d.logDir })
    } catch (e) {
      installing = false
      set({ phase: 'error', error: `Could not start the install: ${message(e)}` })
      return
    }
    handedOff = true
    console.info(`[update] handing over to the install script for ${version}, quitting`)
    d.quit()
  }

  return {
    state: () => s,
    check,
    download,
    install,
    skip: (version) => {
      d.setSettings({ skippedUpdate: version })
      return set({ skipped: version })
    },
    dismiss: () => set({ phase: s.phase === 'available' || s.phase === 'error' ? 'idle' : s.phase, error: null }),
    start: () => {
      if (timer) return
      const tick = (): void => {
        if (d.getSettings().autoCheckUpdates) void check(false)
      }
      first = setTimeout(tick, FIRST_CHECK_DELAY)
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- defensive: not every timer implementation (such as a test's fake timers) has unref
      first.unref?.()
      timer = setInterval(tick, EVERY)
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- defensive: not every timer implementation (such as a test's fake timers) has unref
      timer.unref?.()
    },
    stop: () => {
      if (timer) (clearInterval(timer), (timer = null))
      if (first) (clearTimeout(first), (first = null))
      downloading?.abort()
      void cleanup()
    }
  }
}
