import { useEffect, useState } from 'react'
import {
  getPyqPracticeCues,
  getPyqTrapStats,
  type PyqPracticeTraps,
  type PyqTrapStats
} from '../api/client'
import { Button } from '../components/ui/button'
import { usePyqProgressionText } from '../i18n/screens/pyq-progression'
import { Card } from '../components/ui/card'

export function WordingCues({ attemptId }: { attemptId: string }): React.JSX.Element {
  const tr = usePyqProgressionText()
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
    <section aria-label={tr('practiceCues')} className="flex flex-col items-start gap-2">
      {!result && (
        <Button disabled={busy} onClick={() => void load()}>
          {tr(busy ? 'checking' : 'showCues')}
        </Button>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {tr('cueFailed')}
        </p>
      )}
      {result && (
        <>
          <h3 className="font-semibold">{tr('cues')}</h3>
          <p className="text-sm text-muted">{tr('cuesIntro')}</p>
          {result.cues.length ? (
            <ul className="flex flex-col gap-2">
              {result.cues.map((cue) => (
                <li key={cue.kind} className="rounded-lg border border-line p-2 text-sm">
                  <p className="font-semibold">{tr(cue.kind)}</p>
                  {cue.evidence.map(({ location, text }) => (
                    <p key={location}>
                      {location === 'stem'
                        ? tr('stemEvidence', { text })
                        : tr('optionEvidence', { letter: location.toUpperCase(), text })}
                    </p>
                  ))}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">{tr('noCues')}</p>
          )}
        </>
      )}
    </section>
  )
}

export function TrapLab({ onBack }: { onBack: () => void }): React.JSX.Element {
  const tr = usePyqProgressionText()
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
    <section aria-label={tr('trapLab')} className="flex max-w-3xl flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <Button onClick={onBack}>{tr('backLab')}</Button>
        <h1 className="text-xl font-semibold">{tr('trapLab')}</h1>
      </header>
      <p className="text-sm text-muted">{tr('trapIntro')}</p>
      {error && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-danger">
            {tr('statsFailed')}
          </p>
          <Button
            onClick={() => {
              setError(false)
              setRetries((n) => n + 1)
            }}
          >
            {tr('retry')}
          </Button>
        </div>
      )}
      {!stats && !error && (
        <p role="status" className="text-sm text-muted">
          {tr('loadingStats')}
        </p>
      )}
      {stats && (
        <>
          <p className="text-sm text-muted">
            {tr('eligibleAttempts', { count: stats.eligible_attempts })}
          </p>
          <ul className="grid gap-3 lg:grid-cols-3">
            {stats.rows.map((r) => (
              <li key={r.kind}>
                <Card>
                  <h2 className="font-semibold">{tr(r.kind)}</h2>
                  {r.accuracy_pct === null ? (
                    <p className="text-sm text-muted">{tr('noAttempts')}</p>
                  ) : (
                    <>
                      <p className="text-lg font-semibold">
                        {tr('accuracy', {
                          pct: r.accuracy_pct,
                          correct: r.correct_attempts,
                          eligible: r.eligible_attempts
                        })}
                      </p>
                      <p className="text-sm text-muted">
                        {tr(r.distinct_questions === 1 ? 'distinctOne' : 'distinctMany', {
                          count: r.distinct_questions
                        })}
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
