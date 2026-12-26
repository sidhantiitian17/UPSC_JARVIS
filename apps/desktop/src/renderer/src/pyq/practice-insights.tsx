import { useEffect, useState } from 'react'
import { getPyqPracticeInsights, type PyqPracticeInsights } from '../api/client'
import { Button } from '../components/ui/button'
import { usePyqCustomInsightsText } from '../i18n/screens/pyq-custom-insights'
import { Card } from '../components/ui/card'

const labels = ['conceptual', 'revision', 'silly', 'over_elimination'] as const
type NonScoredKey = 'oldRevision' | 'unscored' | 'stale' | 'expired' | 'skipped' | 'invalid'

function CalibrationPanel({
  title,
  cohort
}: {
  title: string
  cohort: PyqPracticeInsights['calibration']['first']
}): React.JSX.Element {
  const text = usePyqCustomInsightsText()
  return (
    <Card className="flex flex-col gap-2">
      <h3 className="font-semibold">{title}</h3>
      <p className="text-sm text-muted">
        {text('confidenceCounts', {
          withConfidence: cohort.with_confidence,
          eligible: cohort.eligible,
          missing: cohort.missing
        })}
      </p>
      {cohort.brier === null ? (
        <p className="text-sm text-muted">{text('noConfidence')}</p>
      ) : (
        <>
          <p className="font-semibold">{text('brier', { score: cohort.brier })}</p>
          <table className="w-full text-left text-sm">
            <thead className="text-muted">
              <tr>
                <th>{text('estimated')}</th>
                <th>{text('attempts')}</th>
                <th>{text('observed')}</th>
              </tr>
            </thead>
            <tbody>
              {cohort.bins.map((bin) => (
                <tr key={bin.confidence_pct}>
                  <td>{bin.confidence_pct}%</td>
                  <td>{bin.attempts}</td>
                  <td>
                    {bin.observed_accuracy_pct === null ? '—' : `${bin.observed_accuracy_pct}%`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </Card>
  )
}

export function PracticeInsights({ onBack }: { onBack: () => void }): React.JSX.Element {
  const text = usePyqCustomInsightsText()
  const [data, setData] = useState<PyqPracticeInsights | null>(null)
  const [filter, setFilter] = useState('all')
  const [error, setError] = useState(false)
  const [retries, setRetries] = useState(0)

  useEffect(() => {
    let alive = true
    getPyqPracticeInsights()
      .then((next) => alive && setData(next))
      .catch(() => alive && setError(true))
    return () => {
      alive = false
    }
  }, [retries])

  const selected = data?.topics.find((topic) => (topic.node_id ?? 'untagged') === filter)
  const counts = selected?.counts ?? data?.overall
  const nonScored: [NonScoredKey, number][] = counts
    ? [
        ['oldRevision', counts.old_revision],
        ['unscored', counts.unscored],
        ['stale', counts.stale],
        ['expired', counts.expired],
        ['skipped', counts.skipped],
        ['invalid', counts.invalid]
      ]
    : []

  return (
    <section aria-label={text('insights')} className="flex max-w-3xl flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <Button onClick={onBack}>{text('back')}</Button>
        <h1 className="text-xl font-semibold">{text('insights')}</h1>
      </header>
      <p className="text-sm text-muted">{text('insightsIntro')}</p>
      {error && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-danger">
            {text('insightsError')}
          </p>
          <Button
            onClick={() => {
              setError(false)
              setRetries((n) => n + 1)
            }}
          >
            {text('retry')}
          </Button>
        </div>
      )}
      {!data && !error && (
        <p role="status" className="text-sm text-muted">
          {text('loading')}
        </p>
      )}
      {data && counts && (
        <>
          <label className="flex flex-col gap-1 text-sm font-semibold">
            {text('filter')}
            <select
              className="min-h-10 max-w-sm rounded-lg border border-line bg-app-bg px-2 font-normal"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="all">{text('allTopics')}</option>
              {data.topics.map((topic) => (
                <option key={topic.node_id ?? 'untagged'} value={topic.node_id ?? 'untagged'}>
                  {topic.title}
                </option>
              ))}
            </select>
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <Card className="flex flex-col gap-2">
              <h2 className="font-semibold">{text('currentEligible')}</h2>
              <p className="text-sm text-muted">
                {text('completed', { completed: counts.completed })}
              </p>
              {counts.accuracy_pct === null ? (
                <p>{text('noScore')}</p>
              ) : (
                <p className="font-semibold">
                  {text('accuracy', {
                    pct: counts.accuracy_pct,
                    correct: counts.correct,
                    eligible: counts.eligible
                  })}
                </p>
              )}
              {counts.median_elapsed_seconds !== null && (
                <p className="text-sm text-muted">
                  {text('median', { seconds: counts.median_elapsed_seconds })}
                </p>
              )}
            </Card>
            <Card className="flex flex-col gap-2">
              <h2 className="font-semibold">{text('notCounted')}</h2>
              <dl className="flex flex-col gap-1 text-sm">
                {nonScored.map(([key, count]) => (
                  <div key={key} className="flex justify-between gap-4">
                    <dt>{text(key)}</dt>
                    <dd className="tabular-nums">{count}</dd>
                  </div>
                ))}
              </dl>
            </Card>
          </div>
          <Card className="flex flex-col gap-2">
            <h2 className="font-semibold">{text('wrongMarked')}</h2>
            <dl className="grid gap-2 text-sm sm:grid-cols-2">
              {labels.map((id) => (
                <div key={id} className="flex justify-between gap-4">
                  <dt>{text(id)}</dt>
                  <dd>{counts.mistakes[id]}</dd>
                </div>
              ))}
              <div className="flex justify-between gap-4">
                <dt>{text('unclassified')}</dt>
                <dd>{counts.unclassified_incorrect}</dd>
              </div>
            </dl>
          </Card>
          {data.calibration && (
            <section aria-label={text('calibration')} className="flex flex-col gap-3">
              <h2 className="font-semibold">{text('allConfidence')}</h2>
              <p className="text-sm text-muted">{text('calibrationIntro')}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <CalibrationPanel title={text('first')} cohort={data.calibration.first} />
                <CalibrationPanel title={text('repeats')} cohort={data.calibration.repeats} />
              </div>
            </section>
          )}
        </>
      )}
    </section>
  )
}
