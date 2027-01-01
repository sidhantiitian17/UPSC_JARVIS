import type {
  AgyBrainApi,
  ApiRequest,
  AntigravityStatusResult,
  ApiResponse,
  StudyBackupApi,
  CoachReminderApi,
  FocusApi,
  IpcExtensions,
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
      /** Drop-in features. One is absent when it failed to load. */
      ext?: Partial<IpcExtensions>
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
      exportStudyBackup: StudyBackupApi['exportStudyBackup']
      restoreStudyBackup: StudyBackupApi['restoreStudyBackup']
      pickFolder: () => Promise<string | null>
      previewLocalDocumentInbox: () => Promise<LocalDocumentInboxResult>
      refreshLocalDocumentInbox: () => Promise<LocalDocumentInboxResult>
      stopLocalDocumentInbox: () => Promise<void>
      pickPdf: () => Promise<string | null>
      pickAgy: () => Promise<string | null>
      pickMainsOcrPdf: () => Promise<MainsOcrPdfResult>
      idleSeconds: () => Promise<number>
      pathForFile: (file: File) => string
    }
  }
}

export {}
