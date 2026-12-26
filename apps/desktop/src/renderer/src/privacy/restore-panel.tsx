import { useRef, useState } from 'react'
import type { BackupRestoreResult } from '@jarvis/shared'
import type { SwitchResult } from '@jarvis/shared/src/ipc-ext/study-profile'
import { Button } from '../components/ui/button'
import { useLocale } from '../i18n/locale-context'
import { PRIVACY_BACKUP_MESSAGES, type PrivacyBackupKey } from '../i18n/screens/privacy-backup'
import { screenText } from '../i18n/screens/types'
import { clearPaperEditor } from '../mains/full-paper-draft-cache'
import { clearNonGsEditor } from '../mains/non-gs-paper-draft-cache'
import { studyProfile, switchMessage } from './study-profile'
import { useCopyProgress } from './use-copy-progress'

const MESSAGES: Partial<Record<BackupRestoreResult['kind'], PrivacyBackupKey>> = {
  exists: 'restoreExists',
  invalid: 'restoreInvalid',
  busy: 'restoreBusy',
  unavailable: 'restoreUnavailable',
  error: 'restoreError'
}

export function RestorePanel(): React.JSX.Element {
  const { locale } = useLocale()
  const t = (key: PrivacyBackupKey, vars?: Record<string, string | number>): string =>
    screenText(PRIVACY_BACKUP_MESSAGES, locale, key, vars)
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<BackupRestoreResult | null>(null)
  const [reason, setReason] = useState<string | null>(null)
  const [switched, setSwitched] = useState<SwitchResult | 'local-error' | null>(null)
  const progress = useCopyProgress(busy)
  const profile = studyProfile()

  async function run(): Promise<void> {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setResult(null)
    setReason(null)
    setSwitched(null)
    try {
      const outcome = await window.jarvis.restoreStudyBackup()
      if (outcome.kind === 'restored') {
        clearPaperEditor()
        clearNonGsEditor()
      }
      if (outcome.kind === 'error' && profile) {
        // Main keeps the plain reason of a refused full copy, for example too little free space.
        const status = await profile.status().catch(() => null)
        setReason(status?.message ?? null)
      }
      setResult(outcome)
    } catch {
      setResult({ kind: 'error' })
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  async function switchToIt(): Promise<void> {
    if (pending.current || !profile) return
    pending.current = true
    setBusy(true)
    setSwitched(null)
    try {
      setSwitched(await profile.useRestored('last'))
    } catch {
      setSwitched('local-error')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const errorKey = result && MESSAGES[result.kind]
  const message = reason ?? (errorKey ? t(errorKey) : null)
  const outcome =
    switched === 'local-error'
      ? { text: t('switchRefused', { reason: t('tryAgain') }), problem: true }
      : switched && switchMessage(switched, locale)
  return (
    <section
      aria-labelledby="private-restore-heading"
      className="flex flex-col items-start gap-3 rounded-lg border border-line p-4"
    >
      <h3 id="private-restore-heading" className="font-semibold">
        {t('restoreHeading')}
      </h3>
      <p className="text-sm text-muted">{t('restoreExplanation')}</p>
      <Button onClick={() => void run()} disabled={busy}>
        {t('restoreAction')}
      </Button>
      {busy && (
        <p role="status" className="text-sm text-muted">
          {progress ?? t('restoreWaiting')}
        </p>
      )}
      {result?.kind === 'cancelled' && (
        <p role="status" className="text-sm text-muted">
          {t('restoreCancelled')}
        </p>
      )}
      {result?.kind === 'restored' && (
        <div role="status" className="text-sm">
          <p className="font-semibold">{t('restoreSaved')}</p>
          <code className="break-all">{result.path}</code>
          <p className="text-muted">{t('restoreUnchanged')}</p>
          {profile && (
            <Button className="mt-2" disabled={busy} onClick={() => void switchToIt()}>
              {t('restoreUse')}
            </Button>
          )}
        </div>
      )}
      {outcome && (
        <p
          role={outcome.problem ? 'alert' : 'status'}
          className={outcome.problem ? 'text-sm text-danger' : 'text-sm text-muted'}
        >
          {outcome.text}
        </p>
      )}
      {message && (
        <p role="alert" className="text-sm text-danger">
          {message}
        </p>
      )}
    </section>
  )
}
