import { useCallback, useEffect, useState } from 'react'
import {
  ApiError,
  answerCsat,
  getCsatHistory,
  getCsatReceipt,
  getCurrentCsat,
  startCsat,
  type CsatChoice,
  type CsatHistory,
  type CsatReceipt,
  type CsatSession,
  type CsatStart
} from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useCsatText, type CsatMessageKey } from '../i18n/screens/csat'

const topics: Record<CsatStart['topic'], CsatMessageKey> = {
  mixed: 'topicMixed',
  percentages: 'topicPercentages',
  ratios: 'topicRatios',
  work: 'topicWork',
  averages: 'topicAverages',
  ordering: 'topicOrdering',
  syllogisms: 'topicSyllogisms',
  number_series: 'topicNumberSeries',
  data_interpretation: 'topicDi',
  reading: 'topicReading'
}
const letters = ['a', 'b', 'c', 'd'] as const

type CsatError = { key: 'genericError' | 'expiredError' } | { detail: string }
function reason(error: unknown): CsatError | null {
  if (error instanceof ApiError) {
    const message = (error.body as { detail?: unknown } | null)?.detail
    if (typeof message === 'string') return message ? { detail: message } : null
  }
  return { key: 'genericError' }
}

export function CsatPanel({ onBack }: { onBack: () => void }): React.JSX.Element {
  const text = useCsatText()
  const [session, setSession] = useState<CsatSession | null>(null)
  const [history, setHistory] = useState<CsatHistory | null>(null)
  const [position, setPosition] = useState(1)
  const [selected, setSelected] = useState<CsatChoice | null>(null)
  const [receipts, setReceipts] = useState<Record<number, CsatReceipt>>({})
  const [topic, setTopic] = useState<CsatStart['topic']>('mixed')
  const [size, setSize] = useState<CsatStart['size']>(5)
  const [secondsPerQuestion, setSecondsPerQuestion] = useState(0)
  const [deadline, setDeadline] = useState<number | null>(null)
  const [remaining, setRemaining] = useState(0)
  const [resumePending, setResumePending] = useState(false)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<CsatError | null>(null)

  const refreshHistory = useCallback(() => {
    getCsatHistory()
      .then((h) => setHistory(h))
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    let alive = true
    getCsatHistory()
      .then((h) => alive && setHistory(h))
      .catch(() => undefined)
    getCurrentCsat()
      .then((current) => {
        if (!alive || !current) return
        setSession(current)
        setResumePending(true)
        setTopic(current.topic)
        setSize(current.size)
        setPosition(current.items.find((item) => !item.answered)?.position ?? 1)
      })
      .catch((e) => alive && setError(reason(e)))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    if (deadline === null) return
    const update = (): void =>
      setRemaining(Math.max(0, Math.ceil((deadline - performance.now()) / 1000)))
    const interval = window.setInterval(update, 250)
    return () => window.clearInterval(interval)
  }, [deadline])

  const timedOut = deadline !== null && remaining === 0

  async function act(action: () => Promise<void>): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (e) {
      if (session && e instanceof ApiError && e.status === 404) {
        setSession(null)
        setDeadline(null)
        setSecondsPerQuestion(0)
        setReceipts({})
        setSelected(null)
        setError({ key: 'expiredError' })
      } else {
        setError(reason(e))
      }
    } finally {
      setBusy(false)
    }
  }

  async function begin(): Promise<void> {
    await act(async () => {
      const set = await startCsat({ topic, size })
      const totalSeconds = secondsPerQuestion * set.size
      setRemaining(totalSeconds)
      setDeadline(totalSeconds ? performance.now() + totalSeconds * 1000 : null)
      setSession(set)
      setResumePending(false)
      setPosition(set.items.find((item) => !item.answered)?.position ?? 1)
      setSelected(null)
      setReceipts({})
    })
  }

  async function check(): Promise<void> {
    if (!session || !selected || busy || resumePending) return
    if (deadline !== null && performance.now() >= deadline) {
      setRemaining(0)
      setSelected(null)
      return
    }
    await act(async () => {
      const receipt = await answerCsat(session.session_id, position, selected)
      setReceipts((previous) => ({ ...previous, [receipt.position]: receipt }))
      setSession((previous) =>
        previous?.session_id === receipt.session_id
          ? {
              ...previous,
              items: previous.items.map((item) =>
                item.position === receipt.position ? { ...item, answered: true } : item
              )
            }
          : previous
      )
      refreshHistory()
    })
  }

  async function viewReceipt(): Promise<void> {
    if (!session) return
    await act(async () => {
      const receipt = await getCsatReceipt(session.session_id, position)
      setReceipts((previous) => ({ ...previous, [receipt.position]: receipt }))
    })
  }

  function turn(next: number): void {
    if (!session || next < 1 || next > session.size) return
    setPosition(next)
    setSelected(null)
    setError(null)
  }

  const question = session?.items.find((item) => item.position === position)
  const receipt = receipts[position]
  const answered = session?.items.filter((item) => item.answered).length ?? 0
  return (
    <section aria-label={text('ariaSection')} className="flex max-w-3xl flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <Button disabled={busy} onClick={onBack}>
          {text('backToPyqLab')}
        </Button>
        <h1 className="text-xl font-semibold">{text('heading')}</h1>
      </header>
      <p className="text-sm text-muted">{text('disclaimer')}</p>
      {loading && <p role="status">{text('loading')}</p>}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {'detail' in error ? error.detail : text(error.key)}
        </p>
      )}
      {!loading && !session && (
        <>
          <Card className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-sm">
              {text('topicLabel')}
              <select
                className="min-h-10 rounded-lg border border-line bg-app-bg px-2"
                value={topic}
                onChange={(e) => setTopic(e.target.value as CsatStart['topic'])}
              >
                {Object.entries(topics).map(([id, label]) => (
                  <option key={id} value={id}>
                    {text(label)}
                  </option>
                ))}
              </select>
            </label>
            {topic === 'reading' && <p className="text-sm text-muted">{text('readingNote')}</p>}
            <label className="flex flex-col gap-1 text-sm">
              {text('questionsLabel')}
              <select
                className="min-h-10 rounded-lg border border-line bg-app-bg px-2"
                value={size}
                onChange={(e) => setSize(Number(e.target.value) as CsatStart['size'])}
              >
                <option value="5">{text('questionsFive')}</option>
                <option value="10">{text('questionsTen')}</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              {text('timeLimitLabel')}
              <select
                className="min-h-10 rounded-lg border border-line bg-app-bg px-2"
                value={secondsPerQuestion}
                disabled={busy}
                onChange={(e) => setSecondsPerQuestion(Number(e.target.value))}
              >
                <option value={0}>{text('untimed')}</option>
                <option value={60}>{text('secondsPerQuestion', { seconds: 60 })}</option>
                <option value={90}>{text('secondsPerQuestion', { seconds: 90 })}</option>
                <option value={120}>{text('secondsPerQuestion', { seconds: 120 })}</option>
              </select>
            </label>
            <p className="text-sm text-muted">{text('setupNote')}</p>
            <div>
              <Button variant="primary" disabled={busy} onClick={() => void begin()}>
                {text('startButton')}
              </Button>
            </div>
          </Card>

          {history && history.entries.length > 0 && (
            <Card>
              <section aria-label={text('history')} className="flex flex-col gap-3">
                <h2 className="text-lg font-semibold">{text('history')}</h2>
                <p className="text-xs text-muted">{history.note}</p>
                <ul className="flex flex-col gap-2 text-sm">
                  {history.entries.map((entry) => (
                    <li
                      key={entry.session_id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2"
                    >
                      <span className="font-medium">{text(topics[entry.topic])}</span>
                      <span className="text-muted">
                        {text('historyCounts', {
                          correct: entry.correct,
                          answered: entry.answered,
                          total: entry.size
                        })}
                        {entry.accuracy_pct !== null ? ` · ${entry.accuracy_pct}%` : ''} ·{' '}
                        {text(entry.completed ? 'completed' : 'inProgress')}
                      </span>
                    </li>
                  ))}
                </ul>
                {history.by_topic.length > 0 && (
                  <p className="text-xs text-muted">
                    {text('byTopic', {
                      summary: history.by_topic
                        .map(
                          (row) =>
                            `${text(topics[row.topic])} (${row.correct}/${row.answered}${
                              row.accuracy_pct !== null ? `, ${row.accuracy_pct}%` : ''
                            })`
                        )
                        .join(' · ')
                    })}
                  </p>
                )}
              </section>
            </Card>
          )}
        </>
      )}
      {session && resumePending && (
        <Card className="space-y-3">
          <p>{text('resumeNotice')}</p>
          <Button onClick={() => setResumePending(false)}>{text('continueUntimed')}</Button>
          <Button
            onClick={() => {
              setResumePending(false)
              setSession(null)
              refreshHistory()
            }}
          >
            {text('backToSetup')}
          </Button>
        </Card>
      )}
      {session && !resumePending && question && (
        <>
          <p className="text-sm text-muted">
            {text('progressLine', {
              position,
              size: session.size,
              topic: text(topics[question.topic]),
              answered
            })}
          </p>
          {deadline !== null &&
            answered !== session.size &&
            (timedOut ? (
              <p role="status">{text('timeUp')}</p>
            ) : (
              <p
                role="timer"
                aria-label={text('timerAria')}
                className="text-xl font-semibold tabular-nums"
              >
                {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}
              </p>
            ))}
          <Card>
            <fieldset
              disabled={busy || question.answered || timedOut}
              className="flex flex-col gap-2"
            >
              <legend className="mb-2 whitespace-pre-wrap font-semibold">{question.prompt}</legend>
              {question.options.map((option, i) => (
                <label
                  key={letters[i]}
                  className="flex items-center gap-2 rounded-lg border border-line p-2"
                >
                  <input
                    name="csat-choice"
                    type="radio"
                    checked={(receipt?.choice ?? selected) === letters[i]}
                    onChange={() => setSelected(letters[i])}
                  />
                  {option}
                </label>
              ))}
            </fieldset>
          </Card>
          {!question.answered && (
            <div>
              <Button
                variant="primary"
                disabled={busy || !selected || timedOut}
                onClick={() => void check()}
              >
                {text('checkAnswer')}
              </Button>
            </div>
          )}
          {question.answered && !receipt && (
            <div>
              <Button disabled={busy} onClick={() => void viewReceipt()}>
                {text('showWorkedAnswer')}
              </Button>
            </div>
          )}
          {receipt && (
            <Card className="flex flex-col gap-2">
              <p role="status" className="font-semibold">
                {text(receipt.outcome === 'correct' ? 'correct' : 'notQuite')}{' '}
                {text('recordedChoice', { choice: receipt.choice.toUpperCase() })}
              </p>
              <ol
                aria-label={text('workedStepsAria')}
                className="flex list-decimal flex-col gap-1 pl-5 text-sm"
              >
                {receipt.worked_steps.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
            </Card>
          )}
          {answered === session.size && <p role="status">{text('allAnswered')}</p>}
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy || position === 1} onClick={() => turn(position - 1)}>
              {text('previousQuestion')}
            </Button>
            <Button disabled={busy || position === session.size} onClick={() => turn(position + 1)}>
              {text('nextQuestion')}
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                setSession(null)
                setDeadline(null)
                setSecondsPerQuestion(0)
                setReceipts({})
                setError(null)
                setSelected(null)
                refreshHistory()
              }}
            >
              {text('backToSetup')}
            </Button>
          </div>
        </>
      )}
    </section>
  )
}
