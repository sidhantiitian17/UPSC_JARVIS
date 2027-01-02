import {
  allowed,
  bounds,
  focusCSS,
  isolatedSession,
  onFocusKeys,
  shorts,
  shortsEnabled,
  youtube
} from '../focus-guest'
import {
  DownloadStore,
  isPdfName,
  isPdfUrl,
  sanitizeDownloadName,
  uniqueDownloadPath
} from '../focus-downloads'
import { existsSync, mkdirSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { app, shell, WebContentsView, type BrowserWindow, type Rectangle } from 'electron'
import {
  browserPreferences,
  type FocusDownload,
  type FocusTab,
  type FocusTabsState
} from '@jarvis/shared'
import { LectureGate, gates } from '../lecture-gate'
import { onShortsOff } from '../shorts-check'
import type { MainExtension } from '../extensions'

type Tab = {
  id: string
  kind: 'web' | 'pdf'
  url: string
  title: string
  loading: boolean
  pauseAds: boolean
  /** Downloaded file behind a PDF tab. */
  filePath?: string
  view?: WebContentsView
  gate?: LectureGate
}
type WindowState = { tabs: Tab[]; activeId: string | null; rect?: Rectangle }

const start: MainExtension = ({ handle, send }) => {
  const paused = new Set<number>()
  let partition: Electron.Session | undefined
  const windows = new WeakMap<BrowserWindow, WindowState>()
  const known = new Set<BrowserWindow>()
  let tabSeq = 0
  let downloadSeq = 0
  let downloads: DownloadStore | undefined
  /** Blank tab a PDF download was started from, closed once the viewer opens. */
  const pdfSourceTab = new Map<string, string>()

  function store(): DownloadStore {
    downloads ??= new DownloadStore(
      join(app.getPath('userData'), 'focus-downloads'),
      join(app.getPath('userData'), 'focus-downloads.json')
    )
    return downloads
  }
  function stateOf(window: BrowserWindow): WindowState {
    let state = windows.get(window)
    if (!state) {
      state = { tabs: [], activeId: null }
      windows.set(window, state)
    }
    return state
  }
  function snapshot(window: BrowserWindow): FocusTabsState {
    const state = stateOf(window)
    return {
      tabs: state.tabs.map((tab): FocusTab => ({
        id: tab.id,
        title: tab.title,
        url: tab.url,
        kind: tab.kind,
        loading: tab.loading
      })),
      activeId: state.activeId
    }
  }
  function tell(window: BrowserWindow, verb: string, payload?: unknown): void {
    try {
      if (payload === undefined) send(window, verb)
      else send(window, verb, payload)
    } catch {
      // The window may no longer show the app page; the state still stands.
    }
  }
  const tellTabs = (window: BrowserWindow): void => tell(window, 'tabs', snapshot(window))
  const tellDownloads = (window: BrowserWindow): void => tell(window, 'downloads', store().list())
  const activeTab = (window: BrowserWindow): Tab | undefined => {
    const state = stateOf(window)
    return state.tabs.find((tab) => tab.id === state.activeId)
  }

  /** Show only the active tab's page; the lecture gate follows it. */
  function attach(window: BrowserWindow): void {
    const state = stateOf(window)
    const active = activeTab(window)
    for (const tab of state.tabs) {
      if (!tab.view || tab === active) continue
      if (!window.isDestroyed()) window.contentView.removeChildView(tab.view)
      tab.view.webContents.setAudioMuted(true)
      tab.gate?.sync(false)
    }
    if (active?.gate) gates.set(window, active.gate)
    else gates.delete(window)
    if (!active?.view || window.isDestroyed()) return
    window.contentView.addChildView(active.view)
    if (state.rect) active.view.setBounds(state.rect)
    if (!active.gate) active.view.webContents.setAudioMuted(false)
    active.gate?.sync(true)
  }
  function destroyTab(window: BrowserWindow, tab: Tab): void {
    if (!tab.view) return
    const page = tab.view.webContents
    paused.delete(page.id)
    if (!window.isDestroyed()) window.contentView.removeChildView(tab.view)
    if (!page.isDestroyed()) page.close()
    tab.view = undefined
    tab.gate = undefined
  }
  function closeTab(window: BrowserWindow, id: string): void {
    const state = stateOf(window)
    const index = state.tabs.findIndex((tab) => tab.id === id)
    if (index < 0) return
    const [tab] = state.tabs.splice(index, 1)
    destroyTab(window, tab)
    if (state.activeId === id)
      state.activeId = state.tabs[Math.min(index, state.tabs.length - 1)]?.id ?? null
    attach(window)
    tellTabs(window)
  }
  function closeAll(window: BrowserWindow): void {
    const state = stateOf(window)
    for (const tab of state.tabs) destroyTab(window, tab)
    state.tabs = []
    state.activeId = null
    gates.delete(window)
    tellTabs(window)
  }

  let owner: BrowserWindow | undefined
  let deadline = 0
  const cooldown = 25 * 60_000
  let breakDb: DatabaseSync | undefined
  function breakStore(): DatabaseSync {
    if (!breakDb) {
      const db = new DatabaseSync(join(app.getPath('userData'), 'focus-break.sqlite'))
      try {
        db.exec(
          'CREATE TABLE IF NOT EXISTS cooldown (id INTEGER PRIMARY KEY, until_ms INTEGER NOT NULL)'
        )
        db.exec('INSERT OR IGNORE INTO cooldown VALUES (1, 0)')
        breakDb = db
      } catch (error) {
        db.close()
        throw error
      }
    }
    return breakDb
  }
  let timer: ReturnType<typeof setInterval> | undefined
  function finish(): void {
    if (!owner) return
    clearInterval(timer)
    const window = owner
    closeAll(window)
    owner = undefined
    // Tell the renderer at once: polling for remaining to reach zero would
    // also reset a page the user reopened just after the break ended.
    tell(window, 'break-ended')
    if (Date.now() < deadline) {
      // Early return shortens the reservation. A failed write keeps the full cost.
      try {
        breakStore()
          .prepare('UPDATE cooldown SET until_ms = ? WHERE id = 1 AND until_ms = ?')
          .run(Date.now() + cooldown, deadline + cooldown)
      } catch {
        return
      }
    }
  }
  function expire(): void {
    if (owner && (owner.isDestroyed() || Date.now() >= deadline)) finish()
  }
  function free(id?: number): boolean {
    return (
      !!owner &&
      id !== undefined &&
      Date.now() < deadline &&
      stateOf(owner).tabs.some((tab) => tab.view?.webContents.id === id)
    )
  }
  /** A page let in while Shorts were on closes if it may no longer play. */
  async function shortsOff(window: BrowserWindow): Promise<void> {
    for (const tab of [...stateOf(window).tabs]) {
      if (!tab.view || tab.kind !== 'web' || free(tab.view.webContents.id)) continue
      const url = tab.view.webContents.getURL()
      const stays =
        !(url && shorts(url)) && (await tab.gate?.shortsOff().catch(() => false)) !== false
      if (!stays && stateOf(window).tabs.includes(tab)) {
        const wasActive = stateOf(window).activeId === tab.id
        closeTab(window, tab.id)
        if (wasActive) tell(window, 'shorts')
      }
    }
  }
  onShortsOff(async () => {
    await Promise.all([...known].map(shortsOff))
  })
  handle('break-time', (window, action) => {
    expire()
    const db = breakStore()
    const now = Date.now()
    if (action === 'start' && !owner) {
      // Reserve before granting access so even a crash cannot reset the cost.
      const end = now + 5 * 60_000
      const result = db
        .prepare('UPDATE cooldown SET until_ms = ? WHERE id = 1 AND until_ms <= ?')
        .run(end + cooldown, now)
      if (result.changes) {
        closeAll(window)
        owner = window
        deadline = end
        timer = setInterval(expire, 500)
      }
    } else if (action === 'end' && owner === window) finish()
    const nextBreak = Number(
      db.prepare('SELECT until_ms FROM cooldown WHERE id = 1').get()?.until_ms
    )
    return {
      remaining: owner === window ? Math.max(0, deadline - Date.now()) : 0,
      cooldown: Math.max(0, nextBreak - Date.now())
    }
  })

  const tracked = new WeakSet<BrowserWindow>()
  function track(window: BrowserWindow): void {
    known.add(window)
    if (tracked.has(window)) return
    tracked.add(window)
    window.once('closed', () => {
      known.delete(window)
      closeAll(window)
    })
    window.webContents.on('render-process-gone', () => closeAll(window))
    window.webContents.on('did-start-navigation', (event) => {
      if (event.isMainFrame && !event.isSameDocument) closeAll(window)
    })
  }

  function session(): Electron.Session {
    partition ??= isolatedSession(paused, free, 'focus-browser', {
      onDownload: (event, item, contents) => onDownload(event, item, contents),
      allowFile: (url) => {
        // Chromium's PDF viewer itself, and only our own downloaded PDFs.
        if (url.startsWith('chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/')) return true
        try {
          const path = resolve(fileURLToPath(url))
          return path.startsWith(resolve(store().dir) + sep) && isPdfName(path)
        } catch {
          return false
        }
      }
    })
    return partition
  }

  function createView(window: BrowserWindow, tab: Tab): WebContentsView {
    const view = new WebContentsView({
      webPreferences: {
        ...browserPreferences,
        session: session(),
        disableDialogs: true,
        // Chromium's built-in PDF viewer, only ever pointed at our downloads.
        ...(tab.kind === 'pdf' ? { plugins: true } : {})
      }
    })
    tab.view = view
    const page = view.webContents
    if (tab.kind === 'web') tab.gate = new LectureGate(view, () => free(page.id) || shortsEnabled())
    if (tab.pauseAds) {
      paused.add(page.id)
      page.once('destroyed', () => paused.delete(page.id))
    }
    wirePage(window, tab)
    return view
  }

  function newTab(window: BrowserWindow, patch: Partial<Tab> = {}, activate = true): Tab {
    const state = stateOf(window)
    const tab: Tab = {
      id: `tab-${++tabSeq}`,
      kind: 'web',
      url: '',
      title: 'New tab',
      loading: false,
      pauseAds: false,
      ...patch
    }
    state.tabs.push(tab)
    if (activate || !state.activeId) state.activeId = tab.id
    attach(window)
    tellTabs(window)
    return tab
  }

  async function loadTab(window: BrowserWindow, tab: Tab, url: string): Promise<boolean> {
    tab.url = url
    tab.loading = true
    if (tab.kind === 'web') tab.title = new URL(url).hostname.replace(/^www\./, '')
    const view = tab.view ?? createView(window, tab)
    attach(window)
    tellTabs(window)
    try {
      await view.webContents.loadURL(new URL(url).href)
      return stateOf(window).tabs.includes(tab)
    } catch {
      // Keep the tab: its address stays visible and it can be closed or retried.
      return false
    } finally {
      tab.loading = false
      tellTabs(window)
    }
  }

  /** Open an address in a fresh tab; the page it came from is left alone. */
  async function openInNewTab(
    window: BrowserWindow,
    url: string,
    activate: boolean,
    pauseAds: boolean
  ): Promise<Tab> {
    const tab = newTab(window, { pauseAds }, activate)
    await loadTab(window, tab, url)
    return tab
  }

  function startDownload(window: BrowserWindow, url: string, from?: Tab): void {
    // downloadURL needs a page in the session; a blank tab stands in, and
    // closes again once a PDF from it opens in the viewer.
    let source = from?.view ? from : activeTab(window)
    if (!source?.view) source = newTab(window)
    const view = source.view ?? createView(window, source)
    attach(window)
    if (!source.url) pdfSourceTab.set(url, source.id)
    view.webContents.downloadURL(url)
  }

  function openPdfTab(window: BrowserWindow, record: FocusDownload): Tab {
    const state = stateOf(window)
    const existing = state.tabs.find((tab) => tab.kind === 'pdf' && tab.filePath === record.path)
    if (existing) {
      state.activeId = existing.id
      attach(window)
      tellTabs(window)
      return existing
    }
    const tab = newTab(window, {
      kind: 'pdf',
      url: record.url,
      title: record.name,
      filePath: record.path
    })
    const view = createView(window, tab)
    attach(window)
    void view.webContents.loadURL(pathToFileURL(record.path).href).catch(() => {})
    tellTabs(window)
    return tab
  }

  function onDownload(
    event: Electron.Event,
    item: Electron.DownloadItem,
    contents: Electron.WebContents
  ): void {
    const window = [...known].find((candidate) =>
      stateOf(candidate).tabs.some((tab) => tab.view?.webContents.id === contents.id)
    )
    const url = item.getURL()
    const fromPdfViewer = url.startsWith('file:')
    const fromBlob = url.startsWith('blob:') && allowed(url.slice('blob:'.length))
    if (!window || (!allowed(url) && !fromBlob && !fromPdfViewer)) {
      event.preventDefault()
      return
    }
    const name = sanitizeDownloadName(item.getFilename(), url)
    const dir = store().dir
    mkdirSync(dir, { recursive: true })
    const path = uniqueDownloadPath(dir, name)
    item.setSavePath(path)
    const record: FocusDownload = {
      id: `dl-${++downloadSeq}-${Date.now()}`,
      name: path.slice(dir.length + 1),
      path,
      url,
      state: 'progressing',
      received: 0,
      total: item.getTotalBytes(),
      startedAt: Date.now(),
      isPdf: isPdfName(name)
    }
    store().add(record)
    tellDownloads(window)
    item.on('updated', (_event, state) => {
      store().update(record.id, {
        state: state === 'progressing' ? 'progressing' : 'interrupted',
        received: item.getReceivedBytes(),
        total: item.getTotalBytes()
      })
      tellDownloads(window)
    })
    item.on('done', (_event, state) => {
      const done = store().update(record.id, {
        state,
        received: item.getReceivedBytes(),
        total: item.getTotalBytes()
      })
      tellDownloads(window)
      if (state !== 'completed' || !done?.isPdf || window.isDestroyed()) return
      // A PDF lands in the viewer, in its own tab, not a blank page.
      const sourceId = pdfSourceTab.get(url)
      pdfSourceTab.delete(url)
      openPdfTab(window, done)
      const source = stateOf(window).tabs.find((tab) => tab.id === sourceId)
      if (source && !source.url) closeTab(window, source.id)
    })
  }

  function wirePage(window: BrowserWindow, tab: Tab): void {
    const page = tab.view!.webContents
    const shortsBlocked = (url: string): boolean =>
      !free(page.id) && shorts(url) && !shortsEnabled()
    page.setWindowOpenHandler((details) => {
      // Pop-ups become proper tabs; the current page never gets replaced.
      if (tab.kind === 'pdf' || !allowed(details.url)) {
        if (tab.kind !== 'pdf') tell(window, 'notice', 'blocked')
      } else if (shortsBlocked(details.url)) tell(window, 'notice', 'shorts')
      else if (isPdfUrl(details.url)) startDownload(window, details.url, tab)
      else
        void openInNewTab(
          window,
          details.url,
          details.disposition !== 'background-tab',
          tab.pauseAds
        )
      return { action: 'deny' }
    })
    onFocusKeys(
      page,
      () => {
        if (stateOf(window).activeId === tab.id) tell(window, 'escape')
      },
      () => {
        if (stateOf(window).activeId === tab.id) tell(window, 'fullscreen-toggle')
      }
    )
    page.on('will-navigate', (event) => {
      if (!event.isMainFrame || event.isSameDocument) return
      if (tab.kind === 'pdf') {
        event.preventDefault()
        return
      }
      if (!allowed(event.url)) {
        event.preventDefault()
        tell(window, 'notice', 'blocked')
      } else if (shortsBlocked(event.url)) {
        event.preventDefault()
        tell(window, 'notice', 'shorts')
      } else if (isPdfUrl(event.url)) {
        event.preventDefault()
        startDownload(window, event.url, tab)
      } else if (tab.url && new URL(event.url).origin !== new URL(tab.url).origin) {
        // A link to another site opens beside this page, not instead of it.
        // Same-site links and server redirects keep browsing in this tab.
        event.preventDefault()
        void openInNewTab(window, event.url, true, tab.pauseAds)
      }
    })
    page.on('will-frame-navigate', (event) => {
      if (tab.kind === 'pdf') {
        if (
          !event.url.startsWith('file:') &&
          !event.url.startsWith('chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/')
        )
          event.preventDefault()
        return
      }
      if (!allowed(event.url) || shortsBlocked(event.url)) event.preventDefault()
    })
    page.on('will-redirect', (event) => {
      if (tab.kind === 'pdf') return
      if (!allowed(event.url) || shortsBlocked(event.url)) event.preventDefault()
      else if (event.isMainFrame && isPdfUrl(event.url)) {
        // A redirect that lands on a PDF downloads it into the viewer.
        event.preventDefault()
        startDownload(window, event.url, tab)
      }
    })
    page.on('did-start-loading', () => {
      tab.loading = true
      tellTabs(window)
    })
    page.on('did-stop-loading', () => {
      tab.loading = false
      tellTabs(window)
    })
    page.on('page-title-updated', (_event, title) => {
      if (tab.kind === 'web' && title) tab.title = title.slice(0, 120)
      tellTabs(window)
    })
    page.on('did-navigate', (_event, url) => {
      if (tab.kind === 'web') tab.url = url
      tellTabs(window)
    })
    page.on('dom-ready', () => {
      if (
        tab.kind === 'web' &&
        !free(page.id) &&
        URL.canParse(page.getURL()) &&
        youtube(new URL(page.getURL()))
      )
        void page.insertCSS(focusCSS(), { cssOrigin: 'user' }).catch(() => {})
    })
    // YouTube can switch routes via history without making a navigation request.
    page.on('did-navigate-in-page', (_event, address, main) => {
      if (!main || tab.kind !== 'web') return
      tab.url = address
      tellTabs(window)
      if (shortsBlocked(address) && stateOf(window).tabs.includes(tab)) {
        const wasActive = stateOf(window).activeId === tab.id
        closeTab(window, tab.id)
        if (wasActive) tell(window, 'shorts')
      }
    })
  }

  handle('open', async (window, url, input, pauseAds, options) => {
    const rect = bounds(window, input)
    if (!allowed(url)) return { kind: 'blocked', ...snapshot(window) }
    // A pane the renderer could not place is not a bad address: say the page
    // could not open, never blame a good HTTPS URL for it.
    if (!rect) return { kind: 'unavailable', ...snapshot(window) }
    expire()
    if (owner !== window && shorts(url) && !shortsEnabled())
      return { kind: 'shorts', ...snapshot(window) }
    track(window)
    stateOf(window).rect = rect
    if (isPdfUrl(url)) {
      startDownload(window, url)
      return { kind: 'opened', ...snapshot(window) }
    }
    const wantNewTab =
      (options as { newTab?: unknown } | undefined)?.newTab === true ||
      !activeTab(window) ||
      activeTab(window)?.kind === 'pdf'
    const tab = wantNewTab ? newTab(window, { pauseAds: pauseAds === true }) : activeTab(window)!
    tab.pauseAds = pauseAds === true
    if (tab.view) {
      if (tab.pauseAds) paused.add(tab.view.webContents.id)
      else paused.delete(tab.view.webContents.id)
    }
    const opened = await loadTab(window, tab, url)
    return { kind: opened ? 'opened' : 'unavailable', tabId: tab.id, ...snapshot(window) }
  })
  handle('new-tab', (window, input) => {
    track(window)
    const rect = bounds(window, input)
    if (rect) stateOf(window).rect = rect
    newTab(window)
    return snapshot(window)
  })
  handle('activate-tab', (window, id, input) => {
    const rect = bounds(window, input)
    if (rect) stateOf(window).rect = rect
    const state = stateOf(window)
    if (typeof id === 'string' && state.tabs.some((tab) => tab.id === id)) {
      state.activeId = id
      attach(window)
      tellTabs(window)
    }
    return snapshot(window)
  })
  handle('close-tab', (window, id, input) => {
    const rect = bounds(window, input)
    if (rect) stateOf(window).rect = rect
    if (typeof id === 'string') closeTab(window, id)
    return snapshot(window)
  })
  handle('downloads', () => store().list())
  handle('open-download', async (window, id, input) => {
    track(window)
    const rect = bounds(window, input)
    if (rect) stateOf(window).rect = rect
    const record = typeof id === 'string' ? store().get(id) : undefined
    if (!record || !existsSync(record.path)) return { kind: 'unavailable', ...snapshot(window) }
    if (record.isPdf) {
      openPdfTab(window, record)
      return { kind: 'opened', ...snapshot(window) }
    }
    const failure = await shell.openPath(record.path).catch(() => 'failed')
    return { kind: failure ? 'unavailable' : 'opened', ...snapshot(window) }
  })
  handle('reveal-download', (_window, id) => {
    const record = typeof id === 'string' ? store().get(id) : undefined
    if (!record || !existsSync(record.path)) return false
    shell.showItemInFolder(record.path)
    return true
  })
  handle('clear-downloads', () => store().clearFinished())
  handle('resize', (window, input) => {
    const rect = bounds(window, input)
    const tab = activeTab(window)
    if (!rect) {
      tab?.gate?.sync(false)
      return
    }
    stateOf(window).rect = rect
    if (tab?.view) tab.view.setBounds(rect)
    tab?.gate?.sync(true)
  })
  handle('close', closeAll)
}
export default start
