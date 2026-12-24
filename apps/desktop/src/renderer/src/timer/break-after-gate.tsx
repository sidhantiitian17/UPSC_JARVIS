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
    <section aria-label="Break" className="mb-4 flex items-center gap-3 text-sm">
      <p>{over ? 'Break is over.' : 'Break time. Stand up, stretch, drink some water.'}</p>
      <Button onClick={stop}>{over ? 'Done' : 'Skip break'}</Button>
    </section>
  )
}
