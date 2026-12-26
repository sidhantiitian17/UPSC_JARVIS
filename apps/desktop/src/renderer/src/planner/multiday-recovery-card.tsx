import { usePlannerExtraText, type PlannerExtraText } from '../i18n/screens/planner-extra'
import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

type Source = {
  day: string
  commitment_kind: string
  committed_study_minutes: number | null
  recorded_focus_seconds: number | null
  verified_receipt_seconds: number | null
  recorded_gap_minutes: number | null
}
type Day = {
  day: string
  capacity_minutes: number | null
  mock_booked_minutes: number
  mock_reserved_minutes: number | null
  existing_commitment_minutes: number | null
  commitment_reserved_minutes: number | null
  recorded_focus_seconds: number | null
  recovery_minutes: number
  unallocated_minutes: number | null
  overbooked_minutes: number | null
  status: 'ready' | 'unknown' | 'overbooked' | 'existing_recorded_time'
}
type Draft = {
  sources: Source[]
  days: Day[]
  unknown_source_days: number
  known_recorded_gap_minutes: number
  allocated_recovery_minutes: number
  unallocated_recorded_gap_minutes: number
  preview_only: true
  preview_digest: string
}
const localDay = (offset: number): string => {
  const date = new Date()
  date.setDate(date.getDate() + offset)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}
const minutes = (value: number | null, txt: PlannerExtraText): string =>
  value === null ? txt('unknown') : txt('minutesValue', { value })
const duration = (value: number | null, txt: PlannerExtraText): string => {
  if (value === null) return txt('unknown')
  const rest = value % 60
  return rest
    ? txt('durationValue', { minutes: Math.floor(value / 60), seconds: rest })
    : txt('minutesValue', { value: Math.floor(value / 60) })
}
const field = 'w-full min-w-0 max-w-full rounded border border-line bg-app-bg p-2 text-sm'
const statusLine = (status: Day['status'], txt: PlannerExtraText): string =>
  txt(
    (
      {
        ready: 'multiReady',
        unknown: 'multiUnknown',
        overbooked: 'multiOver',
        existing_recorded_time: 'multiFutureRecorded'
      } as const
    )[status]
  )

