import { EventEmitter } from 'node:events'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserWindow } from 'electron'
import { beforeEach, expect, it, vi } from 'vitest'

const ID = 'abcdefghijk'
const chosen = 'https://www.youtube.com/watch?v=' + ID
const lecture = { seconds: 2400, text: 'Fundamental Rights explained' }
const short = { seconds: 40, text: 'Practice' }
const setting = { shorts: false }
/** What a page holds about its video after a full load. */
const about = { value: null as unknown }

class Page extends EventEmitter {
  id = 7
  url = ''
  loads: string[] = []
  length: unknown = null
  closed = false
  setWindowOpenHandler = vi.fn()
  setAudioMuted = vi.fn()
  getURL = (): string => this.url
  isDestroyed = (): boolean => this.closed
  close = (): void => void (this.closed = true)
  async loadURL(url: string): Promise<void> {
    this.loads.push(url)
    this.url = url
    this.length = about.value
    this.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url })
  }
  /** YouTube changes video without a page load: the page keeps the data of the first one. */
  move(url: string): void {
    this.url = url
    this.length = null
    this.emit('did-navigate-in-page', {}, url, true)
  }
  async executeJavaScriptInIsolatedWorld(
    _: number,
    [{ code }]: { code: string }[]
  ): Promise<unknown> {
    return code.includes('lengthSeconds') ? this.length : { title: 'A lecture' }
  }
}
const pages: Page[] = []
let folder = ''

vi.mock('electron', () => ({
  app: { getPath: () => folder },
  WebContentsView: class {
    webContents = new Page()
    setVisible = vi.fn()
    setBounds = vi.fn()
    constructor() {
      pages.push(this.webContents)
    }
  }
}))
vi.mock('../web-assist', () => ({ captureReply: vi.fn() }))
vi.mock('../focus-guest', async (original) => ({
  ...(await original<typeof import('../focus-guest')>()),
  bounds: (_: unknown, rect: unknown) => rect,
  isolatedSession: () => ({}),
  shortsEnabled: () => setting.shorts
}))
vi.mock('../focus-ads', () => ({ adFilter: () => () => false }))
vi.mock('node:timers/promises', () => ({ default: { setTimeout: async () => {} } }))

import start from './focus-browser'
import { gates } from '../lecture-gate'
import { shortsTurnedOff } from '../shorts-check'

const api = vi.fn(async () => ({ status: 200, body: true }) as never)
let window: BrowserWindow
let call: (verb: string, ...args: unknown[]) => unknown
const send = vi.fn()
const check = (): Promise<string> => gates.get(window)!.check(api)
const open = (url: string): unknown => call('open', url, { x: 0, y: 0, width: 10, height: 10 })

beforeEach(() => {
  // A new folder has no break used, so it can be granted. The last test's database stays open,
  // and Windows does not let an open file be deleted.
  folder = mkdtempSync(join(tmpdir(), 'jarvis-focus-browser-'))
  pages.length = 0
  about.value = lecture
  setting.shorts = false
  api.mockClear()
  send.mockClear()
  window = Object.assign(new EventEmitter(), {
    webContents: new EventEmitter(),
    isDestroyed: () => false,
    contentView: { addChildView: vi.fn(), removeChildView: vi.fn() }
  }) as unknown as BrowserWindow
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  void start({
    handle: (name: string, run: never) => handlers.set(name, run),
    send
  } as never)
  call = (verb, ...args) => handlers.get(verb)!(window, ...args)
})

it('approves a lecture of normal length opened by its watch address', async () => {
  await open(chosen)
  expect(await check()).toBe('Approved')
  expect(pages[0].loads).toEqual([chosen])
})

it.each([
  ['a Short', short],
  ['a video of unknown length', null],
  ['a live page', { seconds: 0, text: 'Live' }]
])('keeps %s opened as /watch locked, and asks no AI about it', async (_name, page) => {
  about.value = page
  await open(chosen)
  expect(await check()).toMatch(/may be a Short/)
  expect(gates.get(window)?.locked).toBe(true)
  expect(api).not.toHaveBeenCalled()
})

it('loads the page once more when it still describes the video before', async () => {
  await open(chosen)
  pages[0].move('https://www.youtube.com/watch?v=12345678901&list=PLpolity&pp=x')
  expect(await check()).toBe('Approved')
  expect(pages[0].loads).toEqual([
    chosen,
    'https://www.youtube.com/watch?v=12345678901&list=PLpolity'
  ])
  about.value = short
  pages[0].move('https://www.youtube.com/watch?v=shorts00001')
  expect(await check()).toMatch(/may be a Short/)
})

it('approves a Short while the owner setting is on', async () => {
  about.value = short
  setting.shorts = true
  await open(chosen)
  expect(await check()).toBe('Approved')
})

it('leaves the free break alone', async () => {
  about.value = short
  await call('break-time', 'start')
  await open(chosen)
  expect(await check()).toBe('Approved')
  await call('break-time', 'end')
  expect(pages[0].closed).toBe(true)
})

const turnOff = async (): Promise<void> => {
  setting.shorts = false
  await shortsTurnedOff()
}

it('closes an approved Short when Shorts are turned off', async () => {
  about.value = short
  setting.shorts = true
  await open(chosen)
  expect(await check()).toBe('Approved')
  await turnOff()
  expect(pages[0].closed).toBe(true)
  expect(send).toHaveBeenCalledWith(window, 'shorts')
})

it('closes a page on a Shorts address when Shorts are turned off', async () => {
  setting.shorts = true
  await open('https://www.youtube.com/shorts/' + ID)
  await turnOff()
  expect(pages[0].closed).toBe(true)
})

it('lets an approved long lecture go on when Shorts are turned off', async () => {
  setting.shorts = true
  await open(chosen)
  expect(await check()).toBe('Approved')
  await turnOff()
  expect(pages[0].closed).toBe(false)
  expect(gates.get(window)?.locked).toBe(false)
})

it('keeps the free break when Shorts are turned off', async () => {
  about.value = short
  setting.shorts = true
  expect(await call('break-time', 'start')).toMatchObject({ remaining: expect.any(Number) })
  await open(chosen)
  expect(await check()).toBe('Approved')
  await turnOff()
  expect(pages[0].closed).toBe(false)
  await call('break-time', 'end')
})
