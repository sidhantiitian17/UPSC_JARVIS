import type {
  CrashEntry,
  CrashRecoveryApi,
  CrashReportExportResult
} from '@jarvis/shared/src/ipc-ext/crash-recovery'
import type { PreloadExtension } from '../extensions'

const build: PreloadExtension<CrashRecoveryApi> = ({ invoke }) => ({
  record: (input) => invoke('record', input) as Promise<void>,
  list: () => invoke('list') as Promise<CrashEntry[]>,
  clear: () => invoke('clear') as Promise<void>,
  saveReport: () => invoke('save-report') as Promise<CrashReportExportResult>
})

export default build
