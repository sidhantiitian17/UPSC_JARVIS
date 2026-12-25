import { adFilter } from '../focus-ads'
import { isIP } from 'node:net'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { app, session, WebContentsView, type BrowserWindow, type Rectangle } from 'electron'
import { browserPreferences } from '@jarvis/shared'
import { LectureGate, gates } from '../lecture-gate'
import type { MainExtension } from '../extensions'

function allowed(value: unknown): value is string {
  if (typeof value !== 'string' || !URL.canParse(value)) return false
  const url = new URL(value)
  const host = url.hostname.replace(/\.$/, '')
  return (
    url.protocol === 'https:' &&
    !url.username &&
    !url.password &&
    !url.port &&
    host.includes('.') &&
    !isIP(host) &&
    !host.startsWith('[') &&
    !/\.(localhost|local|internal|lan)$/.test(host)
  )
}

function bounds(window: BrowserWindow, input: unknown): Rectangle | null {
  if (!input || typeof input !== 'object') return null
  const { x, y, width, height } = input as Rectangle
  const [w, h] = window.getContentSize()
  if (
    ![x, y, width, height].every(Number.isSafeInteger) ||
    x < 0 ||
    y < 0 ||
    width <= 0 ||
    height <= 0 ||
    x + width > w ||
    y + height > h
  )
    return null
  return { x, y, width, height }
}

function youtube(url: URL): boolean {
  return /(^|\.)youtube(?:-nocookie)?\.com\.?$/.test(url.hostname)
}

function shorts(value: string): boolean {
  const url = new URL(value)
  if (!youtube(url)) return false
  try {
    return /^\/+shorts(?:\/|$)/i.test(decodeURIComponent(url.pathname))
  } catch {
    return true
  }
}

const focusCSS = `
  a[href^="/shorts/"], a[href="/shorts"], a[href*="youtube.com/shorts/"],
  ytd-reel-shelf-renderer, ytd-rich-shelf-renderer[is-shorts], ytd-shorts,
  ytm-reel-shelf-renderer, ytm-shorts-lockup-view-model, yt-shorts-lockup-view-model,
  ytd-browse[page-subtype="home"], ytm-browse[tab-identifier="FEwhat_to_watch"],
  #related, ytd-watch-next-secondary-results-renderer, ytm-watch-next-secondary-results-renderer,
  .ytp-endscreen-content, .ytp-ce-element { display: none !important; }
`

function isolatedSession(paused: Set<number>, free: (id?: number) => boolean): Electron.Session {
  const guest = session.fromPartition('focus-browser')
  guest.setPermissionCheckHandler(() => false)
  guest.setPermissionRequestHandler((_contents, _permission, reply) => reply(false))
  guest.setDevicePermissionHandler(() => false)
  guest.setDisplayMediaRequestHandler((_request, reply) => reply(null), { useSystemPicker: false })
  guest.on('will-download', (event) => event.preventDefault())
  const isAd = adFilter()
  guest.webRequest.onBeforeRequest((request, reply) =>
    reply({
      cancel:
        !allowed(request.url) ||
        (!free(request.webContentsId) && shorts(request.url)) ||
        (!paused.has(request.webContentsId ?? -1) && isAd(request))
    })
  )
  return guest
}

const start: MainExtension = ({ handle, send }) => {
  const paused = new Set<number>()
  let partition: Electron.Session | undefined
  const views = new WeakMap<BrowserWindow, WebContentsView>()
  function close(window: BrowserWindow): void {
    const view = views.get(window)
    if (!view) return
    views.delete(window)
    gates.delete(window)
    if (!window.isDestroyed()) window.contentView.removeChildView(view)
    if (!view.webContents.isDestroyed()) view.webContents.close()
  }

  let owner: BrowserWindow | undefined
  let deadline = 0
  const cooldown = 25 * 60_000
  let store: DatabaseSync | undefined
  function breakStore(): DatabaseSync {
    if (!store) {
      const db = new DatabaseSync(join(app.getPath('userData'), 'focus-break.sqlite'))
      try {
        db.exec(
          'CREATE TABLE IF NOT EXISTS cooldown (id INTEGER PRIMARY KEY, until_ms INTEGER NOT NULL)'
        )
        db.exec('INSERT OR IGNORE INTO cooldown VALUES (1, 0)')
        store = db
      } catch (error) {
        db.close()
        throw error
      }
    }
    return store
  }
  let timer: ReturnType<typeof setInterval> | undefined
  function finish(): void {
    if (!owner) return
    clearInterval(timer)
    close(owner)
    owner = undefined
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
      views.get(owner)?.webContents.id === id
    )
  }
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
        close(window)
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
  handle('open', async (window, url, input, pauseAds) => {
    close(window)
    const rect = bounds(window, input)
    if (!rect || !allowed(url)) return { kind: 'blocked' }
    expire()
    if (owner !== window && shorts(url)) return { kind: 'shorts' }
    if (!tracked.has(window)) {
      tracked.add(window)
      window.once('closed', () => close(window))
      window.webContents.on('render-process-gone', () => close(window))
      window.webContents.on('did-start-navigation', (event) => {
        if (event.isMainFrame && !event.isSameDocument) close(window)
      })
    }
    let view: WebContentsView | undefined
    try {
      partition ??= isolatedSession(paused, free)
      view = new WebContentsView({
        webPreferences: { ...browserPreferences, session: partition, disableDialogs: true }
      })
      views.set(window, view)
      gates.set(window, new LectureGate(view))
      const page = view.webContents
      if (pauseAds === true) {
        const id = page.id
        paused.add(id)
        page.once('destroyed', () => paused.delete(id))
      }
      page.setWindowOpenHandler(() => ({ action: 'deny' }))
      page.on('will-frame-navigate', (event) => {
        if (!allowed(event.url) || (!free(page.id) && shorts(event.url))) event.preventDefault()
      })
      page.on('will-redirect', (event) => {
        if (!allowed(event.url) || (!free(page.id) && shorts(event.url))) event.preventDefault()
      })
      page.on('dom-ready', () => {
        if (!free(page.id) && youtube(new URL(page.getURL())))
          void page.insertCSS(focusCSS, { cssOrigin: 'user' }).catch(() => {})
      })
      // YouTube can switch routes via history without making a navigation request.
      page.on('did-navigate-in-page', (_event, address, main) => {
        if (main && !free(page.id) && shorts(address) && views.get(window) === view) {
          close(window)
          send(window, 'shorts')
        }
      })
      view.setBounds(rect)
      window.contentView.addChildView(view)
      await page.loadURL(new URL(url).href)
      return { kind: views.get(window) === view ? 'opened' : 'unavailable' }
    } catch {
      if (views.get(window) === view) close(window)
      return { kind: 'unavailable' }
    }
  })
  handle('resize', (window, input) => {
    const view = views.get(window)
    if (!view) return
    const rect = bounds(window, input)
    gates.get(window)?.sync(!!rect)
    if (rect) view.setBounds(rect)
  })
  handle('close', close)
}
export default start
