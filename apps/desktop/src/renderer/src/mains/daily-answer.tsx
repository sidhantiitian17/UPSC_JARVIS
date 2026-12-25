import { useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import type { Attempt } from './attempt-forms'
import { ORIGIN_NAMES, PAPER_NAMES, problem } from './bank-meta'

type Daily = components['schemas']['DailyAnswer']
const PATH = '/mains/today'

const plural = (count: number, one: string): string => `${count} ${one}${count === 1 ? '' : 's'}`

/** One suggested answer a day. `attemptState` changes when an attempt starts, ends or is deleted. */
export function DailyAnswer({
  attemptState,
  disabled,
  onAttempt
}: {
  attemptState: string
  disabled: boolean
  onAttempt: (attempt: Attempt) => void
}): React.JSX.Element {
  const [daily, setDaily] = useState<Daily | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let current = true
    void api<Daily>('GET', PATH)
      .then((value) => {
        if (!value?.habit?.last_seven) throw Error('Invalid daily answer')
        if (!current) return
        setDaily(value)
        setError('')
      })
      .catch(() => {
        if (current) setError("Today's question could not load.")
      })
    return () => {
      current = false
    }
  }, [attemptState, reload])

  const run = async (work: () => Promise<void>, fallback: string): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await work()
    } catch (failure) {
      setError(problem(failure, fallback))
    } finally {
      setBusy(false)
    }
  }

  const suggestion = daily?.state === 'suggested' ? daily.suggestion : null
  const habit = daily?.habit
  return (
    <Card>
      <section aria-labelledby="mains-daily-title" className="flex flex-col gap-3">
        <h2 id="mains-daily-title" className="text-xl font-semibold">
          Today&apos;s answer
        </h2>
        {!daily && !error && <p className="text-sm text-muted">Loading today&apos;s question…</p>}
        {daily?.state === 'writing' && (
          <p className="text-sm">You have an answer in progress. Finish it below.</p>
        )}
        {daily?.state === 'done' && habit && (
          <p className="text-sm">
            Done for today: {plural(habit.written_today, 'answer')} written. The next question comes
            tomorrow; the bank below is open for more.
          </p>
        )}
        {daily?.state === 'nothing' && (
          <p className="text-sm">
            There is no question to suggest yet. Add one to the bank, import some from an official
            paper, or finish a study session so a question can be made from its topic.
          </p>
        )}
        {suggestion && (
          <>
            <p className="text-xs font-medium text-muted wrap-anywhere">
              {[
                suggestion.paper && PAPER_NAMES[suggestion.paper],
                suggestion.year,
                suggestion.topic,
                ORIGIN_NAMES[suggestion.origin]
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
            <p className="font-medium whitespace-pre-wrap wrap-anywhere">{suggestion.prompt}</p>
            <p className="text-sm text-muted">{suggestion.reason}</p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                disabled={busy || disabled}
                onClick={() =>
                  void run(
                    async () =>
                      onAttempt(
                        await api<Attempt>('POST', `${PATH}/start`, { token: suggestion.token })
                      ),
                    "Today's question could not start."
                  )
                }
              >
                Start: {suggestion.marks} marks, {suggestion.minutes} minutes,{' '}
                {suggestion.target_words} words
              </Button>
              <Button
                variant="ghost"
                disabled={busy || disabled}
                onClick={() =>
                  void run(
                    async () =>
                      setDaily(
                        await api<Daily>('POST', `${PATH}/another`, { token: suggestion.token })
                      ),
                    'Another question could not be found.'
                  )
                }
              >
                Suggest another
              </Button>
            </div>
          </>
        )}
        {habit && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-3 text-sm">
            <p>
              <strong>{plural(habit.days_in_a_row, 'day')} in a row</strong>
              <span className="text-muted">
                {' '}
                · best {habit.best_run} · {plural(habit.days_written, 'day')} in total
              </span>
            </p>
            <ol aria-label="Answers in the last seven days" className="flex gap-1">
              {habit.last_seven.map(({ day, answers }) => {
                const name = new Date(`${day}T12:00:00`).toLocaleDateString(undefined, {
                  weekday: 'long'
                })
                return (
                  <li
                    key={day}
                    title={`${name}: ${plural(answers, 'answer')}`}
                    className={`grid size-8 place-items-center rounded border text-xs ${
                      answers ? 'border-accent font-semibold text-accent' : 'border-line text-muted'
                    }`}
                  >
                    <span aria-hidden="true">{answers ? '✓' : name.slice(0, 1)}</span>
                    <span className="sr-only">{`${name}: ${plural(answers, 'answer')}`}</span>
                  </li>
                )
              })}
            </ol>
          </div>
        )}
        {error && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <p role="status">{error}</p>
            <Button variant="ghost" onClick={() => setReload((value) => value + 1)}>
              Load it again
            </Button>
          </div>
        )}
      </section>
    </Card>
  )
}
