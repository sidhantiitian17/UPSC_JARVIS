export type CrashScope = 'screen' | 'slot' | 'app'

export type CrashEntry = {
  at: string
  scope: CrashScope
  name: string
  errorName: string
  message: string
  stackTop: string[]
}

export type CrashReportInput = {
  scope?: CrashScope
  name?: string
  errorName?: string
  message?: string
  stack?: string
}

export type CrashReportExportResult = {
  saved: boolean
  path?: string
  count?: number
}

export type CrashRecoveryApi = {
  record: (input: CrashReportInput) => Promise<void>
  list: () => Promise<CrashEntry[]>
  clear: () => Promise<void>
  saveReport: () => Promise<CrashReportExportResult>
}

declare module './index' {
  interface IpcExtensions {
    'crash-recovery': CrashRecoveryApi
  }
}
