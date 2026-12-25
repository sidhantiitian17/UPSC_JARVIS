import { useEffect, useRef } from 'react'
import { getActiveSession } from '../api/client'
import { useTimer } from '../timer/timer-context'
import { prepareApplication } from './application-part'

export const EARLY_MS = 4 * 60_000

/** Asks for the application questions shortly before a focus block ends, once per block. */
export function EarlyApplication(): null {
  const { state } = useTimer()
  const asked = useRef(false)
  useEffect(() => {
    if (state.status === 'idle' || state.kind !== 'focus') {
      asked.current = false
      return
    }
    if (state.status === 'paused') return
    const wait = state.status === 'running' ? state.endsAt - Date.now() - EARLY_MS : 0
    if (wait > 0) asked.current = false
    const timer = setTimeout(
      () => {
        if (asked.current) return
        asked.current = true
        getActiveSession()
          .then((session) => session && prepareApplication(session.id))
          .catch(() => undefined) // the gate prepares them again when it opens
      },
      Math.max(0, wait)
    )
    return () => clearTimeout(timer)
  }, [state])
  return null
}
