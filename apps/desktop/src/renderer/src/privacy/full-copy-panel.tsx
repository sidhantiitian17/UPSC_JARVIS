import { useRef, useState } from 'react'
import type { FullCopyPlan, FullCopyResult } from '@jarvis/shared/src/ipc-ext/study-profile'
import { Button } from '../components/ui/button'
import { useLocale } from '../i18n/locale-context'
import { PRIVACY_BACKUP_MESSAGES, type PrivacyBackupKey } from '../i18n/screens/privacy-backup'
import { screenText } from '../i18n/screens/types'
import { formatSize, studyProfile } from './study-profile'
import { useCopyProgress } from './use-copy-progress'

function errorOf(result: FullCopyResult, t: (key: PrivacyBackupKey) => string): string | null {
  switch (result.kind) {
    case 'exists':
      return t('copyExists')
    case 'invalid':
      return t('copyInvalid')
    case 'busy':
      return t('switchBusy')
    case 'unavailable':
      return t('copyUnavailable')
    case 'error':
      return result.message ?? t('copyError')
    default:
      return null
  }
}

export function FullCopyPanel(): React.JSX.Element | null {
  const { locale } = useLocale()
  const t = (key: PrivacyBackupKey, vars?: Record<string, string | number>): string =>
    screenText(PRIVACY_BACKUP_MESSAGES, locale, key, vars)
  const api = studyProfile()
  const pending = useRef(false)
  const [busy, setBusy] = useState<'sizes' | 'copy' | null>(null)
  const [plan, setPlan] = useState<FullCopyPlan | null>(null)
  const [pdfs, setPdfs] = useState(true)
  const [notes, setNotes] = useState(true)
  const [result, setResult] = useState<FullCopyResult | null>(null)
  const progress = useCopyProgress(busy === 'copy')
  if (!api) return null

  async function run(step: 'sizes' | 'copy', work: () => Promise<void>): Promise<void> {
    if (pending.current) return
    pending.current = true
    setBusy(step)
    setResult(null)
    try {
      await work()
    } catch {
      setResult({ kind: 'error' })
    } finally {
      pending.current = false
      setBusy(null)
    }
  }
  const readSizes = (): Promise<void> =>
    run('sizes', async () => {
      const found = await api.plan()
      setPlan(found)
      if (!found) setResult({ kind: 'unavailable' })
    })
  const save = (): Promise<void> =>
    run('copy', async () => setResult(await api.exportFull({ pdfs, notes })))

  const total = plan
    ? plan.database_bytes + (pdfs ? plan.pdf_bytes : 0) + (notes ? plan.note_bytes : 0)
    : 0
  const message = result && errorOf(result, t)
  return (
    <section
      aria-labelledby="full-copy-heading"
      className="flex flex-col items-start gap-3 rounded-lg border border-line p-4"
    >
      <h3 id="full-copy-heading" className="font-semibold">
        {t('copyHeading')}
      </h3>
      <p className="text-sm text-muted">{t('copyExplanation')}</p>
      {!plan && (
        <Button onClick={() => void readSizes()} disabled={busy !== null}>
          {t('copyPreview')}
        </Button>
      )}
      {plan && (
        <fieldset className="flex flex-col gap-2 text-sm" disabled={busy !== null}>
          <legend className="sr-only">{t('copyChoices')}</legend>
          <p>
            {t('copyDbSize', { size: formatSize(plan.database_bytes), lectures: plan.lectures })}
          </p>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={pdfs}
              onChange={(event) => setPdfs(event.target.checked)}
            />
            {t('copyPdfs', { count: plan.pdfs, size: formatSize(plan.pdf_bytes) })}
          </label>
          {plan.missing_pdfs > 0 && (
            <p className="text-muted">{t('copyMissing', { count: plan.missing_pdfs })}</p>
          )}
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={notes}
              onChange={(event) => setNotes(event.target.checked)}
            />
            {t('copyNotes', { count: plan.notes, size: formatSize(plan.note_bytes) })}
          </label>
          {!plan.vault_found && <p className="text-muted">{t('copyVaultMissing')}</p>}
          {plan.skipped_notes > 0 && (
            <p className="text-muted">{t('copySkipped', { count: plan.skipped_notes })}</p>
          )}
          <p className="font-semibold">{t('copySize', { total: formatSize(total) })}</p>
          <Button onClick={() => void save()}>{t('copySave')}</Button>
        </fieldset>
      )}
      {busy && (
        <p role="status" className="text-sm text-muted">
          {busy === 'sizes' ? t('copyReading') : (progress ?? t('copyWaiting'))}
        </p>
      )}
      {result?.kind === 'cancelled' && (
        <p role="status" className="text-sm text-muted">
          {t('copyCancelled')}
        </p>
      )}
      {result?.kind === 'saved' && (
        <div role="status" className="text-sm">
          <p className="font-semibold">{t('copySaved')}</p>
          <code className="break-all">{result.path}</code>
          <p className="text-muted">
            {t(result.left_out > 0 ? 'copyWithOmissions' : 'copyCount', {
              pdfs: result.pdfs,
              notes: result.notes,
              count: result.left_out
            })}
          </p>
        </div>
      )}
      {message && (
        <p role="alert" className="text-sm text-danger">
          {message}
        </p>
      )}
    </section>
  )
}
