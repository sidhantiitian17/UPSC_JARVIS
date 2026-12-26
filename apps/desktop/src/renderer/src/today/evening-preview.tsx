import { useEffect, useRef, useState } from 'react'
import { useTodayText } from '../i18n/screens/today'
import { Link } from 'react-router-dom'
import {
  getReviewQueue,
  revealReviewPreview,
  type ReviewPreview,
  type ReviewCard
} from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { reviewCardIdentity } from '../review/review-card-identity'
import { useTimer } from '../timer/timer-context'
import { TomorrowIntention } from './intention-handoff'

const MAX_CARDS = 5
type QueueSnapshot =
  | { kind: 'loading' }
  | { kind: 'error'; message: 'eveningQueueError' | 'eveningChanged' | 'eveningRecheckError' }
  | { kind: 'ready'; cards: ReviewCard[]; count: number }

export function EveningPreview({ onReview }: { onReview: () => void }): React.JSX.Element | null {
  const timer = useTimer()
  return timer.state.status === 'idle' ? <PreviewCard onReview={onReview} /> : null
}

function PreviewCard({ onReview }: { onReview: () => void }): React.JSX.Element {
  const tx = useTodayText()
  const [open, setOpen] = useState(false)
  return (
    <Card role="region" aria-label={tx('eveningHeading')}>
      <Button
        variant="ghost"
        className="w-full justify-between px-0 text-left"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {tx('eveningHeading')}
        <span aria-hidden="true">{open ? '−' : '+'}</span>
      </Button>
      {open && <PreviewBody onReview={onReview} />}
    </Card>
  )
}

function PreviewBody({ onReview }: { onReview: () => void }): React.JSX.Element {
  const tx = useTodayText()
  const [snapshot, setSnapshot] = useState<QueueSnapshot>({ kind: 'loading' })
  const [retry, setRetry] = useState(0)
  const [index, setIndex] = useState(0)
  const [revealed, setRevealed] = useState<ReviewPreview | null>(null)
  const [checking, setChecking] = useState(false)
  const generation = useRef(0)
  const revealPending = useRef(false)
  useEffect(() => {
    let alive = true
    getReviewQueue()
      .then((queue) => {
        if (alive)
          setSnapshot({ kind: 'ready', cards: queue.slice(0, MAX_CARDS), count: queue.length })
      })
      .catch(() => {
        if (alive) setSnapshot({ kind: 'error', message: 'eveningQueueError' })
      })
    return () => {
      alive = false
      // Intentionally invalidate the latest request token, not a captured DOM reference.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      generation.current++
    }
  }, [retry])

  const card = snapshot.kind === 'ready' ? snapshot.cards[index] : undefined
  const recordedAnswer = card && revealed ? card.options[revealed.answer_index] : undefined
  const reveal = async (): Promise<void> => {
    if (!card || revealPending.current || revealed) return
    revealPending.current = true
    const ticket = ++generation.current
    setChecking(true)
    try {
      const current = (await getReviewQueue()).filter((item) => item.card_id === card.card_id)
      if (ticket !== generation.current) return
      if (current.length !== 1 || reviewCardIdentity(current[0]) !== reviewCardIdentity(card)) {
        setRevealed(null)
        setSnapshot({
          kind: 'error',
          message: 'eveningChanged'
        })
        return
      }
      const reveal = await revealReviewPreview(card.card_id, card.revision)
      if (ticket !== generation.current) return
      setRevealed(reveal)
    } catch {
      if (ticket === generation.current) {
        setRevealed(null)
        setSnapshot({
          kind: 'error',
          message: 'eveningRecheckError'
        })
      }
    } finally {
      if (ticket === generation.current) {
        revealPending.current = false
        setChecking(false)
      }
    }
  }
  return (
    <div className="mt-3 space-y-4 border-t border-line pt-4">
      <p className="text-sm text-muted">{tx('eveningHint')}</p>
      {snapshot.kind === 'loading' && <p role="status">{tx('eveningLoading')}</p>}
      {snapshot.kind === 'error' && (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-danger">
            {tx(snapshot.message)}
          </p>
          <Button
            onClick={() => {
              setSnapshot({ kind: 'loading' })
              setIndex(0)
              setRevealed(null)
              setRetry((n) => n + 1)
            }}
          >
            {tx('eveningRetry')}
          </Button>
        </div>
      )}
      {snapshot.kind === 'ready' && snapshot.cards.length === 0 && <p>{tx('eveningEmpty')}</p>}
      {snapshot.kind === 'ready' && snapshot.cards.length > 0 && (
        <p className="text-sm text-muted">
          {tx('eveningCount', { preview: snapshot.cards.length, count: snapshot.count })}
        </p>
      )}
      {card && (
        <div className="space-y-3 rounded-lg border border-line p-3">
          <p className="text-sm text-muted">{tx('eveningCard', { index: index + 1 })}</p>
          <p className="font-medium">{card.stem}</p>
          <ul className="space-y-1 text-sm">
            {card.options.map((option, i) => (
              <li key={i}>{option}</li>
            ))}
          </ul>
          {checking && (
            <p role="status" className="text-sm text-muted">
              {tx('eveningRecheck')}
            </p>
          )}
          {!revealed ? (
            <Button disabled={checking} onClick={() => void reveal()}>
              {tx('eveningReveal')}
            </Button>
          ) : (
            <>
              <div className="space-y-1 border-t border-line pt-3">
                <p className="font-medium">
                  {recordedAnswer === undefined
                    ? tx('recordedUnavailable')
                    : tx('recordedAnswer', { answer: recordedAnswer })}
                </p>
                {revealed.explanation && <p className="text-sm">{revealed.explanation}</p>}
                {revealed.source_quote && (
                  <blockquote className="border-l-2 border-line pl-3 text-sm text-muted">
                    {revealed.source_quote}
                  </blockquote>
                )}
                {card.pyq_source && (
                  <p className="text-sm">
                    {tx('eveningPaper', {
                      year: card.pyq_source.year,
                      paper: card.pyq_source.paper,
                      number: card.pyq_source.number,
                      page: card.pyq_source.page
                    })}{' '}
                    <Link
                      className="text-info underline underline-offset-2"
                      to={`/pyq/question/${encodeURIComponent(card.pyq_source.question_id)}?revision=${encodeURIComponent(card.pyq_source.revision)}`}
                    >
                      {tx('eveningOriginal')}
                    </Link>
                  </p>
                )}
              </div>
              <Button
                onClick={() => {
                  setIndex((n) => n + 1)
                  setRevealed(null)
                }}
              >
                {snapshot.kind === 'ready' && index + 1 >= snapshot.cards.length
                  ? tx('finishPreview')
                  : tx('nextPreview')}
              </Button>
            </>
          )}
        </div>
      )}
      {snapshot.kind === 'ready' && snapshot.cards.length > 0 && !card && (
        <p role="status">{tx('eveningEnded')}</p>
      )}
      <Button onClick={onReview}>{tx('eveningReview')}</Button>
      <TomorrowIntention />
    </div>
  )
}
