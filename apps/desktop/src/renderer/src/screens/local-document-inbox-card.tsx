import { useEffect, useRef, useState } from 'react'
import type { LocalDocumentInboxResult } from '@jarvis/shared'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

export function LocalDocumentInboxCard(): React.JSX.Element {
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
      <h2 className="text-xl font-semibold">Local document inbox</h2>
      <p className="text-sm text-muted">
        Save authorized PDFs into one dedicated local folder. New files normally appear here within
        about 15 seconds while App Settings is in front. No Telegram account access, library import,
        or AI upload.
      </p>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={allowed}
          onChange={(event) => {
            setAllowed(event.target.checked)
            if (!event.target.checked) stop()
          }}
        />
        <span>I own these documents or have permission to use them locally.</span>
      </label>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void scan()} disabled={!allowed || busy || watching}>
          {busy ? 'Checking folder…' : 'Choose folder and start preview'}
        </Button>
        {(watching || busy) && <Button onClick={stop}>Stop and clear preview</Button>}
      </div>
      <div aria-live="polite" className="text-sm text-muted">
        {watching && <p>Watching while Settings is in front.</p>}
        {result?.status === 'unavailable' &&
          'Folder unavailable or changed. Choose it again to resume.'}
        {result?.status === 'busy' && 'Waiting for the foreground scan.'}
        {result?.status === 'cancelled' && 'No folder selected.'}
        {result?.status === 'ok' && (
          <>
            <p>
              {result.documents.length === 0
                ? 'No eligible PDFs found.'
                : `${result.documents.length} distinct PDFs.`}
              {result.duplicateCount > 0 && ` ${result.duplicateCount} duplicate copies hidden.`}
              {result.limited && ' Scan limit reached. Choose a smaller folder for a full preview.'}
            </p>
            {result.documents.length > 0 && (
              <ul className="mt-2 space-y-1">
                {result.documents.map(({ name, bytes }) => (
                  <li key={name} className="flex items-baseline justify-between gap-4">
                    <span className="min-w-0 break-all">{name}</span>
                    <span className="shrink-0 tabular-nums">
                      {Math.ceil(bytes / 1024).toLocaleString()} KB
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
