import { useRef, useState } from 'react'
import type { BackupRestoreResult } from '@jarvis/shared'
import type { SwitchResult } from '@jarvis/shared/src/ipc-ext/study-profile'
import { Button } from '../components/ui/button'
import { clearPaperEditor } from '../mains/full-paper-draft-cache'
import { clearNonGsEditor } from '../mains/non-gs-paper-draft-cache'
import { studyProfile, switchMessage } from './study-profile'
import { useCopyProgress } from './use-copy-progress'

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
  const [reason, setReason] = useState<string | null>(null)
  const [switched, setSwitched] = useState<SwitchResult | null>(null)
  const progress = useCopyProgress(busy)
  const profile = studyProfile()

  async function run(): Promise<void> {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setResult(null)
    setReason(null)
    setSwitched(null)
    try {
      const outcome = await window.jarvis.restoreStudyBackup()
      if (outcome.kind === 'restored') {
        clearPaperEditor()
        clearNonGsEditor()
      }
      if (outcome.kind === 'error' && profile) {
        // Main keeps the plain reason of a refused full copy, for example too little free space.
        const status = await profile.status().catch(() => null)
        setReason(status?.message ?? null)
      }
      setResult(outcome)
    } catch {
      setResult({ kind: 'error' })
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  async function switchToIt(): Promise<void> {
    if (pending.current || !profile) return
    pending.current = true
    setBusy(true)
    setSwitched(null)
    try {
      setSwitched(await profile.useRestored('last'))
    } catch {
      setSwitched({ kind: 'error', message: 'Try again.' })
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const message = reason ?? (result && MESSAGES[result.kind])
  const outcome = switched && switchMessage(switched)
  return (
    <section
      aria-labelledby="private-restore-heading"
      className="flex flex-col items-start gap-3 rounded-lg border border-line p-4"
    >
      <h3 id="private-restore-heading" className="font-semibold">
        Restore a private study backup
      </h3>
      <p className="text-sm text-muted">
        Select your own backup or full copy ZIP, choose a new database path in a private local
        folder, and review its declared metadata in a native confirmation. Your active profile is
        not replaced; you can choose to use the new database afterwards. PDFs and notes of a full
        copy go into a new folder beside it. The restored file is unencrypted and still contains
        private study records.
      </p>
      <Button onClick={() => void run()} disabled={busy}>
        Restore to a new database
      </Button>
      {busy && (
        <p role="status" className="text-sm text-muted">
          {progress ?? 'Waiting for your choices or validating the backup…'}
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
          {profile && (
            <Button className="mt-2" disabled={busy} onClick={() => void switchToIt()}>
              Use this database and restart
            </Button>
          )}
        </div>
      )}
      {outcome && (
        <p
          role={outcome.problem ? 'alert' : 'status'}
          className={outcome.problem ? 'text-sm text-danger' : 'text-sm text-muted'}
        >
          {outcome.text}
        </p>
      )}
      {message && (
        <p role="alert" className="text-sm text-danger">
          {message}
        </p>
      )}
    </section>
  )
}
