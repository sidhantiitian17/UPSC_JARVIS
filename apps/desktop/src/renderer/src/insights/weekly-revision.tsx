import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { ConsolidationPractice } from './consolidation-practice'
import { WeeklyTest } from './weekly-test'

const localTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
type WeeklyReview = components['schemas']['WeeklyReviewOut']
const LABEL: Record<WeeklyReview['queue']['by_source'][number]['source'], string> = {
  generated: 'Generated study questions',
  fallback: 'Offline fallback questions',
  pyq: 'PYQ practice'
}

export function WeeklyRevision(): React.JSX.Element {
  const navigate = useNavigate()
  const [revision, setRevision] = useState(0)
  const [snapshot, setSnapshot] = useState<{
    revision: number
    report: WeeklyReview | null
  } | null>(null)
  const report = snapshot?.revision === revision ? snapshot.report : undefined
  useEffect(() => {
    let alive = true
    void api<WeeklyReview>('GET', '/review/weekly')
      .then((report) => {
        if (alive) setSnapshot({ revision, report })
      })
      .catch(() => {
        if (alive) setSnapshot({ revision, report: null })
      })
    return () => {
      alive = false
    }
  }, [revision])

  return (
    <Card>
      <section aria-labelledby="weekly-revision-title" className="flex flex-col gap-4">
        <header>
          <h2 id="weekly-revision-title" className="text-xl font-semibold">
            Weekly revision ledger
          </h2>
          <p className="mt-1 text-sm text-muted">
            Retained FSRS scheduling records. Seven device-local dates, including today.
          </p>
        </header>
        {report === undefined ? (
          <p role="status" className="text-sm text-muted">
            Loading revision ledger…
          </p>
        ) : report === null ? (
          <div className="flex flex-wrap items-center gap-3">
            <p role="alert" className="text-sm text-danger">
              Could not load revision ledger.
            </p>
            <Button onClick={() => setRevision((old) => old + 1)}>Retry revision ledger</Button>
          </div>
        ) : (
          <>
            <div className="rounded-lg border border-line p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">Due now</h3>
                <Button onClick={() => setRevision((old) => old + 1)}>Refresh ledger</Button>
              </div>
              {Number.isFinite(Date.parse(report.as_of)) && (
                <p className="text-xs text-muted">
                  Checked at{' '}
                  <time dateTime={report.as_of}>{localTime.format(new Date(report.as_of))}</time>{' '}
                  (device time).
                </p>
              )}
              {report.queue.due_now ? (
                <>
                  <div className="mt-2 flex flex-wrap items-baseline justify-between gap-3">
                    <div>
                      <p className="text-lg font-semibold">
                        {report.queue.due_now} {report.queue.due_now === 1 ? 'card' : 'cards'} due
                        now
                      </p>
                      <p className="text-sm text-muted">
                        {report.queue.overdue} overdue from earlier local dates
                      </p>
                    </div>
                    <div>
                      {report.queue.remaining_today ? (
                        <p className="text-sm text-muted">
                          {report.queue.remaining_today} remaining today under your review limit
                        </p>
                      ) : (
                        <p className="text-sm text-muted">
                          Your review allowance is exhausted today.
                        </p>
                      )}
                      <Button className="mt-2" onClick={() => navigate('/today')}>
                        {report.queue.remaining_today ? 'Open Today to review' : 'Open Today'}
                      </Button>
                    </div>
                  </div>
                  <ul
                    aria-label="Eligible cards by question source"
                    className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted"
                  >
                    {report.queue.by_source
                      .filter((entry) => entry.due > 0)
                      .map((entry) => (
                        <li key={entry.source}>
                          {LABEL[entry.source]}: {entry.due}
                        </li>
                      ))}
                  </ul>
                  <p className="mt-2 text-xs text-muted">
                    Pending recall gates and the daily review limit still apply.
                  </p>
                </>
              ) : (
                <p className="mt-1 text-sm text-muted">No review cards due right now.</p>
              )}
            </div>

            <div>
              <h3 className="font-semibold">Scheduling history</h3>
              {report.logged_updates > 0 ? (
                <p className="mt-1 text-sm">
                  {report.logged_updates} recorded updates across {report.distinct_cards} distinct
                  cards
                </p>
              ) : (
                <p className="mt-1 text-sm text-muted">
                  No recorded scheduling updates in these seven dates.
                </p>
              )}
              <div className="mt-3 overflow-x-auto">
                <table
                  aria-label="Daily scheduling updates"
                  className="w-full min-w-[18rem] text-sm"
                >
                  <thead className="text-left text-muted">
                    <tr>
                      <th scope="col" className="pb-2">
                        Local date
                      </th>
                      <th scope="col" className="px-2 pb-2 text-right">
                        Updates
                      </th>
                      <th scope="col" className="px-2 pb-2 text-right">
                        Hard, Good, Easy
                      </th>
                      <th scope="col" className="pb-2 text-right">
                        Again or lapse
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line tabular-nums">
                    {report.days.map((day) => (
                      <tr key={day.date}>
                        <th scope="row" className="py-2 text-left font-normal">
                          <time dateTime={day.date}>{day.date}</time>
                        </th>
                        <td className="px-2 text-right">{day.logged_updates}</td>
                        <td className="px-2 text-right">{day.non_again_ratings}</td>
                        <td className="text-right">{day.again_or_lapse}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-3 text-sm text-muted">
                Again records can come from self-ratings or recall/PYQ lapses. New cards do not
                necessarily create a log entry. This is not a measure of mastery or completed review
                sessions.
              </p>
            </div>
          </>
        )}
      </section>
      <ConsolidationPractice />
      <WeeklyTest />
    </Card>
  )
}
