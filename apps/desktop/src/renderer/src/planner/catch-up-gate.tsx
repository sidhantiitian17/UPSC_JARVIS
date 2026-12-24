import { useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api, type PlannerStatus } from '../api/client'
import { Button } from '../components/ui/button'

type Gate = components['schemas']['CatchUpOut']
/** Starts the short recall gate after a missed day and records it once the answers are in. */
export function CatchUpGate({
  gate,
  onChange,
  onReview,
  onRead
}: {
  gate: NonNullable<PlannerStatus['catch_up']>
  onChange: (gate: Gate) => void
  onReview?: () => void
  onRead?: () => void
}): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)

  const step = async (action: 'start' | 'check'): Promise<void> => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      onChange(await api<Gate>('POST', `/planner/catch-up/${action}`))
    } catch {
      setError('Could not update the catch-up gate. Try again.')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  const review = gate.route === 'review'
  const go = review ? onReview : onRead
  return (
    <section
      aria-label="Catch-up gate"
      className="flex flex-col gap-2 rounded-lg border border-line p-3 text-sm"
    >
      {gate.status === 'due' && (
        <>
          <p>A short recall gate is ready for yesterday’s plan. It takes about 15 minutes.</p>
          <Button className="self-start" disabled={busy} onClick={() => void step('start')}>
            Start catch-up gate
          </Button>
        </>
      )}
      {gate.status === 'started' && (
        <>
          <p>
            {review
              ? `Catch-up gate: ${gate.done_count} of ${gate.needed} recall cards answered.`
              : 'Catch-up gate: read a few pages and pass one recall gate checked against the source.'}
          </p>
          <div className="flex flex-wrap gap-2">
            {go && (
              <Button disabled={busy} onClick={go}>
                {review ? 'Answer recall cards' : 'Open reading'}
              </Button>
            )}
            <Button variant="ghost" disabled={busy} onClick={() => void step('check')}>
              Check my catch-up gate
            </Button>
          </div>
        </>
      )}
      {gate.status === 'done' && <p>Catch-up gate done. Today starts fresh.</p>}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
    </section>
  )
}
