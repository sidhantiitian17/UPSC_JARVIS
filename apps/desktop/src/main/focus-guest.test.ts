// @vitest-environment node
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserWindow } from 'electron'
import { expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  userData: `${process.env.TMPDIR ?? '/tmp'}/jarvis-focus-guest-${process.pid}`,
  beforeRequest: undefined as
    ((request: unknown, reply: (result: { cancel: boolean }) => void) => void) | undefined
}))

vi.mock('electron', () => ({
  app: { getPath: () => state.userData },
  session: {
    fromPartition: () => ({
      setPermissionCheckHandler: vi.fn(),
      setPermissionRequestHandler: vi.fn(),
      setDevicePermissionHandler: vi.fn(),
      setDisplayMediaRequestHandler: vi.fn(),
      on: vi.fn(),
      webRequest: {
        onBeforeRequest: (listener: typeof state.beforeRequest) => {
          state.beforeRequest = listener
        }
      }
    })
  }
}))
vi.mock('./focus-ads', () => ({ adFilter: () => () => false }))

import { allowed, bounds, focusCSS, isolatedSession, shorts, shortsEnabled } from './focus-guest'

it('accepts only public HTTPS pages and recognises Shorts however they are spelled', () => {
  expect(allowed('https://upsc.gov.in/examinations')).toBe(true)
  expect(allowed('https://example.com/' + 'a'.repeat(5000))).toBe(true)
  for (const value of [
    '',
    '   ',
    'http://example.com',
    'file:///etc/passwd',
    'https://127.0.0.1/',
    'https://[::1]/',
    'https://localhost/',
    'https://router.local/',
    'https://user:pass@example.com/',
    'https://example.com:8443/',
    'https://example',
    42,
    null,
    undefined
  ])
    expect(allowed(value), String(value)).toBe(false)
  expect(shorts('https://www.youtube.com/shorts/abcdefghijk')).toBe(true)
  expect(shorts('https://www.youtube.com./%73horts/abcdefghijk')).toBe(true)
  expect(shorts('https://music.youtube.com/watch?v=abcdefghijk')).toBe(false)
  expect(shorts('https://youtube.com.evil.example/shorts/abcdefghijk')).toBe(false)
})

it('keeps the guest inside the window content area', () => {
  const window = { getContentSize: () => [1000, 800] } as unknown as BrowserWindow
  expect(bounds(window, { x: 10, y: 20, width: 300, height: 200 })).toEqual({
    x: 10,
    y: 20,
    width: 300,
    height: 200
  })
  for (const value of [
    null,
    undefined,
    {},
    { x: 0, y: 0, width: 0, height: 0 },
    { x: -1, y: 0, width: 10, height: 10 },
    { x: 900, y: 0, width: 101, height: 10 },
    { x: 0, y: 700, width: 10, height: 101 },
    { x: 0.5, y: 0, width: 10, height: 10 },
    { x: 0, y: 0, width: Number.NaN, height: 10 }
  ])
    expect(bounds(window, value)).toBeNull()
})

it('keeps Shorts off instead of throwing when the settings store is unreadable', () => {
  mkdirSync(state.userData, { recursive: true })
  writeFileSync(join(state.userData, 'focus-break.sqlite'), 'not a sqlite database')
  expect(shortsEnabled()).toBe(false)
  expect(focusCSS()).toContain('ytd-reel-shelf-renderer')
  isolatedSession(new Set(), () => false)
  let cancelled: boolean | undefined
  state.beforeRequest?.(
    { url: 'https://www.youtube.com/shorts/abcdefghijk', webContentsId: 1 },
    (result) => {
      cancelled = result.cancel
    }
  )
  expect(cancelled).toBe(true)
  // Writing the setting still reports the failure, so Settings can show it.
  expect(() => shortsEnabled(true)).toThrow()
})
