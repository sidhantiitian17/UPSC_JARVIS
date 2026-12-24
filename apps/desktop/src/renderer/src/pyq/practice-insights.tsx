import { useEffect, useState } from 'react'
import { getPyqPracticeInsights, type PyqPracticeInsights } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

const labels = {
  conceptual: 'Concept gap',
  revision: 'Recall or revision gap',
  silly: 'Avoidable slip',
  over_elimination: 'Wrong elimination'
} as const

function CalibrationPanel({
  title,
  cohort
}: {
  title: string
  cohort: PyqPracticeInsights['calibration']['first']
}): React.JSX.Element {
  return (
    <Card className="flex flex-col gap-2">
      <h3 className="font-semibold">{title}</h3>
      <p className="text-sm text-muted">
        {cohort.with_confidence} of {cohort.eligible} with confidence · {cohort.missing} missing
      </p>
      {cohort.brier === null ? (
        <p className="text-sm text-muted">No confidence data.</p>
      ) : (
        <>
          <p className="font-semibold">Brier score: {cohort.brier}</p>
          <table className="w-full text-left text-sm">
            <thead className="text-muted">
              <tr>
                <th>Estimated</th>
                <th>Attempts</th>
                <th>Observed correct</th>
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
  const nonScored: [string, number][] = counts
    ? [
        ['Earlier revisions', counts.old_revision],
        ['Unscored when submitted', counts.unscored],
        ['Changed while answering', counts.stale],
        ['Timed out', counts.expired],
        ['Skipped', counts.skipped],
        ['Invalid receipt timing or key', counts.invalid]
      ]
    : []

  return (
    <section aria-label="Practice Insights" className="flex max-w-3xl flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <Button onClick={onBack}>Back to PYQ Lab</Button>
        <h1 className="text-xl font-semibold">Practice Insights</h1>
      </header>
      <p className="text-sm text-muted">
        Local practice, not an official score or exam prediction. Only timely owner-confirmed
        receipts for the current question revision count toward accuracy. Topic groups use today’s
        accepted syllabus tags; one attempt can appear in several groups but counts once overall.
      </p>
      {error && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-danger">
            Could not load local practice data.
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
      {!data && !error && (
        <p role="status" className="text-sm text-muted">
          Loading local practice…
        </p>
      )}
      {data && counts && (
        <>
          <label className="flex flex-col gap-1 text-sm font-semibold">
            Filter by topic
            <select
              className="min-h-10 max-w-sm rounded-lg border border-line bg-app-bg px-2 font-normal"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="all">All topics</option>
              {data.topics.map((topic) => (
                <option key={topic.node_id ?? 'untagged'} value={topic.node_id ?? 'untagged'}>
                  {topic.title}
                </option>
              ))}
            </select>
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <Card className="flex flex-col gap-2">
              <h2 className="font-semibold">Current eligible practice</h2>
              <p className="text-sm text-muted">
                {counts.completed} completed attempts in this view
              </p>
              {counts.accuracy_pct === null ? (
                <p>No eligible score yet.</p>
              ) : (
                <p className="font-semibold">
                  {counts.accuracy_pct}% · {counts.correct} of {counts.eligible} eligible attempts
                  correct
                </p>
              )}
              {counts.median_elapsed_seconds !== null && (
                <p className="text-sm text-muted">
                  Median time: {counts.median_elapsed_seconds} seconds
                </p>
              )}
            </Card>
            <Card className="flex flex-col gap-2">
              <h2 className="font-semibold">Not counted toward accuracy</h2>
              <dl className="flex flex-col gap-1 text-sm">
                {nonScored.map(([label, count]) => (
                  <div key={label} className="flex justify-between gap-4">
                    <dt>{label}</dt>
                    <dd className="tabular-nums">{count}</dd>
                  </div>
                ))}
              </dl>
            </Card>
          </div>
          <Card className="flex flex-col gap-2">
            <h2 className="font-semibold">What you marked on wrong answers</h2>
            <dl className="grid gap-2 text-sm sm:grid-cols-2">
              {Object.entries(labels).map(([id, label]) => (
                <div key={id} className="flex justify-between gap-4">
                  <dt>{label}</dt>
                  <dd>{counts.mistakes[id as keyof typeof labels]}</dd>
                </div>
              ))}
              <div className="flex justify-between gap-4">
                <dt>Left unclassified</dt>
                <dd>{counts.unclassified_incorrect}</dd>
              </div>
            </dl>
          </Card>
          {data.calibration && (
            <section aria-label="Practice confidence calibration" className="flex flex-col gap-3">
              <h2 className="font-semibold">Practice confidence · all topics</h2>
              <p className="text-sm text-muted">
                Your own estimates before seeing the answer. Lower Brier scores mean estimates were
                closer to the recorded practice outcomes. Small samples are descriptive, not a
                prediction.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <CalibrationPanel
                  title="First eligible attempt per current revision"
                  cohort={data.calibration.first}
                />
                <CalibrationPanel
                  title="Repeat attempts, separately"
                  cohort={data.calibration.repeats}
                />
              </div>
            </section>
          )}
        </>
      )}
    </section>
  )
}
