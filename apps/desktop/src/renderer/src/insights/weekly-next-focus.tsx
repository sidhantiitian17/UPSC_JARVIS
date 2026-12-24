import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Card } from '../components/ui/card'
import { Button } from '../components/ui/button'

type NextFocus = components['schemas']['NextFocusOut']

export function WeeklyNextFocus(): React.JSX.Element {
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
              Weekly next-focus
            </h2>
            <p className="mt-1 text-sm text-muted">
              Find observed recall gaps in your current PYQ review cards. Uses seven device-local
              dates and only the latest qualifying first response per distinct card.
            </p>
          </div>
          <Button disabled={waiting} onClick={() => setRequest((previous) => previous + 1)}>
            {request === 0
              ? 'Load weekly focus'
              : data === null
                ? 'Retry weekly focus'
                : 'Refresh weekly focus'}
          </Button>
        </header>
        {waiting && (
          <p role="status" className="text-sm text-muted">
            Checking retained evidence…
          </p>
        )}
        {data === null && (
          <p role="alert" className="text-sm text-danger">
            Could not load weekly focus.
          </p>
        )}
        {data && (
          <>
            <p className="text-xs text-muted">
              <time dateTime={data.first_date}>{data.first_date}</time> to{' '}
              <time dateTime={data.last_date}>{data.last_date}</time> (device dates)
            </p>
            <div className="rounded-lg border border-line p-3">
              <p className="font-semibold tabular-nums">
                {data.observed_cards} of {data.active_pyq_cards} active PYQ cards measured
              </p>
              <p className="mt-1 text-sm text-muted">
                {data.unknown_cards} unknown (including {data.stale_cards} stale or unbound) ·{' '}
                {data.unassigned_cards} without current assignment
              </p>
            </div>
            {!data.roster_available ? (
              <p className="text-sm">
                Loaded ontology unavailable. No topics can be attributed safely.
              </p>
            ) : !data.groups.length ? (
              <p className="text-sm">No current objective observations to prioritize yet.</p>
            ) : (
              <>
                <p className="text-sm font-medium">
                  {data.groups.some((group) => group.incorrect_cards > 0)
                    ? 'Review observed gaps first'
                    : 'No incorrect latest observations in the measured set'}
                </p>
                <ul
                  aria-label="Observed microthemes"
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
                          {group.incorrect_cards} of {group.observed_cards} latest observations
                          incorrect
                        </p>
                      </div>
                      <p className="text-sm text-muted tabular-nums">
                        {group.due_incorrect_cards} due · {group.eligible_incorrect_cards} admitted
                        today
                      </p>
                    </li>
                  ))}
                </ul>
                {!!data.omitted_groups && (
                  <p className="text-xs text-muted">
                    {data.omitted_groups} further measured topics not shown.
                  </p>
                )}
                {data.remaining_today === 0 ? (
                  <p className="text-sm text-muted">
                    No new distinct-card allowance today. Same-day relearning may still be admitted.
                  </p>
                ) : (
                  <p className="text-sm text-muted">
                    {data.remaining_today} remaining distinct-card slots today.
                  </p>
                )}
                {dueActionable && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button onClick={() => navigate('/today')}>Open Today to review</Button>
                    <span className="text-xs text-muted">
                      Ordinary review order and pending recall gates still apply.
                    </span>
                  </div>
                )}
              </>
            )}
            <p className="text-xs text-muted">
              Topics are based on accepted stored tag identity in the checked current ontology, not
              freshly semantically verified. Unknown does not mean incorrect. These observations are
              not mastery, exam scores, or an automatically committed plan.
            </p>
          </>
        )}
      </section>
    </Card>
  )
}
