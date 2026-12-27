import { useGlobalTimerText, type GlobalTimerKey } from '../i18n/screens/global-timer'
import { useEffect, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { PREFS_CHANGED, type ReminderPrefs } from './break-reminders'
import { useTimer } from './timer-context'

const LABELS: { kind: keyof ReminderPrefs; label: GlobalTimerKey }[] = [
  { kind: 'eye', label: 'eye' },
  { kind: 'stretch', label: 'stretch' },
  { kind: 'water', label: 'water' }
]

/** Take a break on request, and choose which reminders run during focus blocks. */
export function BreakControls(): React.JSX.Element {
  const copy = useGlobalTimerText()
  const { state, startBreak, minutes } = useTimer()
  const [prefs, setPrefs] = useState<ReminderPrefs | null>(null)
  useEffect(() => {
    let alive = true
    api<ReminderPrefs>('GET', '/guard/breaks')
      .then((p) => alive && setPrefs(p))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  const toggle = (kind: keyof ReminderPrefs): void => {
    if (!prefs) return
    api<ReminderPrefs>('PUT', '/guard/breaks', { ...prefs, [kind]: !prefs[kind] })
      .then((saved) => {
        setPrefs(saved)
        window.dispatchEvent(new Event(PREFS_CHANGED))
      })
      .catch(() => undefined) // the box keeps showing what is saved
  }

  return (
    <div className="flex flex-col items-start gap-2">
      {state.status === 'idle' && (
        <Button onClick={() => startBreak()}>
          {copy('takeBreak', { minutes: minutes.break })}
        </Button>
      )}
      {prefs && typeof prefs.eye === 'boolean' && (
        <fieldset className="flex flex-wrap gap-4 text-sm">
          <legend className="text-muted">{copy('reminders')}</legend>
          {LABELS.map(({ kind, label }) => (
            <label key={kind} className="flex items-center gap-1">
              <input type="checkbox" checked={prefs[kind]} onChange={() => toggle(kind)} />
              {copy(label)}
            </label>
          ))}
        </fieldset>
      )}
    </div>
  )
}
