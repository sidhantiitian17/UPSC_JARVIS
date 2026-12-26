import { useLocale } from '../i18n/locale-context'
import {
  SETTINGS_RESIDUAL_MESSAGES,
  type SettingsResidualKey
} from '../i18n/screens/settings-residual'
import { screenText } from '../i18n/screens/types'
import { useEffect, useRef, useState } from 'react'
import type { LocalDocumentInboxResult } from '@jarvis/shared'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

export function LocalDocumentInboxCard(): React.JSX.Element {
  const { locale } = useLocale()
  const copy = (key: SettingsResidualKey, vars?: Record<string, string | number>): string =>
    screenText(SETTINGS_RESIDUAL_MESSAGES, locale, key, vars)
  const [allowed, setAllowed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [watching, setWatching] = useState(false)
  const [result, setResult] = useState<LocalDocumentInboxResult | null>(null)
  const generation = useRef(0)

  useEffect(
    () => () => {
      generation.current++
      void window.jarvis?.stopLocalDocumentInbox?.().catch(() => {})
    },
    []
  )

  useEffect(() => {
    if (!watching) return
    let pending = false
    let disposed = false
    const refresh = async (): Promise<void> => {
      if (pending || disposed || document.hidden || !document.hasFocus()) return
      pending = true
      const started = generation.current
      try {
        const next = await window.jarvis.refreshLocalDocumentInbox()
        if (disposed || started !== generation.current || next.status === 'busy') return
        setResult(next)
        if (next.status !== 'ok') setWatching(false)
      } catch {
        if (disposed || started !== generation.current) return
        setWatching(false)
        setResult({ status: 'unavailable' })
        void window.jarvis.stopLocalDocumentInbox().catch(() => {})
      } finally {
        pending = false
      }
    }
    const timer = window.setInterval(() => void refresh(), 15_000)
    return () => {
      disposed = true
      window.clearInterval(timer)
    }
  }, [watching])

  const stop = (): void => {
    generation.current++
    setWatching(false)
    setBusy(false)
    setResult(null)
    void window.jarvis.stopLocalDocumentInbox().catch(() => {})
  }

  const scan = async (): Promise<void> => {
    if (!allowed || busy || watching) return
    const started = ++generation.current
    setBusy(true)
    setResult(null)
    try {
      const next = await window.jarvis.previewLocalDocumentInbox()
      if (started !== generation.current) return
      setResult(next)
      setWatching(next.status === 'ok' || next.status === 'busy')
    } catch {
      if (started === generation.current) setResult({ status: 'unavailable' })
    } finally {
      if (started === generation.current) setBusy(false)
    }
  }

  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-xl font-semibold">{copy('inboxHeading')}</h2>
      <p className="text-sm text-muted">{copy('inboxBody')}</p>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={allowed}
          onChange={(event) => {
            setAllowed(event.target.checked)
            if (!event.target.checked) stop()
          }}
        />
        <span>{copy('inboxConsent')}</span>
      </label>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void scan()} disabled={!allowed || busy || watching}>
          {copy(busy ? 'inboxChecking' : 'inboxChoose')}
        </Button>
        {(watching || busy) && <Button onClick={stop}>{copy('inboxStop')}</Button>}
      </div>
      <div aria-live="polite" className="text-sm text-muted">
        {watching && <p>{copy('inboxWatching')}</p>}
        {result?.status === 'unavailable' && copy('inboxUnavailable')}
        {result?.status === 'busy' && copy('inboxBusy')}
        {result?.status === 'cancelled' && copy('inboxCancelled')}
        {result?.status === 'ok' && (
          <>
            <p>
              {result.documents.length === 0
                ? copy('inboxNone')
                : copy('inboxCount', { count: result.documents.length })}
              {result.duplicateCount > 0 && (
                <> {copy('inboxDuplicates', { count: result.duplicateCount })}</>
              )}
              {result.limited && <> {copy('inboxLimited')}</>}
            </p>
            {result.documents.length > 0 && (
              <ul className="mt-2 space-y-1">
                {result.documents.map(({ name, bytes }) => (
                  <li key={name} className="flex items-baseline justify-between gap-4">
                    <span className="min-w-0 break-all">{name}</span>
                    <span className="shrink-0 tabular-nums">
                      {copy('inboxSize', { size: Math.ceil(bytes / 1024).toLocaleString() })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </Card>
  )
}
