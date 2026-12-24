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
      exportPhoneRevision: (
        request: PhoneRevisionExportRequest
      ) => Promise<PhoneRevisionExportResult>
      exportStudyBackup: () => Promise<BackupExportResult>
      restoreStudyBackup: () => Promise<BackupRestoreResult>
      pickFolder: () => Promise<string | null>
      previewLocalDocumentInbox: () => Promise<LocalDocumentInboxResult>
      refreshLocalDocumentInbox: () => Promise<LocalDocumentInboxResult>
      stopLocalDocumentInbox: () => Promise<void>
      pickPdf: () => Promise<string | null>
      pickMainsOcrPdf: () => Promise<MainsOcrPdfResult>
      idleSeconds: () => Promise<number>
      pathForFile: (file: File) => string
    }
  }
}

export {}
