import { useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { formatClock } from '../timer/timer-machine'
import { caNotice, caNoticeText, useCaText, type CaNotice } from '../i18n/screens/ca-core'

type ReadingWindow = components['schemas']['ReadingOut']
type Item = components['schemas']['ReadingItem']
type Review = Pick<Item, 'reviewed' | 'note'> & { reconfirm_edition?: boolean }
const READING = '/current-affairs/reading'
const RELEVANT = 2
const indiaDate = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeZone: 'Asia/Kolkata'
})

function ReviewEntry({
  item,
  busy,
  frozen,
  onSave
}: {
  item: Item
  busy: boolean
  frozen: boolean
  onSave: (item: Item, review: Review) => void
}): React.JSX.Element {
  const t = useCaText()
  const [note, setNote] = useState(item.note)
  const [reviewed, setReviewed] = useState(item.reviewed)

  return (
    <li className="py-3">
      <a
        className="break-words font-medium underline underline-offset-4"
        href={item.url}
        target="_blank"
        rel="noopener noreferrer"
      >
        {item.title}
      </a>
      <p className="mt-1 text-xs text-muted">
        {item.source_name} ·{' '}
        <time dateTime={item.published_at}>{indiaDate.format(new Date(item.published_at))}</time>
        {item.reviewed ? ` · ${t('reviewedByYou')}` : ''}
      </p>
      {item.reason && (
        <p className="mt-1 break-words text-xs text-muted">
          {t('relevance', { score: item.relevance })} · {item.reason}
        </p>
      )}
      {item.snapshot && (
        <p className="mt-1 break-words text-xs text-muted">
          {item.snapshot.topic}
          {item.snapshot.keywords.length > 0 &&
            ` · ${item.snapshot.keywords.map((keyword) => keyword.text).join(' · ')}`}
        </p>
      )}
      {!frozen && (
        <details className="mt-2">
          <summary className="cursor-pointer text-sm">{t('reviewThis')}</summary>
          <form
            className="mt-2 space-y-3"
            onSubmit={(event) => {
              event.preventDefault()
              if (!busy) onSave(item, { reviewed, note })
            }}
          >
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={reviewed}
                onChange={(event) => setReviewed(event.currentTarget.checked)}
              />
              {t('markReviewed')}
            </label>
            <label className="flex flex-col gap-1 text-sm">
              {t('privateNote')}
              <textarea
                rows={2}
                className="rounded-lg border border-line bg-app-bg p-2"
                maxLength={1000}
                value={note}
                onChange={(event) => setNote(event.currentTarget.value)}
              />
            </label>
            <p className="text-xs text-muted">{t('reviewHint')}</p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="submit"
                variant="secondary"
                disabled={busy || (reviewed === item.reviewed && note.trim() === item.note)}
              >
                {t('saveReview')}
              </Button>
              {item.reviewed && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy || !reviewed || note.trim() !== item.note}
                  onClick={() =>
                    onSave(item, { reviewed: true, note: item.note, reconfirm_edition: true })
                  }
                >
                  {t('reconfirm')}
                </Button>
              )}
            </div>
          </form>
        </details>
      )}
    </li>
  )
}

