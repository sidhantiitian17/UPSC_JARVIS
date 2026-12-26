import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import type { ExtensionContext } from '../extensions'
import register from './interview-live'

const power = vi.hoisted(() => ({ listeners: new Map<string, Set<() => void>>() }))
vi.mock('electron', () => ({
  powerMonitor: {
    on: (name: string, fn: () => void) =>
      power.listeners.set(name, (power.listeners.get(name) ?? new Set()).add(fn)),
    removeListener: (name: string, fn: () => void) => power.listeners.get(name)?.delete(fn)
  }
}))

type Handler = Parameters<ExtensionContext['handle']>[1]
let handlers: Map<string, Handler>
const revoke = vi.fn()
const grant = vi.fn<ExtensionContext['grant']>(() => revoke)
const send = vi.fn()

function window(url = 'file:///app.html#/interview', focused = true): BrowserWindow {
  return Object.assign(new EventEmitter(), {
    isVisible: () => true,
    isFocused: () => focused,
    webContents: { getURL: () => url }
  }) as unknown as BrowserWindow
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  power.listeners.clear()
  handlers = new Map()
  register({ handle: (name, fn) => handlers.set(name, fn), grant, send, api: vi.fn() })
})
afterEach(() => vi.useRealTimers())

it('allows the microphone only on the interview page of the focused window, and briefly', () => {
  expect(handlers.get('allow-mic')!(window('file:///app.html#/today'))).toBe(false)
  expect(handlers.get('allow-mic')!(window(undefined, false))).toBe(false)
  expect(grant).not.toHaveBeenCalled()
  expect(handlers.get('allow-mic')!(window())).toBe(true)
  expect(grant).toHaveBeenCalledWith(expect.anything(), 'microphone', expect.any(Function))
  expect(revoke).not.toHaveBeenCalled()
  vi.advanceTimersByTime(5001)
  expect(revoke).toHaveBeenCalledOnce()
})

it.each(['hide', 'minimize'])('tells the page once when the window goes away: %s', (event) => {
  const win = window()
  handlers.get('allow-mic')!(win)
  win.emit(event as 'hide')
  win.emit(event as 'hide')
  expect(send).toHaveBeenCalledExactlyOnceWith(win, 'away')
})

it.each(['lock-screen', 'suspend'])('tells the page when the PC is away: %s', (event) => {
  handlers.get('allow-mic')!(window())
  power.listeners.get(event)!.forEach((fn) => fn())
  expect(send).toHaveBeenCalledTimes(1)
})

it('goes on when another window has the focus, so notes can stay open beside it', () => {
  const win = window()
  handlers.get('allow-mic')!(win)
  win.emit('blur')
  expect(send).not.toHaveBeenCalled()
})

it('leaves no listener behind after many interviews', () => {
  const win = window()
  for (let i = 0; i < 12; i++) {
    handlers.get('allow-mic')!(win)
    handlers.get('release')!(win)
  }
  expect(win.eventNames()).toEqual([])
  expect([...power.listeners.values()].map((s) => s.size)).toEqual([0, 0])
  win.emit('hide')
  expect(send).not.toHaveBeenCalled()
})
