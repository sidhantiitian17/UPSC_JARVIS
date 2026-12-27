import { useInsightsText, type InsightsKey } from '../i18n/screens/insights'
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
const LABEL: Record<WeeklyReview['queue']['by_source'][number]['source'], InsightsKey> = {
  generated: 'weeklyGenerated',
  fallback: 'weeklyFallback',
  pyq: 'weeklyPyq'
}

export function WeeklyRevision(): React.JSX.Element {
  const t = useInsightsText()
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
            {t('weeklyLedgerTitle')}
          </h2>
          <p className="mt-1 text-sm text-muted">{t('weeklyLedgerHint')}</p>
        </header>
        {report === undefined ? (
          <p role="status" className="text-sm text-muted">
            {t('weeklyLedgerLoad')}
          </p>
        ) : report === null ? (
          <div className="flex flex-wrap items-center gap-3">
            <p role="alert" className="text-sm text-danger">
              {t('weeklyLedgerError')}
            </p>
            <Button onClick={() => setRevision((old) => old + 1)}>{t('weeklyLedgerRetry')}</Button>
          </div>
        ) : (
          <>
            <div className="rounded-lg border border-line p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">{t('weeklyLedgerDue')}</h3>
                <Button onClick={() => setRevision((old) => old + 1)}>
                  {t('weeklyLedgerRefresh')}
                </Button>
              </div>
              {Number.isFinite(Date.parse(report.as_of)) && (
                <p className="text-xs text-muted">
                  {t('weeklyLedgerChecked')}{' '}
                  <time dateTime={report.as_of}>{localTime.format(new Date(report.as_of))}</time>{' '}
                  {t('weeklyLedgerDeviceTime')}
                </p>
              )}
              {report.queue.due_now ? (
                <>
                  <div className="mt-2 flex flex-wrap items-baseline justify-between gap-3">
                    <div>
                      <p className="text-lg font-semibold">
                        {t(report.queue.due_now === 1 ? 'weeklyLedgerOne' : 'weeklyLedgerMany', {
                          count: report.queue.due_now
                        })}
                      </p>
                      <p className="text-sm text-muted">
                        {t('weeklyLedgerOverdue', { count: report.queue.overdue })}
                      </p>
                    </div>
                    <div>
                      {report.queue.remaining_today ? (
                        <p className="text-sm text-muted">
                          {t('weeklyLedgerRemaining', { count: report.queue.remaining_today })}
                        </p>
                      ) : (
                        <p className="text-sm text-muted">{t('weeklyLedgerExhausted')}</p>
                      )}
                      <Button className="mt-2" onClick={() => navigate('/today')}>
                        {report.queue.remaining_today
                          ? t('weeklyReviewToday')
                          : t('weeklyLedgerToday')}
                      </Button>
                    </div>
                  </div>
                  <ul
                    aria-label={t('weeklyLedgerSource')}
                    className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted"
                  >
                    {report.queue.by_source
                      .filter((entry) => entry.due > 0)
                      .map((entry) => (
                        <li key={entry.source}>
                          {t(LABEL[entry.source])}: {entry.due}
                        </li>
                      ))}
                  </ul>
                  <p className="mt-2 text-xs text-muted">{t('weeklyLedgerGate')}</p>
                </>
              ) : (
                <p className="mt-1 text-sm text-muted">{t('weeklyLedgerNoDue')}</p>
              )}
            </div>

            <div>
              <h3 className="font-semibold">{t('weeklyLedgerHistory')}</h3>
              {report.logged_updates > 0 ? (
                <p className="mt-1 text-sm">
                  {t('weeklyLedgerHistoryCount', {
                    updates: report.logged_updates,
                    cards: report.distinct_cards
                  })}
                </p>
              ) : (
                <p className="mt-1 text-sm text-muted">{t('weeklyLedgerNoHistory')}</p>
              )}
              <div className="mt-3 overflow-x-auto">
                <table aria-label={t('weeklyLedgerTable')} className="w-full min-w-[18rem] text-sm">
                  <thead className="text-left text-muted">
                    <tr>
                      <th scope="col" className="pb-2">
                        {t('weeklyLedgerDate')}
                      </th>
                      <th scope="col" className="px-2 pb-2 text-right">
                        {t('weeklyLedgerUpdates')}
                      </th>
                      <th scope="col" className="px-2 pb-2 text-right">
                        {t('weeklyLedgerRatings')}
                      </th>
                      <th scope="col" className="pb-2 text-right">
                        {t('weeklyLedgerAgain')}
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
              <p className="mt-3 text-sm text-muted">{t('weeklyLedgerCaution')}</p>
            </div>
          </>
        )}
      </section>
      <ConsolidationPractice />
      <WeeklyTest />
    </Card>
  )
}