export function ReadingPanel({
  day,
  hasItems
}: {
  day: string
  hasItems: boolean
}): React.JSX.Element {
  const t = useCaText()
  const [snapshot, setSnapshot] = useState<ReadingWindow | null>(null)
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(Date.now)
  const [error, setError] = useState<CaNotice>('')
  const [showAll, setShowAll] = useState(false)
  const [confirmation, setConfirmation] = useState<'replace' | 'discard' | null>(null)
  const status = snapshot?.status

  useEffect(() => {
    let current = true
    void api<ReadingWindow | null>('GET', READING)
      .then((value) => {
        if (current) {
          setSnapshot(value)
          setReady(true)
        }
      })
      .catch(() => {
        if (current) setError(caNotice('readingLoadError'))
      })
    return () => {
      current = false
    }
  }, [])

  useEffect(() => {
    if (status !== 'active') return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [status])

  async function update(request: () => Promise<ReadingWindow | null>): Promise<void> {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      setSnapshot(await request())
      setNow(Date.now())
      setConfirmation(null)
    } catch (failure) {
      const detail =
        failure instanceof ApiError ? (failure.body as { detail?: unknown } | null)?.detail : null
      setError(typeof detail === 'string' ? detail : caNotice('readingUpdateError'))
    } finally {
      setBusy(false)
    }
  }

  const start = (): void => {
    void update(() =>
      api<ReadingWindow>('POST', READING, {
        day: day || null,
        newspaper_mode: true,
        ...(snapshot
          ? { replace_session_id: snapshot.id, replace_revision: snapshot.revision }
          : {})
      })
    )
  }

  const reviewed = (item: Item, review: Review): void => {
    if (!snapshot) return
    void update(() =>
      api<ReadingWindow>('PUT', `${READING}/review`, {
        session_id: snapshot.id,
        revision: snapshot.revision,
        source_id: item.source_id,
        url: item.url,
        ...review
      })
    )
  }

  const timeLeft = snapshot ? Math.max(0, snapshot.deadline_ms - now) : 0
  const items = snapshot?.items ?? []
  const relevant = items.filter((item) => item.relevance >= RELEVANT)
  // An item with the owner's own mark or note is never hidden.
  const first = relevant.length
    ? items.filter((item) => item.relevance >= RELEVANT || item.reviewed || item.note)
    : items
  const running = status === 'active' && timeLeft > 0

  return (
    <Card role="region" aria-label={t('readingRegion')}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">{t('readingTitle')}</h2>
          <p className="mt-1 text-sm text-muted">{t('readingHelp')}</p>
        </div>
        {ready && !snapshot && (
          <Button type="button" disabled={busy || !hasItems} onClick={start}>
            {t('readingStart')}
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {caNoticeText(t, error)}
        </p>
      )}
      {snapshot && (
        <>
          <p className="mt-3 text-sm font-medium">
            {snapshot.reading_day} IST ·{' '}
            {snapshot.day ? t('digestDay', { day: snapshot.day }) : t('latestSaved')}
          </p>
          {running ? (
            <p
              className="mt-1 font-mono text-xl tabular-nums"
              role="timer"
              aria-label={t('timeRemaining')}
            >
              {formatClock(timeLeft)}
            </p>
          ) : (
            <p className="mt-1 text-sm text-muted">
              {status === 'ended' ? t('finished') : t('elapsed')}
            </p>
          )}
          <p className="mt-1 text-sm text-muted">
            {t('reviewedCount', { reviewed: snapshot.reviewed_count, total: snapshot.item_count })}
            {!running &&
              ` · ${t('skippedFrozen', { skipped: snapshot.item_count - snapshot.reviewed_count })}`}
          </p>
          <p className="mt-1 text-xs text-muted">{t('readingCredit')}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {running ? (
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void update(() =>
                    api<ReadingWindow>('POST', `${READING}/finish`, {
                      session_id: snapshot.id,
                      revision: snapshot.revision
                    })
                  )
                }
              >
                {t('finishReading')}
              </Button>
            ) : (
              <Button
                type="button"
                variant="secondary"
                disabled={busy || !hasItems}
                onClick={() => setConfirmation('replace')}
              >
                {t('newReading')}
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => setConfirmation('discard')}
            >
              {t('discardReading')}
            </Button>
          </div>
          {confirmation && (
            <div className="mt-3 rounded-lg border border-line p-3">
              <p className="text-sm">{t('removeWarning')}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="danger"
                  disabled={busy}
                  onClick={() => {
                    if (confirmation === 'replace') start()
                    else
                      void update(async () => {
                        await api<null>('DELETE', READING, {
                          session_id: snapshot.id,
                          revision: snapshot.revision,
                          confirm: true
                        })
                        return null
                      })
                  }}
                >
                  {confirmation === 'replace' ? t('replaceWindow') : t('deleteWindow')}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setConfirmation(null)}
                >
                  {t('cancel')}
                </Button>
              </div>
            </div>
          )}
          <ol className="mt-3 divide-y divide-line">
            {(showAll ? items : first).map((item) => (
              <ReviewEntry
                key={`${snapshot.id}-${item.source_id}-${item.url}`}
                item={item}
                busy={busy}
                frozen={!running}
                onSave={reviewed}
              />
            ))}
          </ol>
          {first.length < items.length && (
            <Button type="button" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
              {showAll ? t('showRelevant') : t('showAll', { count: items.length - first.length })}
            </Button>
          )}
        </>
      )}
    </Card>
  )
}
