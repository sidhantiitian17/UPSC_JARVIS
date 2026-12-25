import { useRef, useState } from 'react'
import type { FullCopyPlan, FullCopyResult } from '@jarvis/shared/src/ipc-ext/study-profile'
import { Button } from '../components/ui/button'
import { formatSize, studyProfile } from './study-profile'
import { useCopyProgress } from './use-copy-progress'

function errorOf(result: FullCopyResult): string | null {
  switch (result.kind) {
    case 'exists':
      return 'Choose a new ZIP filename. A copy never overwrites an existing file.'
    case 'invalid':
      return 'Choose an ordinary ZIP path in a private local folder.'
    case 'busy':
      return 'Another backup, restore or switch is still open.'
    case 'unavailable':
      return 'The local backup service is not ready. Try again in a moment.'
    case 'error':
      return (
        result.message ??
        'Could not confirm the copy. Check the chosen location before you try again.'
      )
    default:
      return null
  }
}

export function FullCopyPanel(): React.JSX.Element | null {
  const api = studyProfile()
  const pending = useRef(false)
  const [busy, setBusy] = useState<'sizes' | 'copy' | null>(null)
  const [plan, setPlan] = useState<FullCopyPlan | null>(null)
  const [pdfs, setPdfs] = useState(true)
  const [notes, setNotes] = useState(true)
  const [result, setResult] = useState<FullCopyResult | null>(null)
  const progress = useCopyProgress(busy === 'copy')
  if (!api) return null

  async function run(step: 'sizes' | 'copy', work: () => Promise<void>): Promise<void> {
    if (pending.current) return
    pending.current = true
    setBusy(step)
    setResult(null)
    try {
      await work()
    } catch {
      setResult({ kind: 'error' })
    } finally {
      pending.current = false
      setBusy(null)
    }
  }
  const readSizes = (): Promise<void> =>
    run('sizes', async () => {
      const found = await api.plan()
      setPlan(found)
      if (!found) setResult({ kind: 'unavailable' })
    })
  const save = (): Promise<void> =>
    run('copy', async () => setResult(await api.exportFull({ pdfs, notes })))

  const total = plan
    ? plan.database_bytes + (pdfs ? plan.pdf_bytes : 0) + (notes ? plan.note_bytes : 0)
    : 0
  const message = result && errorOf(result)
  return (
    <section
      aria-labelledby="full-copy-heading"
      className="flex flex-col items-start gap-3 rounded-lg border border-line p-4"
    >
      <h3 id="full-copy-heading" className="font-semibold">
        Full copy with PDFs and vault notes
      </h3>
      <p className="text-sm text-muted">
        One larger unencrypted ZIP: the study backup above, your library PDFs, the Markdown notes of
        your vault and your lecture list. Images and other vault files are not copied. Keep it in a
        private local folder.
      </p>
      {!plan && (
        <Button onClick={() => void readSizes()} disabled={busy !== null}>
          Show the size first
        </Button>
      )}
      {plan && (
        <fieldset className="flex flex-col gap-2 text-sm" disabled={busy !== null}>
          <legend className="sr-only">What to copy</legend>
          <p>
            Study database: {formatSize(plan.database_bytes)} · Lecture list: {plan.lectures}
          </p>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={pdfs}
              onChange={(event) => setPdfs(event.target.checked)}
            />
            PDFs: {plan.pdfs}, {formatSize(plan.pdf_bytes)}
          </label>
          {plan.missing_pdfs > 0 && (
            <p className="text-muted">
              {plan.missing_pdfs} library PDFs are not at their saved place and will be left out.
            </p>
          )}
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={notes}
              onChange={(event) => setNotes(event.target.checked)}
            />
            Vault notes: {plan.notes}, {formatSize(plan.note_bytes)}
          </label>
          {!plan.vault_found && (
            <p className="text-muted">No vault folder is set, or it cannot be found.</p>
          )}
          {plan.skipped_notes > 0 && (
            <p className="text-muted">
              {plan.skipped_notes} notes are links, too large, or have names Windows cannot store,
              and will be left out.
            </p>
          )}
          <p className="font-semibold">Up to {formatSize(total)} in total</p>
          <Button onClick={() => void save()}>Save full copy</Button>
        </fieldset>
      )}
      {busy && (
        <p role="status" className="text-sm text-muted">
          {busy === 'sizes' ? 'Reading file sizes…' : (progress ?? 'Waiting for your choice…')}
        </p>
      )}
      {result?.kind === 'cancelled' && (
        <p role="status" className="text-sm text-muted">
          Full copy cancelled.
        </p>
      )}
      {result?.kind === 'saved' && (
        <div role="status" className="text-sm">
          <p className="font-semibold">Full copy saved</p>
          <code className="break-all">{result.path}</code>
          <p className="text-muted">
            {result.pdfs} PDFs and {result.notes} notes copied
            {result.left_out > 0
              ? `; ${result.left_out} left out because they are missing, changed or cannot be stored`
              : ''}
            .
          </p>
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
