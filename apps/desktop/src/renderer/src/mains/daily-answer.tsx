import { useLocale } from '../i18n/locale-context'
import { MAINS_DAILY_MESSAGES, type MainsDailyMessageKey } from '../i18n/screens/mains-daily'
import { screenText } from '../i18n/screens/types'
import { useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import type { Attempt } from './attempt-forms'
import { PAPER_NAMES, type BankOrigin } from './bank-meta'

type Daily = components['schemas']['DailyAnswer']
const PATH = '/mains/today'

const ORIGIN_COPY: Record<BankOrigin, MainsDailyMessageKey> = {
  owner: 'dailyOwner',
  'official-pdf': 'dailyOfficial',
  generated: 'dailyGenerated'
}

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
  const { locale } = useLocale()
  const m = (key: MainsDailyMessageKey, vars?: Record<string, string | number>): string =>
    screenText(MAINS_DAILY_MESSAGES, locale, key, vars)
  const [daily, setDaily] = useState<Daily | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ key: MainsDailyMessageKey } | { text: string } | null>(null)
  const errorText = error === null ? '' : 'text' in error ? error.text : m(error.key)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let current = true
    void api<Daily>('GET', PATH)
      .then((value) => {
        if (!value?.habit?.last_seven) throw Error('Invalid daily answer')
        if (!current) return
        setDaily(value)
        setError(null)
      })
      .catch(() => {
        if (current) setError({ key: 'dailyLoadError' })
      })
    return () => {
      current = false
    }
  }, [attemptState, reload])

  const run = async (work: () => Promise<void>, fallback: MainsDailyMessageKey): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await work()
    } catch (failure) {
      const detail =
        failure instanceof ApiError ? (failure.body as { detail?: unknown } | null)?.detail : null
      setError(typeof detail === 'string' ? { text: detail } : { key: fallback })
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
          {m('dailyHeading')}
        </h2>
        {!daily && !errorText && <p className="text-sm text-muted">{m('dailyLoading')}</p>}
        {daily?.state === 'writing' && <p className="text-sm">{m('dailyWriting')}</p>}
        {daily?.state === 'done' && habit && (
          <p className="text-sm">
            {m(habit.written_today === 1 ? 'dailyDoneOne' : 'dailyDoneMore', {
              count: habit.written_today
            })}
          </p>
        )}
        {daily?.state === 'nothing' && <p className="text-sm">{m('dailyNothing')}</p>}
        {suggestion && (
          <>
            <p className="text-xs font-medium text-muted wrap-anywhere">
              {[
                suggestion.paper && PAPER_NAMES[suggestion.paper],
                suggestion.year,
                suggestion.topic,
                m(ORIGIN_COPY[suggestion.origin])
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
                    'dailyStartError'
                  )
                }
              >
                {m('dailyStart', {
                  marks: suggestion.marks,
                  minutes: suggestion.minutes,
                  words: suggestion.target_words
                })}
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
                    'dailyAnotherError'
                  )
                }
              >
                {m('dailyAnother')}
              </Button>
            </div>
          </>
        )}
        {habit && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-3 text-sm">
            <p>
              <strong>
                {m(habit.days_in_a_row === 1 ? 'dailyStreakOne' : 'dailyStreakMore', {
                  days: habit.days_in_a_row
                })}
              </strong>
              <span className="text-muted">
                {' '}
                {m(habit.days_written === 1 ? 'dailyTotalOne' : 'dailyTotalMore', {
                  best: habit.best_run,
                  days: habit.days_written
                })}
              </span>
            </p>
            <ol aria-label={m('dailyWeek')} className="flex gap-1">
              {habit.last_seven.map(({ day, answers }) => {
                const name = new Date(`${day}T12:00:00`).toLocaleDateString(
                  locale === 'hi' ? 'hi-IN' : undefined,
                  {
                    weekday: 'long'
                  }
                )
                return (
                  <li
                    key={day}
                    title={m(answers === 1 ? 'dailyWeekAnswerOne' : 'dailyWeekAnswerMore', {
                      name,
                      answers
                    })}
                    className={`grid size-8 place-items-center rounded border text-xs ${
                      answers ? 'border-accent font-semibold text-accent' : 'border-line text-muted'
                    }`}
                  >
                    <span aria-hidden="true">{answers ? '✓' : name.slice(0, 1)}</span>
                    <span className="sr-only">
                      {m(answers === 1 ? 'dailyWeekAnswerOne' : 'dailyWeekAnswerMore', {
                        name,
                        answers
                      })}
                    </span>
                  </li>
                )
              })}
            </ol>
          </div>
        )}
        {errorText && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <p role="status">{errorText}</p>
            <Button variant="ghost" onClick={() => setReload((value) => value + 1)}>
              {m('dailyRetry')}
            </Button>
          </div>
        )}
      </section>
    </Card>
  )
}
