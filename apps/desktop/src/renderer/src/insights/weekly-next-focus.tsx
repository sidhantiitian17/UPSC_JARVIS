import { useInsightsText } from '../i18n/screens/insights'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Card } from '../components/ui/card'
import { Button } from '../components/ui/button'

type NextFocus = components['schemas']['NextFocusOut']

export function WeeklyNextFocus(): React.JSX.Element {
  const t = useInsightsText()
  const navigate = useNavigate()
  const [request, setRequest] = useState(0)
  const [snapshot, setSnapshot] = useState<{ request: number; data: NextFocus | null } | null>(null)
  const data = snapshot?.request === request ? snapshot.data : undefined

  useEffect(() => {
    if (request === 0) return
    let alive = true
    void api<NextFocus>('GET', '/review/next-focus')
      .then((data) => {
        if (alive) setSnapshot({ request, data })
      })
      .catch(() => {
        if (alive) setSnapshot({ request, data: null })
      })
    return () => {
      alive = false
    }
  }, [request])

  const waiting = request > 0 && data === undefined
  const dueActionable = !!data?.groups.some((group) => group.eligible_incorrect_cards > 0)
  return (
    <Card>
      <section aria-labelledby="weekly-next-focus-title" className="flex flex-col gap-3">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="weekly-next-focus-title" className="text-xl font-semibold">
              {t('weeklyFocusTitle')}
            </h2>
            <p className="mt-1 text-sm text-muted">{t('weeklyFocusHint')}</p>
          </div>
          <Button disabled={waiting} onClick={() => setRequest((previous) => previous + 1)}>
            {request === 0
              ? t('weeklyFocusLoad')
              : data === null
                ? t('weeklyFocusRetry')
                : t('weeklyFocusRefresh')}
          </Button>
        </header>
        {waiting && (
          <p role="status" className="text-sm text-muted">
            {t('weeklyFocusWaiting')}
          </p>
        )}
        {data === null && (
          <p role="alert" className="text-sm text-danger">
            {t('weeklyFocusError')}
          </p>
        )}
        {data && (
          <>
            <p className="text-xs text-muted">
              <time dateTime={data.first_date}>{data.first_date}</time> {t('weeklyFocusTo')}{' '}
              <time dateTime={data.last_date}>{data.last_date}</time> {t('weeklyFocusDates')}
            </p>
            <div className="rounded-lg border border-line p-3">
              <p className="font-semibold tabular-nums">
                {t('weeklyFocusMeasured', {
                  observed: data.observed_cards,
                  active: data.active_pyq_cards
                })}
              </p>
              <p className="mt-1 text-sm text-muted">
                {t('weeklyFocusUnknown', {
                  unknown: data.unknown_cards,
                  stale: data.stale_cards,
                  unassigned: data.unassigned_cards
                })}
              </p>
            </div>
            {!data.roster_available ? (
              <p className="text-sm">{t('weeklyFocusRoster')}</p>
            ) : !data.groups.length ? (
              <p className="text-sm">{t('weeklyFocusNoObs')}</p>
            ) : (
              <>
                <p className="text-sm font-medium">
                  {data.groups.some((group) => group.incorrect_cards > 0)
                    ? t('weeklyFocusGaps')
                    : t('weeklyFocusNoWrong')}
                </p>
                <ul
                  aria-label={t('weeklyFocusObserved')}
                  className="divide-y divide-line rounded-lg border border-line"
                >
                  {data.groups.map((group) => (
                    <li
                      key={group.node_id}
                      className="flex flex-wrap items-start justify-between gap-2 p-3"
                    >
                      <div className="min-w-0">
                        <p className="break-words font-medium">{group.title}</p>
                        <p className="text-sm tabular-nums">
                          {t('weeklyFocusIncorrect', {
                            incorrect: group.incorrect_cards,
                            observed: group.observed_cards
                          })}
                        </p>
                      </div>
                      <p className="text-sm text-muted tabular-nums">
                        {t('weeklyFocusAdmitted', {
                          due: group.due_incorrect_cards,
                          admitted: group.eligible_incorrect_cards
                        })}
                      </p>
                    </li>
                  ))}
                </ul>
                {!!data.omitted_groups && (
                  <p className="text-xs text-muted">
                    {t('weeklyFocusOmitted', { count: data.omitted_groups })}
                  </p>
                )}
                {data.remaining_today === 0 ? (
                  <p className="text-sm text-muted">{t('weeklyFocusLimit')}</p>
                ) : (
                  <p className="text-sm text-muted">
                    {t('weeklyFocusRemaining', { count: data.remaining_today })}
                  </p>
                )}
                {dueActionable && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button onClick={() => navigate('/today')}>{t('weeklyReviewToday')}</Button>
                    <span className="text-xs text-muted">{t('weeklyFocusOrder')}</span>
                  </div>
                )}
              </>
            )}
            <p className="text-xs text-muted">{t('weeklyFocusCaution')}</p>
          </>
        )}
      </section>
    </Card>
  )
}
