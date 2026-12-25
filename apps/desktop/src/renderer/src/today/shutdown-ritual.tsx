import { useState } from 'react'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useGate } from '../gate/gate-host'
import { ReviewSession } from '../review/review-session'
import { useTimer } from '../timer/timer-context'
import { TomorrowIntention } from './intention-handoff'

export function ShutdownRitual(): React.JSX.Element | null {
  const gate = useGate()
  const timer = useTimer()
  if (
    timer.state.status !== 'idle' ||
    gate.annotationsLocked ||
    gate.privacyPending ||
    gate.privacyUncertain
  )
    return null
  return <Ritual key={`${gate.privacyRevision}:${gate.gateRevision}`} />
}

function Ritual(): React.JSX.Element {
  const [step, setStep] = useState<'closed' | 'recall' | 'tomorrow'>('closed')
  return (
    <Card role="region" aria-label="Shutdown ritual">
      {step === 'closed' && (
        <>
          <p className="text-sm text-muted">
            Answer up to five fresh review cards per opening, then optionally save tomorrow’s
            intention. Submitted answers or ratings stay recorded if you close.
          </p>
          <Button onClick={() => setStep('recall')}>Start shutdown recall</Button>
        </>
      )}
      {step === 'recall' && (
        <ReviewSession
          shutdown
          onClose={() => setStep('closed')}
          onShutdownDone={() => setStep('tomorrow')}
        />
      )}
      {step === 'tomorrow' && (
        <>
          <TomorrowIntention />
          <Button onClick={() => setStep('closed')}>Close shutdown ritual</Button>
        </>
      )}
    </Card>
  )
}
