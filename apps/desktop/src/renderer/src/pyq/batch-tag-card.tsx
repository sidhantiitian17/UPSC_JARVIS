import { useState } from 'react'
import { usePyqPracticeText } from '../i18n/screens/pyq-practice'
import { ApiError, suggestPyqTagsBatch } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

const BATCH = 20

type BatchMessage = { error: 'batchError' } | { detail: string }
function messageOf(e: unknown): BatchMessage | null {
  if (e instanceof ApiError) {
    const d = (e.body as { detail?: unknown } | null)?.detail
    if (typeof d === 'string') return d ? { detail: d } : null
  }
  return { error: 'batchError' }
}

/** One batch of tag suggestions for untagged questions. Nothing counts until the owner accepts. */
export function BatchTagCard(): React.JSX.Element {
  const text = usePyqPracticeText()
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Awaited<ReturnType<typeof suggestPyqTagsBatch>> | null>(null)
  const [error, setError] = useState<BatchMessage | null>(null)

  async function run(): Promise<void> {
    setBusy(true)
    setResult(null)
    setError(null)
    try {
      const r = await suggestPyqTagsBatch(BATCH)
      setResult(r)
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card role="region" aria-label={text('batch')} className="flex flex-col gap-2">
      <h2 className="text-xl font-semibold">{text('batch')}</h2>
      <p className="text-sm text-muted">{text('batchIntro', { limit: BATCH })}</p>
      <div>
        <Button disabled={busy} onClick={() => void run()}>
          {text('batchButton')}
        </Button>
      </div>
      {result && (
        <p role="status" className="text-sm">
          {text('batchResult', {
            tagged: result.tagged,
            remaining: result.remaining,
            already: result.already_tagged,
            skipped: result.skipped_no_text
          })}
        </p>
      )}
      {error && (
        <div role="alert" className="rounded-lg border border-danger p-2 text-sm text-danger">
          {'detail' in error ? error.detail : text(error.error)}
        </div>
      )}
    </Card>
  )
}
