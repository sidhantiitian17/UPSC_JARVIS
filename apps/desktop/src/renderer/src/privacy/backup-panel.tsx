import { useRef, useState } from 'react'
import type { BackupExportResult } from '@jarvis/shared'
import { Button } from '../components/ui/button'
import { useLocale } from '../i18n/locale-context'
import { PRIVACY_BACKUP_MESSAGES, type PrivacyBackupKey } from '../i18n/screens/privacy-backup'
import { screenText } from '../i18n/screens/types'

function errorOf(result: BackupExportResult): PrivacyBackupKey | null {
  switch (result.kind) {
    case 'exists':
      return 'backupExists'
    case 'invalid':
      return 'backupInvalid'
    case 'busy':
      return 'backupBusy'
    case 'unavailable':
      return 'backupUnavailable'
    case 'error':
      return 'backupError'
    default:
      return null
  }
}

export function BackupPanel(): React.JSX.Element {
  const { locale } = useLocale()
  const t = (key: PrivacyBackupKey, vars?: Record<string, string | number>): string =>
    screenText(PRIVACY_BACKUP_MESSAGES, locale, key, vars)
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<BackupExportResult | null>(null)

  async function run(): Promise<void> {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setResult(null)
    try {
      setResult(await window.jarvis.exportStudyBackup())
    } catch {
      setResult({ kind: 'error' })
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const message = result ? errorOf(result) : null
  return (
    <section
      aria-labelledby="private-backup-heading"
      className="flex flex-col items-start gap-3 rounded-lg border border-line p-4"
    >
      <h3 id="private-backup-heading" className="font-semibold">
        {t('backupHeading')}
      </h3>
      <p className="text-sm text-muted">{t('backupExplanation')}</p>
      <p className="text-sm text-muted">{t('privateFolder')}</p>
      <Button onClick={() => void run()} disabled={busy}>
        {t('backupExport')}
      </Button>
      {busy && (
        <p role="status" className="text-sm text-muted">
          {t('backupWaiting')}
        </p>
      )}
      {result?.kind === 'cancelled' && (
        <p role="status" className="text-sm text-muted">
          {t('backupCancelled')}
        </p>
      )}
      {result?.kind === 'saved' && (
        <div role="status" className="text-sm">
          <p className="font-semibold">{t('backupSaved')}</p>
          <code className="break-all">{result.path}</code>
        </div>
      )}
      {message && (
        <p role="alert" className="text-sm text-danger">
          {t(message)}
        </p>
      )}
    </section>
  )
}
