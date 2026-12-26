import { useBrainText, type BrainKey } from '../i18n/screens/insights-brain'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

type Week = components['schemas']['WeekOut']
type Wording = components['schemas']['WeekWording']
type Finish = components['schemas']['FinishRange']
type Item = Week['plan']['days'][number]['items'][number]

const MIN = 30
const MAX = 600
const dayFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' })
const weekdayFormat = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  day: 'numeric',
  month: 'short'
})
const longFormat = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'long',
  year: 'numeric'
})
/** A plain date is a local day; `new Date('2026-11-05')` would read it as UTC. */
const local = (iso: string): Date => new Date(`${iso}T00:00:00`)

function Facts({
  title,
  facts,
  empty
}: {
  title: string
  facts: Week['went_well']
  empty: string
}): React.JSX.Element {
  return (
    <section aria-label={title} className="flex min-w-0 flex-1 flex-col gap-2">
      <h3 className="font-semibold">{title}</h3>
      {facts.length ? (
        <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
          {facts.map((f) => (
            <li key={f.key}>{f.text}</li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">{empty}</p>
      )}
    </section>
  )
}

function FinishRange({ finish }: { finish: Finish }): React.JSX.Element {
  const t = useBrainText()
  return (
    <section aria-label={t('finishDate')} className="flex flex-col gap-1">
      <h3 className="font-semibold">{t('finishTitle')}</h3>
      {finish.state === 'ready' && (
        <>
          <p>
            {finish.earliest && finish.latest && finish.earliest === finish.latest
              ? t('finishAround', { date: longFormat.format(local(finish.earliest)) })
              : finish.earliest && finish.latest
                ? t('finishBetween', {
                    early: longFormat.format(local(finish.earliest)),
                    late: longFormat.format(local(finish.latest))
                  })
                : finish.earliest
                  ? t('finishOpen', { date: longFormat.format(local(finish.earliest)) })
                  : t('finishFar')}
          </p>
          <p className="text-sm text-muted">
            {t('finishPages', {
              remaining: finish.remaining_pages ?? '',
              target: finish.target_pages ?? '',
              rate: finish.pages_per_week ?? '',
              slow: finish.slow_pages_per_week ?? '',
              fast: finish.fast_pages_per_week ?? ''
            })}
          </p>
          <p className="text-sm text-muted">
            {t(finish.targeted_nodes === 1 ? 'finishEntry' : 'finishEntries', {
              count: finish.targeted_nodes
            })}
          </p>
        </>
      )}
      <p className="text-sm text-muted">{finish.message}</p>
    </section>
  )
}

const itemName = (i: Item): string =>
  i.subject && i.subject !== i.title ? `${i.subject}, ${i.title}` : i.title

export function WeeklyBrainReview(): React.JSX.Element {
  const t = useBrainText()
  const [week, setWeek] = useState<Week | null>(null)
  const [minutes, setMinutes] = useState('')
  const [error, setError] = useState<BrainKey | null>(null)
  const [busy, setBusy] = useState(false)
  const [wording, setWording] = useState<Wording | null>(null)
  const alive = useRef(true)

  const show = useCallback((next: Week): void => {
    if (!alive.current) return
    setWeek(next)
    setMinutes(String(next.plan.daily_minutes))
  }, [])

  const load = useCallback(
    async (daily?: number): Promise<void> => {
      const query = daily === undefined ? '' : `?daily_minutes=${daily}`
      show(await api<Week>('GET', `/insights/week${query}`))
    },
    [show]
  )

  const run = useCallback(async (work: () => Promise<void>, failed: BrainKey): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await work()
    } catch {
      if (alive.current) setError(failed)
    } finally {
      if (alive.current) setBusy(false)
    }
  }, [])

  useEffect(() => {
    alive.current = true
    load().catch(() => alive.current && setError('weekLoadError'))
    return () => {
      alive.current = false
    }
  }, [load])

  const wanted = Number(minutes)
  const valid = minutes.trim() !== '' && Number.isInteger(wanted) && wanted >= MIN && wanted <= MAX
  const shown = week?.plan.daily_minutes === wanted

  const accept = (plan: Week['plan']): Promise<void> =>
    run(async () => {
      try {
        const body = { daily_minutes: plan.daily_minutes, digest: plan.digest }
        show(await api<Week>('POST', '/insights/week/plan', body))
      } catch (e) {
        if (!(e instanceof ApiError) || e.status !== 409) throw e
        await load(plan.daily_minutes)
        if (alive.current) setError('weekChanged')
      }
    }, 'weekSaveError')

  const accepted = week?.accepted
  const isAccepted = !!accepted && accepted.digest === week.plan.digest

  return (
    <Card>
      <section aria-labelledby="weekly-brain-review-title" className="flex flex-col gap-5">
        <header>
          <h2 id="weekly-brain-review-title" className="text-xl font-semibold">
            {t('weekTitle')}
          </h2>
          <p className="mt-1 text-sm text-muted">
            {week
              ? t('weekRange', {
                  first: dayFormat.format(local(week.first_date)),
                  last: dayFormat.format(local(week.last_date))
                })
              : t('weekIntro')}
          </p>
        </header>

        {error && (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-danger">
            <span>{t(error)}</span>
            {!week && (
              <Button disabled={busy} onClick={() => run(() => load(), 'weekLoadError')}>
                {t('weekRetry')}
              </Button>
            )}
          </div>
        )}
        {!week && !error && (
          <p role="status" className="text-sm text-muted">
            {t('weekLoading')}
          </p>
        )}

        {week && (
          <>
            {week.has_data ? (
              <div className="flex flex-wrap gap-6">
                <Facts title={t('weekWell')} facts={week.went_well} empty={t('weekNothingWell')} />
                <Facts title={t('weekNotWell')} facts={week.did_not} empty={t('weekNothingBad')} />
              </div>
            ) : (
              <p>{week.message}</p>
            )}

            {week.has_data && (
              <section aria-label={t('weekSummary')} className="flex flex-col gap-2">
                <div>
                  <Button
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        const next = await api<Wording>('POST', '/insights/week/wording')
                        if (alive.current) setWording(next)
                      }, 'weekWordingError')
                    }
                  >
                    {t('weekReword')}
                  </Button>
                </div>
                {wording?.lines.map((l) => (
                  <p key={l.key} className="text-sm">
                    {l.text}
                  </p>
                ))}
                {wording?.notice && (
                  <p role="status" className="text-sm text-muted">
                    {wording.notice}
                  </p>
                )}
                {!!wording?.lines.length && (
                  <p className="text-xs text-muted">
                    {t('weekAiClaim')}
                    {wording.dropped > 0 && t('weekAiDropped', { count: wording.dropped })}.
                  </p>
                )}
              </section>
            )}

            <FinishRange finish={week.finish} />

            {week.topics_due.length > 0 && (
              <section aria-label={t('weekDue')} className="flex flex-col gap-1">
                <h3 className="font-semibold">{t('weekDue')}</h3>
                <ul className="flex flex-col gap-1 text-sm">
                  {week.topics_due.slice(0, 8).map((topic) => (
                    <li key={topic.node_id}>
                      {topic.next_recall} {topic.subject ? `${topic.subject}, ` : ''}
                      {topic.title}{' '}
                      <span className="text-muted">
                        {topic.days_overdue
                          ? t(topic.days_overdue === 1 ? 'weekDayLate' : 'weekDaysLate', {
                              count: topic.days_overdue
                            })
                          : t('weekDueToday')}
                      </span>
                    </li>
                  ))}
                </ul>
                {week.topics_due.length > 8 && (
                  <p className="text-sm text-muted">
                    {t('weekMore', { count: week.topics_due.length - 8 })}
                  </p>
                )}
                <p className="text-xs text-muted">{t('weekRitual')}</p>
              </section>
            )}

            <section aria-label={t('weekPlan')} className="flex flex-col gap-3">
              <h3 className="font-semibold">{t('weekPlan')}</h3>
              <form
                className="flex flex-wrap items-end gap-3"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (valid) void run(() => load(wanted), 'weekReplanError')
                }}
              >
                <label className="flex flex-col gap-1 text-sm">
                  {t('weekDaily')}
                  <input
                    type="number"
                    min={MIN}
                    max={MAX}
                    step={5}
                    value={minutes}
                    disabled={busy}
                    onChange={(e) => setMinutes(e.target.value)}
                    className="min-h-10 w-28 rounded-lg border border-line bg-app-bg px-3"
                  />
                </label>
                {!shown && (
                  <Button type="submit" disabled={busy || !valid}>
                    {t('weekUpdate')}
                  </Button>
                )}
                {!valid && (
                  <p className="text-sm text-danger">
                    {t('weekRangeMinutes', { min: MIN, max: MAX })}
                  </p>
                )}
              </form>
              {week.plan.from_real_speed && <p className="text-sm text-muted">{t('weekSized')}</p>}
              <ol className="flex flex-col divide-y divide-line">
                {week.plan.days.map((d) => (
                  <li key={d.day} className="flex flex-wrap gap-x-4 gap-y-1 py-2 text-sm">
                    <time dateTime={d.day} className="w-28 shrink-0 font-semibold">
                      {weekdayFormat.format(local(d.day))}
                    </time>
                    {d.items.length ? (
                      <ul className="flex min-w-0 flex-1 flex-col gap-1">
                        {d.items.map((i) => (
                          <li key={`${i.kind}-${i.node_id}`} className="flex justify-between gap-3">
                            <span className="min-w-0">
                              {itemName(i)} <span className="text-muted">{i.reason}</span>
                            </span>
                            <span className="shrink-0 tabular-nums">
                              {t('weekDuration', { minutes: i.minutes })}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <span className="text-muted">{t('weekRevisionOnly')}</span>
                    )}
                  </li>
                ))}
              </ol>
              <div className="flex flex-wrap items-center gap-3">
                {!isAccepted && (
                  <Button
                    variant="primary"
                    disabled={busy || !shown}
                    onClick={() => accept(week.plan)}
                  >
                    {accepted ? t('weekReplace') : t('weekAccept')}
                  </Button>
                )}
                {accepted && (
                  <>
                    <p role="status" className="text-sm">
                      {t('weekAccepted', {
                        first: dayFormat.format(local(accepted.first_day)),
                        last: dayFormat.format(local(accepted.last_day))
                      })}
                    </p>
                    <Button
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          await api('DELETE', '/insights/week/plan')
                          await load(week.plan.daily_minutes)
                        }, 'weekRemoveError')
                      }
                    >
                      {t('weekRemove')}
                    </Button>
                  </>
                )}
              </div>
              <p className="text-xs text-muted">{t('weekPlanCaution')}</p>
            </section>
          </>
        )}
      </section>
    </Card>
  )
}
