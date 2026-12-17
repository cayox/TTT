import { net } from 'electron'
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { rm } from 'node:fs/promises'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as WebReadableStream } from 'node:stream/web'

export interface DownloadResult {
  path: string
  sha256: string
}

export interface DownloadOptions {
  /** Cancels the download, e.g. when the app quits. */
  signal?: AbortSignal
  /** A download that receives nothing for this long fails, rather than hanging the updater for good. */
  stallMs?: number
}

const STALL_MS = 30000

/**
 * Streams a release asset to `dest`, reporting 0..1 progress, and hashes it on the way so the
 * caller can check it against the digest GitHub published. Fails when the connection stalls, the
 * file cannot be written, or fewer or more bytes arrive than `size` (when known); a failed
 * download leaves no file behind.
 */
export async function downloadAsset(
  url: string,
  dest: string,
  size: number,
  onProgress: (p: number) => void,
  opts: DownloadOptions = {}
): Promise<DownloadResult> {
  const ctrl = new AbortController()
  const fail = (reason: Error): void => ctrl.abort(reason)
  const onCancel = (): void => fail(new Error('The download was cancelled'))
  if (opts.signal?.aborted) onCancel()
  opts.signal?.addEventListener('abort', onCancel, { once: true })
  let stall: NodeJS.Timeout | undefined
  const watch = (): void => {
    clearTimeout(stall)
    stall = setTimeout(() => fail(new Error('The download stalled. Check your connection and try again.')), opts.stallMs ?? STALL_MS)
  }
  try {
    // Armed from the start, so a server that never answers counts as stalled too.
    watch()
    const res = await net.fetch(url, { signal: ctrl.signal })
    if (!res.ok || !res.body) throw new Error(`Download failed (${res.status})`)
    const total = size || Number(res.headers.get('content-length')) || 0
    const hash = createHash('sha256')
    let received = 0
    const meter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        watch()
        hash.update(chunk)
        received += chunk.length
        if (total > 0) onProgress(Math.min(1, received / total))
        cb(null, chunk)
      }
    })
    // pipeline passes on an error from any stage (the network, the hash, the disk) and closes the others.
    await pipeline(Readable.fromWeb(res.body as WebReadableStream<Uint8Array>), meter, createWriteStream(dest), { signal: ctrl.signal })
    if (size > 0 && received !== size) throw new Error(`The download was incomplete (${received} of ${size} bytes). Try again.`)
    onProgress(1)
    return { path: dest, sha256: hash.digest('hex') }
  } catch (e) {
    await rm(dest, { force: true }).catch(() => undefined)
    // An abort surfaces as a generic AbortError; the reason says what actually happened.
    throw ctrl.signal.aborted && ctrl.signal.reason instanceof Error ? ctrl.signal.reason : e
  } finally {
    clearTimeout(stall)
    opts.signal?.removeEventListener('abort', onCancel)
  }
}
