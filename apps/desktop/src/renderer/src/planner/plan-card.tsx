import { useEffect, useRef, useState } from 'react'
import {
  ApiError,
  api,
  commitPlan,
  getPlannerStatus,
  makePlan,
  type DayPlan,
  type PlannerStatus
} from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { TodayIntention } from '../today/intention-handoff'
import { useLocale } from '../i18n/locale-context'
import { CatchUpGate } from './catch-up-gate'
import { StudyWindows } from './study-windows'

const istStudyDay = (now: Date): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(now)

/** Coming back from the answers records a finished catch-up gate without another click. */
async function readStatus(): Promise<PlannerStatus> {
  const status = await getPlannerStatus()
  const gate = status.catch_up
  if (gate?.status !== 'started' || gate.needed == null || gate.done_count < gate.needed)
    return status
  try {
    await api('POST', '/planner/catch-up/check')
    return await getPlannerStatus()
  } catch {
    return status // the owner can still press the check button
  }
}

const LABEL: Record<string, string> = {
  review: 'Review',
  study: 'Study',
  revision: 'Revision',
  test: 'Practice test',
  break: 'Break',
  catch_up: 'Catch-up gate'
}

export function PlanCard({
  onReview,
  onRead
}: {
  onReview?: () => void
  onRead?: () => void
} = {}): React.JSX.Element {
  const { locale, t } = useLocale()
  const [hours, setHours] = useState('4')
  const [weak, setWeak] = useState('')
  const [plan, setPlan] = useState<DayPlan | null>(null)
  const [status, setStatus] = useState<PlannerStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [committed, setCommitted] = useState(false)
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const edit = useRef(0)

  useEffect(() => {
    let alive = true
    readStatus()
      .then((s) => alive && setStatus(s))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  const valid = (): number | null => {
    const n = Number(hours)
    if (!Number.isFinite(n) || n < 1 || n > 16) {
      setError('Free hours must be between 1 and 16.')
      return null
    }
    setError(null)
    return n
  }

  const make = async (): Promise<void> => {
    const n = valid()
    if (n === null || lock.current) return
    edit.current++
    lock.current = true
    setBusy(true)
    setPlan(null)
    try {
      setPlan(await makePlan(n, weak))
      setCommitted(false)
    } catch {
      setError('Could not build a plan. Is the local service running?')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  const commit = async (): Promise<void> => {
    const n = valid()
    if (n === null || !plan || lock.current) return
    edit.current++
    lock.current = true
    setBusy(true)
    try {
      const saved = await commitPlan({
        free_hours: n,
        ...(weak && { weak_subject: weak }),
        preview_date: plan.preview_date,
        preview_digest: plan.preview_digest,
        clock_from: plan.clock_from
      })
      setCommitted(true)
      setStatus((previous) => previous && { ...previous, committed_today: saved })
    } catch (err) {
      setPlan(null)
      setCommitted(false)
      setError(
        err instanceof ApiError && err.status === 409
          ? 'The preview changed. Make a new plan before committing.'
          : 'Could not save the plan. Make a new preview and review before retrying.'
      )
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  const stale = (): void => {
    edit.current++
    setPlan(null)
    setCommitted(false)
    setError(null)
  }

  const setNormalPlan = async (normal: boolean): Promise<void> => {
    if (lock.current) return
    stale()
    lock.current = true
    setBusy(true)
    try {
      const last_60 = await api<NonNullable<PlannerStatus['last_60']>>('PUT', '/planner/last-60', {
        day: istStudyDay(new Date()),
        normal_plan: normal
      })
      setStatus((previous) => previous && { ...previous, last_60 })
    } catch {
      setError('Could not change today’s plan mode. Reload this screen and try again.')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  const last60 = status?.last_60
  const prepareIntention = (): ((minutes: number) => boolean) => {
    const before = edit.current
    return (minutes) => {
      if (before !== edit.current || lock.current) return false
      edit.current++
      setHours(String(minutes / 60))
      setPlan(null)
      setCommitted(false)
      setError(null)
      return true
    }
  }

  return (
    <Card className="flex flex-col gap-3">
      <h2 lang={locale} className="text-xl font-semibold">
        {t('planDay')}
      </h2>

      {status?.yesterday && (
        <p className="text-sm text-muted">
          Yesterday: {status.yesterday.verified_minutes} of {status.yesterday.committed_minutes} min
          verified.
        </p>
      )}
      {status?.committed_today && (
        <p className="text-sm">
          You committed to {status.committed_today.study_minutes} min of study today.
        </p>
      )}

      {status?.committed_today?.source === 'topic_calendar' && (
        <p className="text-sm text-muted">
          From your topic calendar:{' '}
          {status.committed_today.blocks
            .filter((b) => b.topic)
            .map((b) => `${b.topic} (${b.minutes} min)`)
            .join(', ')}
          .
        </p>
      )}
      {status?.catch_up && (
        <CatchUpGate
          gate={status.catch_up}
          onReview={onReview}
          onRead={onRead}
          onChange={(gate) => {
            setStatus(
              (previous) =>
                previous && {
                  ...previous,
                  catch_up: gate,
                  catch_up_due: previous.catch_up_due && gate.status !== 'done'
                }
            )
            if (gate.status === 'done') stale()
          }}
        />
      )}
      {last60?.in_last_60 && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line p-3 text-sm">
          <p>
            {last60.days_left} days to your exam.{' '}
            {last60.active
              ? 'Today’s plan has revision and tests only.'
              : 'You chose a normal plan for today.'}
          </p>
          <Button disabled={busy} onClick={() => void setNormalPlan(last60.active)}>
            {last60.active ? 'Use a normal plan today' : 'Back to revision and tests'}
          </Button>
        </div>
      )}

      <TodayIntention disabled={busy} prepareApply={prepareIntention} />

      <div className="flex flex-wrap items-end gap-3">
        <label lang={locale} className="flex flex-col gap-1 text-sm">
          {t('freeHoursToday')}
          <input
            type="number"
            min={1}
            max={16}
            step={0.5}
            aria-label={t('freeHours')}
            value={hours}
            disabled={busy}
            onChange={(e) => {
              edit.current++
              setHours(e.target.value)
              setPlan(null)
              setCommitted(false)
              setError(null)
            }}
            className="min-h-10 w-24 rounded-lg border border-line bg-app-bg px-3"
          />
        </label>
        {!!status?.subjects?.length && (
          <label className="flex min-w-0 flex-col gap-1 text-sm">
            Weak subject (optional)
            <select
              value={weak}
              disabled={busy}
              onChange={(e) => {
                setWeak(e.target.value)
                stale()
              }}
              className="min-h-10 w-64 max-w-full rounded-lg border border-line bg-app-bg px-3"
            >
              <option value="">Use my recall results</option>
              {status.subjects.map((subject) => (
                <option key={subject.id} value={subject.id}>
                  {subject.title}
                </option>
              ))}
            </select>
          </label>
        )}
        <Button lang={locale} disabled={busy} onClick={make}>
          {t('makePlan')}
        </Button>
      </div>

      <StudyWindows disabled={busy} onSaved={stale} />

      {error && (
        <div role="alert" className="rounded-lg border border-danger p-2 text-sm text-danger">
          {error}
        </div>
      )}

      {plan && (
        <>
          {plan.notes.map((n) => (
            <p key={n} className="rounded-lg border border-line p-2 text-sm">
              {n}
            </p>
          ))}
          <ol aria-label="Today's plan" className="flex flex-col gap-1">
            {plan.blocks.map((b, i) => (
              <li
                key={i}
                className="flex items-baseline justify-between gap-4 border-b border-line py-1 text-sm last:border-0"
              >
                <span>
                  {b.starts && b.ends && (
                    <span className="mr-2 tabular-nums">
                      {b.starts} to {b.ends}
                    </span>
                  )}
                  <span className="font-semibold">{LABEL[b.kind] ?? b.kind}</span>
                  {b.subject && <span>: {b.subject}</span>}
                  {b.topic && <span>, {b.topic}</span>}
                  <span className="ml-2 text-muted">{b.reason}</span>
                </span>
                <span className="shrink-0">{b.minutes} min</span>
              </li>
            ))}
          </ol>
          <p className="text-xs text-muted">
            {plan.planned_minutes} of {plan.free_minutes} min planned
          </p>
          {committed ? (
            <p role="status" lang={locale}>
              {t('planCommitted')}
            </p>
          ) : (
            <Button lang={locale} disabled={busy} onClick={commit}>
              {t('commitPlan')}
            </Button>
          )}
        </>
      )}
    </Card>
  )
}
