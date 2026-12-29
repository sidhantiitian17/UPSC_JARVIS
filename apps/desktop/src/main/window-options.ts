import type { WebPreferences } from 'electron'

/** Secure defaults for every window that loads our own UI (CLAUDE.md agent rules). */
export function secureWebPreferences(preload: string): WebPreferences {
  return {
    preload,
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    webSecurity: true
  }
}

/** With Windows display scaling a small laptop has less room than the usual sizes, and the bottom of
 *  a taller window would lie behind the taskbar. */
export function windowSize(room: {
  width: number
  height: number
}): Record<'width' | 'height' | 'minWidth' | 'minHeight', number> {
  return {
    width: Math.min(1280, room.width),
    height: Math.min(800, room.height),
    minWidth: Math.min(1100, room.width),
    minHeight: Math.min(700, room.height)
  }
}

/** Only https links may leave the app (opened in the system browser); everything else is denied. */
export function isAllowedExternalUrl(url: string): boolean {
  try {
    return new URL(url).protocol === 'https:'
  } catch {
    return false
  }
}
