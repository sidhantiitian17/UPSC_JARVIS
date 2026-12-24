import { useState } from 'react'
import { ApiError, suggestPyqTagsBatch } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

const BATCH = 20

function messageOf(e: unknown): string {
  if (e instanceof ApiError) {
    const d = (e.body as { detail?: unknown } | null)?.detail
    if (typeof d === 'string') return d
  }
  return 'Could not suggest tags. Is the local service running?'
}

/** One batch of tag suggestions for untagged questions. Nothing counts until the owner accepts. */
export function BatchTagCard(): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function run(): Promise<void> {
    setBusy(true)
    setResult(null)
    setError(null)
    try {
      const r = await suggestPyqTagsBatch(BATCH)
      setResult(
        `Checked ${r.tagged} questions in this batch. ${r.remaining} more were waiting. ` +
          `${r.already_tagged} already had tags and ${r.skipped_no_text} have no text.`
      )
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card role="region" aria-label="Batch tag suggestions" className="flex flex-col gap-2">
      <h2 className="text-xl font-semibold">Batch tag suggestions</h2>
      <p className="text-sm text-muted">
        Suggests syllabus tags for up to {BATCH} untagged questions, using your local model if it is
        available and keyword matching otherwise. Suggestions count only after you accept them on
        each question.
      </p>
      <div>
        <Button disabled={busy} onClick={() => void run()}>
          Suggest tags for untagged questions
        </Button>
      </div>
      {result && (
        <p role="status" className="text-sm">
          {result}
        </p>
      )}
      {error && (
        <div role="alert" className="rounded-lg border border-danger p-2 text-sm text-danger">
          {error}
        </div>
      )}
    </Card>
  )
}
