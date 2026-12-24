import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  getReviewQueue,
  revealReviewPreview,
  type ReviewPreview,
  type ReviewCard
} from '../api/client'
import { Button } from '../components/ui/button'
import { useGate } from '../gate/gate-host'
import { reviewCardIdentity } from '../review/review-card-identity'
import { useTimer } from '../timer/timer-context'

const CAP = 30

type Snapshot =
  | { state: 'loading' }
  | { state: 'ready'; cards: ReviewCard[] }
  | { state: 'error'; message: string }

function choiceExists(card: ReviewCard, index: number): boolean {
  return (
    Number.isInteger(index) &&
    typeof card.options[index] === 'string' &&
    Boolean(card.options[index].trim())
  )
}

/** Preserve the existing queue order. Never choose a duplicate row by accident. */
function practiceCards(queue: ReviewCard[]): ReviewCard[] {
  const ids = new Map<number, number>()
  const questions = new Map<number, number>()
  for (const card of queue) {
    ids.set(card.card_id, (ids.get(card.card_id) ?? 0) + 1)
    questions.set(card.question_id, (questions.get(card.question_id) ?? 0) + 1)
  }
  return queue
    .filter(
      (card) =>
        ids.get(card.card_id) === 1 &&
        questions.get(card.question_id) === 1 &&
        card.options.length > 1 &&
        card.options.every((_, index) => choiceExists(card, index))
    )
    .slice(0, CAP)
}

export function ConsolidationPractice(): React.JSX.Element {
  const activeTimer = useTimer().state.status !== 'idle'
  const { annotationsLocked } = useGate()
  const blocked = activeTimer || annotationsLocked
  return blocked ? (
    <section aria-label="Weekly consolidation" className="mt-4 border-t border-line pt-4">
      <h3 className="font-semibold">Weekly consolidation</h3>
      <p className="mt-1 text-sm text-muted">
        Available when your timer and recall gate are clear.
      </p>
    </section>
  ) : (
    <ConsolidationPanel />
  )
}

function ConsolidationPanel(): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <section aria-label="Weekly consolidation" className="mt-4 border-t border-line pt-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-lg">
          <h3 className="font-semibold">Weekly consolidation</h3>
          <p className="mt-1 text-sm text-muted">
            Practise up to 30 recorded questions from today’s eligible review queue. No scheduling
            ratings, study credit or XP. Served reveals only mark exposure.
          </p>
        </div>
        <Button aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Close consolidation practice' : 'Start consolidation practice'}
        </Button>
      </div>
      {open && <PracticeRound />}
    </section>
  )
}

