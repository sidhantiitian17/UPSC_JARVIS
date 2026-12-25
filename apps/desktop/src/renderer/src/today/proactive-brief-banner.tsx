import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { DATA_CHANGED } from '../api/client'
import { Button } from '../components/ui/button'
import { COACH_KEY, COACH_CHANGE, isBriefDue, localStudyDay, parseSchedule } from './daily-coach'
import { BRIEF_RECEIPT, canDeliver, guidance, readFacts } from './proactive-brief'

type Brief = { day: string; message: string }

/** Foreground-only, no automatic external calls; one read-only snapshot per successful day. */
export function ProactiveBriefBanner(): React.JSX.Element | null {
  const [brief, setBrief] = useState<Brief | null>(null)

  useEffect(() => {
    let alive = true
    let requestPending = false
    let generation = 0
    let attemptDay = ''
    let attempts = 0
    let lastAttempt = 0

    const check = async (): Promise<void> => {
      try {
        const now = new Date()
        const day = localStudyDay(now)
        const raw = localStorage.getItem(COACH_KEY)
        const eligible = isBriefDue(parseSchedule(raw), now)
        const visible = document.visibilityState === 'visible' && document.hasFocus()
        if (!eligible) setBrief(null)
        else setBrief((old) => (old?.day === day ? old : null))
        if (attemptDay !== day) {
          attemptDay = day
          attempts = 0
          lastAttempt = 0
        }
        const delivered = localStorage.getItem(BRIEF_RECEIPT)
        if (
          requestPending ||
          attempts >= 3 ||
          (lastAttempt && now.getTime() - lastAttempt < 60_000) ||
          !canDeliver({ eligible, visible, day, delivered })
        )
          return
        requestPending = true
        attempts++
        lastAttempt = now.getTime()
        const captured = generation
        try {
          const response = await window.jarvis.api({ method: 'GET', path: '/study-agent/context' })
          if (response.status !== 200) return
          const current = new Date()
          const facts = readFacts(response.body, day)
          if (
            !facts ||
            !alive ||
            captured !== generation ||
            localStudyDay(current) !== day ||
            localStorage.getItem(COACH_KEY) !== raw ||
            document.visibilityState !== 'visible' ||
            !document.hasFocus() ||
            !isBriefDue(parseSchedule(raw), current) ||
            !canDeliver({
              eligible: true,
              visible: true,
              day,
              delivered: localStorage.getItem(BRIEF_RECEIPT)
            })
          )
            return
          localStorage.setItem(BRIEF_RECEIPT, day)
          setBrief({ day, message: guidance(facts) })
        } finally {
          requestPending = false
        }
      } catch {
        // No fabricated summary or repeat flood from a failed local read.
      }
    }
    const changed = (): void => {
      generation++
      void check()
    }
    const storageChanged = (event: StorageEvent): void => {
      if (event.key === COACH_KEY || event.key === null) changed()
    }
    void check()
    const interval = window.setInterval(() => void check(), 30_000)
    document.addEventListener('visibilitychange', changed)
    window.addEventListener('focus', changed)
    window.addEventListener('blur', changed)
    window.addEventListener(COACH_CHANGE, changed)
    window.addEventListener('storage', storageChanged)
    return () => {
      alive = false
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', changed)
      window.removeEventListener('focus', changed)
      window.removeEventListener('blur', changed)
      window.removeEventListener(COACH_CHANGE, changed)
      window.removeEventListener('storage', storageChanged)
    }
  }, [])

  // The counts and the plan line follow the owner's work while the briefing is on screen.
  const day = brief?.day
  useEffect(() => {
    if (!day) return
    let alive = true
    const update = async (): Promise<void> => {
      try {
        const response = await window.jarvis.api({ method: 'GET', path: '/study-agent/context' })
        const facts = response.status === 200 ? readFacts(response.body, day) : null
        if (alive && facts) setBrief((old) => old && { ...old, message: guidance(facts) })
      } catch {
        // The earlier briefing stays.
      }
    }
    const changed = (): void => void update()
    window.addEventListener(DATA_CHANGED, changed)
    return () => {
      alive = false
      window.removeEventListener(DATA_CHANGED, changed)
    }
  }, [day])

  if (!brief) return null
  const dismiss = (): void => {
    try {
      const schedule = parseSchedule(localStorage.getItem(COACH_KEY))
      if (schedule)
        localStorage.setItem(COACH_KEY, JSON.stringify({ ...schedule, dismissedDay: brief.day }))
      window.dispatchEvent(new Event(COACH_CHANGE))
    } catch {
      // Receipt still prevents another delivery within the day.
    } finally {
      setBrief(null)
    }
  }
  return (
    <section
      aria-label="Daily study briefing"
      className="mb-4 flex flex-col gap-2 rounded-lg border border-line bg-surface p-3"
    >
      <h2 className="text-base font-semibold">Daily study briefing</h2>
      <p className="text-sm" role="status">
        {brief.message}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Link to="/today" className="text-sm font-semibold text-accent">
          Open Today
        </Link>
        <Button type="button" onClick={dismiss}>
          Dismiss daily briefing
        </Button>
      </div>
    </section>
  )
}
