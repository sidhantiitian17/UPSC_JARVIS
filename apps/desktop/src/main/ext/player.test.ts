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
    if (about.load) return about.load(url, this)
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
    if (code.includes('found.size')) return about.results
    return { playing: false, title: 'A lecture' }
  }
  /** YouTube changes video without a page load. */
  move(url: string): void {
    this.url = url
    this.emit('did-navigate-in-page', {}, url, true)
  }
}
const pages: Page[] = []
const views: { visible: boolean; setBounds: ReturnType<typeof vi.fn> }[] = []
const about = {
  value: null as unknown,
  results: [] as unknown,
  load: null as null | ((url: string, page: Page) => Promise<void>)
}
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
  onFocusKeys: vi.fn(),
  shortsEnabled: (value?: boolean) => (setting.shorts = value ?? setting.shorts)
}))
vi.mock('node:timers/promises', () => ({ default: { setTimeout: async () => {} } }))

import start from './player'
import { onShortsOff } from '../shorts-check'
import { gates } from '../lecture-gate'
import { playerFor } from '../player'

const ID = 'abcdefghijk'
const lecture = { seconds: 2400, text: 'Fundamental Rights explained' }
let window: BrowserWindow
let player: PlayerApi
let display: (source: PlayerSource, rect: unknown) => Promise<void>
let toggle: (on: boolean) => unknown

beforeEach(() => {
  pages.length = views.length = 0
  about.value = lecture
  about.load = null
  about.results = []
  setting.shorts = false
  window = Object.assign(new EventEmitter(), {
    webContents: new EventEmitter(),
    isDestroyed: () => false,
    contentView: { addChildView: vi.fn(), removeChildView: vi.fn() }
  }) as unknown as BrowserWindow
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  void start({ handle: (name: string, run: never) => handlers.set(name, run) } as never)
  display = async (source, rect) => void (await handlers.get('display')!(window, source, rect))
  toggle = (on) => handlers.get('shorts')!(window, on)
  player = playerFor(window)
})

const pane = { x: 0, y: 0, width: 10, height: 10 }
const short = { seconds: 40, text: 'Practice #shorts' }
/** The owner approved the lecture on show, so it may play. */
async function approve(): Promise<void> {
  const reply = await gates.get(window)!.check(async () => ({ status: 200, body: true }) as never)
  expect(reply).toBe('Approved')
}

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

it('tells every other video surface when Shorts are turned off', async () => {
  const heard = vi.fn(async () => {})
  onShortsOff(heard)
  setting.shorts = true
  await toggle(false)
  expect(heard).toHaveBeenCalledTimes(1)
  await toggle(true)
  expect(heard).toHaveBeenCalledTimes(1)
})

it('stops an open Short when Shorts are turned off', async () => {
  setting.shorts = true
  about.value = short
  await display('youtube', pane)
  await player.open('youtube', ID)
  await approve()
  expect(views[0].visible).toBe(true)
  expect(toggle(false)).toBe(false)
  expect(views[0].visible).toBe(false) // at once, before the page has answered
  expect(pages[0].muted).toBe(true)
  await vi.waitFor(() => expect(pages[0].closed).toBe(true))
  expect(await player.nowPlaying()).toBeNull()
  expect(await player.play()).toBeNull()
  expect(gates.get(window)).toBeUndefined()
})

it('stops a video of unknown length when Shorts are turned off', async () => {
  setting.shorts = true
  about.value = null
  await player.open('youtube', ID)
  toggle(false)
  await vi.waitFor(() => expect(pages[0].closed).toBe(true))
})

it('lets an approved long lecture go on when Shorts are turned off', async () => {
  setting.shorts = true
  await display('youtube', pane)
  await player.open('youtube', ID)
  await approve()
  toggle(false)
  await vi.waitFor(() => expect(views[0].visible).toBe(true))
  expect(pages[0]).toMatchObject({ closed: false, muted: false, loads: { length: 1 } })
  expect(await player.play()).toMatchObject({ videoId: ID, locked: false })
})

it('lets songs go on when Shorts are turned off', async () => {
  setting.shorts = true
  await player.open('music', ID)
  toggle(false)
  await Promise.resolve()
  expect(await player.nowPlaying()).toMatchObject({ source: 'music', locked: false })
})

