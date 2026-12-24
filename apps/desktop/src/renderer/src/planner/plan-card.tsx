import { useEffect, useRef, useState } from 'react'
import {
  ApiError,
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

const LABEL: Record<string, string> = {
  review: 'Review',
  study: 'Study',
  break: 'Break',
  catch_up: 'Catch-up gate'
}

export function PlanCard(): React.JSX.Element {
  const { locale, t } = useLocale()
  const [hours, setHours] = useState('4')
  const [plan, setPlan] = useState<DayPlan | null>(null)
  const [status, setStatus] = useState<PlannerStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [committed, setCommitted] = useState(false)
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const edit = useRef(0)

  useEffect(() => {
    let alive = true
    getPlannerStatus()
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
      setPlan(await makePlan(n))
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
        preview_date: plan.preview_date,
        preview_digest: plan.preview_digest
      })
      setCommitted(true)
      setStatus((previous) => ({
        committed_today: saved,
        yesterday: previous?.yesterday ?? null,
        catch_up_due: previous?.catch_up_due ?? false
      }))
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

      <TodayIntention disabled={busy} prepareApply={prepareIntention} />

      <div className="flex items-end gap-3">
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
        <Button lang={locale} disabled={busy} onClick={make}>
          {t('makePlan')}
        </Button>
      </div>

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
                  <span className="font-semibold">{LABEL[b.kind] ?? b.kind}</span>
                  {b.subject && <span>: {b.subject}</span>}
                  <span className="ml-2 text-muted">{b.reason}</span>
                </span>
                <span>{b.minutes} min</span>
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
