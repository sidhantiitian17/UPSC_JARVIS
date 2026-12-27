import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from 'electron'
import { extChannel, extFeature, type ApiRequest, type ApiResponse } from '@jarvis/shared'
import type { GrantedPermission, PermissionGrants } from './permission-grants'

export type ExtensionContext = {
  /** Answer `ext:<feature>:<verb>`. Runs only for the main frame of the app's own page. */
  handle: (verb: string, handler: (window: BrowserWindow, ...args: unknown[]) => unknown) => void
  /** Send `ext:<feature>:<verb>` to a window of this app. */
  send: (window: BrowserWindow, verb: string, payload?: unknown) => void
  /** Allow the microphone or camera in this app window while `active()` is true. Returns revoke. */
  grant: (window: BrowserWindow, permission: GrantedPermission, active: () => boolean) => () => void
  /** Call the sidecar. */
  api: (request: ApiRequest) => Promise<ApiResponse>
}
export type MainExtension = (context: ExtensionContext) => void

type Deps = {
  ipc: Pick<IpcMain, 'handle' | 'removeHandler'>
  /** The app window whose own page sent this event from its main frame, otherwise null. */
  ownWindow: (event: IpcMainInvokeEvent) => BrowserWindow | null
  /** Whether this window shows the app's own page. */
  isOwn: (window: BrowserWindow) => boolean
  grants: PermissionGrants
  api: (request: ApiRequest) => Promise<ApiResponse>
  onError: (feature: string, error: unknown) => void
}

/** Starts every file of `ext/`, in name order. One that fails is undone and reported, the rest run. */
export function startMainExtensions(
  files: Record<string, { default?: unknown }>,
  deps: Deps
): void {
  for (const [path, module] of Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1))) {
    const undo: (() => void)[] = []
    try {
      const feature = extFeature(path)
      if (typeof module.default !== 'function')
        throw new Error(`Extension ${feature} must default-export its start function`)
      const requireOwn = (window: BrowserWindow): void => {
        if (!deps.isOwn(window)) throw new Error(`Extension ${feature} used a foreign window`)
      }
      const start = module.default as MainExtension
      start({
        handle: (verb, handler) => {
          const channel = extChannel(feature, verb)
          // Electron refuses a second handler for a channel.
          deps.ipc.handle(channel, (event, ...args: unknown[]) => {
            const window = deps.ownWindow(event)
            if (!window) throw new Error('untrusted sender')
            return handler(window, ...args)
          })
          undo.push(() => deps.ipc.removeHandler(channel))
        },
        send: (window, verb, payload) => {
          const channel = extChannel(feature, verb)
          if (window.isDestroyed()) return
          requireOwn(window)
          window.webContents.send(channel, payload)
        },
        grant: (window, permission, active) => {
          requireOwn(window)
          const revoke = deps.grants.add(window.webContents, permission, active)
          undo.push(revoke)
          return revoke
        },
        api: deps.api
      })
    } catch (error) {
      // One undo step failing must not leave the rest registered, skip the
      // report, or stop the extensions after this one from starting.
      for (const step of undo) {
        try {
          step()
        } catch {
          /* keep undoing the rest */
        }
      }
      deps.onError(path, error)
    }
  }
}
