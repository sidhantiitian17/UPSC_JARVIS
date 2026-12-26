import { useEffect, useState } from 'react'
import { useTodayText } from '../i18n/screens/today'
import { useNavigate } from 'react-router-dom'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { currentAffairsDigest } from '../api/current-affairs'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

type LocalResult<T> = { kind: 'ready'; value: T } | { kind: 'error' } | { kind: 'loading' }

function useLocalResult<T>(load: () => Promise<T>): {
  value: LocalResult<T>
  retry: () => void
} {
  const [revision, setRevision] = useState(0)
  const [snapshot, setSnapshot] = useState<{ revision: number; result: LocalResult<T> } | null>(
    null
  )
  useEffect(() => {
    let mounted = true
    void load()
      .then((value) => {
        if (mounted) setSnapshot({ revision, result: { kind: 'ready', value } })
      })
      .catch(() => {
        if (mounted) setSnapshot({ revision, result: { kind: 'error' } })
      })
    return () => {
      mounted = false
    }
  }, [load, revision])
  return {
    value: snapshot?.revision === revision ? snapshot.result : { kind: 'loading' },
    retry: () => setRevision((old) => old + 1)
  }
}

type DraftSummary = { marks: number; words: number; target: number }
type DigestSummary = { count: number; newest: string | null }
const dateInIndia = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeZone: 'Asia/Kolkata'
})

async function readDraft(): Promise<DraftSummary | null> {
  const draft = await api<components['schemas']['MainsAttemptOut'] | null>(
    'GET',
    '/mains/attempts/active'
  )
  // Keep only the metadata needed here; the answer stays in Mains Studio.
  return draft?.status === 'draft'
    ? { marks: draft.marks, words: draft.word_count, target: draft.target_words }
    : null
}

async function readDigest(): Promise<DigestSummary> {
  const digest = await currentAffairsDigest()
  return { count: digest.items.length, newest: digest.items[0]?.published_at ?? null }
}

export function StudyDesk(): React.JSX.Element {
  const tx = useTodayText()
  const navigate = useNavigate()
  const draft = useLocalResult(readDraft)
  const digest = useLocalResult(readDigest)
  const savedDraft = draft.value.kind === 'ready' ? draft.value.value : null
  const savedDigest = digest.value.kind === 'ready' ? digest.value.value : null
  const publication = savedDigest?.newest
  const formatted =
    publication && Number.isFinite(Date.parse(publication))
      ? dateInIndia.format(new Date(publication))
      : null

  return (
    <section aria-labelledby="study-desk-title" className="flex flex-col gap-3">
      <div>
        <h2 id="study-desk-title" className="text-xl font-semibold">
          {tx('deskHeading')}
        </h2>
        <p className="text-sm text-muted">{tx('deskHint')}</p>
      </div>
      <Card className="divide-y divide-line">
        <article
          aria-label={tx('mainsPractice')}
          className="flex flex-wrap items-start justify-between gap-3 pb-4"
        >
          <div className="min-w-0 flex-[1_1_14rem]">
            <h3 className="font-semibold">{tx('mainsPractice')}</h3>
            {draft.value.kind === 'loading' && (
              <p role="status" className="mt-1 text-sm text-muted">
                {tx('draftChecking')}
              </p>
            )}
            {draft.value.kind === 'error' && (
              <p role="alert" className="mt-1 text-sm text-muted">
                {tx('draftReadError')}
              </p>
            )}
            {draft.value.kind === 'ready' &&
              (savedDraft ? (
                <p className="mt-1 text-sm">
                  {tx('draftMarks', { marks: savedDraft.marks })}{' '}
                  <span className="text-muted">
                    {tx('draftWords', { words: savedDraft.words, target: savedDraft.target })}
                  </span>
                </p>
              ) : (
                <p className="mt-1 text-sm text-muted">{tx('noDraft')}</p>
              ))}
          </div>
          {draft.value.kind === 'error' ? (
            <Button className="shrink-0" onClick={draft.retry}>
              {tx('retryDraft')}
            </Button>
          ) : (
            <Button className="shrink-0" onClick={() => navigate('/mains')}>
              {tx(savedDraft ? 'resumeDraft' : 'openMains')}
            </Button>
          )}
        </article>
        <article
          aria-label={tx('caSnapshots')}
          className="flex flex-wrap items-start justify-between gap-3 pt-4"
        >
          <div className="min-w-0 flex-[1_1_14rem]">
            <h3 className="font-semibold">{tx('caLabel')}</h3>
            <p className="mt-1 text-sm text-muted">{tx('caHint')}</p>
            {digest.value.kind === 'loading' && (
              <p role="status" className="mt-1 text-sm text-muted">
                {tx('caLoading')}
              </p>
            )}
            {digest.value.kind === 'error' && (
              <p role="alert" className="mt-1 text-sm text-muted">
                {tx('caError')}
              </p>
            )}
            {savedDigest &&
              (savedDigest.count ? (
                <div className="mt-1 text-sm">
                  <p>
                    {tx(savedDigest.count === 1 ? 'oneHeadline' : 'headlinesCount', {
                      count: savedDigest.count
                    })}
                  </p>
                  <p className="text-muted">
                    {tx('latestPub')}{' '}
                    {formatted ? (
                      <time dateTime={publication ?? undefined}>{formatted}</time>
                    ) : (
                      tx('dateUnknown')
                    )}
                  </p>
                </div>
              ) : (
                <p className="mt-1 text-sm text-muted">{tx('caEmpty')}</p>
              ))}
          </div>
          {digest.value.kind === 'error' ? (
            <Button className="shrink-0" onClick={digest.retry}>
              {tx('caRetry')}
            </Button>
          ) : (
            <Button className="shrink-0" onClick={() => navigate('/ca')}>
              {tx('openCA')}
            </Button>
          )}
        </article>
      </Card>
    </section>
  )
}
