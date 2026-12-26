import { useLocale } from '../i18n/locale-context'
import {
  SETTINGS_RESIDUAL_MESSAGES,
  type SettingsResidualKey
} from '../i18n/screens/settings-residual'
import { screenText } from '../i18n/screens/types'
import { useEffect, useState } from 'react'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import type { CoachReminderApi } from '@jarvis/shared'

type Status = Awaited<ReturnType<CoachReminderApi['status']>>

export function CoachReminderCard(): React.JSX.Element {
  const { locale } = useLocale()
  const copy = (key: SettingsResidualKey, vars?: Record<string, string | number>): string =>
    screenText(SETTINGS_RESIDUAL_MESSAGES, locale, key, vars)
  const [status, setStatus] = useState<Status | null>(null)
  const [time, setTime] = useState('19:00')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<SettingsResidualKey | null>(null)
  const bridge = window.jarvis?.coachReminder
  useEffect(() => {
    if (!bridge) return
    let alive = true
    const refresh = (): void => {
      void bridge
        .status()
        .then((value) => {
          if (alive) setStatus(value)
        })
        .catch(() => {
          if (alive) setStatus(null)
        })
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      alive = false
      window.removeEventListener('focus', refresh)
    }
  }, [bridge])

  async function change(start: boolean, persistent = false): Promise<void> {
    if (!bridge || busy) return
    setBusy(true)
    setMessage(null)
    try {
      if (start) {
        const started = persistent ? await bridge.start(time, true) : await bridge.start(time)
        setMessage(started ? 'reminderStarted' : 'reminderNotStarted')
      } else {
        await bridge.stop()
        setMessage('reminderStopped')
      }
      setStatus(await bridge.status())
    } catch {
      setMessage('reminderStatusUnknown')
      setStatus(null)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="space-y-3">
      <h3 className="text-xl font-semibold">{copy('reminderHeading')}</h3>
      <p className="text-sm text-muted">{copy('reminderBody')}</p>
      <p className="text-sm">
        {status?.active
          ? copy('reminderActive', { time: String(status.time) })
          : status?.available
            ? copy('reminderOff')
            : copy('reminderUnavailable')}
      </p>
      {status?.available && !status.active && (
        <>
          <label className="block text-sm">
            {copy('reminderTime')}
            <input
              className="ml-2 rounded border border-line bg-surface-2 p-2"
              type="time"
              value={time}
              disabled={busy}
              onChange={(event) => setTime(event.currentTarget.value)}
            />
          </label>
          <Button disabled={busy || !time} onClick={() => void change(true)}>
            {copy('reminderStart')}
          </Button>
        </>
      )}
      {status?.available && status.login?.supported && !status.active && (
        <Button disabled={busy || !time} onClick={() => void change(true, true)}>
          {copy('reminderStartStartup')}
        </Button>
      )}
      {status?.login?.enabled && (
        <p className="text-sm">
          {copy('reminderStartupEnabled', { time: status.login.savedTime ?? '' })}
        </p>
      )}
      {status?.login?.cleanupNeeded && (
        <p role="alert" className="text-sm text-danger">
          {copy('reminderStartupUnknown')}
        </p>
      )}
      {(status?.login?.savedTime || status?.login?.cleanupNeeded) && !status.active && (
        <Button disabled={busy} onClick={() => void change(false)}>
          {copy('reminderDisableStartup')}
        </Button>
      )}
      {status?.active && (
        <Button disabled={busy} onClick={() => void change(false)}>
          {status.login?.savedTime ? copy('reminderStopStartup') : copy('reminderStop')}
        </Button>
      )}
      {message && (
        <p role="status" className="text-sm text-muted">
          {copy(message)}
        </p>
      )}
    </Card>
  )
}
