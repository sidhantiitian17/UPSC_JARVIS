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
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { app, WebContentsView, type BrowserWindow } from 'electron'
import { browserPreferences } from '@jarvis/shared'
import { LectureGate, gates } from '../lecture-gate'
import { onShortsOff } from '../shorts-check'
import type { MainExtension } from '../extensions'

const start: MainExtension = ({ handle, send }) => {
  const paused = new Set<number>()
  let partition: Electron.Session | undefined
  const views = new WeakMap<BrowserWindow, WebContentsView>()
  const showing = new Set<BrowserWindow>()
  function close(window: BrowserWindow): void {
    const view = views.get(window)
    if (!view) return
    views.delete(window)
    showing.delete(window)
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
    const window = owner
    close(window)
    owner = undefined
    // Tell the renderer at once: polling for remaining to reach zero would
    // also reset a page the user reopened just after the break ended.
    try {
      send(window, 'break-ended')
    } catch {
      // The window may no longer show the app page; the break is still over.
    }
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
  /** A page let in while Shorts were on closes if it may no longer play. */
  async function shortsOff(window: BrowserWindow): Promise<void> {
    const view = views.get(window)
    if (!view) return
    const page = view.webContents
    if (free(page.id)) return // the free break is the owner's deliberate exception
    const url = page.getURL()
    const stays =
      !(url && shorts(url)) &&
      (await gates
        .get(window)
        ?.shortsOff()
        .catch(() => false)) !== false
    if (!stays && views.get(window) === view) {
      close(window)
      send(window, 'shorts')
    }
  }
  onShortsOff(async () => {
    await Promise.all([...showing].map(shortsOff))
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
    if (owner !== window && shorts(url) && !shortsEnabled()) return { kind: 'shorts' }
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
      showing.add(window)
      const page = view.webContents
      gates.set(window, new LectureGate(view, () => free(page.id) || shortsEnabled()))
      if (pauseAds === true) {
        const id = page.id
        paused.add(id)
        page.once('destroyed', () => paused.delete(id))
      }
      page.setWindowOpenHandler(() => ({ action: 'deny' }))
      onFocusKeys(
        page,
        () => send(window, 'escape'),
        () => {
          if (views.get(window) === view) send(window, 'fullscreen-toggle')
        }
      )
      page.on('will-frame-navigate', (event) => {
        if (!allowed(event.url) || (!free(page.id) && shorts(event.url) && !shortsEnabled()))
          event.preventDefault()
      })
      page.on('will-redirect', (event) => {
        if (!allowed(event.url) || (!free(page.id) && shorts(event.url) && !shortsEnabled()))
          event.preventDefault()
      })
      page.on('dom-ready', () => {
        if (!free(page.id) && youtube(new URL(page.getURL())))
          void page.insertCSS(focusCSS(), { cssOrigin: 'user' }).catch(() => {})
      })
      // YouTube can switch routes via history without making a navigation request.
      page.on('did-navigate-in-page', (_event, address, main) => {
        if (
          main &&
          !free(page.id) &&
          shorts(address) &&
          !shortsEnabled() &&
          views.get(window) === view
        ) {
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
