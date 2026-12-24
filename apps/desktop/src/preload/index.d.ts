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
  PetApi,
  SecretsApi,
  SidecarState
} from '@jarvis/shared'

declare global {
  interface Window {
    jarvis: {
      platform: string
      agyBrain: AgyBrainApi
      api: (req: ApiRequest) => Promise<ApiResponse>
      status: () => Promise<SidecarState>
      checkAntigravityLogin: () => Promise<AntigravityStatusResult>
      secrets: SecretsApi
      pet: PetApi
      focus: FocusApi
      coachReminder: CoachReminderApi
      exportStudyBackup: () => Promise<BackupExportResult>
      restoreStudyBackup: () => Promise<BackupRestoreResult>
      pickFolder: () => Promise<string | null>
      previewLocalDocumentInbox: () => Promise<LocalDocumentInboxResult>
      refreshLocalDocumentInbox: () => Promise<LocalDocumentInboxResult>
      stopLocalDocumentInbox: () => Promise<void>
      pickPdf: () => Promise<string | null>
      idleSeconds: () => Promise<number>
      pathForFile: (file: File) => string
    }
  }
}

export {}
