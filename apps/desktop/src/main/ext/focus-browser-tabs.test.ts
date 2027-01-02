// @vitest-environment node
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserWindow } from 'electron'
import { beforeEach, expect, it, vi } from 'vitest'
import type { FocusDownload, FocusTabsState } from '@jarvis/shared'

const folder = mkdtempSync(join(tmpdir(), 'jarvis-focus-tabs-'))

class FakeItem extends EventEmitter {
  savePath = ''
  received = 0
  constructor(
    private url: string,
    private filename: string,
    private total = 100
  ) {
    super()
  }
  getURL = (): string => this.url
  getFilename = (): string => this.filename
  getReceivedBytes = (): number => this.received
  getTotalBytes = (): number => this.total
  setSavePath = (path: string): void => void (this.savePath = path)
  finish(state: 'completed' | 'cancelled' | 'interrupted' = 'completed'): void {
    this.received = this.total
    if (state === 'completed') writeFileSync(this.savePath, 'fake file')
    this.emit('done', {}, state)
  }
}

class Page extends EventEmitter {
  static seq = 0
  id = ++Page.seq
  url = ''
  title = ''
  loads: string[] = []
  closed = false
  windowOpen: ((details: { url: string; disposition: string }) => { action: string }) | undefined
  setWindowOpenHandler = (handler: Page['windowOpen']): void => void (this.windowOpen = handler)
  setAudioMuted = vi.fn()
  insertCSS = vi.fn(async () => 'key')
  getURL = (): string => this.url
  getTitle = (): string => this.title
  isDestroyed = (): boolean => this.closed
  close = (): void => void (this.closed = true)
  async loadURL(url: string): Promise<void> {
    this.loads.push(url)
    this.url = url
    this.title = new URL(url).hostname || url
    this.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url })
    this.emit('did-navigate', {}, url)
  }
  downloadURL = (url: string): void => {
    const item = new FakeItem(url, decodeURIComponent(new URL(url).pathname.split('/').pop() ?? ''))
    items.push(item)
    willDownload?.({ preventDefault: vi.fn() }, item, this)
  }
  navigate(url: string): { prevented: boolean } {
    const event = {
      url,
      isMainFrame: true,
      isSameDocument: false,
      prevented: false,
      preventDefault(): void {
        this.prevented = true
      }
    }
    this.emit('will-navigate', event)
    return event
  }
}

type View = { webContents: Page; options: { webPreferences: Record<string, unknown> } }
const views: View[] = []
const items: FakeItem[] = []
let willDownload: ((event: unknown, item: FakeItem, contents: Page) => void) | undefined
const shell = vi.hoisted(() => ({ openPath: vi.fn(async () => ''), showItemInFolder: vi.fn() }))

vi.mock('electron', () => ({
  app: { getPath: () => folder },
  shell,
  WebContentsView: class {
    webContents = new Page()
    setVisible = vi.fn()
    setBounds = vi.fn()
    constructor(options: View['options']) {
      views.push({ webContents: this.webContents, options })
    }
  },
  session: {
    fromPartition: () => ({
      setPermissionCheckHandler: vi.fn(),
      setPermissionRequestHandler: vi.fn(),
      setDevicePermissionHandler: vi.fn(),
      setDisplayMediaRequestHandler: vi.fn(),
      on: (verb: string, handler: typeof willDownload) => {
        if (verb === 'will-download') willDownload = handler
      },
      webRequest: { onBeforeRequest: vi.fn() }
    })
  }
}))
vi.mock('../focus-ads', () => ({ adFilter: () => () => false }))

import start from './focus-browser'

const rect = { x: 0, y: 0, width: 800, height: 500 }
let window: BrowserWindow
let call: (verb: string, ...args: unknown[]) => Promise<never>
const send = vi.fn()
const tabsOf = (result: unknown): FocusTabsState => result as FocusTabsState
const settle = async (): Promise<void> => {
  await Promise.resolve()
  await Promise.resolve()
}

beforeEach(() => {
  views.length = 0
  items.length = 0
  send.mockClear()
  shell.openPath.mockClear()
  window = Object.assign(new EventEmitter(), {
    webContents: new EventEmitter(),
    isDestroyed: () => false,
    getContentSize: () => [1000, 800],
    contentView: { addChildView: vi.fn(), removeChildView: vi.fn() }
  }) as unknown as BrowserWindow
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  start({
    handle: (name: string, run: never) => handlers.set(name, run),
    send
  } as never)
  call = async (verb, ...args) => handlers.get(verb)!(window, ...args) as never
})

it('opens window.open links in a new tab and switches and closes tabs', async () => {
  const opened = tabsOf(await call('open', 'https://upsc.gov.in', rect))
  expect(opened.tabs).toHaveLength(1)
  const first = views[0].webContents

  const reply = first.windowOpen!({
    url: 'https://pib.gov.in/PressReleasePage.aspx',
    disposition: 'foreground-tab'
  })
  expect(reply).toEqual({ action: 'deny' })
  await settle()
  // The first page was not replaced.
  expect(first.loads).toEqual(['https://upsc.gov.in/'])
  expect(first.closed).toBe(false)
  expect(views).toHaveLength(2)
  expect(views[1].webContents.loads).toEqual(['https://pib.gov.in/PressReleasePage.aspx'])

  const state = tabsOf(await call('activate-tab', opened.tabs[0].id, rect))
  expect(state.activeId).toBe(opened.tabs[0].id)
  expect(state.tabs.map((tab) => tab.url)).toEqual([
    'https://upsc.gov.in/',
    'https://pib.gov.in/PressReleasePage.aspx'
  ])

  const afterClose = tabsOf(await call('close-tab', state.tabs[1].id, rect))
  expect(afterClose.tabs).toHaveLength(1)
  expect(afterClose.activeId).toBe(opened.tabs[0].id)
  expect(views[1].webContents.closed).toBe(true)
})

