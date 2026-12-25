import { useEffect, useRef, useState } from 'react'
import type { StudyProfileStatus, SwitchResult } from '@jarvis/shared/src/ipc-ext/study-profile'
import { Button } from '../components/ui/button'
import { formatSize, studyProfile, switchMessage } from './study-profile'

const NOTICES = {
  failed:
    'The database you switched to did not start, so JARVIS opened the one you used before. Nothing was removed.',
  unreadable:
    'JARVIS could not read which database was in use, so it opened the original one. Your other databases are listed below.',
  missing:
    'The database that was in use is not in its folder any more, so JARVIS opened another one.'
}

export function DatabasePanel(): React.JSX.Element | null {
  const api = studyProfile()
  const pending = useRef(false)
  const [status, setStatus] = useState<StudyProfileStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<SwitchResult | null>(null)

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
      setResult({ kind: 'error', message: 'Try again.' })
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const message = result && switchMessage(result)
  return (
    <section
      aria-labelledby="study-database-heading"
      className="flex flex-col items-start gap-3 rounded-lg border border-line p-4"
    >
      <h3 id="study-database-heading" className="font-semibold">
        Study database in use
      </h3>
      {status?.notice && (
        <p role="alert" className="rounded-lg border border-danger p-2 text-sm">
          {NOTICES[status.notice]}
        </p>
      )}
      <p className="text-sm text-muted">
        You can use a restored database and switch back later. Each one stays in its own folder with
        its own study history. Deleting stored data above changes only the one in use. JARVIS never
        deletes a database; you can remove one you do not need from its folder.
      </p>
      {status && (
        <ul aria-label="Study databases" className="flex w-full flex-col">
          {status.databases.map((item) => (
            <li
              key={item.id}
              className="flex items-start justify-between gap-4 border-b border-line py-3 text-sm last:border-0"
            >
              <div className="flex min-w-0 flex-col gap-1">
                <span className="font-semibold">
                  {item.id === 'original' ? 'Original database' : 'Restored database'}
                  {item.inUse ? ' (in use)' : item.previous ? ' (used before)' : ''}
                </span>
                <code className="break-all">{item.path}</code>
                <span className="text-muted">
                  {formatSize(item.bytes)} · last changed{' '}
                  {new Date(item.changedAt).toLocaleString()}
                </span>
              </div>
              {!item.inUse && (
                <Button
                  className="shrink-0"
                  aria-label={`Use the database last changed ${new Date(item.changedAt).toLocaleString()}`}
                  disabled={busy}
                  onClick={() => void run(() => api.use(item.id))}
                >
                  {item.previous ? 'Switch back' : 'Use this one'}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <Button disabled={busy} onClick={() => void run(() => api.useRestored('choose'))}>
        Choose a restored database
      </Button>
      {busy && (
        <p role="status" className="text-sm text-muted">
          Waiting for your choice or checking the database…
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
