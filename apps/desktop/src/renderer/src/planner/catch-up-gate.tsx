import { useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api, type PlannerStatus } from '../api/client'
import { Button } from '../components/ui/button'
import { useLocale } from '../i18n/locale-context'
import { PLANNER_MESSAGES, type PlannerMessageKey } from '../i18n/screens/planner'
import { screenText } from '../i18n/screens/types'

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
  const { locale } = useLocale()
  const msg = (key: PlannerMessageKey, vars?: Record<string, string | number>): string =>
    screenText(PLANNER_MESSAGES, locale, key, vars)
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
      setError(msg('catchUpError'))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  const review = gate.route === 'review'
  const go = review ? onReview : onRead
  return (
    <section
      aria-label={msg('catchUpAria')}
      lang={locale}
      className="flex flex-col gap-2 rounded-lg border border-line p-3 text-sm"
    >
      {gate.status === 'due' && (
        <>
          <p>{msg('catchUpDue')}</p>
          <Button className="self-start" disabled={busy} onClick={() => void step('start')}>
            {msg('startCatchUp')}
          </Button>
        </>
      )}
      {gate.status === 'started' && (
        <>
          <p>
            {review
              ? gate.needed == null
                ? msg('catchUpReviewUnknown', { done: gate.done_count })
                : msg('catchUpReviewProgress', {
                    done: gate.done_count,
                    needed: gate.needed
                  })
              : msg('catchUpReadProgress')}
          </p>
          <div className="flex flex-wrap gap-2">
            {go && (
              <Button disabled={busy} onClick={go}>
                {review ? msg('answerRecallCards') : msg('openReading')}
              </Button>
            )}
            <Button variant="ghost" disabled={busy} onClick={() => void step('check')}>
              {msg('checkCatchUp')}
            </Button>
          </div>
        </>
      )}
      {gate.status === 'done' && <p>{msg('catchUpDone')}</p>}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
    </section>
  )
}
