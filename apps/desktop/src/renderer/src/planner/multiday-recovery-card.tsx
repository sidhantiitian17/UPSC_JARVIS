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
const minutes = (value: number | null): string => (value === null ? 'Unknown' : `${value} min`)
const duration = (value: number | null): string => {
  if (value === null) return 'Unknown'
  const rest = value % 60
  return `${Math.floor(value / 60)} min${rest ? ` ${rest} sec` : ''}`
}
const field = 'rounded border border-line bg-app-bg p-2 text-sm'
const statusLine = (status: Day['status']): string =>
  ({
    ready: 'Budget calculated; preview only',
    unknown: 'Unknown capacity or records — no allocation',
    overbooked: 'Existing reservations exceed capacity — no allocation',
    existing_recorded_time: 'Future-dated recorded time — no allocation'
  })[status]

export function MultidayRecoveryCard(): React.JSX.Element {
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
    <Card role="region" aria-label="Multi-day recovery" className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-xl font-semibold">Multi-day recovery</h2>
          <p className="text-sm text-muted">
            Work recorded planning gaps into the next seven available days.
          </p>
        </div>
        <Button
          aria-expanded={open}
          onClick={() => {
            invalidate()
            setOpen(!open)
          }}
        >
          {open ? 'Close multi-day recovery' : 'Open multi-day recovery'}
        </Button>
      </div>
      {open && (
        <>
          <p className="text-sm text-muted">
            Uses device-local dates, saved commitments, recorded focus time and mock reservations. A
            gap in recorded time is not proof of missed study. Nothing is committed or credited.
          </p>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault()
              void load()
            }}
          >
            <fieldset className="space-y-2 rounded border border-line p-3">
              <legend className="font-medium text-sm">Prior commitments</legend>
              {past.map((day, index) => (
                <div className="flex gap-2 items-end" key={index}>
                  <label className="flex flex-col gap-1 text-sm">
                    Missed date {index + 1}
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
                      aria-label={`Remove missed date ${index + 1}`}
                      onClick={() => {
                        invalidate()
                        setPast((old) => old.filter((_, i) => i !== index))
                      }}
                    >
                      Remove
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
                Add missed date
              </Button>
            </fieldset>
            <fieldset className="space-y-2 rounded border border-line p-3">
              <legend className="font-medium text-sm">Future calendar capacity</legend>
              <p className="text-xs text-muted">
                Enter total available minutes including booked appointments. Blank is unknown; 0
                means no time.
              </p>
              {future.map((item, index) => (
                <div className="flex flex-wrap gap-2 items-end" key={index}>
                  <label className="flex flex-col gap-1 text-sm">
                    Future day {index + 1}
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
                  <label className="flex flex-col gap-1 text-sm">
                    Capacity minutes {index + 1}
                    <input
                      className={field}
                      type="number"
                      min={0}
                      max={960}
                      step={1}
                      placeholder="Unknown"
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
                      aria-label={`Remove future day ${index + 1}`}
                      onClick={() => {
                        invalidate()
                        setFuture((old) => old.filter((_, i) => i !== index))
                      }}
                    >
                      Remove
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
                Add future day
              </Button>
            </fieldset>
            <Button type="submit" disabled={!valid || busy}>
              Preview multi-day recovery
            </Button>
          </form>
          {busy && (
            <p role="status" className="text-sm text-muted">
              Building read-only draft…
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-danger">
              Could not build a current draft. Check dates and saved commitments, then refresh.
            </p>
          )}
          {draft && (
            <div className="space-y-3">
              <p className="font-semibold text-sm">
                {draft.known_recorded_gap_minutes} min known recorded gap ·{' '}
                {draft.allocated_recovery_minutes} min optional re-study ·{' '}
                {draft.unallocated_recorded_gap_minutes} min not allocated
              </p>
              {draft.unknown_source_days > 0 && (
                <p className="text-sm text-muted">
                  {draft.unknown_source_days} prior date(s) unknown; excluded from this total.
                </p>
              )}
              <ul aria-label="Prior date evidence" className="space-y-2">
                {draft.sources.map((source) => (
                  <li key={source.day} className="rounded border border-line p-2 text-sm">
                    <strong>
                      {source.day} · {source.commitment_kind} plan
                    </strong>
                    <p>
                      Study commitment {minutes(source.committed_study_minutes)} · Focus recorded{' '}
                      {duration(source.recorded_focus_seconds)} · Verified receipt time{' '}
                      {duration(source.verified_receipt_seconds)}
                    </p>
                    <p>Recorded gap: {minutes(source.recorded_gap_minutes)}</p>
                  </li>
                ))}
              </ul>
              <ul aria-label="Future day draft" className="space-y-2">
                {draft.days.map((day) => (
                  <li key={day.day} className="rounded border border-line p-2 text-sm">
                    <strong>
                      {day.day} · Budget {minutes(day.capacity_minutes)}
                    </strong>
                    <p>
                      Mock booked {minutes(day.mock_booked_minutes)} · Reserved mock{' '}
                      {minutes(day.mock_reserved_minutes)} · Reserved existing plan{' '}
                      {minutes(day.commitment_reserved_minutes)}
                    </p>
                    <p>
                      Optional re-study {minutes(day.recovery_minutes)} · Unallocated budget{' '}
                      {minutes(day.unallocated_minutes)} · Overbooked{' '}
                      {minutes(day.overbooked_minutes)}
                    </p>
                    <p className="text-xs text-muted">{statusLine(day.status)}</p>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted">
                General study material is your choice. Refresh against current evidence before using
                your ordinary or topic planner to make an independent commitment.
              </p>
            </div>
          )}
        </>
      )}
    </Card>
  )
}
