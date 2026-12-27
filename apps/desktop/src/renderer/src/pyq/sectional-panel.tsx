import { useEffect, useState } from 'react'
import {
  ApiError,
  chooseSectional,
  finishSectional,
  getActiveSectional,
  getLatestSectional,
  getSectionalAggregate,
  getSectionalTopics,
  startSectional,
  type PyqPracticeChoice,
  type PyqSectionalAggregate,
  type PyqSectionalRun,
  type PyqSectionalStart,
  type PyqSectionalTopic
} from '../api/client'
import { Button } from '../components/ui/button'
import { useTimedMocksText, type TimedMocksText } from '../i18n/screens/pyq-timed-mocks'
import { useLocale } from '../i18n/locale-context'
import { Card } from '../components/ui/card'
import { WeakFoundation } from '../foundations/weak-foundation'

const letters = ['a', 'b', 'c', 'd'] as const
const sizes = [5, 10, 20] as const
type MiniMessage = { key: 'sectionalError' } | { detail: string }
function describe(e: unknown): MiniMessage | null {
  if (e instanceof ApiError) {
    const message = (e.body as { detail?: unknown } | null)?.detail
    if (typeof message === 'string') return message ? { detail: message } : null
  }
  return { key: 'sectionalError' }
}

function points(thirds: number): string {
  return thirds % 3 === 0 ? String(thirds / 3) : (thirds / 3).toFixed(2)
}

function accuracy(pct: number | null, text: TimedMocksText): string {
  return pct === null ? text('noAttempts') : text('accuracy', { pct })
}

function accuracyOf(
  totals: {
    accuracy_pct: number | null
    correct: number
    attempted: number
  },
  text: TimedMocksText
): string {
  return totals.accuracy_pct === null
    ? text('noAttempts')
    : text('accuracyOf', {
        pct: totals.accuracy_pct,
        correct: totals.correct,
        attempted: totals.attempted
      })
}

