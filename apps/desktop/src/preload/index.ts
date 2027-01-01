import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type {
  AgyBrainApi,
  ApiRequest,
  AntigravityStatusResult,
  ApiResponse,
  BackupExportResult,
  BackupRestoreResult,
  CoachReminderApi,
  FocusApi,
  LocalDocumentInboxResult,
  MainsOcrPdfResult,
  PetApi,
  PhoneRevisionExportRequest,
  PhoneRevisionExportResult,
  SecretsApi,
  SidecarState
} from '@jarvis/shared'
import { buildPreloadExtensions } from './extensions'

const agyBrain: AgyBrainApi = {
  status: () => ipcRenderer.invoke('agy-brain:status'),
  ask: (request) => ipcRenderer.invoke('agy-brain:ask', request),
  cancel: (requestId) => ipcRenderer.invoke('agy-brain:cancel', requestId)
}

// Sandbox-safe bridge. The renderer never sees the sidecar URL or token: main proxies every call.
// Secrets are write-only from the renderer: main stores them encrypted and forwards them to the sidecar.
const secrets: SecretsApi = {
  set: (name, value) => ipcRenderer.invoke('secrets:set', name, value),
  delete: (name) => ipcRenderer.invoke('secrets:delete', name),
  names: () => ipcRenderer.invoke('secrets:names')
}

const pet: PetApi = {
  event: (name, ctx) => ipcRenderer.invoke('pet:event', name, ctx),
  setMode: (mode) => ipcRenderer.invoke('pet:setMode', mode),
  status: () => ipcRenderer.invoke('pet:status'),
  test: () => ipcRenderer.invoke('pet:test')
}

const focus: FocusApi = {
  setEnabled: (on) => ipcRenderer.invoke('focus:setEnabled', on),
  setSession: (on) => ipcRenderer.invoke('focus:setSession', on),
  sync: () => ipcRenderer.invoke('focus:sync')
}

const coachReminder: CoachReminderApi = {
  status: () => ipcRenderer.invoke('coachReminder:status'),
  start: (time, persistent = false) => ipcRenderer.invoke('coachReminder:start', time, persistent),
  stop: () => ipcRenderer.invoke('coachReminder:stop')
}

// New features drop a file into ext/ (see ext/README.md) instead of adding a function below.
const ext = buildPreloadExtensions(
  import.meta.glob<{ default?: unknown }>(['./ext/*.ts', '!./ext/*.test.ts'], { eager: true }),
  ipcRenderer,
  (path, error) => console.error(`Preload extension ${path} was left out:`, error)
)

contextBridge.exposeInMainWorld('jarvis', {
  ext,
  coachReminder,
  agyBrain,
  pet,
  focus,
  platform: process.platform,
  api: (req: ApiRequest): Promise<ApiResponse> => ipcRenderer.invoke('api:request', req),
  status: (): Promise<SidecarState> => ipcRenderer.invoke('api:status'),
  checkAntigravityLogin: (): Promise<AntigravityStatusResult> =>
    ipcRenderer.invoke('antigravity:loginStatus'),
  secrets,
  exportPhoneRevision: (request: PhoneRevisionExportRequest): Promise<PhoneRevisionExportResult> =>
    ipcRenderer.invoke('revision:export', request),
  exportStudyBackup: (): Promise<BackupExportResult> => ipcRenderer.invoke('backup:export'),
  restoreStudyBackup: (): Promise<BackupRestoreResult> => ipcRenderer.invoke('backup:restore'),
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke('dialog:pickFolder'),
  previewLocalDocumentInbox: (): Promise<LocalDocumentInboxResult> =>
    ipcRenderer.invoke('dialog:previewLocalDocumentInbox'),
  refreshLocalDocumentInbox: (): Promise<LocalDocumentInboxResult> =>
    ipcRenderer.invoke('documentInbox:refresh'),
  stopLocalDocumentInbox: (): Promise<void> => ipcRenderer.invoke('documentInbox:stop'),
  idleSeconds: (): Promise<number> => ipcRenderer.invoke('system:idleSeconds'),
  pickPdf: (): Promise<string | null> => ipcRenderer.invoke('dialog:pickPdf'),
  pickAgy: (): Promise<string | null> => ipcRenderer.invoke('dialog:pickAgy'),
  pickMainsOcrPdf: (): Promise<MainsOcrPdfResult> => ipcRenderer.invoke('dialog:pickMainsOcrPdf'),
  // Dropped files: the sandboxed renderer cannot read paths itself, so ask Electron's webUtils.
  pathForFile: (file: File): string => webUtils.getPathForFile(file)
})
