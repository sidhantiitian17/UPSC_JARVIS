import {
  app,
  shell,
  BrowserWindow,
  ipcMain,
  safeStorage,
  dialog,
  powerMonitor,
  Tray,
  Menu,
  Notification,
  screen,
  session,
  protocol,
  type WebContents,
  type IpcMainInvokeEvent
} from 'electron'
import { existsSync, lstatSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'fs'
import { randomBytes } from 'crypto'
import { join } from 'path'
import { pathToFileURL } from 'node:url'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import type {
  ApiRequest,
  LocalDocumentInboxResult,
  MainsOcrPdfResult,
  SidecarState
} from '@jarvis/shared'
import {
  createCoachReminder,
  isReminderTime,
  quitOnLastWindow,
  reopenOrCreate
} from './coach-reminder'
import { createLoginReminder, packagedLoginTarget, LOGIN_FLAG, LOGIN_NAME } from './coach-login'
import { createStatusCheck, inspectInstalledAgy, runAgyLoginStatus } from './antigravity-status'
import { createApiProxy } from './api-proxy'
import { createAgyBrain } from './agy/brain-provider'
import { runStudyTurn } from './agy/acp-client'
import { BACKUP_CONFIRM, BACKUP_SAVE, createBackupFlow, createBackupWriter } from './study-backup'
import {
  createBackupDialogLock,
  createRestoreClient,
  createRestoreFlow,
  isInsideFolder,
  restoreConfirmation,
  RESTORE_OPEN,
  RESTORE_SAVE
} from './study-restore'
import { createFullCopyClient, type FullCopyClient } from './full-copy-client'
import { createStudyProfiles } from './study-profile'
import { createStudySwitch, provideStudySwitch, RESTORED_OPEN } from './study-switch'
import {
  createLocalDocumentInboxSession,
  isLocalDocumentInboxMainFrame
} from './local-document-inbox'
import { createSecretStore } from './secret-store'
import {
  createPhoneExportFlow,
  createPhoneMaterializer,
  PHONE_EXPORT_CONFIRM,
  PHONE_EXPORT_SAVE,
  writeNewRevisionFile
} from './phone-revision-export'
import { readPickedMainsOcrFiles } from './mains-ocr-pdf'
import { createFocusGuard, type DoomscrollConfig } from './focus/focus-guard'
import { readActiveWindow } from './focus/active-window'
import { createPetService } from './pet/pet-service'
import { createOpenPetsTransport } from './pet/openpets-transport'
import {
  SidecarIdentityError,
  SidecarLaunchError,
  resolveSidecarCommand,
  startSidecar,
  type RunningSidecar
} from './sidecar'
import { createVerifiedSidecarFetch, type VerifiedSidecarFetch } from './sidecar-channel'
import { superviseSidecar } from './sidecar-supervisor'
import { realSidecarDeps } from './sidecar-runtime'
import { isTrustedSender } from './trusted-sender'
import { startMainExtensions } from './extensions'
import { createPermissionGrants } from './permission-grants'
import { exactOwner, existingPermissionAllowed, sameAppDocument } from './microphone-permission'
import { isAllowedExternalUrl, secureWebPreferences, windowSize } from './window-options'
import {
  createModHandler,
  guardModFrames,
  MOD_SCHEME,
  registerModScheme,
  SAFE_MODE_FLAG
} from './mods/mod-protocol'

const ownsInstance = app.requestSingleInstanceLock()
if (!ownsInstance) app.quit()
registerModScheme(protocol)
const startupAbort = new AbortController()
let quitting = false
let reminder: ReturnType<typeof createCoachReminder> | null = null
let sidecar: RunningSidecar | null = null
let supervisor: ReturnType<typeof superviseSidecar> | null = null
let proxy: ReturnType<typeof createApiProxy> | null = null
// For extensions only: it may call what the page may not. `api:request` must never use it.
let mainProxy: ReturnType<typeof createApiProxy> | null = null
let restoreClient: ReturnType<typeof createRestoreClient> | null = null
let fullCopy: FullCopyClient | null = null
// Set once the app is ready and owns the single instance lock.
let profiles: ReturnType<typeof createStudyProfiles> | null = null
let studySwitch: ReturnType<typeof createStudySwitch> | null = null
let backupWriter: ReturnType<typeof createBackupWriter> | null = null
// Connection-bound channel for secret-bearing main-process traffic (audit M3 hold).
let verifiedFetch: VerifiedSidecarFetch | null = null
let sidecarState: SidecarState = { ready: false }
let secretStore: ReturnType<typeof createSecretStore> | null = null
let focusGuardRef: ReturnType<typeof createFocusGuard> | null = null
// Track only BrowserWindows created here; permission callbacks never trust an arbitrary file:// URL.
const permissionOwners = new WeakMap<WebContents, { window: BrowserWindow; documentUrl: string }>()
const permissionGrants = createPermissionGrants()
function permissionAllowed(
  contents: WebContents | null,
  permission: string,
  details: {
    isMainFrame: boolean
    requestingUrl?: string
    mediaTypes?: readonly string[]
    mediaType?: string
  }
): boolean {
  try {
    if (!contents || contents.isDestroyed()) return false
    const owned = permissionOwners.get(contents)
    if (
      !owned ||
      owned.window.isDestroyed() ||
      !details.requestingUrl ||
      !sameAppDocument(contents.getURL(), owned.documentUrl)
    )
      return false
    const frame = contents.mainFrame
    if (!sameAppDocument(frame.url, owned.documentUrl)) return false
    const target = {
      webContents: contents,
      frame,
      url: details.requestingUrl,
      mainFrame: details.isMainFrame,
      foreground: owned.window.isVisible() && owned.window.isFocused()
    }
    const owner = { webContents: contents, frame, documentUrl: owned.documentUrl }
    return (
      existingPermissionAllowed(permission, target, owner) ||
      (exactOwner(target, owner) && permissionGrants.allows(contents, permission, details))
    )
  } catch {
    // Navigation/teardown may invalidate a WebFrameMain while inspecting it.
    return false
  }
}

/** The window this app created for these contents, while it shows the app's own page. */
function ownWindow(contents: WebContents): BrowserWindow | null {
  if (contents.isDestroyed()) return null
  const owned = permissionOwners.get(contents)
  return owned &&
    !owned.window.isDestroyed() &&
    sameAppDocument(contents.getURL(), owned.documentUrl)
    ? owned.window
    : null
}

// Deliberately no worker until an isolated Windows launcher passes its own native proof.
const agyBrain = createAgyBrain({
  runTurn: runStudyTurn,
  readContext: async () => {
    if (!proxy || !sidecarState.ready) return null
    const res = await proxy({ method: 'GET', path: '/study-agent/context' })
    return res.status === 200 ? res.body : null
  }
})

async function pushSecretsToSidecar(
  client: ReturnType<typeof createApiProxy>,
  running: RunningSidecar
): Promise<void> {
  if (!secretStore) return
  for (const [name, value] of Object.entries(secretStore.getAll())) {
    if (running.exited())
      throw new SidecarIdentityError('the local engine has exited; no secrets were sent')
    try {
      await client({ method: 'PUT', path: `/secrets/${name}`, body: { value } })
    } catch (error) {
      // An identity failure means the listener may not be our engine: stop the
      // whole startup instead of quietly continuing to expose the proxy.
      if (error instanceof SidecarIdentityError) throw error
      /* a stale or rejected secret must not stop the app */
    }
  }
}

/** Focus Guard and the doomscroll detector are separate opt-ins: each only turns
 * on if its saved setting says so. The sidecar reports the planned window and the
 * owner's app rules; the renderer never supplies them. */
async function syncFocusGuardSetting(): Promise<void> {
  if (!proxy || !focusGuardRef) return
  try {
    const res = await proxy({ method: 'GET', path: '/settings' })
    const body = res.body as { focus_guard_enabled?: boolean } | null
    focusGuardRef.setEnabled(res.status === 200 && body?.focus_guard_enabled === true)
    const doom = await proxy({ method: 'GET', path: '/focus/doomscroll' })
    const config = doom.body as {
      enabled?: boolean
      app_rules?: DoomscrollConfig['appRules']
      planned_window?: DoomscrollConfig['plannedWindow']
    } | null
    focusGuardRef.setDoomscroll(
      doom.status === 200 && config
        ? {
            enabled: config.enabled === true,
            appRules: Array.isArray(config.app_rules) ? config.app_rules : [],
            plannedWindow: config.planned_window ?? null
          }
        : { enabled: false, appRules: [], plannedWindow: null }
    )
  } catch {
    /* keep it off */
  }
}

let focusSyncTimer: ReturnType<typeof setInterval> | null = null
/** The planned window changes with the day's plan, so re-sync it about once a minute. */
function startFocusSync(): void {
  if (focusSyncTimer) return
  focusSyncTimer = setInterval(() => void syncFocusGuardSetting(), 60_000)
}

async function launchSidecar(backupToken: string, dataDir: string): Promise<RunningSidecar> {
  const baseEnv: Record<string, string> = {
    JARVIS_DATA_DIR: dataDir,
    JARVIS_BACKUP_TOKEN: backupToken,
    ...(process.argv.includes(SAFE_MODE_FLAG) ? { JARVIS_MODS_SAFE_MODE: '1' } : {})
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
  return startSidecar(
    { ...launch, baseEnv: { ...baseEnv, ...launch.baseEnv }, signal: startupAbort.signal },
    realSidecarDeps()
  )
}

function bootSidecar(): void {
  let backupToken = ''
  const { folder: dataDir, trial } = profiles?.begin() ?? {
    folder: app.getPath('userData'),
    trial: false
  }
  supervisor = superviseSidecar({
    start: async () => {
      backupToken = randomBytes(32).toString('hex')
      try {
        return await launchSidecar(backupToken, dataDir)
      } catch (e) {
        // A missing or incomplete packaged resource will not fix itself on a retry.
        if (e instanceof Error && /packaged|JARVIS_SIDECAR_BIN/i.test(e.message))
          throw new SidecarLaunchError(e.message)
        throw e
      }
    },
    ...(trial ? { maxRestarts: 1 } : {}),
    onReady: async (running) => {
      // Exit/abort gate before anything is exposed (audit M3 hold): if the
      // child dies during startup a stale listener may take its port, so the
      // proxy must never be handed out and no secret may be sent.
      const gate = (): void => {
        if (running.exited() || startupAbort.signal.aborted || quitting)
          throw new SidecarIdentityError(
            'the local engine stopped before it was ready; no secrets were sent'
          )
      }
      gate()
      const isAlive = (): boolean => !running.exited()
      // Secret-bearing main-process traffic (saved secrets, Telegram sign-in,
      // backup tokens) travels only over a connection that has just proved it
      // holds the launch token; the renderer proxy refuses redirects and
      // sends nothing once the child is known to have exited.
      const verified = createVerifiedSidecarFetch({
        baseUrl: running.baseUrl,
        token: running.token,
        isAlive
      })
      const localProxy = createApiProxy({
        baseUrl: running.baseUrl,
        token: running.token,
        fetchImpl: fetch,
        isAlive
      })
      const localMainProxy = createApiProxy({
        baseUrl: running.baseUrl,
        token: running.token,
        fetchImpl: verified,
        mainProcess: true,
        isAlive
      })
      const backupOptions = {
        baseUrl: running.baseUrl,
        token: running.token,
        backupToken,
        fetchImpl: verified
      }
      let exposed = false
      try {
        // Connection-bound proof before the token or any secret is sent; a few
        // tries so a momentarily busy engine is not mistaken for an impostor,
        // but an identity failure is final and fails closed.
        let healthy = false
        for (let attempt = 0; attempt < 5 && !healthy; attempt++) {
          gate()
          try {
            const res = await localMainProxy({ method: 'GET', path: '/health' })
            healthy = res.status === 200
          } catch (error) {
            if (error instanceof SidecarIdentityError) throw error
          }
          if (!healthy) await new Promise((r) => setTimeout(r, 250))
        }
        if (!healthy)
          throw new Error('the local engine could not prove its identity; no secrets were sent')
        if (trial) {
          // Health alone does not prove that the records of a switched database can be read.
          const res = await localProxy({ method: 'GET', path: '/privacy/summary' })
          if (res.status !== 200) throw new Error('the restored study records could not be read')
          profiles?.succeed()
        }
        gate()
        await pushSecretsToSidecar(localMainProxy, running)
        gate()
        // Only now, with identity proved on the secret channel and the child
        // still alive, is the proxy exposed to the rest of the app.
        sidecar = running
        proxy = localProxy
        mainProxy = localMainProxy
        backupWriter = createBackupWriter(backupOptions)
        restoreClient = createRestoreClient(backupOptions)
        fullCopy = createFullCopyClient(backupOptions)
        verifiedFetch = verified
        exposed = true
        // Catch a secret saved while startup was still proving identity.
        await pushSecretsToSidecar(localMainProxy, running)
        gate()
        await syncFocusGuardSetting()
        startFocusSync()
        gate()
        sidecarState = { ready: true }
        for (const window of BrowserWindow.getAllWindows())
          if (!window.webContents.isLoading()) void studySwitch?.applyLectures(window.webContents)
      } catch (error) {
        if (!exposed) verified.close()
        throw error
      }
    },
    onDown: (error) => {
      sidecar = null
      proxy = null
      mainProxy = null
      verifiedFetch?.close()
      verifiedFetch = null
      backupWriter = null
      restoreClient = null
      fullCopy = null
      if (error && !quitting && profiles?.trying()) {
        profiles.fail()
        supervisor?.stop()
        sidecarState = { ready: false }
        bootSidecar()
        return
      }
      sidecarState = error ? { ready: false, error } : { ready: false }
    }
  })
}

function assertTrusted(frameUrl: string | undefined): void {
  if (!isTrustedSender(frameUrl ?? '', process.env['ELECTRON_RENDERER_URL']))
    throw new Error('untrusted sender')
}

function createWindow(): void {
  focusGuardRef?.start()
  const mainWindow = new BrowserWindow({
    ...windowSize(screen.getPrimaryDisplay().workAreaSize),
    show: false,
    // The app draws its own window buttons (renderer look/window-buttons.tsx).
    titleBarStyle: 'hidden',
    backgroundColor: '#1d1e21',
    title: 'UPSC JARVIS',
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: secureWebPreferences(join(__dirname, '../preload/index.js'))
  })

  const rendererPath = join(__dirname, '../renderer/index.html')
  const devUrl = is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined
  permissionOwners.set(mainWindow.webContents, {
    window: mainWindow,
    documentUrl: devUrl ?? pathToFileURL(rendererPath).href
  })
  mainWindow.on('ready-to-show', () => mainWindow.show())
  guardModFrames(mainWindow.webContents)
  const ownerId = mainWindow.webContents.id
  mainWindow.webContents.on('destroyed', () => agyBrain.cancelOwner(ownerId))

  mainWindow.webContents.setWindowOpenHandler((details) => {
    if (isAllowedExternalUrl(details.url)) shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // The app never navigates away from its own origin.
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const current = mainWindow.webContents.getURL()
    if (url !== current && !url.startsWith(current.split('#')[0])) event.preventDefault()
  })

  mainWindow.webContents.on('did-finish-load', () => {
    if (sidecarState.ready) void studySwitch?.applyLectures(mainWindow.webContents)
  })

  if (devUrl) {
    mainWindow.loadURL(devUrl)
  } else {
    mainWindow.loadFile(rendererPath)
  }
}

function showMainWindow(): void {
  if (!quitting) reopenOrCreate(BrowserWindow.getAllWindows(), createWindow)
}

app.on('second-instance', (_event, argv) => {
  if (ownsInstance && !argv.includes(LOGIN_FLAG)) void app.whenReady().then(showMainWindow)
})

app.whenReady().then(() => {
  if (!ownsInstance || quitting) return
  electronApp.setAppUserModelId('com.upscjarvis.app')
  // Deny media/screen capture, background and foreign permissions. Allowed: the existing local
  // clipboard-write action, and the microphone or camera while an extension holds a live grant.
  session.defaultSession.setPermissionCheckHandler((contents, permission, _origin, details) =>
    permissionAllowed(contents, permission, details)
  )
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) =>
    callback(permissionAllowed(contents, permission, details))
  )
  session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => callback(null), {
    useSystemPicker: false
  })

  protocol.handle(
    MOD_SCHEME,
    createModHandler(() => proxy)
  )

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  let activeToast: Notification | null = null
  let confirmationBusy = false
  const loginPath = packagedLoginTarget({
    packaged: app.isPackaged,
    platform: process.platform,
    exePath: process.execPath,
    resourcesPath: process.resourcesPath,
    appPath: app.getAppPath(),
    isFile: (path) => {
      try {
        return lstatSync(path).isFile()
      } catch {
        return false
      }
    }
  })
  const loginOptions = loginPath ? { path: loginPath, args: [LOGIN_FLAG] } : null
  const prefPath = join(app.getPath('userData'), 'coach-login-preference.json')
  const login = createLoginReminder({
    path: loginPath,
    readItems: () => {
      if (!loginOptions) return []
      const receipt = app.getLoginItemSettings(loginOptions)
      if (receipt.openAtLogin && !receipt.launchItems.some((item) => item.name === LOGIN_NAME))
        throw new Error('Could not confirm the exact named login item')
      return receipt.launchItems
    },
    setOwned: (enabled) => {
      if (!loginOptions) throw new Error('Packaged login unavailable')
      app.setLoginItemSettings({ ...loginOptions, name: LOGIN_NAME, openAtLogin: enabled, enabled })
    },
    load: () => {
      if (!existsSync(prefPath)) return null
      const stat = lstatSync(prefPath)
      if (!stat.isFile() || stat.size > 4096) return null
      return JSON.parse(readFileSync(prefPath, 'utf8'))
    },
    save: (pref) => {
      if (!pref) {
        if (existsSync(prefPath)) unlinkSync(prefPath)
        return
      }
      const temp = prefPath + '.' + randomBytes(8).toString('hex') + '.tmp'
      try {
        writeFileSync(temp, JSON.stringify(pref), { mode: 0o600, flag: 'wx' })
        renameSync(temp, prefPath)
      } finally {
        if (existsSync(temp)) unlinkSync(temp)
      }
    },
    start: (time) => reminder?.start(time) ?? false,
    stop: () => reminder?.stop(),
    active: () => reminder?.keepRunning() ?? false
  })
  const loginLaunch = process.argv.includes(LOGIN_FLAG)
  function stopAndRevoke(): void {
    const cleared = login.disable()
    if (!cleared)
      void dialog
        .showMessageBox({
          type: 'warning',
          buttons: ['OK'],
          message: 'Reminder stopped, but Windows startup cleanup could not be confirmed.',
          detail: 'Check Windows startup apps for JARVIS before logging in again.'
        })
        .catch(() => undefined)
        .finally(() => {
          if (BrowserWindow.getAllWindows().length === 0) app.quit()
        })
    else if (BrowserWindow.getAllWindows().length === 0) app.quit()
  }
  reminder = createCoachReminder({
    available: process.platform === 'win32' && Notification.isSupported(),
    now: () => new Date(),
    createTray: (time) => {
      const tray = new Tray(icon)
      try {
        tray.setToolTip(`UPSC JARVIS · daily reminder ${time} IST`)
        tray.setContextMenu(
          Menu.buildFromTemplate([
            { label: `Reminder active: ${time} IST`, enabled: false },
            { label: 'Open JARVIS', click: showMainWindow },
            {
              label: 'Stop reminder and disable startup',
              click: stopAndRevoke
            },
            { label: 'Quit JARVIS', click: () => app.quit() }
          ])
        )
        tray.on('click', showMainWindow)
        return () => {
          activeToast?.close()
          activeToast = null
          if (!tray.isDestroyed()) tray.destroy()
        }
      } catch (error) {
        tray.destroy()
        throw error
      }
    },
    startTimer: (job) => {
      const timer = setInterval(job, 30_000)
      return () => clearInterval(timer)
    },
    notify: () => {
      activeToast?.close()
      activeToast = new Notification({
        title: 'UPSC JARVIS',
        body: 'Your scheduled study check-in is due. Open JARVIS to review your plan.'
      })
      activeToast.on('click', showMainWindow)
      activeToast.show()
    }
  })

  function reminderWindow(event: IpcMainInvokeEvent): BrowserWindow | null {
    assertTrusted(event.senderFrame?.url)
    if (!isLocalDocumentInboxMainFrame(event.senderFrame, event.sender.mainFrame))
      throw new Error('Reminder settings require the main frame')
    return BrowserWindow.fromWebContents(event.sender)
  }
  ipcMain.handle('coachReminder:status', (event) => {
    reminderWindow(event)
    return { ...reminder?.status(), login: login.status() }
  })
  ipcMain.handle(
    'coachReminder:start',
    async (event, time: unknown, persistent: unknown = false) => {
      const win = reminderWindow(event)
      if (
        !win ||
        !win.isFocused() ||
        quitting ||
        confirmationBusy ||
        !isReminderTime(time) ||
        typeof persistent !== 'boolean' ||
        (persistent && !loginPath) ||
        !reminder?.status().available ||
        reminder.keepRunning()
      )
        return false
      confirmationBusy = true
      try {
        const response = await dialog.showMessageBox(win, {
          type: 'question',
          title: 'Keep JARVIS open for study reminders?',
          message: persistent
            ? `Daily local reminder at ${time} IST, also starting when you log into Windows.`
            : `Daily local reminder at ${time} IST, until you quit JARVIS.`,
          detail: persistent
            ? 'Windows startup is optional and will use this installed JARVIS executable. A visible tray reminder will start at login only while this preference and Windows startup remain enabled. No automatic AI or uploads; no reminders while the PC is off. Stop disables startup; Quit stops this session only.'
            : 'The app stays running in the Windows tray when its window closes. No automatic AI, uploads, or model calls. You can stop or quit from the tray; this setting resets on exit.',
          buttons: ['Cancel', 'Start reminder'],
          defaultId: 0,
          cancelId: 0,
          noLink: true
        })
        if (
          response.response !== 1 ||
          quitting ||
          win.isDestroyed() ||
          reminderWindow(event) !== win
        )
          return false
        return persistent ? login.enable(time) : (reminder?.start(time) ?? false)
      } finally {
        confirmationBusy = false
      }
    }
  )
  ipcMain.handle('coachReminder:stop', (event) => {
    reminderWindow(event)
    if (!login.disable()) throw new Error('Startup cleanup unconfirmed')
  })

  const resumedLogin = login.resume()
  if (loginLaunch && !resumedLogin) {
    // A stale registry entry or explicitly disabled consent must not keep processes running.
    app.quit()
    return
  }

  ipcMain.handle('api:request', async (event, req: ApiRequest) => {
    assertTrusted(event.senderFrame?.url)
    if (!proxy) return { status: 503, body: { error: 'sidecar-not-ready' } }
    return proxy(req)
  })
  ipcMain.handle('api:status', (event) => {
    assertTrusted(event.senderFrame?.url)
    return sidecarState
  })

  let antigravityOwner: BrowserWindow | null = null
  const checkAntigravity = createStatusCheck({
    choose: async () => {
      const win = antigravityOwner
      if (!win || win.isDestroyed() || !['win32', 'linux'].includes(process.platform)) return null
      const result = await dialog.showOpenDialog(win, {
        title:
          process.platform === 'win32'
            ? 'Choose your installed official Antigravity CLI (agy.exe)'
            : 'Choose your installed official Antigravity CLI (agy)',
        properties: ['openFile'],
        ...(process.platform === 'win32'
          ? { filters: [{ name: 'CLI executable', extensions: ['exe'] }] }
          : {})
      })
      return result.canceled ? null : (result.filePaths[0] ?? null)
    },
    confirm: async (file) => {
      const win = antigravityOwner
      if (!win || win.isDestroyed() || BrowserWindow.getFocusedWindow() !== win) return false
      const result = await dialog.showMessageBox(win, {
        type: 'warning',
        buttons: ['Cancel', 'Check sign-in'],
        defaultId: 0,
        cancelId: 0,
        message: 'Run the selected official Antigravity CLI status check?',
        detail:
          file +
          '\nOnly login --status is run. Select only an executable from the official installation you trust. The CLI uses its own account settings; JARVIS receives only the exit status.'
      })
      return result.response === 1
    },
    inspect: inspectInstalledAgy,
    run: runAgyLoginStatus
  })
  ipcMain.handle('antigravity:loginStatus', async (event) => {
    assertTrusted(event.senderFrame?.url)
    const win = BrowserWindow.fromWebContents(event.sender)
    if (
      !win ||
      win !== BrowserWindow.getFocusedWindow() ||
      event.senderFrame !== event.sender.mainFrame
    ) {
      return { kind: 'cancelled' }
    }
    if (antigravityOwner) return { kind: 'busy' }
    antigravityOwner = win
    try {
      return await checkAntigravity()
    } finally {
      antigravityOwner = null
    }
  })

  const assertAgySender = (event: IpcMainInvokeEvent): void => {
    if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame)
      throw new Error('Antigravity requires the active main frame')
    assertTrusted(event.senderFrame.url)
  }
  ipcMain.handle('agy-brain:status', (event) => {
    assertAgySender(event)
    return agyBrain.status()
  })
  ipcMain.handle('agy-brain:ask', (event, request: unknown) => {
    assertAgySender(event)
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win || win.isDestroyed() || !win.isFocused() || !win.isVisible())
      return { kind: 'invalid_input' }
    return agyBrain.ask(event.sender.id, request)
  })
  ipcMain.handle('agy-brain:cancel', (event, requestId: unknown) => {
    assertAgySender(event)
    return agyBrain.cancel(event.sender.id, requestId)
  })

  const backupDialog = createBackupDialogLock()
  profiles = createStudyProfiles({
    root: app.getPath('userData'),
    now: () => new Date(),
    random: () => randomBytes(4).toString('hex')
  })
  studySwitch = createStudySwitch({
    profiles,
    client: () => (sidecarState.ready ? fullCopy : null),
    lock: backupDialog,
    ask: async (win, options) =>
      (await dialog.showMessageBox(win, options)).response === 1 && !win.isDestroyed(),
    chooseZip: async (win) => {
      const res = await dialog.showSaveDialog(win, {
        ...BACKUP_SAVE,
        title: 'Save full study copy',
        defaultPath: 'jarvis-full-copy.zip'
      })
      return res.canceled ? null : (res.filePath ?? null)
    },
    chooseDatabase: async (win) => {
      const res = await dialog.showOpenDialog(win, RESTORED_OPEN)
      return res.canceled ? null : (res.filePaths[0] ?? null)
    },
    restart: () => {
      app.relaunch({ args: process.argv.slice(1).filter((arg) => arg !== LOGIN_FLAG) })
      app.quit()
    }
  })
  provideStudySwitch(studySwitch)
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

  const phoneExport = createPhoneExportFlow<BrowserWindow>({
    confirm: async (win) => {
      if (win.isDestroyed() || !win.isFocused() || !win.isVisible()) return false
      const result = await dialog.showMessageBox(win, PHONE_EXPORT_CONFIRM)
      return result.response === 1 && !win.isDestroyed()
    },
    choose: async (win) => {
      if (win.isDestroyed()) return null
      const result = await dialog.showSaveDialog(win, PHONE_EXPORT_SAVE)
      return result.canceled || win.isDestroyed() ? null : (result.filePath ?? null)
    },
    materialize: (body) =>
      sidecar && sidecarState.ready
        ? createPhoneMaterializer(sidecar.baseUrl, sidecar.token, verifiedFetch ?? fetch)(body)
        : Promise.resolve({ status: 503, body: null }),
    write: writeNewRevisionFile
  })
  ipcMain.handle('revision:export', (event, request: unknown) => {
    assertTrusted(event.senderFrame?.url)
    const win = BrowserWindow.fromWebContents(event.sender)
    if (
      !proxy ||
      !sidecarState.ready ||
      !win ||
      win.isDestroyed() ||
      !win.isFocused() ||
      !win.isVisible()
    )
      return { kind: 'unavailable' }
    return backupDialog(() => phoneExport(win, request))
  })

  const restoreBackup = createRestoreFlow<BrowserWindow | null>({
    chooseArchive: async (win) => {
      const res = win
        ? await dialog.showOpenDialog(win, RESTORE_OPEN)
        : await dialog.showOpenDialog(RESTORE_OPEN)
      return res.canceled ? null : (res.filePaths[0] ?? null)
    },
    inspect: async (archive) => {
      if (!restoreClient || !fullCopy) return { kind: 'unavailable' }
      const small = await restoreClient.inspect(archive)
      return small.kind === 'invalid' ? fullCopy.inspect(archive) : small
    },
    chooseOutput: async (win) => {
      const res = win
        ? await dialog.showSaveDialog(win, RESTORE_SAVE)
        : await dialog.showSaveDialog(RESTORE_SAVE)
      return res.canceled ? null : (res.filePath ?? null)
    },
    // The app's own folder also holds the databases that are not in use.
    validateOutput: (output) => !isInsideFolder(app.getPath('userData'), output),
    confirm: async (win, archive, output, preview) => {
      const options = restoreConfirmation(archive, output, preview)
      const res = win
        ? await dialog.showMessageBox(win, options)
        : await dialog.showMessageBox(options)
      return res.response === 1
    },
    restore: async (archive, output, preview) => {
      if (isInsideFolder(app.getPath('userData'), output)) return 'invalid'
      if (!restoreClient || !fullCopy) return 'unavailable'
      const result = await ('manifest_sha256' in preview
        ? fullCopy.restore(archive, output, preview)
        : restoreClient.restore(archive, output, preview))
      if (result === 'restored') studySwitch?.noteRestored(output)
      return result
    }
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
    if (mainProxy) {
      const res = await mainProxy({ method: 'PUT', path: `/secrets/${name}`, body: { value } })
      if (res.status >= 400) {
        secretStore.delete(name)
        throw new Error(`sidecar rejected the secret (HTTP ${res.status})`)
      }
    }
  })
  ipcMain.handle('secrets:delete', async (event, name: string) => {
    assertTrusted(event.senderFrame?.url)
    secretStore?.delete(name)
    if (mainProxy) await mainProxy({ method: 'DELETE', path: `/secrets/${name}` })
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
  focusGuardRef = focus
  ipcMain.handle('focus:setEnabled', (event, on: boolean) => {
    assertTrusted(event.senderFrame?.url)
    focus.setEnabled(on === true)
  })
  ipcMain.handle('focus:setSession', (event, on: boolean) => {
    assertTrusted(event.senderFrame?.url)
    focus.setSessionActive(on === true)
  })
  ipcMain.handle('focus:sync', async (event) => {
    assertTrusted(event.senderFrame?.url)
    await syncFocusGuardSetting()
  })
  ipcMain.handle('system:idleSeconds', (event) => {
    assertTrusted(event.senderFrame?.url)
    return powerMonitor.getSystemIdleTime()
  })
  let mainsOcrPickerBusy = false
  ipcMain.handle('dialog:pickMainsOcrPdf', async (event): Promise<MainsOcrPdfResult> => {
    if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame)
      return { kind: 'unavailable' }
    assertTrusted(event.senderFrame.url)
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win || win.isDestroyed() || !win.isVisible() || !win.isFocused())
      return { kind: 'unavailable' }
    if (mainsOcrPickerBusy) return { kind: 'busy' }
    const frame = event.senderFrame
    const frameUrl = frame.url
    const ownerStillActive = (): boolean =>
      !win.isDestroyed() &&
      win.isVisible() &&
      win.isFocused() &&
      event.senderFrame === frame &&
      event.sender.mainFrame === frame &&
      frame.url === frameUrl
    mainsOcrPickerBusy = true
    try {
      const result = await dialog.showOpenDialog(win, {
        title: 'Choose answer photos or one PDF for local OCR',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Answer photos or PDF', extensions: ['jpg', 'jpeg', 'png', 'pdf'] }]
      })
      if (result.canceled || !ownerStillActive()) return { kind: 'cancelled' }
      const chosen = await readPickedMainsOcrFiles(result.filePaths)
      return ownerStillActive() ? chosen : { kind: 'cancelled' }
    } catch {
      return { kind: 'unavailable' }
    } finally {
      mainsOcrPickerBusy = false
    }
  })
  ipcMain.handle('dialog:pickAgy', async (event) => {
    assertTrusted(event.senderFrame?.url)
    const win = BrowserWindow.fromWebContents(event.sender)
    const opts = {
      title:
        process.platform === 'win32'
          ? 'Choose your installed official Antigravity CLI (agy.exe)'
          : 'Choose your installed official Antigravity CLI (agy)',
      properties: ['openFile'] as 'openFile'[],
      ...(process.platform === 'win32'
        ? { filters: [{ name: 'CLI executable', extensions: ['exe'] }] }
        : {})
    }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return res.canceled ? null : (res.filePaths[0] ?? null)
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

  // New features drop a file into ext/ (see ext/README.md) instead of adding a handler above.
  startMainExtensions(
    import.meta.glob<{ default?: unknown }>(['./ext/*.ts', '!./ext/*.test.ts'], { eager: true }),
    {
      ipc: ipcMain,
      ownWindow: (event) => {
        const frame = event.senderFrame
        const window = ownWindow(event.sender)
        const owned = permissionOwners.get(event.sender)
        return frame &&
          frame === event.sender.mainFrame &&
          owned &&
          sameAppDocument(frame.url, owned.documentUrl)
          ? window
          : null
      },
      isOwn: (window) => !window.isDestroyed() && ownWindow(window.webContents) === window,
      grants: permissionGrants,
      api: async (request) =>
        mainProxy && sidecarState.ready
          ? mainProxy(request)
          : { status: 503, body: { error: 'sidecar-not-ready' } },
      onError: (path, error) => console.error(`Extension ${path} was not started:`, error)
    }
  )

  bootSidecar()
  if (!loginLaunch) createWindow()

  app.on('activate', function () {
    showMainWindow()
  })
})

app.on('before-quit', () => {
  quitting = true
  profiles?.flush()
  reminder?.stop()
  focusGuardRef?.setSessionActive(false)
  focusGuardRef?.stop()
  supervisor?.stop()
  startupAbort.abort()
  sidecar?.stop()
})

app.on('window-all-closed', () => {
  focusGuardRef?.setSessionActive(false)
  focusGuardRef?.stop()
  if (quitOnLastWindow(process.platform, reminder?.keepRunning() ?? false)) app.quit()
})