function PracticeRound(): React.JSX.Element {
  const [snapshot, setSnapshot] = useState<Snapshot>({ state: 'loading' })
  const [index, setIndex] = useState(0)
  const [retry, setRetry] = useState(0)
  const [chosen, setChosen] = useState<number | null>(null)
  const [verified, setVerified] = useState<(ReviewCard & ReviewPreview) | null>(null)
  const [correct, setCorrect] = useState(0)
  const [checking, setChecking] = useState(false)
  const request = useRef(0)
  const pending = useRef(false)
  const region = useRef<HTMLDivElement>(null)
  const question = useRef<HTMLHeadingElement>(null)
  const verdict = useRef<HTMLParagraphElement>(null)
  const result = useRef<HTMLParagraphElement>(null)
  const optionGroup = useId()

  useEffect(() => {
    let alive = true
    void getReviewQueue()
      .then((queue) => {
        if (alive) setSnapshot({ state: 'ready', cards: practiceCards(queue) })
      })
      .catch(() => {
        if (alive)
          setSnapshot({ state: 'error', message: 'Could not load your current review queue.' })
      })
    return () => {
      alive = false
      // Invalidate the latest check if anyone leaves this preview.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      request.current++
    }
  }, [retry])

  const card = snapshot.state === 'ready' ? snapshot.cards[index] : undefined
  const finished = snapshot.state === 'ready' && snapshot.cards.length > 0 && !card

  useEffect(() => {
    if (region.current?.closest('[inert]')) return
    if (finished) result.current?.focus()
    else question.current?.focus()
  }, [card?.card_id, finished])

  useEffect(() => {
    if (verified && !region.current?.closest('[inert]')) verdict.current?.focus()
  }, [verified])

  async function check(): Promise<void> {
    if (
      !card ||
      chosen === null ||
      pending.current ||
      verified ||
      region.current?.closest('[inert]')
    )
      return
    const ticket = ++request.current
    pending.current = true
    setChecking(true)
    try {
      const fresh = (await getReviewQueue()).filter(
        (item) => item.card_id === card.card_id || item.question_id === card.question_id
      )
      if (ticket !== request.current || region.current?.closest('[inert]')) return
      if (fresh.length !== 1 || reviewCardIdentity(fresh[0]) !== reviewCardIdentity(card)) {
        setSnapshot({
          state: 'error',
          message: 'This question changed or is no longer eligible. Restart from the current queue.'
        })
        return
      }
      const revealed = await revealReviewPreview(card.card_id, card.revision)
      if (ticket !== request.current || region.current?.closest('[inert]')) return
      const checked = { ...fresh[0], ...revealed }
      setVerified(checked)
      if (chosen === revealed.answer_index) setCorrect((n) => n + 1)
    } catch {
      if (ticket === request.current) {
        setSnapshot({
          state: 'error',
          message: 'Could not recheck this question. No answer was revealed.'
        })
      }
    } finally {
      if (ticket === request.current) {
        pending.current = false
        setChecking(false)
      }
    }
  }

  function restart(): void {
    setSnapshot({ state: 'loading' })
    setIndex(0)
    setVerified(null)
    setChosen(null)
    setCorrect(0)
    setRetry((value) => value + 1)
  }

  return (
    <div ref={region} className="mt-4 space-y-3">
      {snapshot.state === 'loading' && <p role="status">Loading eligible practice cards…</p>}
      {snapshot.state === 'error' && (
        <>
          <p role="alert" className="text-danger">
            {snapshot.message}
          </p>
          <Button onClick={restart}>Restart practice</Button>
        </>
      )}
      {snapshot.state === 'ready' && (
        <p className="text-sm text-muted">
          {snapshot.cards.length} of {CAP} practice cards available.
        </p>
      )}
      {finished && (
        <p role="status" ref={result} tabIndex={-1} className="font-medium">
          {correct} of {snapshot.cards.length} correct in this practice set.
        </p>
      )}
      {snapshot.state === 'ready' && snapshot.cards.length === 0 && (
        <p className="text-sm text-muted">
          No eligible review cards under the current daily allowance.
        </p>
      )}
      {card && snapshot.state === 'ready' && (
        <div className="border-l-2 border-accent bg-surface-2 p-4">
          <p className="text-sm text-muted">
            Card {index + 1} of {snapshot.cards.length} · {card.subject}
          </p>
          <h4 ref={question} tabIndex={-1} className="mt-2 font-semibold">
            {card.stem}
          </h4>
          <fieldset disabled={checking || Boolean(verified)} className="my-3 space-y-2">
            <legend className="sr-only">Choose a practice answer</legend>
            {card.options.map((option, position) => (
              <label key={position} className="flex min-h-11 cursor-pointer items-center gap-2">
                <input
                  type="radio"
                  name={optionGroup}
                  checked={chosen === position}
                  onChange={() => setChosen(position)}
                />
                {option}
              </label>
            ))}
          </fieldset>
          {checking && (
            <p role="status" className="mb-2 text-sm text-muted">
              Checking the current queue…
            </p>
          )}
          {verified ? (
            <div className="space-y-2 border-t border-line pt-3">
              <p role="status" ref={verdict} tabIndex={-1} className="font-semibold">
                {chosen === verified.answer_index ? 'Correct.' : 'Incorrect.'} Recorded answer:{' '}
                {verified.options[verified.answer_index]}
              </p>
              {verified.explanation && <p>{verified.explanation}</p>}
              {verified.source_quote && (
                <blockquote className="text-sm text-muted">{verified.source_quote}</blockquote>
              )}
              {verified.pyq_source && (
                <Link
                  className="block text-sm text-info underline underline-offset-2"
                  to={`/pyq/question/${encodeURIComponent(verified.pyq_source.question_id)}?revision=${encodeURIComponent(verified.pyq_source.revision)}`}
                >
                  Open recorded {verified.pyq_source.year} {verified.pyq_source.paper} PYQ
                </Link>
              )}
              <Button
                onClick={() => {
                  setIndex((n) => n + 1)
                  setChosen(null)
                  setVerified(null)
                }}
              >
                {index + 1 === snapshot.cards.length ? 'Finish practice' : 'Next practice card'}
              </Button>
            </div>
          ) : (
            <Button disabled={checking || chosen === null} onClick={check}>
              Check practice answer
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
