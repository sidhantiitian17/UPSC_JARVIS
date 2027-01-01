// @vitest-environment node
import { mkdirSync } from 'node:fs'
import type { BrowserWindow } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import start from './focus-browser'

const state = vi.hoisted(() => ({
  userData: `${process.env.TEMP ?? process.env.TMPDIR ?? '/tmp'}/jarvis-focus-browser-${process.pid}`,
  views: [] as { webContents: { closed: boolean; url: string } }[]
}))

vi.mock('electron', () => {
  let nextId = 1
  class WebContentsView {
    webContents = {
      id: nextId++,
      closed: false,
      url: '',
      on: vi.fn(),
      once: vi.fn(),
      setWindowOpenHandler: vi.fn(),
      setAudioMuted: vi.fn(),
      isDestroyed: () => this.webContents.closed,
      close: () => {
        this.webContents.closed = true
      },
      getURL: () => this.webContents.url,
      loadURL: async (url: string) => {
        this.webContents.url = url
      },
      insertCSS: async () => 'key'
    }
    setBounds = vi.fn()
    setVisible = vi.fn()
    constructor() {
      state.views.push(this)
    }
  }
  return {
    app: { getPath: () => state.userData },
    WebContentsView,
    session: {
      fromPartition: () => ({
        setPermissionCheckHandler: vi.fn(),
        setPermissionRequestHandler: vi.fn(),
        setDevicePermissionHandler: vi.fn(),
        setDisplayMediaRequestHandler: vi.fn(),
        on: vi.fn(),
        webRequest: { onBeforeRequest: vi.fn() }
      })
    }
  }
})
vi.mock('../focus-ads', () => ({ adFilter: () => () => false }))

type Handler = (window: BrowserWindow, ...args: unknown[]) => unknown

function setup(startFn: typeof start): {
  handlers: Map<string, Handler>
  send: ReturnType<typeof vi.fn>
} {
  const handlers = new Map<string, Handler>()
  const send = vi.fn()
  startFn({
    handle: (verb: string, handler: Handler) => handlers.set(verb, handler),
    send
  } as unknown as Parameters<typeof start>[0])
  return { handlers, send }
}

function fakeWindow(): BrowserWindow {
  return {
    isDestroyed: () => false,
    getContentSize: () => [1000, 800],
    contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
    once: vi.fn(),
    webContents: { on: vi.fn() }
  } as unknown as BrowserWindow
}

afterEach(() => {
  vi.useRealTimers()
})

it('rejects unsafe pages, spends one break, closes it on expiry and keeps the cooldown after restart', async () => {
  mkdirSync(state.userData, { recursive: true })
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-25T12:00:00Z'))
  const { handlers, send } = setup(start)
  const window = fakeWindow()
  const open = handlers.get('open')!
  const breakTime = handlers.get('break-time')!
  const rect = { x: 0, y: 0, width: 800, height: 500 }

  expect(await open(window, '', rect)).toMatchObject({ kind: 'blocked', tabs: [] })
  expect(await open(window, 'http://example.com', rect)).toMatchObject({ kind: 'blocked' })
  expect(await open(window, 'https://www.youtube.com/shorts/abcdefghijk', rect)).toMatchObject({
    kind: 'shorts'
  })
  expect(state.views).toHaveLength(0)

  expect(await open(window, 'https://example.com/' + 'a'.repeat(5000), rect)).toMatchObject({
    kind: 'opened',
    tabs: [{ kind: 'web' }]
  })
  expect(state.views).toHaveLength(1)

  expect(breakTime(window, 'start')).toEqual({ remaining: 300_000, cooldown: 1_800_000 })
  expect(state.views[0].webContents.closed).toBe(true)
  // A second start cannot reserve another break.
  expect(breakTime(window, 'start')).toEqual({ remaining: 300_000, cooldown: 1_800_000 })

  expect(await open(window, 'https://www.youtube.com/shorts/abcdefghijk', rect)).toMatchObject({
    kind: 'opened'
  })
  expect(state.views).toHaveLength(2)

  vi.advanceTimersByTime(300_500)
  expect(send).toHaveBeenCalledWith(window, 'break-ended')
  expect(state.views[1].webContents.closed).toBe(true)
  expect(breakTime(window)).toEqual({ remaining: 0, cooldown: 1_499_500 })
  expect(breakTime(window, 'start')).toEqual({ remaining: 0, cooldown: 1_499_500 })

  // Restart: a fresh module still sees the reserved cooldown, with no break running.
  vi.resetModules()
  const restarted = setup((await import('./focus-browser')).default)
  expect(restarted.handlers.get('break-time')!(fakeWindow())).toEqual({
    remaining: 0,
    cooldown: 1_499_500
  })
})
