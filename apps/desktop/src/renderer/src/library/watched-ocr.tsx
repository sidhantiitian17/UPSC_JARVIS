import { useEffect, useId, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { useGate } from '../gate/gate-host'
import { useLocale } from '../i18n/locale-context'
import { screenText } from '../i18n/screens/types'
import { WATCHED_OCR_MESSAGES } from '../i18n/screens/watched-ocr'

type Choice = components['schemas']['WatchedOcrChoice']
type Languages = NonNullable<Choice['languages']>
type ErrorKey = 'unavailable' | 'failed' | 'folderChanged'
const PATH = '/library/ingest/ocr'

/** Separate approval for new scanned files arriving without an Add PDF click. */
export function WatchedFolderOcr({ folder }: { folder: string }): React.JSX.Element | null {
  const { privacyRevision, privacyPending, privacyUncertain } = useGate()
  if (privacyPending || privacyUncertain) return null
  return <WatchedChoice key={JSON.stringify([folder, privacyRevision])} folder={folder} />
}

function WatchedChoice({ folder }: { folder: string }): React.JSX.Element | null {
  const { locale } = useLocale()
  const t = (key: keyof typeof WATCHED_OCR_MESSAGES.en): string =>
    screenText(WATCHED_OCR_MESSAGES, locale, key)
  const details = useId()
  const alive = useRef(false)
  const [choice, setChoice] = useState<Choice | null>(null)
  const [language, setLanguage] = useState<Languages>('eng')
  const [busy, setBusy] = useState(false)
  const [retry, setRetry] = useState(0)
  const [error, setError] = useState<ErrorKey | null>(null)
  useEffect(() => {
    alive.current = true
    let current = true
    api<Choice>('GET', PATH)
      .then((saved) => {
        if (!current) return
        setChoice(saved)
        setLanguage(saved.languages ?? 'eng')
        setError(null)
      })
      .catch(() => current && setError('unavailable'))
    return () => {
      current = false
      alive.current = false
    }
  }, [retry])

  async function save(enabled: boolean): Promise<void> {
    if (!choice || busy || error === 'folderChanged') return
    setBusy(true)
    setError(null)
    try {
      const saved = await api<Choice>('PUT', PATH, {
        folder,
        revision: choice.revision,
        enabled,
        languages: language,
        confirmed: true
      })
      if (alive.current) setChoice(saved)
    } catch (err) {
      if (alive.current)
        setError(err instanceof ApiError && err.status === 409 ? 'folderChanged' : 'failed')
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  if (!choice) {
    if (!error) return null
    return (
      <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
        <span>{t(error)}</span>
        <Button type="button" variant="ghost" onClick={() => setRetry((n) => n + 1)}>
          {t('retry')}
        </Button>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-2 border-t border-line pt-3 text-sm">
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          checked={choice.enabled ?? false}
          onChange={(event) => void save(event.target.checked)}
          disabled={busy || error === 'folderChanged'}
          aria-describedby={details}
        />
        <span>{t('optIn')}</span>
      </label>
      <p id={details} className="text-xs text-muted">
        {t('details')}
      </p>
      <label className="flex flex-wrap items-center gap-2">
        {t('language')}
        <select
          value={language}
          onChange={(event) => setLanguage(event.target.value as Languages)}
          disabled={choice.enabled || busy}
          className="min-h-10 rounded-lg border border-line bg-app-bg px-2"
        >
          <option value="eng">{t('english')}</option>
          <option value="hin">{t('hindi')}</option>
          <option value="eng+hin">{t('both')}</option>
        </select>
      </label>
      {error && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-danger">
            {t(error)}
          </p>
          {error === 'folderChanged' && (
            <Button type="button" variant="ghost" onClick={() => setRetry((n) => n + 1)}>
              {t('retry')}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
