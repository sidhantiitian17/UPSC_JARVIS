import { useState } from 'react'
import { useTodayText } from '../i18n/screens/today'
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
  const tx = useTodayText()
  const [step, setStep] = useState<'closed' | 'recall' | 'tomorrow'>('closed')
  return (
    <Card role="region" aria-label={tx('shutdownAria')}>
      {step === 'closed' && (
        <>
          <p className="text-sm text-muted">{tx('shutdownHint')}</p>
          <Button onClick={() => setStep('recall')}>{tx('shutdownStart')}</Button>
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
          <Button onClick={() => setStep('closed')}>{tx('shutdownClose')}</Button>
        </>
      )}
    </Card>
  )
}
