import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useTimer } from '../timer/timer-context'
import { formatClock } from '../timer/timer-machine'

const WARM_UP_MS = 120_000
type Phase =
  { kind: 'idle' } | { kind: 'running'; deadline: number; remaining: number } | { kind: 'finished' }

export function StartRitual(): React.JSX.Element | null {
  // A warm-up is mutually exclusive with the real focus/break timer. Unmount
  // the local countdown immediately on a transition to a non-idle timer.
  const timer = useTimer()
  return timer.state.status === 'idle' ? <RitualCountdown /> : null
}

function RitualCountdown(): React.JSX.Element {
  const navigate = useNavigate()
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const deadline = phase.kind === 'running' ? phase.deadline : null
  useEffect(() => {
    if (deadline === null) return
    const interval = setInterval(() => {
      const remaining = Math.max(0, deadline - performance.now())
      setPhase((current) => {
        if (current.kind !== 'running' || current.deadline !== deadline) return current
        return remaining === 0 ? { kind: 'finished' } : { ...current, remaining }
      })
    }, 250)
    return () => clearInterval(interval)
  }, [deadline])

  return (
    <Card className="space-y-3" role="region" aria-label="Two-minute start ritual">
      <h2 className="text-xl font-semibold">Two-minute start ritual</h2>
      <p className="text-sm text-muted">
        Too tired to start? Open the material you want to study, pick one small task, and take a
        breath. This optional warm-up creates no study session, verified minutes, XP or recall gate.
      </p>
      {phase.kind === 'idle' && (
        <Button
          onClick={() =>
            setPhase((current) =>
              current.kind === 'idle'
                ? {
                    kind: 'running',
                    deadline: performance.now() + WARM_UP_MS,
                    remaining: WARM_UP_MS
                  }
                : current
            )
          }
        >
          Start 2-minute warm-up
        </Button>
      )}
      {phase.kind === 'running' && (
        <>
          <p
            role="timer"
            aria-label="Warm-up time remaining"
            aria-live="off"
            className="text-3xl font-semibold tabular-nums"
          >
            {formatClock(phase.remaining)}
          </p>
          <p className="text-sm text-muted">
            Choose one page or topic to begin with. Nothing has to be finished during this warm-up.
          </p>
        </>
      )}
      {phase.kind === 'finished' && (
        <p role="status" className="text-sm">
          Warm-up finished. This time is not counted as study. Start a regular configured session
          whenever you’re ready.
        </p>
      )}
      {phase.kind !== 'idle' && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => navigate('/study')}>Open Study</Button>
          <Button variant="ghost" onClick={() => setPhase({ kind: 'idle' })}>
            Cancel warm-up
          </Button>
        </div>
      )}
    </Card>
  )
}
