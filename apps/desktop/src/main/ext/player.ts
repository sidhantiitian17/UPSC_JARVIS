import { setTimeout as delay } from 'node:timers/promises'
import { WebContentsView, type BrowserWindow, type Rectangle } from 'electron'
import {
  browserPreferences,
  type DesktopPlayerApi,
  type PlayerSource,
  type PlayerResult,
  type PlayerState
} from '@jarvis/shared'
import type { MainExtension } from '../extensions'
import { bounds, focusCSS, isolatedSession, onFocusKeys, shortsEnabled } from '../focus-guest'
import { gates, LectureGate } from '../lecture-gate'
import { registerPlayer } from '../player'
import {
  commands,
  redirectPage,
  resultScript,
  searchPage,
  searchUrl,
  watchId,
  watchUrl
} from '../media-page'
import { mayPlay, shortsTurnedOff } from '../shorts-check'

type WindowPlayer = Omit<DesktopPlayerApi, 'shorts' | 'onEscape' | 'onFullscreenToggle'> & {
  shortsOff(): Promise<void>
}
type Track = {
  id: string
  view: WebContentsView
  source: PlayerSource
  gate?: LectureGate
  checked: boolean
}
type Pane = { source: PlayerSource; rect: Rectangle }

function read<T>(view: WebContentsView, code: string): Promise<T> {
  return view.webContents.executeJavaScriptInIsolatedWorld(1002, [{ code }])
}

