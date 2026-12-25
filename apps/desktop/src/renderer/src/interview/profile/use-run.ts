import { useCallback, useEffect, useRef, useState } from 'react'
import { problem } from '../../mains/problem'

/** One request at a time, with its error text; results that arrive after leaving are ignored. */
export function useRun(): {
  busy: boolean
  error: string
  run: (work: (alive: () => boolean) => Promise<void>) => Promise<void>
} {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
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
    setError('')
    try {
      await work(() => mounted.current)
    } catch (e) {
      if (mounted.current) setError(problem(e))
    } finally {
      lock.current = false
      if (mounted.current) setBusy(false)
    }
  }, [])
  return { busy, error, run }
}
