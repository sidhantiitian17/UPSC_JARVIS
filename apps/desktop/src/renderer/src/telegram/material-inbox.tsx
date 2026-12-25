import { useCallback, useEffect, useState } from 'react'
import { reason } from '../api/library-folder'
import { dispatchBackgroundTask } from '../background-progress/progress-context'
import {
  decideMaterial,
  getMaterial,
  getMaterialPreview,
  type TelegramMaterial
} from '../api/telegram'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

const POLL_MS = 10_000

function size(bytes: number): string {
  return bytes < 1 << 20
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1 << 20)).toFixed(1)} MB`
}

type Lists = { fresh: TelegramMaterial[]; moving: TelegramMaterial[]; saved: TelegramMaterial[] }

/** New files from chosen channels. Hidden while there is nothing to decide or follow. */
export function MaterialInbox(): React.JSX.Element | null {
  const [lists, setLists] = useState<Lists | null>(null)
  const [skipped, setSkipped] = useState<TelegramMaterial | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (): Promise<void> => {
    const [fresh, queued, failed, saved] = await Promise.all(
      (['suggested', 'queued', 'failed', 'saved'] as const).map(getMaterial)
    )
    const now = Date.now()
    for (const item of queued) {
      dispatchBackgroundTask({
        id: `telegram:${item.id}`,
        kind: 'telegram-download',
        title: `Telegram: ${item.title}`,
        state: 'running',
        startedAt: now,
        updatedAt: now,
        current: 0,
        total: null,
        unit: 'files',
        phase: 'Waiting to download',
        closeBehavior: 'resumes'
      })
    }
    for (const item of failed) {
      dispatchBackgroundTask({
        id: `telegram:${item.id}`,
        kind: 'telegram-download',
        title: `Telegram: ${item.title}`,
        state: 'failed',
        startedAt: now,
        updatedAt: now,
        current: 0,
        total: null,
        unit: 'files',
        closeBehavior: 'resumes',
        error: item.message || undefined
      })
    }
    setLists({ fresh, moving: [...queued, ...failed], saved })
  }, [])

  useEffect(() => {
    const refresh = (): void => {
      if (!document.hidden) load().catch(() => undefined)
    }
    refresh()
    const timer = window.setInterval(refresh, POLL_MS)
    return () => window.clearInterval(timer)
  }, [load])

  const decide = async (
    item: TelegramMaterial,
    action: 'save' | 'skip' | 'restore'
  ): Promise<void> => {
    setError(null)
    try {
      await decideMaterial(item, action)
      setSkipped(action === 'skip' ? item : null)
      await load()
    } catch (e) {
      setError(reason(e, 'Could not do that. Nothing was changed.'))
      await load().catch(() => undefined) // the file itself may have changed
    }
  }

  if (!lists || (!lists.fresh.length && !lists.moving.length && !skipped)) return null
  return (
    <Card>
      <h2 className="text-xl font-semibold">New material for you</h2>
      <p className="text-sm text-muted">
        From the Telegram channels you chose. Save adds a file to your library. Skip teaches Jarvis
        what to hold back.
      </p>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {skipped && (
        <p role="status" className="mt-2 flex items-center gap-2 text-sm">
          <span className="min-w-0 break-words">Skipped {skipped.title}.</span>
          <Button variant="ghost" onClick={() => decide(skipped, 'restore')}>
            Undo
          </Button>
        </p>
      )}
      <ul aria-label="Suggested files">
        {lists.fresh.map((item) => (
          <li key={item.id} className="border-b border-line py-3 text-sm last:border-0">
            <p className="font-semibold break-words">{item.title}</p>
            <p className="text-muted">
              {item.topic} · {item.channel_title} · {size(item.size)} ·{' '}
              {new Date(item.posted_at).toLocaleDateString()}
            </p>
            {item.message && <p className="text-warning">{item.message}</p>}
            <p>{item.reason}</p>
            {item.caption && (
              <blockquote className="mt-1 border-l-2 border-line pl-3 break-words text-muted">
                {item.caption}
              </blockquote>
            )}
            <div className="mt-2 flex flex-wrap items-start gap-2">
              <Button
                variant="primary"
                aria-label={`Save ${item.title}`}
                onClick={() => decide(item, 'save')}
              >
                Save
              </Button>
              <Button aria-label={`Skip ${item.title}`} onClick={() => decide(item, 'skip')}>
                Skip
              </Button>
              <Preview key={item.file_pin} item={item} onChanged={load} />
            </div>
          </li>
        ))}
      </ul>
      {lists.moving.length > 0 && (
        <ul aria-label="Files on their way" className="mt-2 text-sm">
          {lists.moving.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-4 py-1">
              <span className="min-w-0 break-words">
                {item.title}{' '}
                <span className={item.status === 'failed' ? 'text-danger' : 'text-muted'}>
                  {item.status === 'failed' ? item.message : 'Waiting to download'}
                </span>
              </span>
              <span className="flex shrink-0">
                {item.status === 'failed' && (
                  <Button variant="ghost" onClick={() => decide(item, 'save')}>
                    Try again
                  </Button>
                )}
                <Button
                  variant="ghost"
                  onClick={() => decide(item, item.status === 'failed' ? 'skip' : 'restore')}
                >
                  {item.status === 'failed' ? 'Drop' : 'Cancel'}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {lists.saved.length > 0 && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer font-semibold">Saved: {lists.saved.length}</summary>
          <ul>
            {lists.saved.map((item) => (
              <li key={item.id} className="py-1 break-words">
                {item.title} <span className="text-muted">{item.message}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  )
}

function Preview({
  item,
  onChanged
}: {
  item: TelegramMaterial
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const [state, setState] = useState<'closed' | 'loading' | { image: string | null }>('closed')
  const [failed, setFailed] = useState<string | null>(null)

  const open = async (): Promise<void> => {
    setState('loading')
    setFailed(null)
    try {
      setState(await getMaterialPreview(item.id))
    } catch (e) {
      setFailed(reason(e, 'The preview could not be loaded.'))
      setState('closed')
      await onChanged().catch(() => undefined) // the channel may have replaced the file
    }
  }
  if (typeof state === 'object')
    return state.image ? (
      <img
        src={state.image}
        alt={`Small picture of ${item.title}`}
        className="max-h-60 rounded border border-line"
      />
    ) : (
      <p className="self-center text-muted">Telegram has no small picture of this file.</p>
    )
  return (
    <>
      <Button
        variant="ghost"
        aria-label={`Preview ${item.title}`}
        disabled={state === 'loading'}
        onClick={open}
      >
        {state === 'loading' ? 'Loading…' : 'Preview'}
      </Button>
      {failed && (
        <p role="alert" className="self-center text-danger">
          {failed}
        </p>
      )}
    </>
  )
}
