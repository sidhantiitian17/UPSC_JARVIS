import { Link } from 'react-router-dom'
import { Button } from '../components/ui/button'
import { useTimer } from './timer-context'

/** Sidebar countdown. One existing timer/control at wide and compact desktop widths. */
export function TimerChip(): React.JSX.Element | null {
  const t = useTimer()
  const s = t.state
  if (s.status === 'idle') return null

  const label = s.kind === 'break' ? 'Break' : 'Focus'
  const expired = s.kind === 'break' ? 'Break is over' : 'Time is up'
  const paused =
    s.status === 'paused' ? (s.reason === 'idle' ? ', paused: you were away' : ', paused') : ''
  const name =
    s.status === 'expired'
      ? `${label} timer, ${expired.toLowerCase()}`
      : `${label} timer, time remaining${paused}`

  return (
    <div
      role="timer"
      aria-label={name}
      className="timer-chip rounded-lg border border-line p-3 text-sm"
    >
      {s.status === 'expired' ? (
        <>
          <p className="timer-expired font-semibold">{expired}</p>
          {s.kind === 'focus' && (
            <Link
              to="/study"
              aria-label="Open Study after focus timer ends"
              className="timer-study-link rounded-lg border border-line bg-surface-2 font-semibold text-fg"
            >
              Study
            </Link>
          )}
        </>
      ) : (
        <>
          <p className="timer-kind text-xs text-muted">{label}</p>
          <p className="timer-clock font-mono text-2xl tabular-nums">{t.clock}</p>
          {s.status === 'paused' && (
            <p className="timer-pause text-xs text-muted">
              Paused
              {s.reason === 'idle' && (
                <>
                  <span className="timer-away-wide">: you were away</span>
                  <span className="timer-away-compact" aria-hidden="true">
                    Away
                  </span>
                </>
              )}
            </p>
          )}
          <Button
            className="timer-control mt-2"
            aria-label={s.status === 'paused' ? 'Resume timer' : 'Pause timer'}
            onClick={s.status === 'paused' ? t.resume : t.pause}
          >
            {s.status === 'paused' ? 'Resume' : 'Pause'}
          </Button>
        </>
      )}
    </div>
  )
}
