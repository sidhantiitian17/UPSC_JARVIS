import { useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { BackwardPlanner } from './backward-planner'

type Horizon = components['schemas']['HorizonOut']
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const field = 'min-h-10 rounded-lg border border-line bg-app-bg px-3'

export function HorizonCard(): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [examDate, setExamDate] = useState('')
  const [hours, setHours] = useState('4')
  const [days, setDays] = useState<number[]>([])
  const [result, setResult] = useState<Horizon | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)
  const valid = Boolean(examDate && days.length && Number(hours) >= 1 && Number(hours) <= 16)
  const clear = (): void => {
    setResult(null)
    setError('')
  }
  const preview = async (): Promise<void> => {
    if (!valid || lock.current) return
    lock.current = true
    setBusy(true)
    clear()
    try {
      setResult(
        await api<Horizon>('POST', '/planner/horizon', {
          exam_date: examDate,
          weekdays: [...days].sort((a, b) => a - b),
          free_hours: Number(hours)
        })
      )
    } catch {
      setError(
        'Could not preview. Enter a future exam date within 730 days, or retry the local service.'
      )
    } finally {
      setBusy(false)
      lock.current = false
    }
  }
  return (
    <Card className="flex flex-col gap-3">
      <Button variant="ghost" aria-expanded={open} disabled={busy} onClick={() => setOpen(!open)}>
        Exam horizon preview
      </Button>
      {open && (
        <>
          <p className="text-sm text-muted">
            Plan from your own exam date and available time. This is a local capacity preview only,
            not a commitment, completion forecast, or predicted rank.
          </p>
          <div className="flex flex-wrap gap-3">
            <label className="flex flex-col gap-1 text-sm">
              Exam date
              <input
                className={field}
                type="date"
                value={examDate}
                disabled={busy}
                onChange={(e) => {
                  setExamDate(e.target.value)
                  clear()
                }}
              />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Hours per available day
              <input
                className={field + ' w-24'}
                type="number"
                min={1}
                max={16}
                step={0.5}
                value={hours}
                disabled={busy}
                onChange={(e) => {
                  setHours(e.target.value)
                  clear()
                }}
              />
            </label>
          </div>
          <fieldset className="flex flex-wrap gap-3" disabled={busy}>
            <legend className="mb-2 text-sm">Available weekdays</legend>
            {DAYS.map((day, i) => (
              <label className="flex items-center gap-1 text-sm" key={day}>
                <input
                  type="checkbox"
                  checked={days.includes(i + 1)}
                  onChange={(e) => {
                    setDays((previous) =>
                      e.target.checked ? [...previous, i + 1] : previous.filter((x) => x !== i + 1)
                    )
                    clear()
                  }}
                />
                {day}
              </label>
            ))}
          </fieldset>
          <Button disabled={!valid || busy} onClick={() => void preview()}>
            Preview horizon
          </Button>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <BackwardPlanner />
          {result && (
            <div className="space-y-3 border-t border-line pt-3">
              <p role="status">
                {result.calendar_days} calendar days · {result.capacity_minutes} min of available
                capacity
              </p>
              <p className="text-sm text-muted">
                From {result.as_of} until, but excluding, exam day {result.exam_date}.
              </p>
              <p className="text-sm">
                Earlier phase: {result.earlier_available_days} available days · Final 60 days:{' '}
                {result.final_60_available_days} available days
              </p>
              <p className="text-sm">
                {result.in_last_60
                  ? 'Final 60 days: prioritize revision and weaker areas.'
                  : `Final 60 days begin ${result.last_60_starts}. Keep building verified coverage.`}
              </p>
              <p className="text-sm">
                {result.due_cards} cards currently due · {result.review_remaining_today} review
                slots left today
              </p>
              <h3 className="font-semibold">Current verified coverage</h3>
              <ul className="space-y-1 text-sm">
                {result.coverage.map((node) => (
                  <li key={node.id}>
                    {node.title}:{' '}
                    {node.percent === null
                      ? 'No configured target'
                      : `${node.percent}% of configured coverage`}{' '}
                    · {node.verified_pages} verified page equivalents
                  </li>
                ))}
              </ul>
              <h3 className="font-semibold">Today’s suggested blocks (not committed)</h3>
              {result.today_preview ? (
                <>
                  <ul className="space-y-1 text-sm">
                    {result.today_preview.blocks.map((block, index) => (
                      <li key={index}>
                        {block.subject ?? block.kind} · {block.minutes} min · {block.reason}
                      </li>
                    ))}
                  </ul>
                  {result.today_preview.notes.map((note) => (
                    <p className="text-sm text-muted" key={note}>
                      {note}
                    </p>
                  ))}
                </>
              ) : (
                <p className="text-sm text-muted">Today is not an available study day.</p>
              )}
              <p className="text-sm text-muted">
                Preview again after missed days or study changes to refresh the remaining capacity
                and actual evidence. Existing commitments stay unchanged.
              </p>
            </div>
          )}
        </>
      )}
    </Card>
  )
}
