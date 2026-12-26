import { useInsightsText } from '../i18n/screens/insights'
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
  const t = useInsightsText()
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
          <h2 className="text-xl font-semibold">{t('delayedTitle')}</h2>
          <p className="text-sm text-muted">{t('delayedHint')}</p>
        </div>
        <Button disabled={busy} onClick={() => void load()}>
          {data ? t('delayedRefresh') : t('delayedLoad')}
        </Button>
      </div>
      {busy && <p role="status">{t('delayedLoading')}</p>}
      {error && <p role="alert">{t('delayedError')}</p>}
      {data && (
        <div className="space-y-2" aria-live="polite">
          <p className="text-sm">
            {t('delayedSummary', {
              observed: data.observed_first_responses,
              unmeasured: data.unmeasured_interval
            })}
          </p>
          <ul className="grid gap-2 sm:grid-cols-2">
            {data.cohorts.map((cohort) => (
              <li key={cohort.min_delay_days} className="rounded-lg border border-line p-3">
                <p className="text-sm font-semibold">
                  {t(cohort.min_delay_days === 1 ? 'delayedOne' : 'delayedMany', {
                    days: cohort.min_delay_days
                  })}
                </p>
                <p className="text-lg font-semibold">
                  {t('delayedCorrect', { correct: cohort.correct, total: cohort.total })}
                </p>
                {cohort.total === 0 && <p className="text-xs text-muted">{t('delayedNo')}</p>}
              </li>
            ))}
          </ul>
          <p className="text-sm text-muted">{data.interpretation}</p>
        </div>
      )}
    </Card>
  )
}
