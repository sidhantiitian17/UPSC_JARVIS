import { adFilter } from './focus-ads'
import { isIP } from 'node:net'
import { session, type BrowserWindow, type Rectangle } from 'electron'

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

export const focusCSS = `
  a[href^="/shorts/"], a[href="/shorts"], a[href*="youtube.com/shorts/"],
  ytd-reel-shelf-renderer, ytd-rich-shelf-renderer[is-shorts], ytd-shorts,
  ytm-reel-shelf-renderer, ytm-shorts-lockup-view-model, yt-shorts-lockup-view-model,
  ytd-browse[page-subtype="home"], ytm-browse[tab-identifier="FEwhat_to_watch"],
  #related, ytd-watch-next-secondary-results-renderer, ytm-watch-next-secondary-results-renderer,
  .ytp-endscreen-content, .ytp-ce-element { display: none !important; }
`

export function isolatedSession(
  paused: Set<number>,
  free: (id?: number) => boolean,
  partition = 'focus-browser'
): Electron.Session {
  const guest = session.fromPartition(partition)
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