it('sends cross-site links to a new tab and keeps same-site links in place', async () => {
  await call('open', 'https://upsc.gov.in', rect)
  const page = views[0].webContents
  expect(page.navigate('https://upsc.gov.in/examinations').prevented).toBe(false)
  expect(views).toHaveLength(1)

  expect(page.navigate('https://www.indiacode.nic.in/handle/123').prevented).toBe(true)
  await settle()
  expect(views).toHaveLength(2)
  expect(page.loads).toEqual(['https://upsc.gov.in/'])
  expect(views[1].webContents.loads).toEqual(['https://www.indiacode.nic.in/handle/123'])
})

it('makes a blank tab that the next address fills, without a spare page', async () => {
  await call('open', 'https://upsc.gov.in', rect)
  const withBlank = tabsOf(await call('new-tab', rect))
  expect(withBlank.tabs).toHaveLength(2)
  expect(withBlank.tabs[1]).toMatchObject({ title: 'New tab', url: '' })
  expect(views).toHaveLength(1)

  const filled = tabsOf(await call('open', 'https://ncert.nic.in', rect))
  expect(filled.tabs).toHaveLength(2)
  expect(filled.tabs[1].url).toBe('https://ncert.nic.in/')
  expect(views).toHaveLength(2)
})

it('saves downloads separately, lists them, and opens them from the list', async () => {
  await call('open', 'https://upsc.gov.in', rect)
  views[0].webContents.downloadURL('https://upsc.gov.in/sites/notes%20pack.zip')
  expect(items).toHaveLength(1)
  const item = items[0]
  expect(item.savePath).toBe(join(folder, 'focus-downloads', 'notes pack.zip'))
  item.finish()

  const list = (await call('downloads')) as FocusDownload[]
  const record = list.find((entry) => entry.name === 'notes pack.zip')!
  expect(record).toMatchObject({ state: 'completed', isPdf: false, path: item.savePath })
  expect(existsSync(record.path)).toBe(true)
  expect(send).toHaveBeenCalledWith(window, 'downloads', expect.any(Array))

  await call('open-download', record.id, rect)
  expect(shell.openPath).toHaveBeenCalledWith(record.path)
  expect(await call('reveal-download', record.id)).toBe(true)
  expect(shell.showItemInFolder).toHaveBeenCalledWith(record.path)
})

it('downloads a PDF link and opens it in the in-app viewer tab', async () => {
  await call('open', 'https://upsc.gov.in', rect)
  const page = views[0].webContents
  const event = page.navigate('https://upsc.gov.in/sites/GS-Paper-I.pdf')
  expect(event.prevented).toBe(true)
  expect(items).toHaveLength(1)
  items[0].finish()
  await settle()

  const list = (await call('downloads')) as FocusDownload[]
  const record = list.find((entry) => entry.name === 'GS-Paper-I.pdf')!
  expect(record).toMatchObject({ state: 'completed', isPdf: true })
  expect(existsSync(record.path)).toBe(true)

  // A PDF tab, with the built-in viewer, showing the downloaded file.
  const pdfView = views.at(-1)!
  expect(pdfView.options.webPreferences.plugins).toBe(true)
  expect(pdfView.webContents.loads[0]).toContain('GS-Paper-I.pdf')
  expect(pdfView.webContents.loads[0].startsWith('file:')).toBe(true)
  const state = tabsOf(await call('activate-tab', 'missing', rect))
  expect(state.tabs.at(-1)).toMatchObject({ kind: 'pdf', title: 'GS-Paper-I.pdf' })
  expect(state.activeId).toBe(state.tabs.at(-1)!.id)
  // The page the PDF came from is still there.
  expect(page.closed).toBe(false)
})

it('opens a typed PDF address through downloads into the viewer', async () => {
  const result = tabsOf(await call('open', 'https://ncert.nic.in/textbook/pdf/keps101.pdf', rect))
  expect(items).toHaveLength(1)
  items[0].finish()
  await settle()
  const state = tabsOf(await call('activate-tab', 'missing', rect))
  expect(state.tabs.some((tab) => tab.kind === 'pdf' && tab.title === 'keps101.pdf')).toBe(true)
  // The blank stand-in tab closed behind the viewer.
  expect(state.tabs).toHaveLength(1)
  expect(result.tabs).toHaveLength(1)
})

it('does not blame a good address when the pane cannot be placed', async () => {
  const offPane = { x: 0, y: 700, width: 800, height: 500 }
  expect(await call('open', 'https://upsc.gov.in', offPane)).toMatchObject({
    kind: 'unavailable',
    tabs: []
  })
  expect(await call('open', 'http://upsc.gov.in', rect)).toMatchObject({ kind: 'blocked' })
})
