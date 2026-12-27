import { usePracticeText, type PracticeKey } from '../i18n/screens/insights-practice'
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
  const t = usePracticeText()
  const activeTimer = useTimer().state.status !== 'idle'
  const { annotationsLocked } = useGate()
  if (activeTimer || annotationsLocked) {
    return (
      <section aria-label={t('testTitle')} className="mt-4 border-t border-line pt-4">
        <h3 className="font-semibold">{t('testTitle')}</h3>
        <p className="mt-1 text-sm text-muted">{t('timerBlocked')}</p>
      </section>
    )
  }
  return <WeeklyTestPanel />
}

function WeeklyTestPanel(): React.JSX.Element {
  const t = usePracticeText()
  const [test, setTest] = useState<WeeklyTestData | null>(null)
  const [answers, setAnswers] = useState<Record<number, number>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<PracticeKey | null>(null)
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
      setError('testOpenError')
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
      setError('testSubmitError')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const submitted = test?.status === 'submitted'
  return (
    <section aria-label={t('testTitle')} className="mt-4 border-t border-line pt-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-lg">
          <h3 ref={headingRef} tabIndex={-1} className="font-semibold">
            {t('testTitle')}
          </h3>
          <p className="mt-1 text-sm text-muted">{t('testHint')}</p>
        </div>
        {!test && (
          <Button disabled={busy} onClick={open}>
            {busy ? t('testOpening') : t('testOpen')}
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {t(error)}
        </p>
      )}
      {test && (
        <div className="mt-3 space-y-3">
          <p className="text-sm text-muted">
            {t('testPools', {
              week: test.week_key,
              date: test.week_start,
              due: test.pools.due,
              verified: test.pools.verified
            })}
          </p>
          <p className="text-sm font-medium">{test.message}</p>
          {submitted && test.result && (
            <p ref={resultRef} tabIndex={-1} role="status" className="font-medium">
              {t('testResult', {
                correct: test.result.correct,
                total: test.result.total,
                answered: test.result.answered,
                skipped: test.result.skipped
              })}
              {test.result.excluded > 0 && t('testResultExcluded', { count: test.result.excluded })}
              .
            </p>
          )}
          {test.items.map((item) => (
            <fieldset key={item.question_id} className="border-l-2 border-accent bg-surface-2 p-4">
              <legend className="px-1 text-sm text-muted">
                {t('testQuestion', { position: item.position + 1, total: test.total })} ·{' '}
                {item.pool === 'due' ? t('testDue') : t('testSource')} —{' '}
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
                        ).catch(() => setError('testDraftError'))
                      }}
                    />
                    {option}
                  </label>
                ))}
              </div>
              {submitted && item.excluded && (
                <p className="text-sm text-muted">{t('testExcluded')}</p>
              )}
              {submitted && !item.excluded && item.answer_index != null && (
                <div className="space-y-1 border-t border-line pt-2 text-sm">
                  <p className="font-semibold">
                    {item.correct
                      ? t('correct')
                      : item.chosen_index === null
                        ? t('skipped')
                        : t('incorrect')}{' '}
                    {t('recordedAnswer', { answer: item.options[item.answer_index] })}
                  </p>
                  {item.explanation && <p>{t('testExplanation', { text: item.explanation })}</p>}
                  {item.source_quote && (
                    <blockquote className="text-muted">{item.source_quote}</blockquote>
                  )}
                </div>
              )}
            </fieldset>
          ))}
          {!submitted && test.total > 0 && (
            <Button disabled={busy} onClick={submit}>
              {busy ? t('testSubmitting') : t('testSubmit')}
            </Button>
          )}
          {!submitted && test.total === 0 && <p className="text-sm text-muted">{t('testEmpty')}</p>}
        </div>
      )}
    </section>
  )
}
