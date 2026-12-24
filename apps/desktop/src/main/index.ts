import {
  app,
  shell,
  BrowserWindow,
  ipcMain,
  safeStorage,
  dialog,
  powerMonitor,
  type IpcMainInvokeEvent
} from 'electron'
import { existsSync } from 'fs'
import { randomBytes } from 'crypto'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import type { ApiRequest, LocalDocumentInboxResult, SidecarState } from '@jarvis/shared'
import { createApiProxy } from './api-proxy'
import { BACKUP_CONFIRM, BACKUP_SAVE, createBackupFlow, createBackupWriter } from './study-backup'
import {
  createBackupDialogLock,
  createRestoreClient,
  createRestoreFlow,
  restoreConfirmation,
  RESTORE_OPEN,
  RESTORE_SAVE
} from './study-restore'
import {
  createLocalDocumentInboxSession,
  isLocalDocumentInboxMainFrame
} from './local-document-inbox'
import { createSecretStore } from './secret-store'
import { createFocusGuard } from './focus/focus-guard'
import { readActiveWindow } from './focus/active-window'
import { createPetService } from './pet/pet-service'
import { createOpenPetsTransport } from './pet/openpets-transport'
import { resolveSidecarCommand, startSidecar, type RunningSidecar } from './sidecar'
import { realSidecarDeps } from './sidecar-runtime'
import { isTrustedSender } from './trusted-sender'
import { isAllowedExternalUrl, secureWebPreferences } from './window-options'

let sidecar: RunningSidecar | null = null
let proxy: ReturnType<typeof createApiProxy> | null = null
let restoreClient: ReturnType<typeof createRestoreClient> | null = null
let backupWriter: ReturnType<typeof createBackupWriter> | null = null
let sidecarState: SidecarState = { ready: false }
let secretStore: ReturnType<typeof createSecretStore> | null = null
let focusGuardRef: ReturnType<typeof createFocusGuard> | null = null

async function pushSecretsToSidecar(): Promise<void> {
  if (!proxy || !secretStore) return
  for (const [name, value] of Object.entries(secretStore.getAll())) {
    try {
      await proxy({ method: 'PUT', path: `/secrets/${name}`, body: { value } })
    } catch {
      /* a stale or rejected secret must not stop the app */
    }
  }
}

/** Focus Guard is opt-in: it only turns on if the saved setting says so. */
async function syncFocusGuardSetting(): Promise<void> {
  if (!proxy || !focusGuardRef) return
  try {
    const res = await proxy({ method: 'GET', path: '/settings' })
    const body = res.body as { focus_guard_enabled?: boolean } | null
    focusGuardRef.setEnabled(res.status === 200 && body?.focus_guard_enabled === true)
  } catch {
    /* keep it off */
  }
}

async function bootSidecar(): Promise<void> {
  try {
    const backupToken = randomBytes(32).toString('hex')
    const baseEnv: Record<string, string> = {
      JARVIS_DATA_DIR: app.getPath('userData'),
      JARVIS_BACKUP_TOKEN: backupToken
    }
    const launch = resolveSidecarCommand(app.getAppPath(), process.env, {
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      platform: process.platform
    })
    if (!app.isPackaged) {
      const routing = join(app.getAppPath(), '..', '..', 'config', 'routing.yaml')
      if (existsSync(routing)) baseEnv.JARVIS_ROUTING = routing
    }
    sidecar = await startSidecar(
      { ...launch, baseEnv: { ...baseEnv, ...launch.baseEnv } },
      realSidecarDeps()
    )
    proxy = createApiProxy({ baseUrl: sidecar.baseUrl, token: sidecar.token, fetchImpl: fetch })
    const backupOptions = {
      baseUrl: sidecar.baseUrl,
      token: sidecar.token,
      backupToken,
      fetchImpl: fetch
    }
    backupWriter = createBackupWriter(backupOptions)
    restoreClient = createRestoreClient(backupOptions)
    await pushSecretsToSidecar()
    await syncFocusGuardSetting()
    sidecarState = { ready: true }
  } catch (e) {
    sidecarState = { ready: false, error: e instanceof Error ? e.message : String(e) }
  }
}

function assertTrusted(frameUrl: string | undefined): void {
  if (!isTrustedSender(frameUrl ?? '', process.env['ELECTRON_RENDERER_URL']))
    throw new Error('untrusted sender')
}

