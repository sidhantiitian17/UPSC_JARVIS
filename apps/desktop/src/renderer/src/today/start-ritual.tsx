import { useEffect, useState } from 'react'
import { useTodayText } from '../i18n/screens/today'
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
  const tx = useTodayText()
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
    <Card className="space-y-3" role="region" aria-label={tx('warmupAria')}>
      <h2 className="text-xl font-semibold">{tx('warmupHeading')}</h2>
      <p className="text-sm text-muted">{tx('warmupDescription')}</p>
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
          {tx('warmupStart')}
        </Button>
      )}
      {phase.kind === 'running' && (
        <>
          <p
            role="timer"
            aria-label={tx('warmupRemaining')}
            aria-live="off"
            className="text-3xl font-semibold tabular-nums"
          >
            {formatClock(phase.remaining)}
          </p>
          <p className="text-sm text-muted">{tx('warmupHint')}</p>
        </>
      )}
      {phase.kind === 'finished' && (
        <p role="status" className="text-sm">
          {tx('warmupFinished')}
        </p>
      )}
      {phase.kind !== 'idle' && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => navigate('/study')}>{tx('openStudy')}</Button>
          <Button variant="ghost" onClick={() => setPhase({ kind: 'idle' })}>
            {tx('warmupCancel')}
          </Button>
        </div>
      )}
    </Card>
  )
}
