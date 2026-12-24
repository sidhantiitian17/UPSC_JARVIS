import { useRef, useState } from 'react'
import type { BackupExportResult } from '@jarvis/shared'
import { Button } from '../components/ui/button'

function errorOf(result: BackupExportResult): string | null {
  switch (result.kind) {
    case 'exists':
      return 'Choose a new ZIP filename. Backups never overwrite an existing file.'
    case 'invalid':
      return 'Choose an ordinary absolute ZIP path in a private local folder.'
    case 'busy':
      return 'A backup is already in progress.'
    case 'unavailable':
      return 'The local backup service is unavailable. Check the chosen location before retrying.'
    case 'error':
      return 'Could not confirm the backup. Check the chosen location before retrying.'
    default:
      return null
  }
}

export function BackupPanel(): React.JSX.Element {
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<BackupExportResult | null>(null)

  async function run(): Promise<void> {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setResult(null)
    try {
      setResult(await window.jarvis.exportStudyBackup())
    } catch {
      setResult({ kind: 'error' })
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const message = result ? errorOf(result) : null
  return (
    <section
      aria-labelledby="private-backup-heading"
      className="flex flex-col items-start gap-3 rounded-lg border border-line p-4"
    >
      <h3 id="private-backup-heading" className="font-semibold">
        Private study backup
      </h3>
      <p className="text-sm text-muted">
        The unencrypted ZIP contains answers and excerpts, study history and document paths.
        Original PDF files, vault files and stored credential files are not copied; temporary AI
        records, local-model/Focus Guard consent, coach and speech router settings, and the local
        lecture list are excluded. Sensitive material pasted into your study records remains in the
        ZIP.
      </p>
      <p className="text-sm text-muted">
        Choose a private local folder, not a synced or shared location.
      </p>
      <Button onClick={() => void run()} disabled={busy}>
        Export private study backup
      </Button>
      {busy && (
        <p role="status" className="text-sm text-muted">
          Waiting for your choice or saving the backup…
        </p>
      )}
      {result?.kind === 'cancelled' && (
        <p role="status" className="text-sm text-muted">
          Backup cancelled.
        </p>
      )}
      {result?.kind === 'saved' && (
        <div role="status" className="text-sm">
          <p className="font-semibold">Backup saved</p>
          <code className="break-all">{result.path}</code>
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
