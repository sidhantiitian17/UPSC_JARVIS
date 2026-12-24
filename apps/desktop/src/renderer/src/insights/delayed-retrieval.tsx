import { useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

type Snapshot = {
  observed_first_responses: number
  unmeasured_interval: number
  cohorts: { min_delay_days: number; total: number; correct: number }[]
  interpretation: string
}

export function DelayedRetrieval(): React.JSX.Element {
  const [data, setData] = useState<Snapshot | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)

  async function load(): Promise<void> {
    setBusy(true)
    setError(false)
    try {
      setData(await api<Snapshot>('GET', '/review/delayed-retrieval'))
    } catch {
      setData(null)
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Delayed retrieval evidence</h2>
          <p className="text-sm text-muted">
            Observed first-response correctness, separate from scheduling ratings.
          </p>
        </div>
        <Button disabled={busy} onClick={() => void load()}>
          {data ? 'Refresh delayed retrieval' : 'Load delayed retrieval'}
        </Button>
      </div>
      {busy && <p role="status">Reading local review evidence…</p>}
      {error && <p role="alert">Could not read delayed retrieval evidence. Try again.</p>}
      {data && (
        <div className="space-y-2" aria-live="polite">
          <p className="text-sm">
            {data.observed_first_responses} observed first responses with completed ratings ·{' '}
            {data.unmeasured_interval} without a measured prior interval
          </p>
          <ul className="grid gap-2 sm:grid-cols-2">
            {data.cohorts.map((cohort) => (
              <li key={cohort.min_delay_days} className="rounded-lg border border-line p-3">
                <p className="text-sm font-semibold">
                  At least {cohort.min_delay_days} {cohort.min_delay_days === 1 ? 'day' : 'days'}{' '}
                  since prior logged practice
                </p>
                <p className="text-lg font-semibold">
                  {cohort.correct} of {cohort.total} objectively correct
                </p>
                {cohort.total === 0 && (
                  <p className="text-xs text-muted">No qualifying observations yet.</p>
                )}
              </li>
            ))}
          </ul>
          <p className="text-sm text-muted">{data.interpretation}</p>
        </div>
      )}
    </Card>
  )
}
