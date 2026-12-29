import { app, dialog, type BrowserWindow, type WebFrameMain } from 'electron'
import { createUpdateFlow, lookupStableRelease, verifyInstaller } from '../app-update'
import type { MainExtension } from '../extensions'
import { studySwitch } from '../study-switch'
import { publisherTrustConfigured } from '../signed-update-manifest'

type Owner = { window: BrowserWindow; frame: WebFrameMain; url: string }

function active({ window, frame, url }: Owner): boolean {
  try {
    return (
      app.isPackaged &&
      process.platform === 'win32' &&
      !window.isDestroyed() &&
      window.isFocused() &&
      window.isVisible() &&
      window.webContents.mainFrame === frame &&
      window.webContents.getURL() === url
    )
  } catch {
    // The window may close or the frame may change during the native file dialog.
    return false
  }
}

const start: MainExtension = ({ handle }) => {
  const owners = new WeakMap<BrowserWindow, Owner>()
  const ownerFor = (window: BrowserWindow): Owner => {
    const frame = window.webContents.mainFrame
    const url = window.webContents.getURL()
    const previous = owners.get(window)
    if (previous?.frame === frame && previous.url === url) return previous
    const owner = { window, frame, url }
    owners.set(window, owner)
    return owner
  }
  const update = createUpdateFlow<Owner>({
    now: () => performance.now(),
    canUse: active,
    profileIdentity: () =>
      studySwitch()
        .status()
        .databases.find((database) => database.inUse)?.id ?? null,
    lookup: () => lookupStableRelease(app.getVersion()),
    pick: async ({ window }) => {
      const selected = await dialog.showOpenDialog(window, {
        title: 'Choose the JARVIS installer you already downloaded',
        filters: [{ name: 'Windows installer', extensions: ['exe'] }],
        properties: ['openFile']
      })
      return selected.canceled ? null : (selected.filePaths[0] ?? null)
    },
    verify: verifyInstaller,
    // The existing full-copy flow owns confirmation, private ZIP destination and sidecar access.
    backup: ({ window }) => studySwitch().exportFull(window, { pdfs: true, notes: true })
  })
  handle('check', async (window) => {
    const result = await update.check(ownerFor(window))
    return result.kind === 'available' ? { ...result, publisherTrustConfigured } : result
  })
  handle('prepare', (window) => update.prepare(ownerFor(window)))
}

export default start
