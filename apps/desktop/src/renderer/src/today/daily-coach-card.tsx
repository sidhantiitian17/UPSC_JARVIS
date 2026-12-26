import { useEffect, useState } from 'react'
import { useTodayText } from '../i18n/screens/today'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { CoachChat } from './coach-chat'
import { CHIEF_OF_STAFF_DEFAULT } from '../third-party/openbot/chief-of-staff-schedule'
import {
  COACH_KEY,
  COACH_CHANGE,
  type CoachMetrics,
  type CoachSchedule,
  isBriefDue,
  localStudyDay,
  makeBrief,
  parseSchedule,
  validCoachTime
} from './daily-coach'

function storedSchedule(): CoachSchedule | null {
  try {
    return parseSchedule(localStorage.getItem(COACH_KEY))
  } catch {
    return null
  }
}

export function DailyCoachCard({
  metrics,
  metricsDay
}: {
  metrics: CoachMetrics | null
  metricsDay: string | null
}): React.JSX.Element {
  const tx = useTodayText()
  const [schedule, setSchedule] = useState(storedSchedule)
  const [time, setTime] = useState<string>(schedule?.time ?? CHIEF_OF_STAFF_DEFAULT.briefTime)
  const [now, setNow] = useState(() => new Date())
  const [error, setError] = useState(false)
  useEffect(() => {
    if (!schedule) return
    const refresh = (): void => setNow(new Date())
    const interval = window.setInterval(refresh, 30_000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [schedule])

  useEffect(() => {
    const sync = (): void => setSchedule(storedSchedule())
    window.addEventListener(COACH_CHANGE, sync)
    return () => window.removeEventListener(COACH_CHANGE, sync)
  }, [])

  const save = (next: CoachSchedule | null): void => {
    try {
      if (next) localStorage.setItem(COACH_KEY, JSON.stringify(next))
      else localStorage.removeItem(COACH_KEY)
      setSchedule(next)
      setNow(new Date())
      setError(false)
      window.dispatchEvent(new Event(COACH_CHANGE))
    } catch {
      setError(true)
    }
  }

  return (
    <Card className="flex flex-col items-start gap-3">
      <h2 className="text-xl font-semibold">{tx('coachHeading')}</h2>
      <p className="text-sm text-muted">{tx('coachHint')}</p>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (validCoachTime(time)) save({ time, dismissedDay: schedule?.dismissedDay ?? null })
        }}
      >
        <label className="flex flex-col gap-1 text-sm">
          {tx('briefTime')}
          <input
            className="rounded-md border border-line bg-surface-2 p-2"
            type="time"
            required
            value={time}
            onChange={(event) => setTime(event.target.value)}
          />
        </label>
        <Button type="submit" disabled={!validCoachTime(time)}>
          {tx(schedule ? 'saveBriefTime' : 'enableBrief')}
        </Button>
        {schedule && (
          <Button type="button" onClick={() => save(null)}>
            {tx('briefOff')}
          </Button>
        )}
      </form>
      {schedule && <p className="text-sm">{tx('briefOn', { time: schedule.time })}</p>}
      {error && <p role="alert">{tx('briefError')}</p>}
      {schedule && metrics && metricsDay === localStudyDay(now) && isBriefDue(schedule, now) && (
        <div className="flex flex-col items-start gap-2">
          <p role="status">
            {makeBrief(metrics, {
              waiting: () => tx('briefWaiting'),
              reviews: (count) => tx(count === 1 ? 'briefSingleReview' : 'briefReviews', { count }),
              next: () => tx('briefNext'),
              summary: (verified, next) => tx('briefSummary', { verified, next })
            })}
          </p>
          <Button
            type="button"
            onClick={() => save({ ...schedule, dismissedDay: localStudyDay(new Date()) })}
          >
            {tx('briefDismiss')}
          </Button>
        </div>
      )}
      <CoachChat />
    </Card>
  )
}