function create(
  window: BrowserWindow,
  session: () => Electron.Session,
  escaped: () => void,
  fullscreenToggle: () => void
): WindowPlayer {
  let current: Track | undefined
  let pane: Pane | undefined
  const searching = new Set<WebContentsView>()

  function destroy(view: WebContentsView): void {
    if (!window.isDestroyed()) window.contentView.removeChildView(view)
    if (!view.webContents.isDestroyed()) view.webContents.close()
  }
  function stop(): void {
    if (!current) return
    const { view, gate } = current
    current = undefined
    if (gate && gates.get(window) === gate) gates.delete(window)
    destroy(view)
  }
  function cleanup(): void {
    stop()
    for (const view of searching) destroy(view)
    searching.clear()
    pane = undefined
  }
  window.once('closed', cleanup)
  window.webContents.on('render-process-gone', cleanup)
  window.webContents.on('did-start-navigation', (event) => {
    if (event.isMainFrame && !event.isSameDocument) cleanup()
  })

  function show(): void {
    if (!current) return
    const { view, gate, source, checked } = current
    const rect = checked && pane?.source === source ? pane.rect : null
    if (rect) view.setBounds(rect)
    if (gate) {
      if (rect) gates.set(window, gate)
      else if (gates.get(window) === gate) gates.delete(window)
      gate.sync(!!rect)
    } else view.setVisible(!!rect)
  }

  /** `home` is where the page goes back to when it moves on by itself; without it the player closes. */
  function guest(
    valid: (url: string) => boolean,
    home?: string,
    redirect: (url: string) => boolean = valid
  ): WebContentsView {
    let returns = 0
    const view = new WebContentsView({
      webPreferences: { ...browserPreferences, session: session(), disableDialogs: true }
    })
    const page = view.webContents
    view.setVisible(false)
    page.setWindowOpenHandler(() => ({ action: 'deny' }))
    page.on('will-navigate', (e) => {
      if (!valid(e.url)) e.preventDefault()
    })
    // A blocked server redirect aborts the whole load (ERR_FAILED), so YouTube's
    // own redirect chain is let through and the page that arrives is judged
    // afterwards. A click inside the page is still held to `valid` above.
    page.on('will-redirect', (e) => {
      if (e.isMainFrame && !redirect(e.url)) e.preventDefault()
    })
    page.on('did-navigate-in-page', (_, url, main) => {
      if (!main || valid(url) || view !== current?.view) return
      if (home && returns++ < 3) void page.loadURL(home).catch(() => {})
      else stop()
    })
    page.on('render-process-gone', () => {
      if (view === current?.view) stop()
    })
    page.on(
      'dom-ready',
      () =>
        void page
          .insertCSS(
            focusCSS() +
              `
      ytmusic-browse-response, ytmusic-carousel-shelf-renderer, ytmusic-guide-renderer,
      ytmusic-player-page #related, ytmusic-immersive-carousel-shelf-renderer { display:none!important }
    `,
            { cssOrigin: 'user' }
          )
          .catch(() => {})
    )
    return view
  }

  async function control(action?: 'play' | 'pause' | 'next'): Promise<PlayerState | null> {
    const track = current
    if (!track?.checked) return null
    const { view, gate, source } = track
    const videoId = watchId(source, view.webContents.getURL())
    if (!videoId) return null
    if (action === 'next' && source === 'youtube') throw Error('A lecture has no next video')
    if (action && (!gate?.locked || action === 'pause')) await read(view, commands[action])
    if (current !== track) return null
    const state = await read<Pick<PlayerState, 'playing' | 'title'>>(view, commands.state)
    if (current !== track) return null
    const id = watchId(source, view.webContents.getURL())
    if (!id) return null
    const locked = gate?.locked ?? false
    return { ...state, playing: !locked && state.playing, locked, videoId: id, source }
  }

  /** The owner's Shorts setting holds for every way a video is opened. Unsure counts as a Short. */
  function shortsAllow({ view, id }: Track): Promise<boolean> {
    // A page that cannot be read counts as unsure, and unsure counts as a Short.
    return mayPlay(view.webContents, id, shortsEnabled, () => current?.view === view).catch(() =>
      shortsEnabled()
    )
  }

  /**
   * Load `url`, judging the page that arrives rather than the load promise.
   * YouTube redirects its watch and search addresses, and Electron rejects
   * the load (ERR_FAILED / ERR_ABORTED) for a redirect it was told to block
   * or one that superseded the first navigation, even when the right page
   * is already there. So: if the arrived page is the wanted one, go on;
   * otherwise try once more, and report failure as a plain false.
   */
  async function load(
    view: WebContentsView,
    url: string,
    wanted: (address: string) => boolean,
    alive: () => boolean
  ): Promise<boolean> {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await view.webContents.loadURL(url)
      } catch {
        // Judged by the arrived page below, never rethrown raw.
      }
      if (!alive()) return false
      if (wanted(view.webContents.getURL())) return true
    }
    return alive() && wanted(view.webContents.getURL())
  }

  return {
    async search(source, query) {
      const url = searchUrl(source, query)
      const wanted = (address: string): boolean => searchPage(source, address, query)
      const view = guest(wanted, undefined, (address) => redirectPage(source, address))
      searching.add(view)
      view.webContents.setAudioMuted(true)
      // Attached and sized, only hidden: a detached 0x0 page never lays out
      // YouTube's results, so the feed read back empty on a real page.
      view.setBounds({ x: 0, y: 0, width: 1280, height: 800 })
      window.contentView.addChildView(view)
      const timeout = setTimeout(() => {
        if (searching.delete(view)) destroy(view)
      }, 20000)
      try {
        if (!(await load(view, url, wanted, () => searching.has(view))))
          throw Error('Search unavailable')
        for (let attempt = 0; attempt < 25; attempt++) {
          if (!searching.has(view) || !wanted(view.webContents.getURL()))
            throw Error('Search unavailable')
          const shorts = source === 'youtube' && shortsEnabled()
          const results = await read<Omit<PlayerResult, 'source'>[]>(view, resultScript(shorts))
          if (shorts && !shortsEnabled()) continue // turned off meanwhile: read them again
          if (results.length) return results.map((item) => ({ ...item, source }))
          await delay(200)
        }
        return []
      } finally {
        clearTimeout(timeout)
        if (searching.delete(view)) destroy(view)
      }
    },
    async open(source, id, ownerClicked) {
      const url = watchUrl(source, id)
      stop()
      // Music may go on to the next song. YouTube stays on the video that was chosen and checked.
      const view =
        source === 'music'
          ? guest(
              (address) => !!watchId(source, address),
              undefined,
              (address) => redirectPage(source, address)
            )
          : guest(
              (address) => watchId(source, address) === id,
              url,
              (address) => redirectPage(source, address)
            )
      const gate = source === 'youtube' ? new LectureGate(view, shortsEnabled) : undefined
      const track: Track = { id, source, view, gate, checked: source === 'music' }
      current = track
      onFocusKeys(view.webContents, escaped, () => {
        if (current?.view === view && pane?.source === source) fullscreenToggle()
      })
      window.contentView.addChildView(view)
      show()
      const arrived = await load(
        view,
        url,
        (address) => watchId(source, address) === id,
        () => current === track
      )
      if (current !== track) return null
      if (!arrived) {
        // YouTube would not load this video (or sent us somewhere else).
        // A plain null, so the page can say so; never a raw ERR_FAILED.
        stop()
        return null
      }
      if (!track.checked && !(await shortsAllow(track))) {
        if (current === track) stop()
        return null
      }
      if (current !== track) return null
      track.checked = true
      // The owner clicked this video in the feed: that click is their
      // approval, so it plays now instead of waiting locked and blank.
      if (ownerClicked) gate?.unlock()
      show()
      // The video is open even if reading its state back stumbles. A click
      // also starts it: the gate may have paused it while it loaded locked.
      return control(ownerClicked && gate ? 'play' : undefined).catch(() => ({
        playing: false,
        title: '',
        locked: gate?.locked ?? false,
        videoId: id,
        source
      }))
    },
    play: () => control('play'),
    pause: () => control('pause'),
    next: () => control('next'),
    nowPlaying: () => control(),
    async display(source, input) {
      const rect = bounds(window, input)
      pane = rect ? { source, rect } : undefined
      show()
    },
    async stop() {
      stop()
    },
    /** What is open was let in under the old setting, so it waits, hidden and silent, for a new check. */
    async shortsOff() {
      const track = current
      if (!track?.gate || !track.checked) return // one that still opens is checked on its way in
      const stays = await track.gate.hold(() => shortsAllow(track)).catch(() => false)
      if (!stays && current === track) stop()
    }
  }
}

const start: MainExtension = ({ handle, send }) => {
  const players = new WeakMap<BrowserWindow, WindowPlayer>()
  let partition: Electron.Session | undefined
  function get(window: BrowserWindow): WindowPlayer {
    let player = players.get(window)
    if (!player) {
      player = create(
        window,
        () => (partition ??= isolatedSession(new Set(), () => false, 'focus-player')),
        () => send(window, 'escape'),
        () => send(window, 'fullscreen-toggle')
      )
      players.set(window, player)
    }
    return player
  }
  registerPlayer(get)
  handle('shorts', (window, value) => {
    const on = shortsEnabled(typeof value === 'boolean' ? value : undefined)
    if (value === false) {
      void get(window).shortsOff()
      void shortsTurnedOff()
    }
    return on
  })
  handle('search', (w, s, q) => get(w).search(s as PlayerSource, q as string))
  handle('open', (w, s, id, clicked) =>
    get(w).open(s as PlayerSource, id as string, clicked === true)
  )
  handle('display', (w, s, r) => get(w).display(s as PlayerSource, r as Rectangle | null))
  handle('now-playing', (w) => get(w).nowPlaying())
  for (const verb of ['play', 'pause', 'next', 'stop'] as const) handle(verb, (w) => get(w)[verb]())
}
export default start
