import { useReviewText, type ReviewTextKey } from '../i18n/screens/review-extra'
import { ReportWrong } from '../screens/platform-status'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ApiError,
  answerReviewCard,
  getReviewQueue,
  getShutdownQueue,
  rateReviewCard,
  type ReviewCard,
  type ReviewAnswer
} from '../api/client'
import { Button } from '../components/ui/button'
import { WeakFoundation } from '../foundations/weak-foundation'
import { useLocale } from '../i18n/locale-context'

type Phase = 'loading' | 'error' | 'empty' | 'question' | 'rate' | 'done'
const RATINGS = [
  { value: 1, label: 'again', hint: 'forgot' },
  { value: 2, label: 'hard', hint: 'struggled' },
  { value: 3, label: 'good', hint: 'recalled' },
  { value: 4, label: 'easy', hint: 'instant' }
] as const

export function ReviewSession({
  onClose,
  shutdown = false,
  onShutdownDone
}: {
  onClose: () => void
  shutdown?: boolean
  onShutdownDone?: () => void
}): React.JSX.Element {
  const { locale, t } = useLocale()
  const copy = useReviewText()
  const [phase, setPhase] = useState<Phase>('loading')
  const [cards, setCards] = useState<ReviewCard[]>([])
  const [index, setIndex] = useState(0)
  const [reveal, setReveal] = useState<ReviewAnswer | null>(null)
  const [chosen, setChosen] = useState<number | null>(null)
  const [reviewed, setReviewed] = useState(0)
  const [error, setError] = useState<{ key: ReviewTextKey } | { raw: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const [reloads, setReloads] = useState(0)
  const region = useRef<HTMLElement>(null)
  const pending = useRef(false)
  const completed = useRef<string | null>(null)

  useEffect(() => {
    let alive = true
    const request = shutdown ? getShutdownQueue() : getReviewQueue()
    request
      .then((q) => {
        if (!alive) return
        if (
          shutdown &&
          (q.length > 5 ||
            new Set(q.map((row) => row.card_id)).size !== q.length ||
            q.some((row) => row.answered_index != null))
        )
          throw new Error('invalid shutdown snapshot')
        setCards(q)
        setPhase(q.length ? 'question' : 'empty')
      })
      .catch(() => {
        if (!alive) return
        setError({ key: 'loadError' })
        setPhase('error')
      })
    return () => {
      alive = false
    }
  }, [reloads, shutdown])

  const card = cards[index]

  const choose = async (choice: number): Promise<void> => {
    if (!card || pending.current || phase !== 'question' || region.current?.closest('[inert]'))
      return
    pending.current = true
    setSaving(true)
    setChosen(choice)
    try {
      const answer = await answerReviewCard(
        card.card_id,
        choice,
        card.revision,
        card.answered_index != null,
        shutdown
      )
      if (
        typeof answer.answer_receipt !== 'string' ||
        !/^[a-f0-9]{64}$/.test(answer.answer_receipt) ||
        answer.chosen_index !== choice ||
        answer.answer_index < 0 ||
        answer.answer_index >= card.options.length ||
        answer.correct !== (answer.answer_index === choice)
      )
        throw new Error('invalid receipt')
      setReveal(answer)
      setError(null)
      setPhase('rate')
    } catch {
      setChosen(null)
      setReveal(null)
      setError(shutdown ? { key: 'freshError' } : { key: 'answerError' })
      setPhase('error')
    } finally {
      pending.current = false
      setSaving(false)
    }
  }

  const rate = useCallback(
    async (rating: 1 | 2 | 3 | 4) => {
      if (
        !card ||
        !reveal ||
        (!reveal.correct && rating !== 1) ||
        pending.current ||
        completed.current === card.revision ||
        region.current?.closest('[inert]')
      )
        return
      pending.current = true
      setSaving(true)
      try {
        await rateReviewCard(card.card_id, rating, card.revision, reveal.answer_receipt, shutdown)
        completed.current = card.revision
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) {
          const detail = (e.body as { detail?: unknown } | null)?.detail
          setError(typeof detail === 'string' ? { raw: detail } : { key: 'changedError' })
          setPhase('error')
          return
        }
        setError({ key: 'ratingError' })
        return
      } finally {
        pending.current = false
        setSaving(false)
      }
      setError(null)
      setReviewed((n) => n + 1)
      setChosen(null)
      setReveal(null)
      if (index + 1 >= cards.length) setPhase('done')
      else {
        setIndex(index + 1)
        setPhase('question')
      }
    },
    [card, reveal, index, cards.length, shutdown]
  )

  useLayoutEffect(() => {
    const scope = region.current
    const active = document.activeElement
    if (!scope || scope.closest('[inert]')) return
    if (
      active === document.body ||
      (scope.contains(active) && active instanceof HTMLElement && active.matches(':disabled'))
    ) {
      scope.focus()
    }
  }, [phase])

  const onKey = (e: React.KeyboardEvent<HTMLElement>): void => {
    const scope = region.current
    const target = e.target instanceof Element ? e.target : null
    if (
      !scope ||
      !target ||
      !scope.contains(target) ||
      !scope.contains(document.activeElement) ||
      scope.closest('[inert]') ||
      e.defaultPrevented ||
      e.repeat ||
      e.nativeEvent.isComposing ||
      e.ctrlKey ||
      e.altKey ||
      e.metaKey ||
      e.shiftKey ||
      target.closest(
        'textarea, select, input:not([type="radio"]), [contenteditable]:not([contenteditable="false"])'
      ) ||
      pending.current ||
      !/^[1-4]$/.test(e.key)
    )
      return
    const n = Number(e.key)
    if (phase === 'question') {
      e.preventDefault()
      if (card?.answered_index == null || card.answered_index === n - 1) void choose(n - 1)
    } else if (phase === 'rate') {
      e.preventDefault()
      void rate(n as 1 | 2 | 3 | 4)
    }
  }

  return (
    <section
      ref={region}
      tabIndex={-1}
      onKeyDown={onKey}
      aria-labelledby="review-session-title"
      className="mx-auto flex max-w-3xl flex-col gap-6"
    >
      <header className="flex flex-wrap items-center justify-between">
        <h2 lang={locale} id="review-session-title" className="text-2xl font-semibold">
          {shutdown ? copy('shutdown') : t('review')}
        </h2>
        {(phase === 'question' || phase === 'rate') && (
          <span className="text-sm text-muted">
            {copy('progress', { index: index + 1, total: cards.length })}
          </span>
        )}
      </header>

      {shutdown && <Button onClick={onClose}>{copy('closeShutdown')}</Button>}
      {phase === 'loading' && (
        <p lang={locale} role="status">
          {t('cardsLoading')}
        </p>
      )}
      {error && (
        <div role="alert" className="rounded-lg border border-danger p-3 text-sm text-danger">
          {'raw' in error ? error.raw : copy(error.key)}
        </div>
      )}
      {(phase === 'error' || phase === 'empty') && (
        <div className="flex flex-col items-start gap-3">
          {phase === 'empty' && <p lang={locale}>{t('reviewEmpty')}</p>}
          {phase === 'error' && !shutdown && (
            <Button
              lang={locale}
              onClick={() => {
                setError(null)
                setCards([])
                setIndex(0)
                setChosen(null)
                setReveal(null)
                setReviewed(0)
                setPhase('loading')
                completed.current = null
                setReloads((n) => n + 1)
              }}
            >
              {t('reloadReview')}
            </Button>
          )}
          <Button lang={locale} onClick={shutdown ? onShutdownDone : onClose}>
            {shutdown ? copy('continueTomorrow') : t('back')}
          </Button>
        </div>
      )}

      {(phase === 'question' || phase === 'rate') && card && (
        <div className="flex flex-col gap-4">
          <p className="text-xl">{card.stem}</p>
          <ReportWrong
            key={card.card_id}
            kind="card"
            target={String(card.card_id)}
            disabled={saving}
            onReported={() => {
              setCards([])
              setIndex(0)
              setChosen(null)
              setReveal(null)
              setPhase('loading')
              setReloads((n) => n + 1)
            }}
          />
          <div role="radiogroup" aria-label={copy('options')} className="flex flex-col gap-2">
            {card.options.map((opt, i) => (
              <label
                key={i}
                className="flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border border-line p-3 has-[:checked]:border-info"
              >
                <input
                  type="radio"
                  name="review-option"
                  aria-label={opt}
                  checked={chosen === i}
                  disabled={
                    phase === 'rate' ||
                    saving ||
                    (card.answered_index != null && card.answered_index !== i)
                  }
                  onChange={() => void choose(i)}
                />
                <span className="text-muted">{i + 1}</span>
                <span>{opt}</span>
              </label>
            ))}
          </div>

          {phase === 'question' && card.answered_index != null && (
            <Button
              lang={locale}
              disabled={saving}
              onClick={() => void choose(card.answered_index!)}
            >
              {t('resumeAnswer')}
            </Button>
          )}
          {phase === 'question' && saving && (
            <p lang={locale} role="status">
              {t('checkingAnswer')}
            </p>
          )}
          {phase === 'rate' && chosen !== null && reveal && (
            <div className="flex flex-col gap-3 rounded-lg border border-line p-4">
              <p data-testid="verdict" className="font-semibold">
                {reveal.correct
                  ? copy('correct')
                  : copy('incorrect', { answer: card.options[reveal.answer_index] })}
              </p>
              {reveal.explanation && <p>{reveal.explanation}</p>}
              {card.pyq_source && (
                <div className="flex flex-col gap-1 text-sm">
                  <p className="text-muted">
                    {copy('paper', {
                      year: card.pyq_source.year,
                      paper: card.pyq_source.paper,
                      number: card.pyq_source.number,
                      page: card.pyq_source.page
                    })}
                  </p>
                  <Link
                    lang={locale}
                    className="w-fit text-info underline underline-offset-2"
                    to={`/pyq/question/${encodeURIComponent(card.pyq_source.question_id)}?revision=${encodeURIComponent(card.pyq_source.revision)}`}
                  >
                    {t('originalPyq')}
                  </Link>
                </div>
              )}
              {reveal.source_quote && (
                <blockquote className="border-l-2 border-line pl-3 text-sm text-muted">
                  “{reveal.source_quote}”
                </blockquote>
              )}
              {!reveal.correct && <WeakFoundation source="review" id={card.question_id} />}
              {saving && (
                <p lang={locale} role="status">
                  {t('savingRating')}
                </p>
              )}
              {!reveal.correct && (
                <p lang={locale} className="text-sm text-muted">
                  {t('reviewIncorrect')}
                </p>
              )}
              <div
                role="group"
                lang={locale}
                aria-label={t('recallQuality')}
                className="flex flex-wrap items-center gap-2"
              >
                {RATINGS.map((r) => (
                  <Button
                    key={r.value}
                    variant={r.value === 3 ? 'primary' : undefined}
                    disabled={saving || (!reveal.correct && r.value !== 1)}
                    onClick={() => void rate(r.value)}
                  >
                    {t(r.label)}
                    <span className="ml-2 text-xs opacity-70">
                      {r.value} · {t(r.hint)}
                    </span>
                  </Button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {phase === 'done' && (
        <div className="flex flex-col items-start gap-3">
          <p className="text-xl">
            {copy(reviewed === 1 ? 'oneReviewed' : 'manyReviewed', { count: reviewed })}
          </p>
          <Button lang={locale} variant="primary" onClick={shutdown ? onShutdownDone : onClose}>
            {shutdown ? copy('continueTomorrow') : t('done')}
          </Button>
        </div>
      )}
    </section>
  )
}
