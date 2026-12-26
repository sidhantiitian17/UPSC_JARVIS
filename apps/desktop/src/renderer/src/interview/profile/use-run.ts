import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError } from '../../api/client'
import {
  INTERVIEW_PROFILE_MESSAGES,
  type InterviewProfileKey
} from '../../i18n/screens/interview-profile'

// Local authored errors carry a translation key; service detail strings stay verbatim.
export type InterviewUiMessage = { raw: string } | { key: InterviewProfileKey }
export class InterviewUiError extends Error {
  constructor(readonly key: InterviewProfileKey) {
    super(key)
  }
}
function message(error: unknown): InterviewUiMessage {
  if (error instanceof InterviewUiError) return { key: error.key }
  const detail =
    error instanceof ApiError ? (error.body as { detail?: unknown } | null)?.detail : null
  return typeof detail === 'string' ? { raw: detail } : { key: 'fallbackError' }
}

/** One request at a time, with its error text; results that arrive after leaving are ignored. */
export function useRun(): {
  busy: boolean
  error: string
  localizedError: InterviewUiMessage | null
  run: (work: (alive: () => boolean) => Promise<void>) => Promise<void>
} {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<InterviewUiMessage | null>(null)
  const mounted = useRef(true)
  const lock = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const run = useCallback(async (work: (alive: () => boolean) => Promise<void>): Promise<void> => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError(null)
    try {
      await work(() => mounted.current)
    } catch (e) {
      if (mounted.current) setError(message(e))
    } finally {
      lock.current = false
      if (mounted.current) setBusy(false)
    }
  }, [])
  // Keep the original public string shape for the existing Opinions consumer.
  const english =
    error === null ? '' : 'raw' in error ? error.raw : INTERVIEW_PROFILE_MESSAGES.en[error.key]
  return { busy, error: english, localizedError: english ? error : null, run }
}
