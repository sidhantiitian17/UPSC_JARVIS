import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import type { Attempt, Picks } from './practice-model'

export type Journal = {
  version: number
  answers: Picks
  saved: string[]
  history: Attempt[]
  notes: Record<string, string>
  dark: boolean
  hindi: boolean
}

// Serialize writes across screen changes. A stale version stops further writes.
let pending = Promise.resolve()

export function useJournal() {
  const [data, setData] = useState<Journal>()
  const current = useRef<Journal | undefined>(undefined)
  const [message, setMessage] = useState('')
  useEffect(() => {
    let active = true
    pending.then(() => api<Journal>('GET', '/pyq/practice')).then(value => {
      if (!active) return
      current.current = value
      setData(value)
    }).catch(() => { if (active) setMessage('Cannot load local history. Reopen practice.') })
    return () => { active = false }
  }, [])

  function update(changes: Partial<Journal>): void {
    if (!current.current) return
    const payload = { ...current.current, ...changes }
    current.current = { ...payload, version: payload.version + 1 }
    setData(current.current)
    setMessage('Saving…')
    pending = pending.then(async () => {
      await api<number>('PUT', '/pyq/practice', payload)
      if (current.current?.version === payload.version + 1) setMessage('')
    }).catch(() => {
      current.current = undefined
      setMessage('Save failed. Reopen practice before continuing. Recent edits may be lost.')
    })
  }
  return { data, update, message }
}
