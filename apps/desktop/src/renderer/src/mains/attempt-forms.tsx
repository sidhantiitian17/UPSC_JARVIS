import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { Button } from '../components/ui/button'
import { formatClock } from '../timer/timer-machine'
import { ValueBank } from './value-bank'
import { OcrPreview } from './ocr-preview'
import { SociologyAnswerScaffold } from './sociology-answer-scaffold'
import { appendSociologyDraft, sociologyRemaining } from './sociology-scaffold-guide'

export type Attempt = components['schemas']['MainsAttemptOut']
const field = 'mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm'
const AUTOSAVE_MS = 5000

export function StartPractice({
  busy,
  onStart
}: {
  busy: boolean
  onStart: (prompt: string, marks: 10 | 15) => void
}): React.JSX.Element {
  const [prompt, setPrompt] = useState('')
  const [marks, setMarks] = useState<10 | 15>(10)
  return (
    <form
      className="mt-4 flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (prompt.trim()) onStart(prompt.trim(), marks)
      }}
    >
      <label className="text-sm font-medium" htmlFor="mains-prompt">
        Your prompt
        <textarea
          id="mains-prompt"
          className={field}
          rows={3}
          maxLength={2000}
          required
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
        />
      </label>
      <label className="text-sm font-medium" htmlFor="mains-mark-target">
        Practice format
        <select
          id="mains-mark-target"
          className={field}
          value={marks}
          onChange={(event) => setMarks(event.target.value === '10' ? 10 : 15)}
        >
          <option value={10}>10-mark format · 7 minutes · 150 words</option>
          <option value={15}>15-mark format · 11 minutes · 250 words</option>
        </select>
      </label>
      <Button
        className="self-start"
        variant="primary"
        type="submit"
        disabled={busy || !prompt.trim()}
      >
        Start practice
      </Button>
    </form>
  )
}

export function DraftAnswer({
  attempt,
  busy,
  onSave,
  onAutosave
}: {
  attempt: Attempt
  busy: boolean
  onSave: (answer: string, submit: boolean) => void
  /** quiet save of the current text; the caller ignores it when nothing changed */
  onAutosave: (attemptId: number, answer: string) => void
}): React.JSX.Element {
  const [answer, setAnswer] = useState(attempt.answer)
  const latest = useRef(answer)
  const autosave = useRef(onAutosave)
  useEffect(() => {
    latest.current = answer
    autosave.current = onAutosave
  })
  useEffect(() => {
    const id = attempt.id
    const interval = window.setInterval(() => autosave.current(id, latest.current), AUTOSAVE_MS)
    return () => {
      window.clearInterval(interval)
      // Leaving the screen keeps what was typed since the last tick.
      autosave.current(id, latest.current)
    }
  }, [attempt.id])
  const [now, setNow] = useState(() => Date.now())
  const remaining = Math.max(0, attempt.deadline_ms - now)
  const running = remaining > 0
  const wordCount = answer.trim() ? answer.trim().split(/\s+/).length : 0

  useEffect(() => {
    if (!running) return
    const interval = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(interval)
  }, [running])

  return (
    <div className="mt-3 flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line pb-3">
        <p className="text-sm text-muted">
          {attempt.marks}-mark format · target {attempt.target_words} words
        </p>
        <output role="timer" aria-label="Time remaining" className="font-semibold tabular-nums">
          {formatClock(remaining)}
        </output>
      </div>
      {!running && (
        <p role="status" className="text-sm">
          Time is up. You can still keep writing; late submission is recorded.
        </p>
      )}
      <label className="text-sm font-medium" htmlFor="mains-answer">
        Your answer
        <textarea
          id="mains-answer"
          aria-label="Your answer"
          className={field}
          rows={8}
          maxLength={16_000}
          value={answer}
          disabled={busy}
          onChange={(event) => setAnswer(event.target.value)}
        />
      </label>
      <SociologyAnswerScaffold
        key={attempt.id}
        prompt={attempt.prompt}
        disabled={busy}
        remaining={sociologyRemaining(answer)}
        draft={answer}
        onGroundedAppend={(text, expectedDraft) =>
          setAnswer((previous) =>
            previous === expectedDraft ? appendSociologyDraft(previous, text) : previous
          )
        }
        onAppend={(text) => setAnswer((previous) => appendSociologyDraft(previous, text))}
      />
      <OcrPreview key={`ocr:${attempt.id}`} draft={answer} disabled={busy} onUse={setAnswer} />
      <ValueBank
        disabled={busy}
        remaining={16000 - answer.length}
        onInsert={(text) =>
          setAnswer((previous) =>
            previous.length + text.length <= 16000 ? previous + text : previous
          )
        }
      />
      <p className="text-sm text-muted">
        {wordCount}/{attempt.target_words} words · Your draft is saved on this PC as you write.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="primary"
          disabled={busy || !answer.trim()}
          onClick={() => onSave(answer, true)}
        >
          Finish answer
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={busy || answer === attempt.answer}
          onClick={() => onSave(answer, false)}
        >
          Save draft
        </Button>
      </div>
    </div>
  )
}