export function MultidayRecoveryCard(): React.JSX.Element {
  const txt = usePlannerExtraText()
  const [open, setOpen] = useState(false)
  const [past, setPast] = useState([localDay(-1)])
  const [future, setFuture] = useState(
    [1, 2, 3].map((offset) => ({ day: localDay(offset), capacity: '' }))
  )
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const seq = useRef(0)
  useEffect(
    () => () => {
      seq.current++
    },
    []
  )
  const valid =
    past.every((day) => day >= localDay(-30) && day < localDay(0)) &&
    new Set(past).size === past.length &&
    future.every(
      ({ day, capacity }) =>
        day > localDay(0) &&
        day <= localDay(7) &&
        (capacity.trim() === '' ||
          (Number.isInteger(Number(capacity)) && Number(capacity) >= 0 && Number(capacity) <= 960))
    ) &&
    new Set(future.map((item) => item.day)).size === future.length
  function invalidate(): void {
    seq.current++
    setDraft(null)
    setBusy(false)
    setError(false)
  }
  async function load(): Promise<void> {
    if (!valid || busy) return
    const id = ++seq.current
    setBusy(true)
    setDraft(null)
    setError(false)
    try {
      const data = await api<Draft>('POST', '/planner/multiday-recovery', {
        missed_days: past,
        future_days: future.map(({ day, capacity }) => ({
          day,
          capacity_minutes: capacity.trim() === '' ? null : Number(capacity)
        }))
      })
      if (seq.current === id) setDraft(data)
    } catch {
      if (seq.current === id) setError(true)
    } finally {
      if (seq.current === id) setBusy(false)
    }
  }

  return (
    <Card
      role="region"
      aria-label={txt('multiTitle')}
      className="space-y-3 min-w-0 [overflow-wrap:anywhere]"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-xl font-semibold">{txt('multiTitle')}</h2>
          <p className="text-sm text-muted">{txt('multiIntro')}</p>
        </div>
        <Button
          aria-expanded={open}
          onClick={() => {
            invalidate()
            setOpen(!open)
          }}
        >
          {open ? txt('multiClose') : txt('multiOpen')}
        </Button>
      </div>
      {open && (
        <>
          <p className="text-sm text-muted">{txt('multiNote')}</p>
          <form
            className="space-y-3 min-w-0 [overflow-wrap:anywhere]"
            onSubmit={(event) => {
              event.preventDefault()
              void load()
            }}
          >
            <fieldset className="space-y-2 rounded border border-line p-3">
              <legend className="font-medium text-sm">{txt('prior')}</legend>
              {past.map((day, index) => (
                <div className="flex flex-wrap gap-2 items-end" key={index}>
                  <label className="flex min-w-0 max-w-full flex-col gap-1 text-sm [overflow-wrap:anywhere]">
                    {txt('missedDate')} {index + 1}
                    <input
                      className={field}
                      type="date"
                      min={localDay(-30)}
                      max={localDay(-1)}
                      value={day}
                      onChange={(event) => {
                        invalidate()
                        const date = event.currentTarget.value
                        setPast((old) => old.map((value, i) => (i === index ? date : value)))
                      }}
                    />
                  </label>
                  {past.length > 1 && (
                    <Button
                      aria-label={txt('removeMissed', { n: index + 1 })}
                      onClick={() => {
                        invalidate()
                        setPast((old) => old.filter((_, i) => i !== index))
                      }}
                    >
                      {txt('remove')}
                    </Button>
                  )}
                </div>
              ))}
              <Button
                disabled={past.length >= 7}
                onClick={() => {
                  invalidate()
                  setPast((old) => [...old, localDay(-(old.length + 1))])
                }}
              >
                {txt('addMissed')}
              </Button>
            </fieldset>
            <fieldset className="space-y-2 rounded border border-line p-3">
              <legend className="font-medium text-sm">{txt('futureCapacity')}</legend>
              <p className="text-xs text-muted">{txt('blankZero')}</p>
              {future.map((item, index) => (
                <div className="flex flex-wrap gap-2 items-end" key={index}>
                  <label className="flex min-w-0 max-w-full flex-col gap-1 text-sm [overflow-wrap:anywhere]">
                    {txt('futureDay')} {index + 1}
                    <input
                      className={field}
                      type="date"
                      min={localDay(1)}
                      max={localDay(7)}
                      value={item.day}
                      onChange={(event) => {
                        invalidate()
                        const day = event.currentTarget.value
                        setFuture((old) =>
                          old.map((value, i) => (i === index ? { ...value, day } : value))
                        )
                      }}
                    />
                  </label>
                  <label className="flex min-w-0 max-w-full flex-col gap-1 text-sm [overflow-wrap:anywhere]">
                    {txt('capacityMinutes')} {index + 1}
                    <input
                      className={field}
                      type="number"
                      min={0}
                      max={960}
                      step={1}
                      placeholder={txt('unknown')}
                      value={item.capacity}
                      onChange={(event) => {
                        invalidate()
                        const capacity = event.currentTarget.value
                        setFuture((old) =>
                          old.map((value, i) => (i === index ? { ...value, capacity } : value))
                        )
                      }}
                    />
                  </label>
                  {future.length > 1 && (
                    <Button
                      aria-label={txt('removeFuture', { n: index + 1 })}
                      onClick={() => {
                        invalidate()
                        setFuture((old) => old.filter((_, i) => i !== index))
                      }}
                    >
                      {txt('remove')}
                    </Button>
                  )}
                </div>
              ))}
              <Button
                disabled={future.length >= 7}
                onClick={() => {
                  invalidate()
                  setFuture((old) => [...old, { day: localDay(old.length + 1), capacity: '' }])
                }}
              >
                {txt('addFuture')}
              </Button>
            </fieldset>
            <Button type="submit" disabled={!valid || busy}>
              {txt('multiPreview')}
            </Button>
          </form>
          {busy && (
            <p role="status" className="text-sm text-muted">
              {txt('buildingDraft')}
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-danger">
              {txt('multiError')}
            </p>
          )}
          {draft && (
            <div className="space-y-3 min-w-0 [overflow-wrap:anywhere]">
              <p className="font-semibold text-sm">
                {draft.known_recorded_gap_minutes} {txt('knownGap')}{' '}
                {draft.allocated_recovery_minutes} {txt('optionalRestudy')}{' '}
                {draft.unallocated_recorded_gap_minutes} {txt('notAllocated')}
              </p>
              {draft.unknown_source_days > 0 && (
                <p className="text-sm text-muted">
                  {draft.unknown_source_days} {txt('unknownPrior')}
                </p>
              )}
              <ul aria-label={txt('priorEvidence')} className="space-y-2">
                {draft.sources.map((source) => (
                  <li key={source.day} className="rounded border border-line p-2 text-sm">
                    <strong>
                      {source.day} · {source.commitment_kind} {txt('planSuffix')}
                    </strong>
                    <p>
                      {txt('studyCommitment')} {minutes(source.committed_study_minutes, txt)}{' '}
                      {txt('focusRecorded')} {duration(source.recorded_focus_seconds, txt)}{' '}
                      {txt('verifiedTime')} {duration(source.verified_receipt_seconds, txt)}
                    </p>
                    <p>
                      {txt('recordedGap')} {minutes(source.recorded_gap_minutes, txt)}
                    </p>
                  </li>
                ))}
              </ul>
              <ul aria-label={txt('futureDraft')} className="space-y-2">
                {draft.days.map((day) => (
                  <li key={day.day} className="rounded border border-line p-2 text-sm">
                    <strong>
                      {day.day} {txt('budgetSuffix')} {minutes(day.capacity_minutes, txt)}
                    </strong>
                    <p>
                      {txt('mockBooked')} {minutes(day.mock_booked_minutes, txt)}{' '}
                      {txt('mockReserved')} {minutes(day.mock_reserved_minutes, txt)}{' '}
                      {txt('planReserved')} {minutes(day.commitment_reserved_minutes, txt)}
                    </p>
                    <p>
                      {txt('restudy')} {minutes(day.recovery_minutes, txt)}{' '}
                      {txt('unallocatedBudget')} {minutes(day.unallocated_minutes, txt)}{' '}
                      {txt('overbooked')} {minutes(day.overbooked_minutes, txt)}
                    </p>
                    <p className="text-xs text-muted">{statusLine(day.status, txt)}</p>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted">{txt('multiFinal')}</p>
            </div>
          )}
        </>
      )}
    </Card>
  )
}
