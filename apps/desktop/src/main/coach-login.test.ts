import { describe, expect, it, vi } from 'vitest'
import { createLoginReminder, LOGIN_NAME, LOGIN_FLAG, packagedLoginTarget } from './coach-login'

const path = 'C:\\Program Files\\JARVIS\\UPSC-JARVIS.exe'
const args = [LOGIN_FLAG]
const owned = { name: LOGIN_NAME, path, args, scope: 'user' as const, enabled: true }
const other = { ...owned, name: 'Other app' }

function harness(available = true): {
  controller: ReturnType<typeof createLoginReminder>
  deps: Parameters<typeof createLoginReminder>[0]
  start: ReturnType<typeof vi.fn>
  stop: ReturnType<typeof vi.fn>
  update: ReturnType<typeof vi.fn>
  items: () => (typeof owned)[]
  setItems: (items: (typeof owned)[]) => void
  preference: () => unknown
  setPreference: (value: unknown) => void
} {
  let pref: unknown = null
  let items = [other]
  let active = false
  const start = vi.fn(() => {
    active = true
    return true
  })
  const stop = vi.fn(() => {
    active = false
  })
  const update = vi.fn((on: boolean) => {
    items = items.filter((item) => item.name !== LOGIN_NAME)
    if (on) items.push(owned)
  })
  const deps = {
    path: available ? path : null,
    readItems: () => items,
    setOwned: update,
    load: () => pref,
    save: (value: unknown) => {
      pref = value
    },
    start,
    stop,
    active: () => active
  }
  const controller = createLoginReminder(deps)
  return {
    controller,
    deps,
    start,
    stop,
    update,
    items: () => items,
    setItems: (value: typeof items) => {
      items = value
    },
    preference: () => pref,
    setPreference: (value: unknown) => {
      pref = value
    }
  }
}

describe('owner-confirmed packaged-only login schedule', () => {
  it('is off by default and never writes or starts at startup absent consent', () => {
    const h = harness()
    expect(h.controller.resume()).toBe(false)
    expect(h.controller.status()).toEqual({
      supported: true,
      enabled: false,
      savedTime: null,
      cleanupNeeded: false
    })
    expect(h.start).not.toHaveBeenCalled()
    expect(h.update).not.toHaveBeenCalled()
    expect(harness(false).controller.enable('19:00')).toBe(false)
  })
  it('persists only the chosen time and exact launch path, resumes idempotently and removes only the owned item', () => {
    const h = harness()
    expect(h.controller.enable('19:00')).toBe(true)
    expect(h.preference()).toEqual({ version: 1, path, time: '19:00' })
    expect(h.items()).toEqual([other, owned])
    expect(h.controller.resume()).toBe(true)
    expect(h.start).toHaveBeenCalledTimes(1)
    h.stop()
    const restarted = createLoginReminder(h.deps)
    expect(restarted.resume()).toBe(true)
    expect(h.start).toHaveBeenCalledTimes(2)
    expect(h.update).toHaveBeenCalledTimes(1)
    expect(restarted.disable()).toBe(true)
    expect(h.preference()).toBeNull()
    expect(h.items()).toEqual([other])
    expect(restarted.resume()).toBe(false)
    expect(h.update.mock.calls).toEqual([[true], [false]])
  })
  it('does not override an OS-disabled item or tampered preference at startup', () => {
    const h = harness()
    expect(h.controller.enable('19:00')).toBe(true)
    h.stop()
    h.setItems([other, { ...owned, enabled: false }])
    expect(h.controller.resume()).toBe(false)
    expect(h.update).toHaveBeenCalledTimes(1)
    h.setPreference({ version: 1, time: '19:00', path: 'C:\\elsewhere\\UPSC-JARVIS.exe' })
    h.setItems([owned])
    expect(h.controller.resume()).toBe(false)
  })
  it('refuses to modify a conflicting named item and clears consent on verification failure', () => {
    const h = harness()
    h.setItems([{ ...owned, args: ['--unrelated'] }])
    expect(h.controller.enable('19:00')).toBe(false)
    expect(h.controller.disable()).toBe(false)
    expect(h.update).not.toHaveBeenCalled()
    const broken = harness()
    broken.update.mockImplementation(() => undefined)
    expect(broken.controller.enable('19:00')).toBe(false)
    expect(broken.preference()).toBeNull()
    expect(broken.stop).toHaveBeenCalled()
  })
  it('only accepts the exact packaged Windows executable and resources, not dev/relative paths', () => {
    const base = {
      packaged: true,
      platform: 'win32',
      exePath: path,
      resourcesPath: 'C:\\Program Files\\JARVIS\\resources',
      appPath: 'C:\\Program Files\\JARVIS\\resources\\app.asar',
      isFile: () => true
    }
    expect(packagedLoginTarget(base)).toBe(path)
    expect(packagedLoginTarget({ ...base, packaged: false })).toBeNull()
    expect(packagedLoginTarget({ ...base, platform: 'linux' })).toBeNull()
    expect(packagedLoginTarget({ ...base, exePath: 'UPSC-JARVIS.exe' })).toBeNull()
    expect(
      packagedLoginTarget({ ...base, exePath: 'C:\\Program Files\\JARVIS\\desktop.exe' })
    ).toBeNull()
    expect(packagedLoginTarget({ ...base, resourcesPath: 'C:\\elsewhere' })).toBeNull()
    expect(packagedLoginTarget({ ...base, isFile: () => false })).toBeNull()
  })
})

it('clears the uncertain-write flag once no owned item exists, so stop can succeed again', () => {
  const h = harness()
  h.update.mockImplementation(() => undefined) // registration silently does nothing
  expect(h.controller.enable('19:00')).toBe(false)
  expect(h.preference()).toBeNull()
  expect(h.items()).toEqual([other])
  expect(h.controller.status().cleanupNeeded).toBe(false)
  expect(h.controller.disable()).toBe(true)
})

it('revokes saved consent before a failed OS deletion; restart then refuses stale startup', () => {
  const h = harness()
  expect(h.controller.enable('19:00')).toBe(true)
  h.update.mockImplementation(() => {
    throw new Error('Windows refused')
  })
  expect(h.controller.disable()).toBe(false)
  expect(h.preference()).toBeNull()
  expect(h.items()).toContainEqual(owned)
  expect(h.controller.status().cleanupNeeded).toBe(true)
  expect(createLoginReminder(h.deps).resume()).toBe(false)
})
