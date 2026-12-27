import type { IpcRenderer } from 'electron'
import { extChannel, extFeature } from '@jarvis/shared/src/ipc-ext/index'

export type PreloadBridge = {
  /** Call this feature's `ext:<feature>:<verb>` handler in the main process. */
  invoke: (verb: string, ...args: unknown[]) => Promise<unknown>
  /** Listen for this feature's messages. Returns the function that stops listening. */
  on: (verb: string, listener: (payload: unknown) => void) => () => void
}
type Functions<Api> = { [K in keyof Api]: (...args: never[]) => unknown }
export type PreloadExtension<Api extends Functions<Api>> = (bridge: PreloadBridge) => Api

/** Builds `window.jarvis.ext`. One broken file is reported and left out, the rest are exposed. */
export function buildPreloadExtensions(
  files: Record<string, { default?: unknown }>,
  ipc: Pick<IpcRenderer, 'invoke' | 'on' | 'removeListener'>,
  onError: (path: string, error: unknown) => void
): Record<string, object> {
  const exposed: Record<string, object> = {}
  for (const [path, module] of Object.entries(files)) {
    // Listeners taken while building are undone if the file turns out broken,
    // so "left out" also means nothing of it keeps receiving messages.
    const undo: (() => void)[] = []
    let building = true
    try {
      const feature = extFeature(path)
      if (typeof module.default !== 'function')
        throw new Error(`Extension ${feature} must default-export its build function`)
      const api = (module.default as (bridge: PreloadBridge) => object)({
        invoke: (verb, ...args) => ipc.invoke(extChannel(feature, verb), ...args),
        on: (verb, listener) => {
          const channel = extChannel(feature, verb)
          // The Electron event carries ipcRenderer as its sender, so it is never passed on.
          const relay = (_event: unknown, payload: unknown): void => listener(payload)
          ipc.on(channel, relay)
          const stop = (): void => void ipc.removeListener(channel, relay)
          if (building) undo.push(stop)
          return stop
        }
      })
      const functions = Object.entries(api)
      if (functions.length === 0 || functions.some(([, value]) => typeof value !== 'function'))
        throw new Error(`Extension ${feature} may expose named functions only`)
      exposed[feature] = Object.fromEntries(functions)
      building = false
    } catch (error) {
      building = false
      for (const step of undo) {
        try {
          step()
        } catch {
          /* keep undoing the rest */
        }
      }
      onError(path, error)
    }
  }
  return exposed
}
