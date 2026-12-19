import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import type { Channel, IpcContract } from '@shared/ipc'
import { badArgs } from './args'

type Handlers = { [C in Channel]: (...args: IpcContract[C][0]) => IpcContract[C][1] | Promise<IpcContract[C][1]> }

export interface IpcOptions {
  /** Only calls from the app's own window are served; anything else (another frame, a stray page) is refused. */
  trusted: (e: IpcMainInvokeEvent) => boolean
}

/**
 * Registers the handlers behind three checks: the caller is the app's window, the arguments have
 * the right shape (args.ts), and a handler that throws is logged here before the rejection goes back
 * to the renderer, so a failure leaves a trace even when the UI swallows it.
 */
export function registerIpc(handlers: Handlers, opts: IpcOptions): void {
  for (const ch of Object.keys(handlers) as Channel[]) {
    const handler = handlers[ch] as (...a: unknown[]) => unknown
    ipcMain.handle(ch, async (e, ...args: unknown[]) => {
      if (!opts.trusted(e)) {
        console.warn(`[ipc] ${ch}: refused a call from ${e.senderFrame?.url ?? 'an unknown frame'}`)
        throw new Error('Not allowed')
      }
      const bad = badArgs(ch, args)
      if (bad) {
        console.warn(`[ipc] ${bad}`)
        throw new Error('Invalid request')
      }
      try {
        return await handler(...args)
      } catch (err) {
        console.warn(`[ipc] ${ch} failed:`, err)
        throw err
      }
    })
  }
}
