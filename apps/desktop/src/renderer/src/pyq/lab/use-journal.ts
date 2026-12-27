import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, api } from '../../api/client'
import type { components } from '@jarvis/shared'

export type Journal = components['schemas']['LabJournal']

// One queue for the whole window, so writes stay ordered across screen changes.
let pending: Promise<unknown> = Promise.resolve()

type JournalError = { kind: 'load' | 'save'; detail: string | null }
const detail = (e: unknown): string | null => {
  const text = e instanceof ApiError ? (e.body as { detail?: unknown } | null)?.detail : null
  return typeof text === 'string' ? text : null
}

export function useJournal(): {
  data: Journal | null
  error: JournalError | null
  update: (change: (journal: Journal) => Partial<Journal>) => void
  reload: () => void
} {
  const [data, setData] = useState<Journal | null>(null)
  const [error, setError] = useState<JournalError | null>(null)
  const [attempt, setAttempt] = useState(0)
  // Latest accepted local state; null blocks writes until a fresh load.
  const current = useRef<Journal | null>(null)

  useEffect(() => {
    let active = true
    pending
      .then(() => api<Journal>('GET', '/pyq/lab/journal'))
      .then((journal) => {
        if (!active) return
        current.current = journal
        setData(journal)
        setError(null)
      })
      .catch((e) => active && setError({ kind: 'load', detail: detail(e) }))
    return () => {
      active = false
    }
  }, [attempt])

  const update = useCallback((change: (journal: Journal) => Partial<Journal>): void => {
    const before = current.current
    if (!before) return
    const body = { ...before, ...change(before) }
    const next = { ...body, version: body.version + 1 }
    current.current = next
    setData(next)
    pending = pending.then(async () => {
      if (!current.current) return // an earlier write in this queue failed
      try {
        await api('PUT', '/pyq/lab/journal', body)
      } catch (e) {
        current.current = null
        setError({ kind: 'save', detail: detail(e) })
      }
    })
  }, [])

  const reload = useCallback(() => setAttempt((n) => n + 1), [])
  return { data, error, update, reload }
}
