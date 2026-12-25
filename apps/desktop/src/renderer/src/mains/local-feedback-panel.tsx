import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import type { Attempt } from './attempt-forms'
import { AnswerEvaluation } from './evaluation-view'

type Status = components['schemas']['MainsFeedbackStatus']
type Feedback = components['schemas']['MainsFeedbackOut']

type Props = { attempt: Attempt; disabled: boolean }

export function LocalFeedbackPanel({ attempt, disabled }: Props): React.JSX.Element {
  return (
    <>
      <AnswerEvaluation attemptId={attempt.id} disabled={disabled} />
      <RevisionHints attempt={attempt} disabled={disabled} />
    </>
  )
}

/** The older single-model hints. They need their own approved local model, so most setups never see them. */
function RevisionHints({ attempt, disabled }: Props): React.JSX.Element {
  const [status, setStatus] = useState<Status | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<Feedback | null>(null)
  const mounted = useRef(false)
  const inFlight = useRef(false)

  useEffect(() => {
    mounted.current = true
    let current = true
    void api<Status>('GET', '/mains/feedback/status')
      .then((capability) => {
        if (current) setStatus(capability)
      })
      .catch(() => {
        if (current) setError('Local feedback availability could not be checked.')
      })
      .finally(() => {
        if (current) setLoading(false)
      })
    return () => {
      current = false
      mounted.current = false
    }
  }, [])

  if (loading) return <p className="mt-3 text-sm text-muted">Checking local feedback settings…</p>

  const target =
    status?.available &&
    status.mode === 'local-model' &&
    status.provider &&
    status.model &&
    status.endpoint
      ? { provider: status.provider, model: status.model, endpoint: status.endpoint }
      : null
  if (!target)
    return (
      <details className="mt-3 text-sm text-muted">
        <summary className="cursor-pointer">Separate local revision hints</summary>
        <p className="mt-1">
          {error || 'This kind of local AI feedback is not enabled. Self-review works offline.'}
        </p>
      </details>
    )

  const send = async (): Promise<void> => {
    if (inFlight.current || disabled) return
    inFlight.current = true
    setBusy(true)
    setError('')
    setResult(null)
    try {
      const response = await api<Feedback>('POST', `/mains/attempts/${attempt.id}/feedback`, {
        allow_local_model: true,
        revision: attempt.revision,
        ...target
      })
      if (mounted.current && response.mode === 'local-model') setResult(response)
    } catch (failure) {
      if (mounted.current)
        setError(
          failure instanceof ApiError && failure.status === 409
            ? 'Practice or model settings changed. Reopen this answer before requesting feedback.'
            : 'No usable local feedback was returned. Your answer and self-review are unchanged.'
        )
    } finally {
      inFlight.current = false
      if (mounted.current) setBusy(false)
    }
  }

  return (
    <section
      className="mt-4 rounded-lg border border-line p-3"
      aria-label="Optional local feedback"
    >
      <h3 className="font-semibold">Optional local feedback</h3>
      <p className="mt-2 text-sm text-muted">
        The button sends this prompt and up to 3,600 characters of your answer to{' '}
        <span className="break-all font-medium">{target.model}</span> at{' '}
        <span className="break-all font-medium">{target.endpoint}</span> on this PC. Use only a
        local model you trust not to log or forward your text. JARVIS does not send your ratings or
        notes.
      </p>
      <Button
        type="button"
        className="mt-3"
        variant="secondary"
        disabled={disabled || busy}
        onClick={() => void send()}
      >
        Send this answer to the local model
      </Button>
      {busy && (
        <p role="status" className="mt-2 text-sm">
          Waiting for local feedback…
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm">
          {error}
        </p>
      )}
      {result && (
        <div className="mt-3">
          <h4 className="text-sm font-semibold">Revision hints, not marks</h4>
          {result.input_truncated && (
            <p className="text-sm text-muted">The model did not read the entire answer.</p>
          )}
          {result.suggestions.length === 0 ? (
            <p className="text-sm text-muted">No revision hints were selected.</p>
          ) : (
            <ul className="mt-2 space-y-2">
              {result.suggestions.map(({ criterion_id, criterion_title, excerpt, hint }) => (
                <li key={criterion_id} className="rounded-lg border border-line p-2 text-sm">
                  <p className="font-semibold">{criterion_title}</p>
                  <blockquote className="my-1 whitespace-pre-wrap break-words text-muted">
                    {excerpt}
                  </blockquote>
                  <p>{hint}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}
