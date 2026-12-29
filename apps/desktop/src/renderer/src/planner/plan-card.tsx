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
import { PLANNER_MESSAGES, type PlannerMessageKey } from '../i18n/screens/planner'
import { screenText } from '../i18n/screens/types'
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

const LABEL_KEYS: Record<string, PlannerMessageKey> = {
  review: 'kindReview',
  study: 'kindStudy',
  revision: 'kindRevision',
  test: 'kindTest',
  break: 'kindBreak',
  catch_up: 'kindCatchUp'
}

/** The blocks of a plan, in order. The reasons belong to the preview, where the owner still decides. */
function PlanBlocks({
  blocks,
  reasons = false
}: {
  blocks: DayPlan['blocks']
  reasons?: boolean
}): React.JSX.Element {
  const { locale } = useLocale()
  const msg = (key: PlannerMessageKey, vars?: Record<string, string | number>): string =>
    screenText(PLANNER_MESSAGES, locale, key, vars)
  return (
    <ol aria-label={msg('todaysPlanAria')} className="flex flex-col gap-1">
      {blocks.map((b, i) => (
        <li
          key={i}
          className="flex items-baseline justify-between gap-4 border-b border-line py-1 text-sm last:border-0"
        >
          <span>
            {b.starts && b.ends && (
              <span className="mr-2 tabular-nums">
                {msg('timeSpan', { starts: b.starts, ends: b.ends })}
              </span>
            )}
            <span className="font-semibold">
              {LABEL_KEYS[b.kind] ? msg(LABEL_KEYS[b.kind]) : b.kind}
            </span>
            {b.subject && <span>: {b.subject}</span>}
            {b.topic && <span>, {b.topic}</span>}
            {reasons && <span className="ml-2 text-muted">{b.reason}</span>}
          </span>
          <span className="shrink-0">{msg('minutesShort', { minutes: b.minutes })}</span>
        </li>
      ))}
    </ol>
  )
}

export function PlanCard({
  onReview,
  onRead
}: {
  onReview?: () => void
  onRead?: () => void
} = {}): React.JSX.Element {
  const { locale, t } = useLocale()
  const msg = (key: PlannerMessageKey, vars?: Record<string, string | number>): string =>
    screenText(PLANNER_MESSAGES, locale, key, vars)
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
      setError(msg('errFreeHours'))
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
      setError(msg('errBuildPlan'))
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
          ? msg('errPreviewChanged')
          : msg('errSavePlan')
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
      setError(msg('errPlanMode'))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  const last60 = status?.last_60
  const committedPlan = status?.committed_today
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

  // With today's plan in place the form steps back; until then it is what the card is for.
  const planned = committedPlan?.source === 'daily' && !plan
  const maker = (
    <>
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
            {msg('weakSubject')}
            <select
              value={weak}
              disabled={busy}
              onChange={(e) => {
                setWeak(e.target.value)
                stale()
              }}
              className="min-h-10 w-64 max-w-full rounded-lg border border-line bg-app-bg px-3"
            >
              <option value="">{msg('useRecallResults')}</option>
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
    </>
  )

  return (
    <Card className="today-plan flex flex-col gap-3" lang={locale}>
      <h2 lang={locale} className="text-xl font-semibold">
        {t('planDay')}
      </h2>

      {status?.yesterday && (
        <p className="text-sm text-muted">
          {msg('yesterdaySummary', {
            verified: status.yesterday.verified_minutes,
            committed: status.yesterday.committed_minutes
          })}
        </p>
      )}
      {status?.committed_today && (
        <p className="text-sm">
          {msg('committedToday', { minutes: status.committed_today.study_minutes })}
        </p>
      )}

      {planned && <PlanBlocks blocks={committedPlan.blocks} />}
      {status?.committed_today?.source === 'topic_calendar' && (
        <p className="text-sm text-muted">
          {msg('fromTopicCalendar', {
            items: status.committed_today.blocks
              .filter((b) => b.topic)
              .map((b) => `${b.topic} (${msg('minutesShort', { minutes: b.minutes })})`)
              .join(', ')
          })}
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
            {last60.days_left == null
              ? msg('last60DaysUnknown')
              : msg('last60DaysLeft', { days: last60.days_left })}{' '}
            {last60.active ? msg('last60Active') : msg('last60Normal')}
          </p>
          <Button disabled={busy} onClick={() => void setNormalPlan(last60.active)}>
            {last60.active ? msg('useNormalPlan') : msg('backToRevisionTests')}
          </Button>
        </div>
      )}

      {planned ? (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted">{msg('changePlan')}</summary>
          <div className="mt-3 flex flex-col gap-3">{maker}</div>
        </details>
      ) : (
        maker
      )}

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
          <PlanBlocks blocks={plan.blocks} reasons />
          <p className="text-xs text-muted">
            {msg('plannedOfFree', { planned: plan.planned_minutes, free: plan.free_minutes })}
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
