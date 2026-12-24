import type {
  ApiRequest,
  ApiResponse,
  BackupExportResult,
  BackupRestoreResult,
  FocusApi,
  PetApi,
  SecretsApi,
  SidecarState
} from '@jarvis/shared'

declare global {
  interface Window {
    jarvis: {
      platform: string
      api: (req: ApiRequest) => Promise<ApiResponse>
      status: () => Promise<SidecarState>
      secrets: SecretsApi
      pet: PetApi
      focus: FocusApi
      exportStudyBackup: () => Promise<BackupExportResult>
      restoreStudyBackup: () => Promise<BackupRestoreResult>
      pickFolder: () => Promise<string | null>
      pickPdf: () => Promise<string | null>
      idleSeconds: () => Promise<number>
      pathForFile: (file: File) => string
    }
  }
}

export {}
