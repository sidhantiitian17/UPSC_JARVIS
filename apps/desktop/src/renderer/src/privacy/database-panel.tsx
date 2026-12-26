import { useEffect, useRef, useState } from 'react'
import type { StudyProfileStatus, SwitchResult } from '@jarvis/shared/src/ipc-ext/study-profile'
import { Button } from '../components/ui/button'
import { useLocale } from '../i18n/locale-context'
import { PRIVACY_BACKUP_MESSAGES, type PrivacyBackupKey } from '../i18n/screens/privacy-backup'
import { screenText } from '../i18n/screens/types'
import { formatSize, studyProfile, switchMessage } from './study-profile'

const NOTICES = {
  failed: 'databaseNoticeFailed',
  unreadable: 'databaseNoticeUnreadable',
  missing: 'databaseNoticeMissing'
} as const

export function DatabasePanel(): React.JSX.Element | null {
  const { locale } = useLocale()
  const t = (key: PrivacyBackupKey, vars?: Record<string, string | number>): string =>
    screenText(PRIVACY_BACKUP_MESSAGES, locale, key, vars)
  const api = studyProfile()
  const pending = useRef(false)
  const [status, setStatus] = useState<StudyProfileStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<SwitchResult | 'local-error' | null>(null)

  useEffect(() => {
    let alive = true
    studyProfile()
      ?.status()
      .then((value) => {
        if (alive) setStatus(value)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])
  if (!api) return null

  async function run(work: () => Promise<SwitchResult>): Promise<void> {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setResult(null)
    try {
      setResult(await work())
    } catch {
      setResult('local-error')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const message =
    result === 'local-error'
      ? { text: t('switchRefused', { reason: t('tryAgain') }), problem: true }
      : result && switchMessage(result, locale)
  return (
    <section
      aria-labelledby="study-database-heading"
      className="flex flex-col items-start gap-3 rounded-lg border border-line p-4"
    >
      <h3 id="study-database-heading" className="font-semibold">
        {t('databaseHeading')}
      </h3>
      {status?.notice && (
        <p role="alert" className="rounded-lg border border-danger p-2 text-sm">
          {t(NOTICES[status.notice])}
        </p>
      )}
      <p className="text-sm text-muted">{t('databaseExplanation')}</p>
      {status && (
        <ul aria-label={t('databaseList')} className="flex w-full flex-col">
          {status.databases.map((item) => (
            <li
              key={item.id}
              className="flex items-start justify-between gap-4 border-b border-line py-3 text-sm last:border-0"
            >
              <div className="flex min-w-0 flex-col gap-1">
                <span className="font-semibold">
                  {t(item.id === 'original' ? 'databaseOriginal' : 'databaseRestored')}
                  {item.inUse ? t('databaseInUse') : item.previous ? t('databasePrevious') : ''}
                </span>
                <code className="break-all">{item.path}</code>
                <span className="text-muted">
                  {t('databaseSize', {
                    size: formatSize(item.bytes),
                    date: new Date(item.changedAt).toLocaleString()
                  })}
                </span>
              </div>
              {!item.inUse && (
                <Button
                  className="shrink-0"
                  aria-label={t('databaseUseAria', {
                    date: new Date(item.changedAt).toLocaleString()
                  })}
                  disabled={busy}
                  onClick={() => void run(() => api.use(item.id))}
                >
                  {t(item.previous ? 'databaseBack' : 'databaseUse')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <Button disabled={busy} onClick={() => void run(() => api.useRestored('choose'))}>
        {t('databaseChoose')}
      </Button>
      {busy && (
        <p role="status" className="text-sm text-muted">
          {t('databaseWaiting')}
        </p>
      )}
      {message && (
        <p
          role={message.problem ? 'alert' : 'status'}
          className={message.problem ? 'text-sm text-danger' : 'text-sm text-muted'}
        >
          {message.text}
        </p>
      )}
    </section>
  )
}
