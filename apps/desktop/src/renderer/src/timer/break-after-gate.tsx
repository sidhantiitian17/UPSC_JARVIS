import { useGlobalTimerText } from '../i18n/screens/global-timer'
import { useEffect, useRef } from 'react'
import { Button } from '../components/ui/button'
import { useTimer } from './timer-context'

/** Starts the break when a recall gate closes, and lets the owner skip or finish it. */
export function BreakAfterGate({
  gateRevision,
  restudy
}: {
  gateRevision: number
  /** the gate closed to reread a page, so no break */
  restudy: boolean
}): React.JSX.Element | null {
  const copy = useGlobalTimerText()
  const { state, startBreak, stop } = useTimer()
  const seen = useRef(gateRevision)
  useEffect(() => {
    if (seen.current === gateRevision) return
    seen.current = gateRevision
    if (!restudy && (state.status === 'idle' || state.status === 'expired')) startBreak()
  }, [gateRevision, restudy, state.status, startBreak])

  if (state.status === 'idle' || state.kind !== 'break') return null
  const over = state.status === 'expired'
  return (
    <section aria-label={copy('break')} className="mb-4 flex flex-wrap items-center gap-3 text-sm">
      <p>{copy(over ? 'breakOver' : 'breakTime')}</p>
      <Button onClick={stop}>{copy(over ? 'done' : 'skipBreak')}</Button>
    </section>
  )
}
