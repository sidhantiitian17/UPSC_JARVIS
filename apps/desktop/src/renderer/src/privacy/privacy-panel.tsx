import { useEffect, useState } from 'react'
import { deletePrivacyCategory, getPrivacy, type PrivacySummary } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { BackupPanel } from './backup-panel'
import { DatabasePanel } from './database-panel'
import { FullCopyPanel } from './full-copy-panel'
import { RestorePanel } from './restore-panel'
import { useGate } from '../gate/gate-host'
import { FEED_KEY } from '../lecture/feed'
import { clearPaperEditor } from '../mains/full-paper-draft-cache'
import { clearNonGsEditor } from '../mains/non-gs-paper-draft-cache'
import type { PrivacyDeleteRequest } from './privacy-delete-dialog'

export function PrivacyPanel(): React.JSX.Element {
  const [summary, setSummary] = useState<{ revision: number; value: PrivacySummary } | null>(null)
  const [error, setError] = useState<string | null>(null)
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
          setError(null)
        }
      })
      .catch(() => {
        if (alive) {
          setSummary(null)
          setError(
            privacyUncertain
              ? 'Could not confirm the deletion outcome. Refresh the stored-data summary before trying again.'
              : 'Could not load the privacy summary. Is the local service running?'
          )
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
      title: 'local lecture list',
      count: 1,
      warning:
        'This removes the entire saved lecture list from this desktop profile only. Other study data and backups are unchanged, and a list kept with another study database stays with it.',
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
      <h2 className="text-xl font-semibold">Privacy: what is stored</h2>
      {error && (
        <div role="alert" className="rounded-lg border border-danger p-2 text-sm text-danger">
          {error}
        </div>
      )}
      {privacyUncertain && data && (
        <p role="status" className="text-sm text-muted">
          Deletion response was not confirmed. The stored-data summary has been refreshed; check the
          current counts.
        </p>
      )}
      {error && !data && !privacyPending && (
        <Button
          onClick={() => {
            setError(null)
            setRetry((attempt) => attempt + 1)
          }}
        >
          Retry summary
        </Button>
      )}
      {data && (
        <>
          <ul aria-label="Stored data" className="flex flex-col">
            {data.categories.map((c) => (
              <li
                key={c.id}
                className="flex items-start justify-between gap-4 border-b border-line py-3 last:border-0"
              >
                <div className="flex flex-col gap-1">
                  <span className="font-semibold">{c.title}</span>
                  <span className="text-sm text-muted">{c.description}</span>
                  <span className="text-xs text-muted">
                    {c.count} items · {c.where} {c.retention}
                  </span>
                </div>
                <Button
                  aria-label={`Delete ${c.title}`}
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
                  Delete
                </Button>
              </li>
            ))}
          </ul>
          <dl className="grid grid-cols-[8rem_1fr] gap-1 text-sm">
            <dt className="text-muted">Data folder</dt>
            <dd>
              <code>{data.locations.data_dir ?? 'in memory only'}</code>
            </dd>
            <dt className="text-muted">Vault folder</dt>
            <dd>
              <code>{data.locations.vault_path ?? 'not set'}</code>
            </dd>
            <dt className="text-muted">Library folder</dt>
            <dd>
              <code>{data.locations.library_path ?? 'not set'}</code>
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
        <h3 className="font-semibold">Local lecture list</h3>
        <p className="text-sm text-muted">
          Saved in this desktop profile only. A full copy includes it; the smaller study backup does
          not. Clear it separately from study history.
        </p>
        <p role="status" className="text-sm text-muted">
          {!lectureStorageAvailable
            ? 'Local lecture storage is unavailable.'
            : lectureList === null
              ? 'No saved local lecture list.'
              : 'A local lecture list is saved.'}
        </p>
        <Button disabled={lectureList === null || privacyPending} onClick={clearLectureList}>
          Clear local lecture list
        </Button>
      </section>
      <BackupPanel />
      <FullCopyPanel />
      <RestorePanel />
      <DatabasePanel />
    </Card>
  )
}
