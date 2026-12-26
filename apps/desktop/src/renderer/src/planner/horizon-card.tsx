import { useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useLocale } from '../i18n/locale-context'
import { PLANNER_MESSAGES, type PlannerMessageKey } from '../i18n/screens/planner'
import { screenText } from '../i18n/screens/types'
import { BackwardPlanner } from './backward-planner'

type Horizon = components['schemas']['HorizonOut']
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const field = 'min-h-10 rounded-lg border border-line bg-app-bg px-3'

export function HorizonCard(): React.JSX.Element {
  const { locale } = useLocale()
  const msg = (key: PlannerMessageKey, vars?: Record<string, string | number>): string =>
    screenText(PLANNER_MESSAGES, locale, key, vars)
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
      setError(msg('horizonError'))
    } finally {
      setBusy(false)
      lock.current = false
    }
  }
  return (
    <Card className="flex flex-col gap-3" lang={locale}>
      <Button variant="ghost" aria-expanded={open} disabled={busy} onClick={() => setOpen(!open)}>
        {msg('horizonToggle')}
      </Button>
      {open && (
        <>
          <p className="text-sm text-muted">{msg('horizonIntro')}</p>
          <div className="flex flex-wrap gap-3">
            <label className="flex flex-col gap-1 text-sm">
              {msg('examDate')}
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
              {msg('hoursPerDay')}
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
            <legend className="mb-2 text-sm">{msg('availableWeekdays')}</legend>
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
            {msg('previewHorizon')}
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
                {msg('horizonSummary', {
                  days: result.calendar_days,
                  minutes: result.capacity_minutes
                })}
              </p>
              <p className="text-sm text-muted">
                {msg('horizonRange', {
                  asOf: result.as_of,
                  examDate: result.exam_date
                })}
              </p>
              <p className="text-sm">
                {msg('horizonPhases', {
                  earlier: result.earlier_available_days,
                  final60: result.final_60_available_days
                })}
              </p>
              <p className="text-sm">
                {result.in_last_60
                  ? msg('horizonInLast60')
                  : msg('horizonBeforeLast60', { starts: result.last_60_starts })}
              </p>
              <p className="text-sm">
                {msg('horizonDueCards', {
                  due: result.due_cards,
                  remaining: result.review_remaining_today
                })}
              </p>
              <h3 className="font-semibold">{msg('verifiedCoverageHeading')}</h3>
              <ul className="space-y-1 text-sm">
                {result.coverage.map((node) => (
                  <li key={node.id}>
                    {node.title}:{' '}
                    {node.percent === null
                      ? msg('noConfiguredTarget')
                      : msg('configuredCoverage', { percent: node.percent })}{' '}
                    · {msg('verifiedPageEquivalents', { count: node.verified_pages })}
                  </li>
                ))}
              </ul>
              <h3 className="font-semibold">{msg('suggestedBlocksHeading')}</h3>
              {result.today_preview ? (
                <>
                  <ul className="space-y-1 text-sm">
                    {result.today_preview.blocks.map((block, index) => (
                      <li key={index}>
                        {block.subject ?? block.kind} ·{' '}
                        {msg('minutesShort', { minutes: block.minutes })} · {block.reason}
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
                <p className="text-sm text-muted">{msg('notAvailableStudyDay')}</p>
              )}
              <p className="text-sm text-muted">{msg('horizonFooter')}</p>
            </div>
          )}
        </>
      )}
    </Card>
  )
}