export function SelfReview({
  attempt,
  busy,
  onReview
}: {
  attempt: Attempt
  busy: boolean
  onReview: (ratings: Record<string, number>, note: string) => void
}): React.JSX.Element {
  const [ratings, setRatings] = useState<Record<string, number>>({})
  const [note, setNote] = useState('')
  const complete = attempt.rubric.criteria.every(({ id }) => Number.isInteger(ratings[id]))
  const review = attempt.review as
    (NonNullable<typeof attempt.review> & { deduction_pct?: number }) | null
  const penalty =
    (attempt.rubric as typeof attempt.rubric & { late_penalty_pct?: number }).late_penalty_pct ?? 0
  return (
    <div className="mt-3 flex flex-col gap-3">
      <p className="text-sm text-muted">
        {attempt.word_count}/{attempt.target_words} words ·{' '}
        {attempt.late ? 'Submitted after the time limit' : 'Submitted within the time limit'}.
      </p>
      {attempt.late && penalty > 0 && (
        <p className="text-sm text-muted">
          This attempt’s saved rubric has a late deduction of up to {penalty} percentage points.
        </p>
      )}
      <p className="whitespace-pre-wrap break-words rounded-lg border border-line bg-surface-2 p-3 text-sm">
        {attempt.answer}
      </p>
      {review ? (
        <>
          <p className="font-semibold" role="status">
            {review.label}: {review.score_pct}%
          </p>
          <p className="text-sm text-muted">
            Based on your ratings, not official or predicted UPSC marks.
          </p>
          {!!review.deduction_pct && (
            <p className="text-sm text-muted">
              Late deduction applied: {review.deduction_pct} percentage points.
            </p>
          )}
          {review.note && <p className="whitespace-pre-wrap break-words text-sm">{review.note}</p>}
        </>
      ) : (
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            if (complete) onReview(ratings, note)
          }}
        >
          <fieldset disabled={busy} className="flex flex-col gap-2">
            <legend className="font-semibold">Self-review</legend>
            <p className="mt-1 text-sm text-muted">
              Rate your own answer to make a practice score, not an exam prediction.
            </p>
            {attempt.rubric.criteria.map((criterion) => (
              <div
                className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2"
                key={criterion.id}
              >
                <div className="text-sm">
                  <label htmlFor={`mains-rate-${criterion.id}`} className="font-medium">
                    {criterion.title}
                  </label>
                  <p id={`mains-rate-guide-${criterion.id}`} className="text-muted">
                    {criterion.guide}
                  </p>
                </div>
                <select
                  id={`mains-rate-${criterion.id}`}
                  aria-describedby={`mains-rate-guide-${criterion.id}`}
                  className="rounded-lg border border-line bg-surface px-2 py-1 text-sm"
                  value={ratings[criterion.id] ?? ''}
                  onChange={(event) =>
                    setRatings((previous) => ({
                      ...previous,
                      [criterion.id]: event.target.value ? Number(event.target.value) : Number.NaN
                    }))
                  }
                >
                  <option value="">Select rating</option>
                  <option value={0}>0 · Not addressed</option>
                  <option value={1}>1 · Weak</option>
                  <option value={2}>2 · Developing</option>
                  <option value={3}>3 · Sound</option>
                  <option value={4}>4 · Strong</option>
                </select>
              </div>
            ))}
          </fieldset>
          <label className="text-sm font-medium" htmlFor="mains-next-improvement">
            Next improvement
            <textarea
              id="mains-next-improvement"
              className={field}
              rows={2}
              maxLength={1000}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
          <Button
            className="self-start"
            variant="primary"
            type="submit"
            disabled={!complete || busy}
          >
            Save self-review
          </Button>
        </form>
      )}
    </div>
  )
}
