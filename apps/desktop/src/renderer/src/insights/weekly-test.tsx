import { useEffect, useId, useRef, useState } from 'react'
import {
  getWeeklyTest,
  saveWeeklyTestDraft,
  submitWeeklyTest,
  type WeeklyTest as WeeklyTestData
} from '../api/client'
import { Button } from '../components/ui/button'
import { useGate } from '../gate/gate-host'
import { useTimer } from '../timer/timer-context'

/**
 * M5.6 weekly consolidation test. Opening it lazily creates this ISO week's
 * snapshot on the sidecar; viewing Insights alone creates nothing. The pool
 * fills to 30 from due cards then source-checked cardless questions, and a short
 * pool is stated honestly instead of being padded with filler.
 */
export function WeeklyTest(): React.JSX.Element {
  const activeTimer = useTimer().state.status !== 'idle'
  const { annotationsLocked } = useGate()
  if (activeTimer || annotationsLocked) {
    return (
      <section aria-label="Weekly consolidation test" className="mt-4 border-t border-line pt-4">
        <h3 className="font-semibold">Weekly consolidation test</h3>
        <p className="mt-1 text-sm text-muted">
          Available when your timer and recall gate are clear.
        </p>
      </section>
    )
  }
  return <WeeklyTestPanel />
}

function WeeklyTestPanel(): React.JSX.Element {
  const [test, setTest] = useState<WeeklyTestData | null>(null)
  const [answers, setAnswers] = useState<Record<number, number>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const group = useId()
  const pending = useRef(false)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const resultRef = useRef<HTMLParagraphElement>(null)

  // The Open/Submit buttons unmount on success; move focus to the heading /
  // result instead of dropping it to <body>.
  useEffect(() => {
    if (!test) return
    if (test.status === 'submitted') resultRef.current?.focus()
    else headingRef.current?.focus()
  }, [test?.id, test?.status])

  async function open(): Promise<void> {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError(null)
    try {
      const opened = await getWeeklyTest()
      setTest(opened)
      // Restore any saved draft answers (survives an app restart).
      setAnswers(
        Object.fromEntries(opened.draft_answers.map((a) => [a.question_id, a.chosen_index]))
      )
    } catch {
      setError('Could not open this week’s test.')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  async function submit(): Promise<void> {
    if (!test || pending.current) return
    pending.current = true
    setBusy(true)
    setError(null)
    try {
      setTest(
        await submitWeeklyTest(
          Object.entries(answers).map(([questionId, chosen]) => ({
            question_id: Number(questionId),
            chosen_index: chosen
          }))
        )
      )
    } catch {
      setError('Could not submit this week’s test. Your answers were not stored.')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const submitted = test?.status === 'submitted'
  return (
    <section aria-label="Weekly consolidation test" className="mt-4 border-t border-line pt-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-lg">
          <h3 ref={headingRef} tabIndex={-1} className="font-semibold">
            Weekly consolidation test
          </h3>
          <p className="mt-1 text-sm text-muted">
            One test per week, up to 30 mixed questions from your due cards and other recorded,
            source-checked questions. Practice score only — no scheduling ratings, study credit or
            XP. Answers are saved as a draft on this device until you submit.
          </p>
        </div>
        {!test && (
          <Button disabled={busy} onClick={open}>
            {busy ? 'Opening…' : 'Open this week’s test'}
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      )}
      {test && (
        <div className="mt-3 space-y-3">
          <p className="text-sm text-muted">
            {test.week_key} · week of {test.week_start} · {test.pools.due} due ·{' '}
            {test.pools.verified} source-checked
          </p>
          <p className="text-sm font-medium">{test.message}</p>
          {submitted && test.result && (
            <p ref={resultRef} tabIndex={-1} role="status" className="font-medium">
              {test.result.correct} of {test.result.total} correct in this week’s practice test.{' '}
              {test.result.answered} answered · {test.result.skipped} skipped
              {test.result.excluded > 0 &&
                ` · ${test.result.excluded} excluded because the recorded question changed`}
              .
            </p>
          )}
          {test.items.map((item) => (
            <fieldset key={item.question_id} className="border-l-2 border-accent bg-surface-2 p-4">
              <legend className="px-1 text-sm text-muted">
                Question {item.position + 1} of {test.total} ·{' '}
                {item.pool === 'due' ? 'due card' : 'source-checked question'} —{' '}
                <span className="text-base font-semibold text-text">{item.stem}</span>
              </legend>
              <div className="my-2 space-y-2">
                {item.options.map((option, position) => (
                  <label key={position} className="flex min-h-11 cursor-pointer items-center gap-2">
                    <input
                      type="radio"
                      name={`${group}-${item.question_id}`}
                      disabled={submitted || busy}
                      checked={
                        submitted
                          ? item.chosen_index === position
                          : answers[item.question_id] === position
                      }
                      onChange={() => {
                        const next = { ...answers, [item.question_id]: position }
                        setAnswers(next)
                        void saveWeeklyTestDraft(
                          Object.entries(next).map(([questionId, chosen]) => ({
                            question_id: Number(questionId),
                            chosen_index: chosen
                          }))
                        ).catch(() =>
                          setError('Draft answers could not be saved on this device.')
                        )
                      }}
                    />
                    {option}
                  </label>
                ))}
              </div>
              {submitted && item.excluded && (
                <p className="text-sm text-muted">
                  Excluded from the score: the recorded question changed after this test was
                  created.
                </p>
              )}
              {submitted && !item.excluded && item.answer_index != null && (
                <div className="space-y-1 border-t border-line pt-2 text-sm">
                  <p className="font-semibold">
                    {item.correct
                      ? 'Correct.'
                      : item.chosen_index === null
                        ? 'Skipped.'
                        : 'Incorrect.'}{' '}
                    Recorded answer: {item.options[item.answer_index]}
                  </p>
                  {item.explanation && (
                    <p>Saved explanation (unreviewed): {item.explanation}</p>
                  )}
                  {item.source_quote && (
                    <blockquote className="text-muted">{item.source_quote}</blockquote>
                  )}
                </div>
              )}
            </fieldset>
          ))}
          {!submitted && test.total > 0 && (
            <Button disabled={busy} onClick={submit}>
              {busy ? 'Submitting…' : 'Submit weekly test'}
            </Button>
          )}
          {!submitted && test.total === 0 && (
            <p className="text-sm text-muted">
              Study and review a little first — next week’s test will use what is recorded by then.
            </p>
          )}
        </div>
      )}
    </section>
  )
}
