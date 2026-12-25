import type { BrowserWindow } from 'electron'
import type { PlayerApi } from '@jarvis/shared'

let factory: ((window: BrowserWindow) => PlayerApi) | undefined

export function registerPlayer(create: (window: BrowserWindow) => PlayerApi): void {
  factory = create
}

/** Call with the trusted app window supplied by ExtensionContext.handle. */
export function playerFor(window: BrowserWindow): PlayerApi {
  if (!factory || window.isDestroyed()) throw new Error('Player unavailable')
  return factory(window)
}
