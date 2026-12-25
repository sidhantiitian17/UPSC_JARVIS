import { EventEmitter } from 'node:events'
import type { BrowserWindow } from 'electron'
import type { PlayerApi, PlayerSource } from '@jarvis/shared'
import { beforeEach, expect, it, vi } from 'vitest'

/** Stands in for the YouTube page: what it holds, and every address it was sent to. */
class Page extends EventEmitter {
  url = ''
  loads: string[] = []
  ran: string[] = []
  closed = false
  muted = false
  setWindowOpenHandler = vi.fn()
  insertCSS = vi.fn(async () => '')
  async loadURL(url: string): Promise<void> {
    this.loads.push(url)
    this.url = url
    this.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url })
  }
  getURL = (): string => this.url
  close = (): void => void (this.closed = true)
  isDestroyed = (): boolean => this.closed
  setAudioMuted = (muted: boolean): void => void (this.muted = muted)
  async executeJavaScriptInIsolatedWorld(
    _: number,
    [{ code }]: { code: string }[]
  ): Promise<unknown> {
    this.ran.push(code)
    if (code.includes('lengthSeconds')) return about.value
    return { playing: false, title: 'A lecture' }
  }
  /** YouTube changes video without a page load. */
  move(url: string): void {
    this.url = url
    this.emit('did-navigate-in-page', {}, url, true)
  }
}
const pages: Page[] = []
const views: { visible: boolean }[] = []
const about = { value: null as unknown }
const setting = { shorts: false }

vi.mock('electron', () => ({
  WebContentsView: class {
    webContents = new Page()
    visible = false
    constructor() {
      pages.push(this.webContents)
      views.push(this)
    }
    setVisible(visible: boolean): void {
      this.visible = visible
    }
    setBounds = vi.fn()
  }
}))
vi.mock('../web-assist', () => ({ captureReply: vi.fn() }))
vi.mock('../focus-guest', () => ({
  bounds: (_: unknown, rect: unknown) => rect,
  focusCSS: () => '',
  isolatedSession: () => ({}),
  shortsEnabled: () => setting.shorts
}))
vi.mock('node:timers/promises', () => ({ default: { setTimeout: async () => {} } }))

import start from './player'
import { gates } from '../lecture-gate'
import { playerFor } from '../player'

const ID = 'abcdefghijk'
const lecture = { seconds: 2400, text: 'Fundamental Rights explained' }
let window: BrowserWindow
let player: PlayerApi
let display: (source: PlayerSource, rect: unknown) => Promise<void>

beforeEach(() => {
  pages.length = views.length = 0
  about.value = lecture
  setting.shorts = false
  window = Object.assign(new EventEmitter(), {
    webContents: new EventEmitter(),
    isDestroyed: () => false,
    contentView: { addChildView: vi.fn(), removeChildView: vi.fn() }
  }) as unknown as BrowserWindow
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  void start({ handle: (name: string, run: never) => handlers.set(name, run) } as never)
  display = async (source, rect) => void (await handlers.get('display')!(window, source, rect))
  player = playerFor(window)
})

it('opens a lecture of normal length, still locked', async () => {
  expect(await player.open('youtube', ID)).toMatchObject({ videoId: ID, locked: true })
  expect(pages[0].closed).toBe(false)
})

it.each([
  ['three minutes or less', { seconds: 180, text: 'Fundamental Rights' }],
  ['marked as a Short', { seconds: 600, text: 'Fundamental Rights #Shorts' }],
  ['of unknown length', null],
  ['a live page without a length', { seconds: 0, text: 'Live' }],
  ['an odd answer', { seconds: '2400', text: 'x' }]
])('does not open a video that is %s while Shorts are off', async (_name, page) => {
  about.value = page
  expect(await player.open('youtube', ID)).toBeNull()
  expect(pages[0].closed).toBe(true)
  expect(await player.nowPlaying()).toBeNull()
  expect(await player.play()).toBeNull()
})

it('opens a Short only while the owner setting is on', async () => {
  about.value = { seconds: 40, text: 'Practice #shorts' }
  setting.shorts = true
  expect(await player.open('youtube', ID)).toMatchObject({ videoId: ID, locked: true })
})

it('cannot be shown, approved or played before the check is over', async () => {
  let finish: (page: unknown) => void = vi.fn()
  about.value = new Promise((resolve) => (finish = resolve))
  await display('youtube', { x: 0, y: 0, width: 10, height: 10 })
  const opening = player.open('youtube', ID)
  await vi.waitFor(() => expect(pages[0].ran.join()).toContain('lengthSeconds'))
  expect(gates.get(window)).toBeUndefined()
  expect(await player.play()).toBeNull()
  finish(lecture)
  expect(await opening).toMatchObject({ videoId: ID })
  expect(gates.get(window)).toBeDefined()
})

it('does not judge songs by their length', async () => {
  about.value = null
  expect(await player.open('music', ID)).toMatchObject({ videoId: ID, locked: false })
})

it('stays on the chosen lecture when YouTube moves on by itself', async () => {
  await player.open('youtube', ID)
  const [page] = pages
  const chosen = 'https://www.youtube.com/watch?v=' + ID
  page.move(chosen + '&t=20')
  expect(page.loads).toEqual([chosen])
  page.move('https://www.youtube.com/watch?v=12345678901')
  expect(page.loads).toEqual([chosen, chosen])
  expect(await player.nowPlaying()).toMatchObject({ videoId: ID, locked: true })
  const event = { url: 'https://www.youtube.com/watch?v=12345678901', preventDefault: vi.fn() }
  page.emit('will-navigate', event)
  expect(event.preventDefault).toHaveBeenCalled()
  for (let n = 0; n < 5; n++) page.move('https://www.youtube.com/')
  expect(page.loads.length).toBeLessThan(6) // a page that insists is closed
  expect(await player.nowPlaying()).toBeNull()
})

it('has no next video for a lecture, and lets music go on', async () => {
  await player.open('youtube', ID)
  await expect(player.next()).rejects.toThrow('lecture')
  expect(pages[0].ran.join()).not.toContain('.click()')
  await player.open('music', ID)
  await player.next()
  expect(pages[1].ran.join()).toContain('.click()')
  pages[1].move('https://music.youtube.com/watch?v=12345678901')
  expect(await player.nowPlaying()).toMatchObject({ source: 'music', videoId: '12345678901' })
})
