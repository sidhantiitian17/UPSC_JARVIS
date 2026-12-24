import { useEffect, useState } from 'react'
import { getGuard } from '../api/client'

const POLL_MS = 60_000

/** The sleep-window warning, kept current while it is on screen. */
export function LateNightNotice(): React.JSX.Element | null {
  const [message, setMessage] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    const check = (): void => {
      getGuard()
        .then((g) => alive && setMessage(g.sleep.active ? (g.messages[0] ?? null) : null))
        .catch(() => undefined)
    }
    check()
    const id = setInterval(check, POLL_MS)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [])
  return message ? (
    <p role="status" className="mb-4 rounded-lg border border-warning p-2 text-sm text-warning">
      {message}
    </p>
  ) : null
}
