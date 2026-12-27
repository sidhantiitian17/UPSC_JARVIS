import { useGlobalTimerText } from '../i18n/screens/global-timer'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'

type BannerState = 'online' | 'offline' | 'unknown'

/**
 * M16.6: while the offline switch is on, every screen says so. The app keeps
 * working from this computer only (a local model may still answer); online AI,
 * speech, feed checks, lecture search and downloads are stopped.
 *
 * A failed or malformed status check fails to "unknown", never to "online":
 * an absent banner is itself a claim that the app is online. The live region
 * is rendered empty first and populated by the check, so assistive tech
 * announces the change instead of meeting a pre-populated region.
 */
export function OfflineBanner(): React.JSX.Element {
  // Empty region until the first check answers; not yet a claim either way.
  const copy = useGlobalTimerText()
  const [state, setState] = useState<BannerState>('online')

  useEffect(() => {
    let alive = true
    const check = async (): Promise<void> => {
      try {
        const res = await window.jarvis.api({ method: 'GET', path: '/study-ai' })
        if (!alive) return
        const offline =
          res.status === 200 && typeof res.body === 'object' && res.body !== null
            ? (res.body as { offline?: unknown }).offline
            : undefined
        setState(typeof offline === 'boolean' ? (offline ? 'offline' : 'online') : 'unknown')
      } catch {
        if (alive) setState('unknown')
      }
    }
    void check()
    const interval = window.setInterval(() => void check(), 15_000)
    window.addEventListener('focus', check)
    return () => {
      alive = false
      window.clearInterval(interval)
      window.removeEventListener('focus', check)
    }
  }, [])

  return (
    <div
      className={
        state === 'online'
          ? undefined
          : 'mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface p-3'
      }
    >
      <p className="text-sm" role="status">
        {state === 'offline' && (
          <>
            <strong>{copy('offline')}</strong> {copy('offlineBody')}
          </>
        )}
        {state === 'unknown' && (
          <>
            <strong>{copy('unknown')}</strong> {copy('unknownBody')}
          </>
        )}
      </p>
      {state !== 'online' && (
        <Link
          to="/settings"
          className="text-sm font-semibold text-info underline underline-offset-4"
        >
          {copy('settings')}
        </Link>
      )}
    </div>
  )
}