it('goes by the newest setting when the switch is pressed again and again', async () => {
  setting.shorts = true
  about.value = short
  await display('youtube', pane)
  await player.open('youtube', ID)
  await approve()
  let finish: (page: unknown) => void = vi.fn()
  about.value = new Promise((resolve) => (finish = resolve))
  toggle(false)
  toggle(true)
  finish(short)
  await vi.waitFor(() => expect(views[0].visible).toBe(true))
  about.value = new Promise((resolve) => (finish = resolve))
  toggle(false)
  toggle(true)
  toggle(false)
  finish(short)
  await vi.waitFor(() => expect(pages[0].closed).toBe(true))
})

it('does not play a Short that was still opening when Shorts were turned off', async () => {
  setting.shorts = true
  about.value = short
  const opening = player.open('youtube', ID)
  toggle(false)
  expect(await opening).toBeNull()
  expect(pages[0].closed).toBe(true)
})

it('drops search results read before Shorts were turned off', async () => {
  setting.shorts = true
  let finish: (items: unknown) => void = vi.fn()
  about.results = new Promise((resolve) => (finish = resolve))
  const searching = player.search('youtube', 'polity')
  await vi.waitFor(() => expect(pages[0].ran).toHaveLength(1))
  toggle(false)
  about.results = [{ videoId: ID, title: 'A lecture' }]
  finish([{ videoId: '12345678901', title: 'A Short' }])
  expect(await searching).toEqual([{ videoId: ID, title: 'A lecture', source: 'youtube' }])
})

it('plays at once when the owner clicked the video, still holding the Shorts setting', async () => {
  await display('youtube', pane)
  expect(await player.open('youtube', ID, true)).toMatchObject({ videoId: ID, locked: false })
  expect(views[0].visible).toBe(true)
  expect(pages[0].muted).toBe(false)
  expect(pages[0].ran.join()).toContain('v.play()')
  about.value = short
  expect(await player.open('youtube', ID, true)).toBeNull()
})

it('lets YouTube redirect the watch address instead of aborting the load', async () => {
  await player.open('youtube', ID, true)
  const [page] = pages
  for (const url of [
    'https://m.youtube.com/watch?v=' + ID,
    'https://consent.youtube.com/m?continue=' +
      encodeURIComponent('https://www.youtube.com/watch?v=' + ID)
  ]) {
    const event = { url, isMainFrame: true, preventDefault: vi.fn() }
    page.emit('will-redirect', event)
    expect(event.preventDefault).not.toHaveBeenCalled()
  }
  const outside = {
    url: 'https://example.com/watch?v=' + ID,
    isMainFrame: true,
    preventDefault: vi.fn()
  }
  page.emit('will-redirect', outside)
  expect(outside.preventDefault).toHaveBeenCalled()
})

it('retries a load YouTube aborted, and never throws the raw ERR_FAILED', async () => {
  let tries = 0
  about.load = async (url, page) => {
    if (++tries === 1) throw Error("ERR_FAILED (-2) loading '" + url + "'")
    page.url = 'https://m.youtube.com/watch?v=' + ID // redirected host, same video
    page.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: page.url })
  }
  expect(await player.open('youtube', ID, true)).toMatchObject({ videoId: ID, locked: false })
  expect(tries).toBe(2)
})

it('returns a plain null when YouTube will not load the video at all', async () => {
  about.load = async (url) => {
    throw Error("ERR_FAILED (-2) loading '" + url + "'")
  }
  await expect(player.open('youtube', ID, true)).resolves.toBeNull()
  expect(pages[0].closed).toBe(true)
  expect(await player.nowPlaying()).toBeNull()
})

it('returns a plain null when the redirect lands on a different video', async () => {
  about.load = async (_url, page) => {
    page.url = 'https://www.youtube.com/watch?v=12345678901'
  }
  await expect(player.open('youtube', ID, true)).resolves.toBeNull()
  expect(pages[0].closed).toBe(true)
})

it('searches in an attached, sized page so real results lay out', async () => {
  about.results = [{ videoId: ID, title: 'A lecture', channel: 'Study', duration: '42:10' }]
  expect(await player.search('youtube', 'polity')).toEqual([
    { videoId: ID, title: 'A lecture', channel: 'Study', duration: '42:10', source: 'youtube' }
  ])
  expect(views[0].setBounds).toHaveBeenCalledWith({ x: 0, y: 0, width: 1280, height: 800 })
})
