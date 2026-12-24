import { useRef, useState } from 'react'
import type { BackupRestoreResult } from '@jarvis/shared'
import { Button } from '../components/ui/button'
import { clearPaperEditor } from '../mains/full-paper-draft-cache'
import { clearNonGsEditor } from '../mains/non-gs-paper-draft-cache'

const MESSAGES: Partial<Record<BackupRestoreResult['kind'], string>> = {
  exists: 'Choose a new database filename without an existing file or SQLite sidecars.',
  invalid:
    'The selected backup may be invalid or changed, or the destination is not permitted. Choose the backup again and a new path outside your active profile.',
  busy: 'A native backup or restore is already in progress.',
  unavailable:
    'The local restore service is unavailable. Check the selected location before retrying.',
  error: 'Could not confirm the restored database. Check the selected location before retrying.'
}

export function RestorePanel(): React.JSX.Element {
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<BackupRestoreResult | null>(null)

  async function run(): Promise<void> {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setResult(null)
    try {
      const outcome = await window.jarvis.restoreStudyBackup()
      if (outcome.kind === 'restored') {
        clearPaperEditor()
        clearNonGsEditor()
      }
      setResult(outcome)
    } catch {
      setResult({ kind: 'error' })
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const message = result && MESSAGES[result.kind]
  return (
    <section
      aria-labelledby="private-restore-heading"
      className="flex flex-col items-start gap-3 rounded-lg border border-line p-4"
    >
      <h3 id="private-restore-heading" className="font-semibold">
        Restore a private study backup
      </h3>
      <p className="text-sm text-muted">
        Select your own backup ZIP, choose a new database path in a private local folder, and review
        its declared metadata in a native confirmation. Your active profile is not replaced or
        switched. The restored file is unencrypted and still contains private study records.
      </p>
      <Button onClick={() => void run()} disabled={busy}>
        Restore to a new database
      </Button>
      {busy && (
        <p role="status" className="text-sm text-muted">
          Waiting for your choices or validating the backup…
        </p>
      )}
      {result?.kind === 'cancelled' && (
        <p role="status" className="text-sm text-muted">
          Restore cancelled.
        </p>
      )}
      {result?.kind === 'restored' && (
        <div role="status" className="text-sm">
          <p className="font-semibold">New database restored</p>
          <code className="break-all">{result.path}</code>
          <p className="text-muted">Your active profile remains unchanged.</p>
        </div>
      )}
      {message && (
        <p role="alert" className="text-sm text-danger">
          {message}
        </p>
      )}
    </section>
  )
}
