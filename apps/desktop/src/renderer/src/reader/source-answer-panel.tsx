import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api, type ChunkInfo } from '../api/client'
import { Button } from '../components/ui/button'

type Preview = components['schemas']['LocalSourcePreview']
type Result = components['schemas']['LocalSourceResult']

export function SourceAnswerPanel({
  documentId,
  chunk,
  onClose
}: {
  documentId: number
  chunk: ChunkInfo
  onClose: () => void
}): React.JSX.Element {
  const [preview, setPreview] = useState<Preview | null>(null)
  const [question, setQuestion] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const pending = useRef(false)
  const route = `/library/documents/${documentId}/chunks/${chunk.id}/qa`

  useEffect(() => {
    let alive = true
    api<Preview>('GET', route)
      .then((data) => {
        if (!alive) return
        if (
          data.document_id !== documentId ||
          data.chunk_id !== chunk.id ||
          data.page !== chunk.page ||
          data.ordinal !== chunk.ordinal ||
          data.passage !== chunk.text
        ) {
          setError('Selected paragraph changed. Reopen the correct source before sending.')
          return
        }
        setPreview(data)
      })
      .catch(() => {
        if (alive)
          setError(
            'Could not verify this local PDF paragraph. Read it manually or reopen the updated edition.'
          )
      })
    return () => {
      alive = false
    }
  }, [route, documentId, chunk.id, chunk.page, chunk.ordinal, chunk.text, reload])

  const send = async (): Promise<void> => {
    if (pending.current || !preview?.available || !question.trim()) return
    pending.current = true
    setBusy(true)
    setResult(null)
    setError('')
    try {
      const answer = await api<Result>('POST', route, {
        selection_digest: preview.selection_digest,
        setup_revision: preview.setup_revision,
        question,
        allow_local_model: true
      })
      if (
        answer.selection_digest !== preview.selection_digest ||
        answer.setup_revision !== preview.setup_revision
      ) {
        setError('The source or model changed while answering. Reopen this paragraph.')
      } else if (
        answer.status === 'excerpt' &&
        (!answer.answer ||
          !answer.citation ||
          !answer.citation.includes(answer.answer) ||
          !preview.passage.includes(answer.citation))
      ) {
        setError('No exact selected-source excerpt could be confirmed.')
      } else setResult(answer)
    } catch {
      setError(
        'Source or model may have changed, or the local service is unavailable. Open a fresh preview before trying again.'
      )
      setPreview(null)
    } finally {
      setBusy(false)
      pending.current = false
    }
  }

  return (
    <section
      aria-label="Selected source question"
      className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-3 text-sm"
    >
      <div className="flex items-start justify-between gap-2">
        <h3 className="font-semibold">
          Ask about page {chunk.page}, paragraph {chunk.ordinal + 1}
        </h3>
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
      {error && (
        <div>
          <p className="text-danger" role="alert">
            {error}
          </p>
          <Button
            onClick={() => {
              setPreview(null)
              setResult(null)
              setError('')
              setReload((n) => n + 1)
            }}
            disabled={busy}
          >
            Refresh source preview
          </Button>
        </div>
      )}
      <div className="rounded-lg bg-surface-2 p-2">
        <p className="mb-1 text-xs font-semibold text-muted">
          Selected local text (only this paragraph)
        </p>
        <p className="whitespace-pre-wrap break-words">{chunk.text}</p>
      </div>
      {!preview && !error && <p className="text-muted">Checking the indexed PDF edition…</p>}
      {preview && !preview.available && (
        <div className="flex flex-col gap-2">
          <p className="text-muted">
            Local AI is off. The passage remains available to read. Save and enable your trusted
            local model in Settings, then refresh this preview.
          </p>
          <Button
            onClick={() => {
              setPreview(null)
              setReload((n) => n + 1)
            }}
          >
            Refresh source preview
          </Button>
        </div>
      )}
      {preview?.available && (
        <>
          <p className="break-words text-muted">
            Model {preview.model} at {preview.endpoint}
          </p>
          <label className="flex flex-col gap-1">
            Question for this paragraph
            <textarea
              className="rounded-lg border border-line bg-app-bg p-2"
              rows={3}
              maxLength={300}
              value={question}
              disabled={busy}
              onKeyDown={(e) => e.stopPropagation()}
              onChange={(e) => {
                setQuestion(e.target.value)
                setResult(null)
              }}
            />
          </label>
          <p className="text-xs text-muted">
            The click sends your question and the text above to this local service only. Trust the
            service not to relay or retain them. No automatic retry, saved chat, score or cloud
            fallback. Turning local AI off blocks future requests, but an already admitted request
            can still be sent or finish; its answer is discarded if the setup changed.
          </p>
          <Button disabled={busy || !question.trim()} onClick={send}>
            Send question and passage locally
          </Button>
          {busy && <p className="text-muted">Waiting for the local model…</p>}
        </>
      )}
      {result && (
        <div className="rounded-lg border border-line p-2" role="status">
          {result.status === 'excerpt' ? (
            <>
              <p className="text-xs font-semibold">
                Model-selected excerpt (not a verified answer)
              </p>
              <p className="mt-1 font-semibold">{result.answer}</p>
              <blockquote className="mt-2 whitespace-pre-wrap break-words text-muted">
                {result.citation}
              </blockquote>
              <p className="mt-2 text-xs text-muted">
                Text match only. Check the original passage for whether this actually answers your
                question.
              </p>
            </>
          ) : (
            <p>
              No exact usable extract returned. Read the selected passage above; no answer is
              asserted.
            </p>
          )}
        </div>
      )}
    </section>
  )
}
