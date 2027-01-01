import { adFilter } from './focus-ads'
import { isIP } from 'node:net'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { app, session, type BrowserWindow, type Rectangle } from 'electron'

export function allowed(value: unknown): value is string {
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

export function bounds(window: BrowserWindow, input: unknown): Rectangle | null {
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

export function youtube(url: URL): boolean {
  return /(^|\.)youtube(?:-nocookie)?\.com\.?$/.test(url.hostname)
}

export function shorts(value: string): boolean {
  const url = new URL(value)
  if (!youtube(url)) return false
  try {
    return /^\/+shorts(?:\/|$)/i.test(decodeURIComponent(url.pathname))
  } catch {
    return true
  }
}

/** Guest keyboard controls. Escape still reaches the page; F11 is exclusively the app's pane toggle. */
export function onFocusKeys(
  page: Electron.WebContents,
  escape: () => void,
  toggle: () => void
): void {
  page.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    if (input.key === 'Escape') escape()
    if (input.key !== 'F11') return
    event.preventDefault()
    if (!input.isAutoRepeat) toggle()
  })
}

let enabled: boolean | undefined
export function shortsEnabled(value?: boolean): boolean {
  if (enabled !== undefined && value === undefined) return enabled
  let db: DatabaseSync | undefined
  try {
    db = new DatabaseSync(join(app.getPath('userData'), 'focus-break.sqlite'))
    db.exec(
      'CREATE TABLE IF NOT EXISTS player_settings(id INTEGER PRIMARY KEY, shorts INTEGER NOT NULL)'
    )
    if (typeof value === 'boolean')
      db.prepare('INSERT OR REPLACE INTO player_settings VALUES(1,?)').run(Number(value))
    enabled = db.prepare('SELECT shorts FROM player_settings WHERE id=1').get()?.shorts === 1
    return enabled
  } catch (error) {
    // Reads run inside request and CSS handlers, where throwing would hang the
    // request or crash the handler. Keep Shorts off; writes still report.
    if (value !== undefined) throw error
    return enabled ?? false
  } finally {
    db?.close()
  }
}

const shortsCSS = `
  a[href^="/shorts/"], a[href="/shorts"], a[href*="youtube.com/shorts/"],
  ytd-reel-shelf-renderer, ytd-rich-shelf-renderer[is-shorts], ytd-shorts,
  ytm-reel-shelf-renderer, ytm-shorts-lockup-view-model, yt-shorts-lockup-view-model {display:none!important}
`
export function focusCSS(): string {
  return (
    (shortsEnabled() ? '' : shortsCSS) +
    `
  #secondary, ytd-mini-guide-renderer, ytd-guide-renderer, #guide,
  .ytp-autonav-toggle-button-container, .ytp-autonav-endscreen-upnext-container,
  .ytp-upnext, .ytp-pause-overlay, .ytp-suggestion-set, .ytp-endscreen-previous, .ytp-endscreen-next,
  ytd-browse[page-subtype="home"], ytm-browse[tab-identifier="FEwhat_to_watch"],
  #related, ytd-watch-next-secondary-results-renderer, ytm-watch-next-secondary-results-renderer,
  .ytp-endscreen-content, .ytp-ce-element { display: none !important; }
`
  )
}

export type GuestSessionOptions = {
  /** Handle a download instead of refusing it. Only the Focus Browser passes this. */
  onDownload?: (
    event: Electron.Event,
    item: Electron.DownloadItem,
    contents: Electron.WebContents
  ) => void
  /** Let the in-app PDF viewer read a downloaded file, and nothing else local. */
  allowFile?: (url: string) => boolean
}

export function isolatedSession(
  paused: Set<number>,
  free: (id?: number) => boolean,
  partition = 'focus-browser',
  options: GuestSessionOptions = {}
): Electron.Session {
  const guest = session.fromPartition(partition)
  guest.setPermissionCheckHandler(() => false)
  guest.setPermissionRequestHandler((_contents, _permission, reply) => reply(false))
  guest.setDevicePermissionHandler(() => false)
  guest.setDisplayMediaRequestHandler((_request, reply) => reply(null), { useSystemPicker: false })
  guest.on('will-download', (event, item, contents) => {
    if (options.onDownload) options.onDownload(event, item, contents)
    else event.preventDefault()
  })
  const isAd = adFilter()
  const reachable = (url: string): boolean =>
    url.startsWith('blob:')
      ? allowed(url.slice('blob:'.length))
      : allowed(url) || (options.allowFile?.(url) ?? false)
  guest.webRequest.onBeforeRequest((request, reply) =>
    reply({
      cancel:
        !reachable(request.url) ||
        (!free(request.webContentsId) && shorts(request.url) && !shortsEnabled()) ||
        (!paused.has(request.webContentsId ?? -1) && isAd(request))
    })
  )
  return guest
}
