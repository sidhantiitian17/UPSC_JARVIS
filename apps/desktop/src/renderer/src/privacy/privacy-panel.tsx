import { useEffect, useState } from 'react'
import { deletePrivacyCategory, getPrivacy, type PrivacySummary } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { BackupPanel } from './backup-panel'
import { DatabasePanel } from './database-panel'
import { FullCopyPanel } from './full-copy-panel'
import { RestorePanel } from './restore-panel'
import { useGate } from '../gate/gate-host'
import { useLocale } from '../i18n/locale-context'
import { PRIVACY_MESSAGES, type PrivacyMessageKey } from '../i18n/screens/privacy'
import { screenText } from '../i18n/screens/types'
import { FEED_KEY } from '../lecture/feed'
import { clearPaperEditor } from '../mains/full-paper-draft-cache'
import { clearNonGsEditor } from '../mains/non-gs-paper-draft-cache'
import type { PrivacyDeleteRequest } from './privacy-delete-dialog'

export function PrivacyPanel(): React.JSX.Element {
  const { locale } = useLocale()
  const tp = (key: PrivacyMessageKey, vars?: Record<string, string | number>): string =>
    screenText(PRIVACY_MESSAGES, locale, key, vars)
  const [summary, setSummary] = useState<{ revision: number; value: PrivacySummary } | null>(null)
  const [errorKey, setErrorKey] = useState<'errorUncertain' | 'errorLoad' | null>(null)
  const [retry, setRetry] = useState(0)
  const { requestPrivacyDelete, privacyRevision, privacyPending, privacyUncertain } = useGate()
  // Every admitted deletion settles at the host, even if this route remounts.
  // Never expose counts fetched before that settlement as actionable evidence.
  const data = !privacyPending && summary?.revision === privacyRevision ? summary.value : null

  useEffect(() => {
    if (privacyPending) return
    let alive = true
    getPrivacy()
      .then((d) => {
        if (alive) {
          setSummary({ revision: privacyRevision, value: d })
          setErrorKey(null)
        }
      })
      .catch(() => {
        if (alive) {
          setSummary(null)
          setErrorKey(privacyUncertain ? 'errorUncertain' : 'errorLoad')
        }
      })
    return () => {
      alive = false
    }
  }, [privacyRevision, privacyPending, privacyUncertain, retry])

  const confirmDelete = async (id: PrivacyDeleteRequest['id']): Promise<boolean> => {
    try {
      if (id === 'local_lecture_feed') return false
      clearPaperEditor()
      clearNonGsEditor()
      await deletePrivacyCategory(id)
      return true
    } catch {
      return false
    }
  }

  // A malformed saved list is still local data and can be cleared. Never infer a lecture count.
  let lectureList: string | null = null
  let lectureStorageAvailable = true
  try {
    lectureList = localStorage.getItem(FEED_KEY)
  } catch {
    lectureStorageAvailable = false
  }

  function clearLectureList(): void {
    const expected = lectureList
    if (expected === null || !lectureStorageAvailable) return
    requestPrivacyDelete({
      id: 'local_lecture_feed',
      title: tp('lectureDeleteTitle'),
      count: 1,
      warning: tp('lectureDeleteWarning'),
      onConfirm: async () => {
        try {
          if (localStorage.getItem(FEED_KEY) !== expected) return false
          clearPaperEditor()
          clearNonGsEditor()
          localStorage.removeItem(FEED_KEY)
          return localStorage.getItem(FEED_KEY) === null
        } catch {
          return false
        }
      }
    })
  }

  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-xl font-semibold">{tp('heading')}</h2>
      {errorKey && (
        <div role="alert" className="rounded-lg border border-danger p-2 text-sm text-danger">
          {tp(errorKey)}
        </div>
      )}
      {privacyUncertain && data && (
        <p role="status" className="text-sm text-muted">
          {tp('uncertainNotice')}
        </p>
      )}
      {errorKey && !data && !privacyPending && (
        <Button
          onClick={() => {
            setErrorKey(null)
            setRetry((attempt) => attempt + 1)
          }}
        >
          {tp('retrySummary')}
        </Button>
      )}
      {data && (
        <>
          <ul aria-label={tp('storedDataAria')} className="flex flex-col">
            {data.categories.map((c) => (
              <li
                key={c.id}
                className="flex items-start justify-between gap-4 border-b border-line py-3 last:border-0"
              >
                <div className="flex flex-col gap-1">
                  <span className="font-semibold">{c.title}</span>
                  <span className="text-sm text-muted">{c.description}</span>
                  <span className="text-xs text-muted">
                    {tp('itemMeta', { count: c.count, where: c.where, retention: c.retention })}
                  </span>
                </div>
                <Button
                  aria-label={tp('deleteAria', { title: c.title })}
                  disabled={c.count === 0}
                  onClick={() =>
                    requestPrivacyDelete({
                      id: c.id,
                      title: c.title,
                      count: c.count,
                      warning: c.warning,
                      onConfirm: confirmDelete
                    })
                  }
                >
                  {tp('deleteButton')}
                </Button>
              </li>
            ))}
          </ul>
          <dl className="grid grid-cols-[8rem_1fr] gap-1 text-sm">
            <dt className="text-muted">{tp('dataFolder')}</dt>
            <dd>
              <code>{data.locations.data_dir ?? tp('inMemoryOnly')}</code>
            </dd>
            <dt className="text-muted">{tp('vaultFolder')}</dt>
            <dd>
              <code>{data.locations.vault_path ?? tp('notSet')}</code>
            </dd>
            <dt className="text-muted">{tp('libraryFolder')}</dt>
            <dd>
              <code>{data.locations.library_path ?? tp('notSet')}</code>
            </dd>
          </dl>
          <ul className="list-disc pl-5 text-sm text-muted">
            {data.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </>
      )}

      <section className="flex flex-col items-start gap-2 rounded-lg border border-line p-4">
        <h3 className="font-semibold">{tp('localLectureHeading')}</h3>
        <p className="text-sm text-muted">{tp('localLectureBody')}</p>
        <p role="status" className="text-sm text-muted">
          {!lectureStorageAvailable
            ? tp('lectureStorageUnavailable')
            : lectureList === null
              ? tp('lectureListEmpty')
              : tp('lectureListSaved')}
        </p>
        <Button disabled={lectureList === null || privacyPending} onClick={clearLectureList}>
          {tp('clearLectureList')}
        </Button>
      </section>
      <BackupPanel />
      <FullCopyPanel />
      <RestorePanel />
      <DatabasePanel />
    </Card>
  )
}
