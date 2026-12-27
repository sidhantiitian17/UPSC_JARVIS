import { useGlobalTimerText } from '../i18n/screens/global-timer'
import { Link } from 'react-router-dom'
import { Button } from '../components/ui/button'
import { useTimer } from './timer-context'

/** Sidebar countdown. One existing timer/control at wide and compact desktop widths. */
export function TimerChip(): React.JSX.Element | null {
  const copy = useGlobalTimerText()
  const t = useTimer()
  const s = t.state
  if (s.status === 'idle') return null

  const label = copy(s.kind === 'break' ? 'break' : 'focus')
  const expired = copy(s.kind === 'break' ? 'breakExpired' : 'focusExpired')
  const paused =
    s.status === 'paused' ? copy(s.reason === 'idle' ? 'idlePausedAria' : 'pausedAria') : ''
  const name =
    s.status === 'expired'
      ? copy(s.kind === 'break' ? 'breakExpiredAria' : 'focusExpiredAria')
      : copy('remaining', { kind: label, paused })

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
              aria-label={copy('studyAria')}
              className="timer-study-link rounded-lg border border-line bg-surface-2 font-semibold text-fg"
            >
              {copy('study')}
            </Link>
          )}
        </>
      ) : (
        <>
          <p className="timer-kind text-xs text-muted">{label}</p>
          <p className="timer-clock font-mono text-2xl tabular-nums">{t.clock}</p>
          {s.status === 'paused' && (
            <p className="timer-pause text-xs text-muted">
              {copy('paused')}
              {s.reason === 'idle' && (
                <>
                  <span className="timer-away-wide">{copy('awayWide')}</span>
                  <span className="timer-away-compact" aria-hidden="true">
                    {copy('awayCompact')}
                  </span>
                </>
              )}
            </p>
          )}
          <Button
            className="timer-control mt-2"
            aria-label={copy(s.status === 'paused' ? 'resumeAria' : 'pauseAria')}
            onClick={s.status === 'paused' ? t.resume : t.pause}
          >
            {copy(s.status === 'paused' ? 'resume' : 'pause')}
          </Button>
        </>
      )}
    </div>
  )
}
