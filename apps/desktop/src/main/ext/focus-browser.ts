import { isIP } from 'node:net'
import { session, WebContentsView, type BrowserWindow, type Rectangle } from 'electron'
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

function isolatedSession(): Electron.Session {
  const guest = session.fromPartition('focus-browser')
  guest.setPermissionCheckHandler(() => false)
  guest.setPermissionRequestHandler((_contents, _permission, reply) => reply(false))
  guest.setDevicePermissionHandler(() => false)
  guest.setDisplayMediaRequestHandler((_request, reply) => reply(null), { useSystemPicker: false })
  guest.on('will-download', (event) => event.preventDefault())
  guest.webRequest.onBeforeRequest((request, reply) => reply({ cancel: !allowed(request.url) }))
  return guest
}

const start: MainExtension = ({ handle }) => {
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

  const tracked = new WeakSet<BrowserWindow>()
  handle('open', async (window, url, input) => {
    close(window)
    const rect = bounds(window, input)
    if (!rect || !allowed(url)) return { kind: 'blocked' }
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
      partition ??= isolatedSession()
      view = new WebContentsView({
        webPreferences: { ...browserPreferences, session: partition, disableDialogs: true }
      })
      views.set(window, view)
      gates.set(window, new LectureGate(view))
      const page = view.webContents
      page.setWindowOpenHandler(() => ({ action: 'deny' }))
      page.on('will-frame-navigate', (event) => {
        if (!allowed(event.url)) event.preventDefault()
      })
      page.on('will-redirect', (event) => {
        if (!allowed(event.url)) event.preventDefault()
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
