import { useEffect, useState } from 'react'
import {
  ApiError,
  chooseSectional,
  finishSectional,
  getActiveSectional,
  getLatestSectional,
  getSectionalTopics,
  startSectional,
  type PyqPracticeChoice,
  type PyqSectionalRun,
  type PyqSectionalStart,
  type PyqSectionalTopic
} from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { WeakFoundation } from '../foundations/weak-foundation'

const letters = ['a', 'b', 'c', 'd'] as const
const sizes = [5, 10, 20] as const
const rubricLabel = {
  negative_third: '+2 correct, −2/3 incorrect, 0 skipped',
  no_penalty: '+2 correct, 0 incorrect or skipped'
}

function describe(e: unknown): string {
  if (e instanceof ApiError) {
    const message = (e.body as { detail?: unknown } | null)?.detail
    if (typeof message === 'string') return message
  }
  return 'Could not update the local mini-mock. Try again.'
}

function points(thirds: number): string {
  return thirds % 3 === 0 ? String(thirds / 3) : (thirds / 3).toFixed(2)
}

export function SectionalPanel({ onBack }: { onBack: () => void }): React.JSX.Element {
  const [topics, setTopics] = useState<PyqSectionalTopic[]>([])
  const [run, setRun] = useState<PyqSectionalRun | null>(null)
  const [topic, setTopic] = useState('')
  const [size, setSize] = useState<PyqSectionalStart['size']>(5)
  const [rubric, setRubric] = useState<PyqSectionalStart['rubric']>('negative_third')
  const [position, setPosition] = useState(1)
  const [now, setNow] = useState(Date.now)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loaded, setLoaded] = useState(false)
  const [reload, setReload] = useState(0)
  const [error, setError] = useState<string | null>(null)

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
    if (run) await attempt(async () => setRun(await finishSectional(run.run_id)))
  }

  return (
    <section aria-label="Sectional mini-mock" className="flex max-w-3xl flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <Button disabled={busy} onClick={onBack}>
          Back to PYQ Lab
        </Button>
        <h1 className="text-xl font-semibold">Sectional mini-mock</h1>
        {active && (
          <time aria-label="Mini-mock time remaining" className="ml-auto font-mono tabular-nums">
            {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
          </time>
        )}
      </header>

      <p className="text-sm text-muted">
        Local practice from verified questions with an owner-confirmed answer. Not an official score
        or a predicted UPSC mark. The rest of your library remains available during practice.
      </p>
      {loading && <p role="status">Loading your local mini-mock…</p>}
      {error && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
          {!loaded && (
            <Button
              onClick={() => {
                setLoading(true)
                setError(null)
                setReload((n) => n + 1)
              }}
            >
              Try again
            </Button>
          )}
        </div>
      )}

      {loaded && !run && (
        <Card className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm">
            Syllabus topic
            <select
              className="min-h-10 rounded-lg border border-line bg-app-bg px-2"
              value={topic}
              disabled={busy}
              onChange={(e) => setTopic(e.target.value)}
            >
              <option value="">Choose a topic</option>
              {topics.map((t) => (
                <option key={t.topic_id} value={t.topic_id} disabled={t.eligible < 5}>
                  {t.title} · {t.eligible} available
                </option>
              ))}
            </select>
          </label>
          {topics.every((t) => t.eligible < 5) && (
            <p className="text-sm text-muted">
              No topic has five eligible questions. Verify more PYQs and accept their topics first.
            </p>
          )}
          <label className="flex flex-col gap-1 text-sm">
            Questions
            <select
              className="min-h-10 rounded-lg border border-line bg-app-bg px-2"
              value={size}
              disabled={busy}
              onChange={(e) => setSize(Number(e.target.value) as PyqSectionalStart['size'])}
            >
              {sizes.map((n) => (
                <option key={n} value={n} disabled={n > available}>
                  {n} questions · {(n * 72) / 60} min
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Practice marking
            <select
              className="min-h-10 rounded-lg border border-line bg-app-bg px-2"
              value={rubric}
              disabled={busy}
              onChange={(e) => setRubric(e.target.value as PyqSectionalStart['rubric'])}
            >
              <option value="negative_third">{rubricLabel.negative_third}</option>
              <option value="no_penalty">{rubricLabel.no_penalty}</option>
            </select>
          </label>
          <div>
            <Button
              variant="primary"
              disabled={busy || !topic || size > available}
              onClick={() => void begin()}
            >
              Start mini-mock
            </Button>
          </div>
        </Card>
      )}

      {run && active && (
        <>
          <p className="text-sm text-muted">
            {run.topic_title} · {run.items.filter((x) => x.choice !== null).length} of {run.size}{' '}
            saved · {rubricLabel[run.rubric]}
          </p>
          <div aria-label="Choose question" className="flex flex-wrap gap-2">
            {run.items.map((q) => (
              <Button
                key={q.position}
                aria-label={`Question ${q.position}`}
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
                Recorded citation: {item.year} · Question {item.number} · Page {item.page}
              </p>
            </Card>
          )}
          <div className="flex flex-wrap gap-2">
            {item?.choice && (
              <Button disabled={busy || seconds === 0} onClick={() => void save(null)}>
                Clear answer
              </Button>
            )}
            <Button variant="primary" disabled={busy} onClick={() => void finish()}>
              {seconds > 0 ? 'Finish mini-mock' : 'Finish timed-out mini-mock'}
            </Button>
          </div>
          {seconds === 0 && (
            <p role="status" className="text-sm text-muted">
              Time is up. Only already saved choices can count.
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
                  {run.invalidated_reason === 'missing_timing'
                    ? 'No score: some saved choices did not include timing evidence.'
                    : 'No score: question revisions changed.'}
                </p>
                <p className="text-sm text-muted">
                  Affected positions: {run.invalidated_items.join(', ')}. The full denominator was
                  not reduced.
                </p>
              </>
            )}
            {run.result && (
              <>
                <h2 className="font-semibold">
                  Local practice score: {points(run.result.points_thirds)} of{' '}
                  {points(run.result.max_points_thirds)}
                </h2>
                {run.result.points_thirds % 3 !== 0 && (
                  <p className="text-sm text-muted">Exact points: {run.result.points_thirds}/3</p>
                )}
                <p>
                  {run.result.correct} correct · {run.result.incorrect} incorrect ·{' '}
                  {run.result.skipped} skipped
                </p>
                {run.status === 'timed_out' && (
                  <p>Time expired. Only choices saved before the deadline were scored.</p>
                )}
                <ul className="flex flex-col gap-2 text-sm">
                  {run.result.answers.map((answer) => {
                    const original = run.items.find((q) => q.position === answer.position)
                    return (
                      <li key={answer.position} className="rounded-lg border border-line p-2">
                        <p className="font-semibold">
                          {answer.position}. {original?.stem}
                        </p>
                        <p className="text-muted">
                          {answer.outcome} · Owner-confirmed choice{' '}
                          {answer.correct_choice.toUpperCase()}:{' '}
                          {original?.options[letters.indexOf(answer.correct_choice)]}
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
            <Button onClick={() => setRun(null)}>Set up another mini-mock</Button>
          </div>
        </>
      )}
    </section>
  )
}
