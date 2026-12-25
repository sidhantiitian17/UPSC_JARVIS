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
  return (
    <section aria-label="Finish date" className="flex flex-col gap-1">
      <h3 className="font-semibold">Finish date at your real speed</h3>
      {finish.state === 'ready' && (
        <>
          <p>
            {finish.earliest && finish.latest && finish.earliest === finish.latest
              ? `Around ${longFormat.format(local(finish.earliest))}`
              : finish.earliest && finish.latest
                ? `Between ${longFormat.format(local(finish.earliest))} and ${longFormat.format(local(finish.latest))}`
                : finish.earliest
                  ? `From ${longFormat.format(local(finish.earliest))}, with no clear end: some weeks had little or no progress`
                  : 'More than ten years away at this speed'}
          </p>
          <p className="text-sm text-muted">
            {finish.remaining_pages} of {finish.target_pages} target pages left, about{' '}
            {finish.pages_per_week} verified pages a week (mostly {finish.slow_pages_per_week} to{' '}
            {finish.fast_pages_per_week}).
          </p>
          <p className="text-sm text-muted">
            Covers only the {finish.targeted_nodes} syllabus{' '}
            {finish.targeted_nodes === 1 ? 'entry' : 'entries'} with a page target.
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
  const [week, setWeek] = useState<Week | null>(null)
  const [minutes, setMinutes] = useState('')
  const [error, setError] = useState<string | null>(null)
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

  const run = useCallback(async (work: () => Promise<void>, failed: string): Promise<void> => {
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
    load().catch(() => alive.current && setError('Could not load your weekly review.'))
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
        if (alive.current)
          setError('Your study records changed, so the plan was made again. Check it, then accept.')
      }
    }, 'Could not save the plan.')

  const accepted = week?.accepted
  const isAccepted = !!accepted && accepted.digest === week.plan.digest

  return (
    <Card>
      <section aria-labelledby="weekly-brain-review-title" className="flex flex-col gap-5">
        <header>
          <h2 id="weekly-brain-review-title" className="text-xl font-semibold">
            Your week
          </h2>
          <p className="mt-1 text-sm text-muted">
            {week
              ? `${dayFormat.format(local(week.first_date))} to ${dayFormat.format(local(week.last_date))}. Every number is counted from your study records.`
              : 'What went well, what did not, and a plan for next week.'}
          </p>
        </header>

        {error && (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-danger">
            <span>{error}</span>
            {!week && (
              <Button
                disabled={busy}
                onClick={() => run(() => load(), 'Could not load your weekly review.')}
              >
                Try again
              </Button>
            )}
          </div>
        )}
        {!week && !error && (
          <p role="status" className="text-sm text-muted">
            Loading your week…
          </p>
        )}

        {week && (
          <>
            {week.has_data ? (
              <div className="flex flex-wrap gap-6">
                <Facts
                  title="What went well"
                  facts={week.went_well}
                  empty="Nothing to list here yet."
                />
                <Facts
                  title="What did not go well"
                  facts={week.did_not}
                  empty="Nothing stood out."
                />
              </div>
            ) : (
              <p>{week.message}</p>
            )}

            {week.has_data && (
              <section aria-label="Summary in other words" className="flex flex-col gap-2">
                <div>
                  <Button
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        const next = await api<Wording>('POST', '/insights/week/wording')
                        if (alive.current) setWording(next)
                      }, 'Could not reword the summary.')
                    }
                  >
                    Reword with AI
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
                    Written by AI. Numbers were checked against the facts above
                    {wording.dropped > 0 && `, and ${wording.dropped} that did not fit left out`}.
                  </p>
                )}
              </section>
            )}

            <FinishRange finish={week.finish} />

            {week.topics_due.length > 0 && (
              <section aria-label="Topic recalls due" className="flex flex-col gap-1">
                <h3 className="font-semibold">Topic recalls due</h3>
                <ul className="flex flex-col gap-1 text-sm">
                  {week.topics_due.slice(0, 8).map((t) => (
                    <li key={t.node_id}>
                      {t.next_recall} {t.subject ? `${t.subject}, ` : ''}
                      {t.title}{' '}
                      <span className="text-muted">
                        {t.days_overdue
                          ? `${t.days_overdue} ${t.days_overdue === 1 ? 'day' : 'days'} late`
                          : 'due today'}
                      </span>
                    </li>
                  ))}
                </ul>
                {week.topics_due.length > 8 && (
                  <p className="text-sm text-muted">And {week.topics_due.length - 8} more.</p>
                )}
                <p className="text-xs text-muted">
                  R1 to R4 come 1, 3, 7 and 14 days after the recall before them. A passed recall
                  check or enough remembered cards of the topic completes one.
                </p>
              </section>
            )}

            <section aria-label="Plan for next week" className="flex flex-col gap-3">
              <h3 className="font-semibold">Plan for next week</h3>
              <form
                className="flex flex-wrap items-end gap-3"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (valid) void run(() => load(wanted), 'Could not make the plan again.')
                }}
              >
                <label className="flex flex-col gap-1 text-sm">
                  Study minutes a day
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
                    Update plan
                  </Button>
                )}
                {!valid && (
                  <p className="text-sm text-danger">
                    Enter {MIN} to {MAX} minutes.
                  </p>
                )}
              </form>
              {week.plan.from_real_speed && (
                <p className="text-sm text-muted">
                  Sized by your usual verified study day of the last four weeks.
                </p>
              )}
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
                            <span className="shrink-0 tabular-nums">{i.minutes} min</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <span className="text-muted">Revision and tests only</span>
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
                    {accepted ? 'Replace accepted plan' : 'Accept this plan'}
                  </Button>
                )}
                {accepted && (
                  <>
                    <p role="status" className="text-sm">
                      Plan accepted for {dayFormat.format(local(accepted.first_day))} to{' '}
                      {dayFormat.format(local(accepted.last_day))}.
                    </p>
                    <Button
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          await api('DELETE', '/insights/week/plan')
                          await load(week.plan.daily_minutes)
                        }, 'Could not remove the plan.')
                      }
                    >
                      Remove accepted plan
                    </Button>
                  </>
                )}
              </div>
              <p className="text-xs text-muted">
                Accepted topics appear when you make that day&apos;s plan in Today. You still commit
                each day yourself.
              </p>
            </section>
          </>
        )}
      </section>
    </Card>
  )
}
