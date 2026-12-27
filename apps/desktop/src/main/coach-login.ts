/** Pure opt-in adapter. Never runs a model, edits unrelated login items, or registers automatically. */
import { win32 } from 'node:path'
import { isReminderTime } from './coach-reminder'

export const LOGIN_NAME = 'com.upscjarvis.app.CoachReminder'
export const LOGIN_FLAG = '--jarvis-coach-login'

type Target = {
  packaged: boolean
  platform: string
  exePath: string
  resourcesPath: string
  appPath: string
  isFile: (path: string) => boolean
}
export function packagedLoginTarget(target: Target): string | null {
  const { packaged, platform, exePath, resourcesPath, appPath, isFile } = target
  const exact = (left: string, right: string): boolean =>
    win32.normalize(left).toLowerCase() === win32.normalize(right).toLowerCase()
  if (
    !packaged ||
    platform !== 'win32' ||
    !/^[a-z]:\\/i.test(exePath) ||
    /["\r\n]/.test(exePath) ||
    win32.basename(exePath).toLowerCase() !== 'upsc-jarvis.exe' ||
    !exact(resourcesPath, win32.join(win32.dirname(exePath), 'resources')) ||
    !exact(appPath, win32.join(resourcesPath, 'app.asar'))
  )
    return null
  if (![exePath, appPath, win32.join(resourcesPath, 'jarvis-sidecar', 'jarvis.exe')].every(isFile))
    return null
  return exePath
}

type Item = {
  name: string
  path: string
  args: string[]
  scope: 'user' | 'machine'
  enabled: boolean
}
type Preference = { version: 1; path: string; time: string }
type LoginDeps = {
  path: string | null
  readItems: () => Item[]
  setOwned: (enabled: boolean) => void
  load: () => unknown
  save: (pref: Preference | null) => void
  start: (time: string) => boolean
  stop: () => void
  active: () => boolean
}
type Status = {
  supported: boolean
  enabled: boolean
  savedTime: string | null
  cleanupNeeded: boolean
}
type LoginController = {
  status: () => Status
  resume: () => boolean
  enable: (time: unknown) => boolean
  disable: () => boolean
}
export function createLoginReminder(deps: LoginDeps): LoginController {
  const { path } = deps
  let uncertainWrite = false
  function preference(): Preference | null {
    if (!path) return null
    try {
      const value = deps.load()
      if (!value || typeof value !== 'object') return null
      const p = value as Partial<Preference>
      if (
        Object.keys(p).length !== 3 ||
        p.version !== 1 ||
        p.path !== path ||
        !isReminderTime(p.time)
      )
        return null
      return { version: 1, path: p.path, time: p.time }
    } catch {
      return null
    }
  }
  function own(): Item | null | 'unknown' {
    if (!path) return 'unknown'
    try {
      const candidates = deps
        .readItems()
        .filter((item) => item.name.toLowerCase() === LOGIN_NAME.toLowerCase())
      if (!candidates.length) return null
      const item = candidates[0]
      if (
        candidates.length !== 1 ||
        item.scope !== 'user' ||
        item.path.toLowerCase() !== path.toLowerCase() ||
        item.args.length !== 1 ||
        item.args[0] !== LOGIN_FLAG
      )
        return 'unknown'
      return item
    } catch {
      return 'unknown'
    }
  }
  function status(): Status {
    const saved = preference()
    const item = own()
    return {
      supported: path !== null,
      enabled: !!saved && !!item && item !== 'unknown' && item.enabled,
      savedTime: saved?.time ?? null,
      cleanupNeeded:
        path !== null &&
        (uncertainWrite || item === 'unknown' || (!!item && !saved) || (!!saved && !item))
    }
  }
  function disable(): boolean {
    deps.stop()
    if (!path) return true
    let cleared = true
    try {
      deps.save(null)
    } catch {
      cleared = false
    }
    try {
      const item = own()
      if (item === 'unknown') return false
      if (item) {
        deps.setOwned(false)
        uncertainWrite = own() !== null
      } else {
        // Verified: nothing of ours is registered, so an earlier write that
        // could not be confirmed left nothing behind to clean up.
        uncertainWrite = false
      }
      return cleared && !uncertainWrite && own() === null
    } catch {
      return false
    }
  }
  return {
    status,
    resume() {
      const saved = preference()
      const item = own()
      if (!saved || !item || item === 'unknown' || !item.enabled) return false
      return deps.active() || deps.start(saved.time)
    },
    enable(time) {
      if (!path || !isReminderTime(time) || deps.active() || own() === 'unknown') return false
      if (!deps.start(time)) return false
      try {
        // Consent is persisted first; a crash before registration never silently creates startup.
        deps.save({ version: 1, path, time })
        uncertainWrite = true
        deps.setOwned(true)
        const item = own()
        if (item && item !== 'unknown' && item.enabled) {
          uncertainWrite = false
          return true
        }
      } catch {
        // Roll back only the exact owned registration if verifiable.
      }
      disable()
      return false
    },
    disable
  }
}