function createWindow(): void {
  const mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    title: 'UPSC JARVIS',
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: secureWebPreferences(join(__dirname, '../preload/index.js'))
  })

  mainWindow.on('ready-to-show', () => mainWindow.show())

  mainWindow.webContents.setWindowOpenHandler((details) => {
    if (isAllowedExternalUrl(details.url)) shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // The app never navigates away from its own origin.
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const current = mainWindow.webContents.getURL()
    if (url !== current && !url.startsWith(current.split('#')[0])) event.preventDefault()
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.upscjarvis.app')

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  ipcMain.handle('api:request', async (event, req: ApiRequest) => {
    assertTrusted(event.senderFrame?.url)
    if (!proxy) return { status: 503, body: { error: 'sidecar-not-ready' } }
    return proxy(req)
  })
  ipcMain.handle('api:status', (event) => {
    assertTrusted(event.senderFrame?.url)
    return sidecarState
  })

  const backupDialog = createBackupDialogLock()
  const exportBackup = createBackupFlow<BrowserWindow | null>({
    confirm: async (win) => {
      const res = win
        ? await dialog.showMessageBox(win, BACKUP_CONFIRM)
        : await dialog.showMessageBox(BACKUP_CONFIRM)
      return res.response === 1
    },
    choose: async (win) => {
      const res = win
        ? await dialog.showSaveDialog(win, BACKUP_SAVE)
        : await dialog.showSaveDialog(BACKUP_SAVE)
      return res.canceled ? null : (res.filePath ?? null)
    },
    write: (path) => (backupWriter ? backupWriter(path) : Promise.resolve('unavailable'))
  })
  ipcMain.handle('backup:export', (event) => {
    assertTrusted(event.senderFrame?.url)
    if (!backupWriter || !sidecarState.ready) return { kind: 'unavailable' }
    // No argument from the renderer is used to select source or destination.
    return backupDialog(() => exportBackup(BrowserWindow.fromWebContents(event.sender)))
  })

  const restoreBackup = createRestoreFlow<BrowserWindow | null>({
    chooseArchive: async (win) => {
      const res = win
        ? await dialog.showOpenDialog(win, RESTORE_OPEN)
        : await dialog.showOpenDialog(RESTORE_OPEN)
      return res.canceled ? null : (res.filePaths[0] ?? null)
    },
    inspect: (archive) =>
      restoreClient ? restoreClient.inspect(archive) : Promise.resolve({ kind: 'unavailable' }),
    chooseOutput: async (win) => {
      const res = win
        ? await dialog.showSaveDialog(win, RESTORE_SAVE)
        : await dialog.showSaveDialog(RESTORE_SAVE)
      return res.canceled ? null : (res.filePath ?? null)
    },
    confirm: async (win, archive, output, preview) => {
      const options = restoreConfirmation(archive, output, preview)
      const res = win
        ? await dialog.showMessageBox(win, options)
        : await dialog.showMessageBox(options)
      return res.response === 1
    },
    restore: (archive, output, preview) =>
      restoreClient
        ? restoreClient.restore(archive, output, preview)
        : Promise.resolve('unavailable')
  })
  ipcMain.handle('backup:restore', (event) => {
    assertTrusted(event.senderFrame?.url)
    if (!restoreClient || !sidecarState.ready) return { kind: 'unavailable' }
    // Only native dialogs select paths; arguments from the renderer are ignored.
    return backupDialog(() => restoreBackup(BrowserWindow.fromWebContents(event.sender)))
  })

  secretStore = createSecretStore({ dir: app.getPath('userData'), safeStorage })

  ipcMain.handle('secrets:set', async (event, name: string, value: string) => {
    assertTrusted(event.senderFrame?.url)
    if (!secretStore) throw new Error('secret store not ready')
    secretStore.set(name, value)
    if (proxy) {
      const res = await proxy({ method: 'PUT', path: `/secrets/${name}`, body: { value } })
      if (res.status >= 400) {
        secretStore.delete(name)
        throw new Error(`sidecar rejected the secret (HTTP ${res.status})`)
      }
    }
  })
  ipcMain.handle('secrets:delete', async (event, name: string) => {
    assertTrusted(event.senderFrame?.url)
    secretStore?.delete(name)
    if (proxy) await proxy({ method: 'DELETE', path: `/secrets/${name}` })
  })
  ipcMain.handle('secrets:names', (event) => {
    assertTrusted(event.senderFrame?.url)
    return secretStore?.names() ?? []
  })
  ipcMain.handle('dialog:pickFolder', async (event) => {
    assertTrusted(event.senderFrame?.url)
    const win = BrowserWindow.fromWebContents(event.sender)
    const opts = {
      properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[]
    }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return res.canceled ? null : (res.filePaths[0] ?? null)
  })

  const assertInboxSender = (event: IpcMainInvokeEvent): void => {
    if (!isLocalDocumentInboxMainFrame(event.senderFrame, event.sender.mainFrame)) {
      throw new Error('Inbox requires the active main frame')
    }
    assertTrusted(event.senderFrame?.url)
  }
  const inbox = createLocalDocumentInboxSession()
  let inboxDialogBusy = false
  let inboxOwner: BrowserWindow | null = null
  const inboxLifecycleInstalled = new WeakSet<BrowserWindow>()
  const ownerForeground = (win: BrowserWindow): boolean =>
    inboxOwner === win && !win.isDestroyed() && win.isVisible() && win.isFocused()
  const stopInbox = (): void => {
    inbox.stop()
    inboxOwner = null
  }
  app.on('before-quit', stopInbox)

  ipcMain.handle(
    'dialog:previewLocalDocumentInbox',
    async (event): Promise<LocalDocumentInboxResult> => {
      assertInboxSender(event)
      if (inboxDialogBusy) return { status: 'busy' }
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!win || !win.isFocused()) return { status: 'unavailable' }
      if (inboxOwner !== win) {
        stopInbox()
        inboxOwner = win
      }
      if (!inboxLifecycleInstalled.has(win)) {
        inboxLifecycleInstalled.add(win)
        const revoke = (): void => {
          if (inboxOwner === win) stopInbox()
        }
        win.once('closed', revoke)
        win.webContents.on('did-finish-load', revoke)
        win.webContents.on('render-process-gone', revoke)
      }
      inboxDialogBusy = true
      try {
        return await inbox.start(
          async () => {
            const res = await dialog.showOpenDialog(win, {
              title: 'Watch a folder containing only PDFs you may use',
              properties: ['openDirectory']
            })
            if (res.canceled || win.isDestroyed()) return null
            assertInboxSender(event)
            return res.filePaths[0] ?? null
          },
          () => ownerForeground(win)
        )
      } finally {
        inboxDialogBusy = false
      }
    }
  )
  ipcMain.handle('documentInbox:refresh', (event): Promise<LocalDocumentInboxResult> => {
    assertInboxSender(event)
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win || win !== inboxOwner) return Promise.resolve({ status: 'cancelled' })
    return inbox.refresh(() => ownerForeground(win))
  })
  ipcMain.handle('documentInbox:stop', (event) => {
    assertInboxSender(event)
    if (inboxOwner && BrowserWindow.fromWebContents(event.sender) === inboxOwner) stopInbox()
  })

  const pet = createPetService({ transport: createOpenPetsTransport() })
  ipcMain.handle(
    'pet:event',
    (event, name: string, ctx?: { retentionPct?: number; level?: number }) => {
      assertTrusted(event.senderFrame?.url)
      return pet.event(name as never, ctx)
    }
  )
  ipcMain.handle('pet:setMode', (event, mode: string) => {
    assertTrusted(event.senderFrame?.url)
    pet.setMode(mode as never)
  })
  ipcMain.handle('pet:status', (event) => {
    assertTrusted(event.senderFrame?.url)
    return pet.status()
  })
  ipcMain.handle('pet:test', (event) => {
    assertTrusted(event.senderFrame?.url)
    return pet.test()
  })
  const focus = createFocusGuard({
    activeWindow: readActiveWindow,
    postSamples: async (samples) => {
      if (proxy) await proxy({ method: 'POST', path: '/focus/samples', body: { samples } })
    },
    onDistraction: () => void pet.event('distraction')
  })
  focus.start()
  focusGuardRef = focus
  ipcMain.handle('focus:setEnabled', (event, on: boolean) => {
    assertTrusted(event.senderFrame?.url)
    focus.setEnabled(on === true)
  })
  ipcMain.handle('focus:setSession', (event, on: boolean) => {
    assertTrusted(event.senderFrame?.url)
    focus.setSessionActive(on === true)
  })
  ipcMain.handle('system:idleSeconds', (event) => {
    assertTrusted(event.senderFrame?.url)
    return powerMonitor.getSystemIdleTime()
  })
  ipcMain.handle('dialog:pickPdf', async (event) => {
    assertTrusted(event.senderFrame?.url)
    const win = BrowserWindow.fromWebContents(event.sender)
    const opts = {
      properties: ['openFile'] as 'openFile'[],
      filters: [{ name: 'PDF documents', extensions: ['pdf'] }]
    }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return res.canceled ? null : (res.filePaths[0] ?? null)
  })

  void bootSidecar()
  createWindow()

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => sidecar?.stop())

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
