import { useEffect, useState } from 'react'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import type { CoachReminderApi } from '@jarvis/shared'

type Status = Awaited<ReturnType<CoachReminderApi['status']>>

export function CoachReminderCard(): React.JSX.Element {
  const [status, setStatus] = useState<Status | null>(null)
  const [time, setTime] = useState('19:00')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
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
    setMessage('')
    try {
      if (start) {
        const started = persistent ? await bridge.start(time, true) : await bridge.start(time)
        setMessage(started ? 'Local reminder started.' : 'No reminder was started.')
      } else {
        await bridge.stop()
        setMessage('Local reminder stopped.')
      }
      setStatus(await bridge.status())
    } catch {
      setMessage('Could not confirm reminder status. Reopen Settings to check.')
      setStatus(null)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="space-y-3">
      <h3 className="text-xl font-semibold">Daily study reminder</h3>
      <p className="text-sm text-muted">
        Optional Windows tray reminder, with separate startup consent in packaged Windows builds.
        Closing the window keeps JARVIS running only after you start it. The reminder is generic,
        local, and does not send model calls. Quit from the tray to stop JARVIS. No reminders while
        the PC is off, and no missed-day catch-up.
      </p>
      <p className="text-sm">
        {status?.active
          ? `Active · ${status.time} IST`
          : status?.available
            ? 'Off'
            : 'Unavailable on this desktop'}
      </p>
      {status?.available && !status.active && (
        <>
          <label className="block text-sm">
            Daily reminder time (IST)
            <input
              className="ml-2 rounded border border-line bg-surface-2 p-2"
              type="time"
              value={time}
              disabled={busy}
              onChange={(event) => setTime(event.currentTarget.value)}
            />
          </label>
          <Button disabled={busy || !time} onClick={() => void change(true)}>
            Start local reminder
          </Button>
        </>
      )}
      {status?.available && status.login?.supported && !status.active && (
        <Button disabled={busy || !time} onClick={() => void change(true, true)}>
          Start reminder and enable Windows startup
        </Button>
      )}
      {status?.login?.enabled && (
        <p className="text-sm">Windows startup enabled · {status.login.savedTime} IST</p>
      )}
      {status?.login?.cleanupNeeded && (
        <p role="alert" className="text-sm text-danger">
          Windows startup state could not be confirmed. Disable it before retrying.
        </p>
      )}
      {(status?.login?.savedTime || status?.login?.cleanupNeeded) && !status.active && (
        <Button disabled={busy} onClick={() => void change(false)}>
          Disable Windows startup
        </Button>
      )}
      {status?.active && (
        <Button disabled={busy} onClick={() => void change(false)}>
          {status.login?.savedTime ? 'Stop reminder and disable startup' : 'Stop local reminder'}
        </Button>
      )}
      {message && (
        <p role="status" className="text-sm text-muted">
          {message}
        </p>
      )}
    </Card>
  )
}
