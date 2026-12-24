import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { petEvent } from '../lib/pet'
import { useTimer } from './timer-context'

export type ReminderPrefs = { eye: boolean; stretch: boolean; water: boolean }

/** Fired after a save, so a block that is already running uses the new choice. */
export const PREFS_CHANGED = 'jarvis:break-reminders'

const REMINDERS: { kind: keyof ReminderPrefs; everySeconds: number; text: string }[] = [
  {
    kind: 'eye',
    everySeconds: 20 * 60,
    text: '20-20-20: look at something 20 feet away for 20 seconds.'
  },
  { kind: 'water', everySeconds: 30 * 60, text: 'Time for some water.' },
  { kind: 'stretch', everySeconds: 45 * 60, text: 'Stand up and stretch for a minute.' }
]

/** Optional reminders by focused time. Quiet while a recall gate is open. */
export function BreakReminders({ gateOpen }: { gateOpen: boolean }): React.JSX.Element | null {
  const { state, focusedSeconds } = useTimer()
  const focusing = state.status === 'running' && state.kind === 'focus'
  const [prefs, setPrefs] = useState<ReminderPrefs | null>(null)
  const [text, setText] = useState<string | null>(null)
  const shown = useRef<Partial<Record<keyof ReminderPrefs, number>>>({})

  useEffect(() => {
    if (!focusing) return
    let alive = true
    const load = (): void => {
      api<ReminderPrefs>('GET', '/guard/breaks')
        .then((p) => alive && setPrefs(p))
        .catch(() => undefined)
    }
    load()
    window.addEventListener(PREFS_CHANGED, load)
    return () => {
      alive = false
      window.removeEventListener(PREFS_CHANGED, load)
      setText(null) // an old reminder does not belong to the next block
    }
  }, [focusing])

  useEffect(() => {
    if (!focusing || gateOpen || !prefs) return
    const due: string[] = []
    for (const { kind, everySeconds, text: message } of REMINDERS) {
      const count = Math.floor(focusedSeconds / everySeconds)
      const last = shown.current[kind] ?? 0
      shown.current[kind] = count
      if (prefs[kind] && count > last) due.push(message)
    }
    if (due.length === 0) return
    queueMicrotask(() => setText(due.join(' ')))
    petEvent('break_due')
  }, [focusing, gateOpen, prefs, focusedSeconds])

  if (!text || !focusing || gateOpen) return null
  return (
    <div role="status" className="mb-4 flex items-center gap-3 text-sm">
      <p>{text}</p>
      <Button aria-label="Dismiss reminder" onClick={() => setText(null)}>
        OK
      </Button>
    </div>
  )
}
