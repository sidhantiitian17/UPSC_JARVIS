import { writeFileSync } from 'node:fs'
import { app, dialog } from 'electron'
import type {
  CrashReportExportResult,
  CrashReportInput
} from '@jarvis/shared/src/ipc-ext/crash-recovery'
import type { MainExtension } from '../extensions'
import { buildSupportReport, createCrashLog } from '../crash-log'

const register: MainExtension = ({ handle }) => {
  const log = createCrashLog(app.getPath('userData'))

  handle('record', (_window, input) => {
    const safe = input && typeof input === 'object' ? (input as CrashReportInput) : {}
    log.record(safe)
  })

  handle('list', () => log.list())

  handle('clear', () => {
    log.clear()
  })

  handle('save-report', async (window): Promise<CrashReportExportResult> => {
    const entries = log.list()
    const defaultName = `upsc-jarvis-support-report-${new Date().toISOString().slice(0, 10)}.json`
    const chosen = await dialog.showSaveDialog(window, {
      title: 'Save support report',
      defaultPath: defaultName,
      filters: [{ name: 'JSON Report', extensions: ['json'] }]
    })
    if (chosen.canceled || !chosen.filePath) return { saved: false }

    const report = buildSupportReport({
      entries,
      appVersion: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      nodeVersion: process.versions.node
    })
    writeFileSync(chosen.filePath, JSON.stringify(report, null, 2), { mode: 0o600 })
    return { saved: true, path: chosen.filePath, count: entries.length }
  })
}

export default register
