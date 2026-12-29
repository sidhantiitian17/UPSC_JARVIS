import { useEffect, useState } from 'react'
import type { CrashEntry, CrashRecoveryApi } from '@jarvis/shared/src/ipc-ext/crash-recovery'
import { Button } from '../components/ui/button'

function getCrashBridge(): CrashRecoveryApi | undefined {
  return (window as { jarvis?: { ext?: { 'crash-recovery'?: CrashRecoveryApi } } }).jarvis?.ext?.[
    'crash-recovery'
  ]
}

export default function CrashReportCard(): React.JSX.Element {
  const [entries, setEntries] = useState<CrashEntry[]>([])
  const [status, setStatus] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    const bridge = getCrashBridge()
    if (!bridge) return
    void bridge
      .list()
      .then((rows) => {
        if (alive) setEntries(rows)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  const onSave = (): void => {
    const bridge = getCrashBridge()
    if (!bridge || busy) return
    setBusy(true)
    setStatus(null)
    void bridge
      .saveReport()
      .then((res) => {
        if (res.saved) {
          setStatus(`Support report saved (${res.count ?? entries.length} entries).`)
        }
      })
      .catch(() => {
        setStatus('Could not save the support report.')
      })
      .finally(() => {
        setBusy(false)
      })
  }

  const onClear = (): void => {
    const bridge = getCrashBridge()
    if (!bridge || busy) return
    setBusy(true)
    void bridge
      .clear()
      .then(() => {
        setEntries([])
        setStatus('Local error log cleared.')
      })
      .catch(() => {
        setStatus('Could not clear the local error log.')
      })
      .finally(() => {
        setBusy(false)
      })
  }

  const count = entries.length
  const label = count === 1 ? '1 local error recorded' : `${count} local errors recorded`

  return (
    <section
      aria-label="Crash recovery and support report"
      className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-5"
    >
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-semibold text-fg">Crash recovery &amp; support report</h2>
        <p className="text-sm text-muted">
          Errors are stored only on this computer (max 64 KB) with API keys, tokens, notes, and
          answer text redacted. Reports are never sent automatically.
        </p>
      </div>
      <p className="text-sm font-medium text-fg">{label}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" disabled={busy} onClick={onSave}>
          Save support report
        </Button>
        <Button type="button" variant="ghost" disabled={busy || count === 0} onClick={onClear}>
          Clear log
        </Button>
      </div>
      {status && (
        <p role="status" className="text-xs text-muted">
          {status}
        </p>
      )}
    </section>
  )
}