function historyDate(iso: string, locale: 'en' | 'hi'): string {
  return new Date(iso).toLocaleDateString(locale === 'hi' ? 'hi-IN' : 'en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  })
}

function perQuestion(seconds: number | null, text: TimedMocksText): string {
  return seconds === null ? text('noTimed') : text('secondsPer', { seconds })
}

export function SectionalPanel({ onBack }: { onBack: () => void }): React.JSX.Element {
  const text = useTimedMocksText()
  const { locale } = useLocale()
  const [topics, setTopics] = useState<PyqSectionalTopic[]>([])
  const [run, setRun] = useState<PyqSectionalRun | null>(null)
  const [aggregate, setAggregate] = useState<PyqSectionalAggregate | null>(null)
  const [aggregateError, setAggregateError] = useState(false)
  const [topic, setTopic] = useState('')
  const [size, setSize] = useState<PyqSectionalStart['size']>(5)
  const [rubric, setRubric] = useState<PyqSectionalStart['rubric']>('negative_third')
  const [position, setPosition] = useState(1)
  const [now, setNow] = useState(Date.now)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loaded, setLoaded] = useState(false)
  const [reload, setReload] = useState(0)
  const [error, setError] = useState<MiniMessage | null>(null)

  async function loadAggregate(isAlive: () => boolean = () => true): Promise<void> {
    try {
      const history = await getSectionalAggregate()
      if (!isAlive()) return
      setAggregate(history)
      setAggregateError(false)
    } catch {
      // History is supplementary: its failure must not blank the mini-mock panel.
      if (isAlive()) setAggregateError(true)
    }
  }

  useEffect(() => {
    let alive = true
    Promise.all([getSectionalTopics(), getActiveSectional(), getLatestSectional()])
      .then(([available, active, latest]) => {
        if (!alive) return
        setTopics(available)
        setNow(Date.now())
        setRun(active ?? latest)
        setLoaded(true)
      })
      .catch((e) => alive && setError(describe(e)))
      .finally(() => alive && setLoading(false))
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is set after the reply arrives
    void loadAggregate(() => alive)
    return () => {
      alive = false
    }
  }, [reload])

  const active = run?.status === 'active'
  const deadline = active ? Date.parse(run.expires_at) : null
  const seconds = deadline === null ? 0 : Math.max(0, Math.ceil((deadline - now) / 1000))
  const item = run?.items.find((x) => x.position === position)

  useEffect(() => {
    if (deadline === null) return
    const timer = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(timer)
  }, [deadline])

  async function attempt(action: () => Promise<void>): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (e) {
      setError(describe(e))
    } finally {
      setBusy(false)
    }
  }

  const available = topics.find((t) => t.topic_id === topic)?.eligible ?? 0
  async function begin(): Promise<void> {
    await attempt(async () => {
      const next = await startSectional({ topic_id: topic, size, rubric })
      setPosition(1)
      setNow(Date.now())
      setRun(next)
    })
  }

  async function save(choice: PyqPracticeChoice): Promise<void> {
    if (!run || !item) return
    await attempt(async () => {
      const updated = await chooseSectional(run.run_id, item.position, choice)
      setRun((previous) =>
        previous?.run_id === updated.run_id && previous.status === 'active'
          ? {
              ...previous,
              items: previous.items.map((x) =>
                x.position === updated.position ? { ...x, choice: updated.choice } : x
              )
            }
          : previous
      )
    })
  }

  async function finish(): Promise<void> {
    if (!run) return
    await attempt(async () => {
      setRun(await finishSectional(run.run_id))
      await loadAggregate()
    })
  }

  return (
    <section aria-label={text('sectionalHeading')} className="flex max-w-3xl flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <Button disabled={busy} onClick={onBack}>
          {text('backLab')}
        </Button>
        <h1 className="text-xl font-semibold">{text('sectionalHeading')}</h1>
        {active && (
          <time aria-label={text('miniRemaining')} className="ml-auto font-mono tabular-nums">
            {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
          </time>
        )}
      </header>

      <p className="text-sm text-muted">{text('miniIntro')}</p>
      {loading && <p role="status">{text('loadingMini')}</p>}
      {error && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-danger">
            {'detail' in error ? error.detail : text(error.key)}
          </p>
          {!loaded && (
            <Button
              onClick={() => {
                setLoading(true)
                setError(null)
                setReload((n) => n + 1)
              }}
            >
              {text('retry')}
            </Button>
          )}
        </div>
      )}

      {loaded && !run && (
        <Card className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm">
            {text('topic')}
            <select
              className="min-h-10 rounded-lg border border-line bg-app-bg px-2"
              value={topic}
              disabled={busy}
              onChange={(e) => setTopic(e.target.value)}
            >
              <option value="">{text('chooseTopic')}</option>
              {topics.map((t) => (
                <option key={t.topic_id} value={t.topic_id} disabled={t.eligible < 5}>
                  {text('topicAvailable', { title: t.title, eligible: t.eligible })}
                </option>
              ))}
            </select>
          </label>
          {topics.every((t) => t.eligible < 5) && (
            <p className="text-sm text-muted">{text('noTopic')}</p>
          )}
          <label className="flex flex-col gap-1 text-sm">
            {text('questions')}
            <select
              className="min-h-10 rounded-lg border border-line bg-app-bg px-2"
              value={size}
              disabled={busy}
              onChange={(e) => setSize(Number(e.target.value) as PyqSectionalStart['size'])}
            >
              {sizes.map((n) => (
                <option key={n} value={n} disabled={n > available}>
                  {text('sizeDuration', { count: n, minutes: (n * 72) / 60 })}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            {text('practiceMarking')}
            <select
              className="min-h-10 rounded-lg border border-line bg-app-bg px-2"
              value={rubric}
              disabled={busy}
              onChange={(e) => setRubric(e.target.value as PyqSectionalStart['rubric'])}
            >
              <option value="negative_third">{text('negative_third')}</option>
              <option value="no_penalty">{text('no_penalty')}</option>
            </select>
          </label>
          <div>
            <Button
              variant="primary"
              disabled={busy || !topic || size > available}
              onClick={() => void begin()}
            >
              {text('startMini')}
            </Button>
          </div>
        </Card>
      )}

      {run && active && (
        <>
          <p className="text-sm text-muted">
            {text('miniProgress', {
              title: run.topic_title,
              saved: run.items.filter((x) => x.choice !== null).length,
              size: run.size,
              rubric: text(run.rubric)
            })}
          </p>
          <div aria-label={text('chooseQuestion')} className="flex flex-wrap gap-2">
            {run.items.map((q) => (
              <Button
                key={q.position}
                aria-label={text('questionNumber', { number: q.position })}
                aria-pressed={q.position === position}
                disabled={busy}
                onClick={() => setPosition(q.position)}
              >
                {q.position}
                {q.choice !== null ? ' ✓' : ''}
              </Button>
            ))}
          </div>
          {item && (
            <Card>
              <fieldset disabled={busy || seconds === 0} className="flex flex-col gap-2">
                <legend className="mb-2 whitespace-pre-wrap font-semibold">{item.stem}</legend>
                {item.options.map((option, i) => (
                  <label
                    key={letters[i]}
                    className="flex items-start gap-2 rounded-lg border border-line p-2"
                  >
                    <input
                      type="radio"
                      name={`sectional-item-${item.position}`}
                      checked={item.choice === letters[i]}
                      onChange={() => void save(letters[i])}
                    />
                    {option}
                  </label>
                ))}
              </fieldset>
              <p className="mt-2 text-sm text-muted">
                {text('citation', { year: item.year, number: item.number, page: item.page })}
              </p>
            </Card>
          )}
          <div className="flex flex-wrap gap-2">
            {item?.choice && (
              <Button disabled={busy || seconds === 0} onClick={() => void save(null)}>
                {text('clearAnswer')}
              </Button>
            )}
            <Button variant="primary" disabled={busy} onClick={() => void finish()}>
              {text(seconds > 0 ? 'finishMini' : 'finishTimed')}
            </Button>
          </div>
          {seconds === 0 && (
            <p role="status" className="text-sm text-muted">
              {text('miniTimeout')}
            </p>
          )}
        </>
      )}

      {run && !active && (
        <>
          <Card className="flex flex-col gap-2">
            {run.status === 'invalidated' && (
              <>
                <p className="font-semibold">
                  {text(
                    run.invalidated_reason === 'missing_timing'
                      ? 'missingTiming'
                      : 'changedQuestion'
                  )}
                </p>
                <p className="text-sm text-muted">
                  {text('invalidatedItems', { items: run.invalidated_items.join(', ') })}
                </p>
              </>
            )}
            {run.result && (
              <>
                <h2 className="font-semibold">
                  {text('localScore', {
                    points: points(run.result.points_thirds),
                    max: points(run.result.max_points_thirds)
                  })}
                </h2>
                {run.result.points_thirds % 3 !== 0 && (
                  <p className="text-sm text-muted">
                    {text('exactPoints', { thirds: run.result.points_thirds })}
                  </p>
                )}
                <p>
                  {text('miniCounts', {
                    correct: run.result.correct,
                    incorrect: run.result.incorrect,
                    skipped: run.result.skipped
                  })}
                </p>
                {run.status === 'timed_out' && <p>{text('scoredDeadline')}</p>}
                <ul className="flex flex-col gap-2 text-sm">
                  {run.result.answers.map((answer) => {
                    const original = run.items.find((q) => q.position === answer.position)
                    return (
                      <li key={answer.position} className="rounded-lg border border-line p-2">
                        <p className="font-semibold">
                          {answer.position}. {original?.stem}
                        </p>
                        <p className="text-muted">
                          {text('ownerChoice', {
                            outcome:
                              answer.outcome === 'correct' ||
                              answer.outcome === 'incorrect' ||
                              answer.outcome === 'skipped'
                                ? text(answer.outcome)
                                : answer.outcome,
                            letter: answer.correct_choice.toUpperCase(),
                            option: original?.options[letters.indexOf(answer.correct_choice)] ?? ''
                          })}
                        </p>
                        {original && answer.outcome === 'incorrect' && (
                          <WeakFoundation source="pyq" id={original.question_id} />
                        )}
                      </li>
                    )
                  })}
                </ul>
              </>
            )}
          </Card>
          <div>
            <Button onClick={() => setRun(null)}>{text('anotherMini')}</Button>
          </div>
        </>
      )}

      {aggregateError && (
        <Card className="flex flex-col gap-3">
          <h2 className="font-semibold">{text('sectionalHistory')}</h2>
          <p role="alert" className="text-sm text-danger">
            {text('aggregateError')}
          </p>
          <div>
            <Button onClick={() => void loadAggregate()}>{text('retryHistory')}</Button>
          </div>
        </Card>
      )}

      {aggregate && aggregate.history.length === 0 && (
        <Card className="flex flex-col gap-3">
          <h2 className="font-semibold">{text('sectionalHistory')}</h2>
          <p className="text-sm text-muted">{text('emptyHistory')}</p>
        </Card>
      )}

      {aggregate && aggregate.history.length > 0 && (
        <Card className="flex flex-col gap-3">
          <h2 className="font-semibold">{text('sectionalHistory')}</h2>
          <p className="text-sm">
            {text(aggregate.combined.scored_runs === 1 ? 'scoredOne' : 'scoredMany', {
              runs: aggregate.combined.scored_runs
            })}{' '}
            · {accuracy(aggregate.combined.accuracy_pct, text)}{' '}
            {text('combinedCounts', {
              correct: aggregate.combined.correct,
              incorrect: aggregate.combined.incorrect,
              skipped: aggregate.combined.skipped
            })}{' '}
            · {perQuestion(aggregate.combined.avg_seconds_per_question, text)}
            {aggregate.combined.invalidated_runs > 0 &&
              text('invalidated', { runs: aggregate.combined.invalidated_runs })}
          </p>
          <ul className="flex flex-col gap-1 text-sm">
            {aggregate.topics.map((topic) => (
              <li key={topic.topic_id}>
                {text('topicHistory', {
                  title: topic.topic_title,
                  accuracy: accuracyOf(topic, text),
                  seconds: perQuestion(topic.avg_seconds_per_question, text),
                  runs: topic.scored_runs
                })}
              </li>
            ))}
          </ul>
          <ul className="flex flex-col gap-2 text-sm">
            {aggregate.history.map((entry) => (
              <li key={entry.run_id} className="rounded-lg border border-line p-2">
                {historyDate(entry.finished_at, locale)} · {entry.topic_title} ·{' '}
                {text('historyQuestions', { size: entry.size })} ·{' '}
                {entry.result
                  ? text('historyScore', {
                      points: points(entry.result.points_thirds),
                      max: points(entry.result.max_points_thirds),
                      accuracy: accuracy(entry.accuracy_pct, text)
                    })
                  : text('invalidatedScore')}{' '}
                ·{' '}
                {entry.seconds_per_question === null
                  ? text('noTime')
                  : text('secondsPer', { seconds: entry.seconds_per_question })}
                {entry.status === 'timed_out' ? text('timedOut') : ''}
              </li>
            ))}
          </ul>
          <p className="text-sm text-muted">{text('historyIntro')}</p>
        </Card>
      )}
    </section>
  )
}
