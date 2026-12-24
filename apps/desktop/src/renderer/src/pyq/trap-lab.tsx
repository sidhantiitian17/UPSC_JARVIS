import { useEffect, useState } from 'react'
import {
  getPyqPracticeCues,
  getPyqTrapStats,
  type PyqPracticeTraps,
  type PyqTrapKind,
  type PyqTrapStats
} from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

const titles: Record<PyqTrapKind, string> = {
  extreme_modifier: 'Extreme modifier',
  word_substitution: 'One-word substitution',
  negation_pair: 'Negated option pair'
}

export function WordingCues({ attemptId }: { attemptId: string }): React.JSX.Element {
  const [result, setResult] = useState<PyqPracticeTraps | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)

  async function load(): Promise<void> {
    setBusy(true)
    setError(false)
    try {
      setResult(await getPyqPracticeCues(attemptId))
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-label="Practice wording cues" className="flex flex-col items-start gap-2">
      {!result && (
        <Button disabled={busy} onClick={() => void load()}>
          {busy ? 'Checking wording…' : 'Show wording cues'}
        </Button>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          Could not load wording cues. Try again.
        </p>
      )}
      {result && (
        <>
          <h3 className="font-semibold">Wording cues</h3>
          <p className="text-sm text-muted">
            These are clues to read carefully, not evidence that any option is right or wrong.
          </p>
          {result.cues.length ? (
            <ul className="flex flex-col gap-2">
              {result.cues.map((cue) => (
                <li key={cue.kind} className="rounded-lg border border-line p-2 text-sm">
                  <p className="font-semibold">{titles[cue.kind]}</p>
                  {cue.evidence.map(({ location, text }) => (
                    <p key={location}>
                      {`${location === 'stem' ? 'Question wording' : `Option ${location.toUpperCase()}`}: ${text}`}
                    </p>
                  ))}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">
              No cue matched these rules. A wording trap may still be present.
            </p>
          )}
        </>
      )}
    </section>
  )
}

export function TrapLab({ onBack }: { onBack: () => void }): React.JSX.Element {
  const [stats, setStats] = useState<PyqTrapStats | null>(null)
  const [error, setError] = useState(false)
  const [retries, setRetries] = useState(0)

  useEffect(() => {
    let live = true
    getPyqTrapStats()
      .then((data) => live && setStats(data))
      .catch(() => live && setError(true))
    return () => {
      live = false
    }
  }, [retries])

  return (
    <section aria-label="Trap Lab" className="flex max-w-3xl flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <Button onClick={onBack}>Back to PYQ Lab</Button>
        <h1 className="text-xl font-semibold">Trap Lab</h1>
      </header>
      <p className="text-sm text-muted">
        Your local practice sample, not an exam prediction. Only timely owner-confirmed attempts on
        a still-matching question count. Repeats count as attempts, not separate questions. One
        attempt can have more than one wording cue.
      </p>
      {error && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-danger">
            Could not load your practice results.
          </p>
          <Button
            onClick={() => {
              setError(false)
              setRetries((n) => n + 1)
            }}
          >
            Try again
          </Button>
        </div>
      )}
      {!stats && !error && (
        <p role="status" className="text-sm text-muted">
          Loading local practice results…
        </p>
      )}
      {stats && (
        <>
          <p className="text-sm text-muted">
            Eligible practice attempts: {stats.eligible_attempts}
          </p>
          <ul className="grid gap-3 lg:grid-cols-3">
            {stats.rows.map((r) => (
              <li key={r.kind}>
                <Card>
                  <h2 className="font-semibold">{titles[r.kind]}</h2>
                  {r.accuracy_pct === null ? (
                    <p className="text-sm text-muted">No eligible attempts</p>
                  ) : (
                    <>
                      <p className="text-lg font-semibold">
                        {r.accuracy_pct}% · {r.correct_attempts} of {r.eligible_attempts} correct
                      </p>
                      <p className="text-sm text-muted">
                        {r.distinct_questions} distinct{' '}
                        {r.distinct_questions === 1 ? 'question' : 'questions'}
                      </p>
                    </>
                  )}
                </Card>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
