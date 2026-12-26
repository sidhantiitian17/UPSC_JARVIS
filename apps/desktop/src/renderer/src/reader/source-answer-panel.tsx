import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api, type ChunkInfo } from '../api/client'
import { useLocale } from '../i18n/locale-context'
import {
  READER_PRIVATE_MESSAGES,
  type ReaderPrivateMessageKey
} from '../i18n/screens/reader-private'
import { screenText } from '../i18n/screens/types'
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
  const { locale } = useLocale()
  const copy = (key: ReaderPrivateMessageKey, vars?: Record<string, string | number>): string =>
    screenText(READER_PRIVATE_MESSAGES, locale, key, vars)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [question, setQuestion] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ReaderPrivateMessageKey | ''>('')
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
          setError('qaChanged')
          return
        }
        setPreview(data)
      })
      .catch(() => {
        if (alive) setError('qaVerifyFailed')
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
        setError('qaModelChanged')
      } else if (
        answer.status === 'excerpt' &&
        (!answer.answer ||
          !answer.citation ||
          !answer.citation.includes(answer.answer) ||
          !preview.passage.includes(answer.citation))
      ) {
        setError('qaNoExact')
      } else setResult(answer)
    } catch {
      setError('qaRetryPreview')
      setPreview(null)
    } finally {
      setBusy(false)
      pending.current = false
    }
  }

  return (
    <section
      aria-label={copy('qaRegion')}
      className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-3 text-sm"
    >
      <div className="flex items-start justify-between gap-2">
        <h3 className="font-semibold">
          {copy('qaHeading', { page: chunk.page, ordinal: chunk.ordinal + 1 })}
        </h3>
        <Button variant="ghost" onClick={onClose}>
          {copy('qaClose')}
        </Button>
      </div>
      {error && (
        <div>
          <p className="text-danger" role="alert">
            {copy(error)}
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
            {copy('qaRefresh')}
          </Button>
        </div>
      )}
      <div className="rounded-lg bg-surface-2 p-2">
        <p className="mb-1 text-xs font-semibold text-muted">{copy('qaLocalText')}</p>
        <p className="whitespace-pre-wrap break-words">{chunk.text}</p>
      </div>
      {!preview && !error && <p className="text-muted">{copy('qaChecking')}</p>}
      {preview && !preview.available && (
        <div className="flex flex-col gap-2">
          <p className="text-muted">{copy('qaOff')}</p>
          <Button
            onClick={() => {
              setPreview(null)
              setReload((n) => n + 1)
            }}
          >
            {copy('qaRefresh')}
          </Button>
        </div>
      )}
      {preview?.available && (
        <>
          <p className="break-words text-muted">
            {copy('qaModel', { model: preview.model ?? '', endpoint: preview.endpoint ?? '' })}
          </p>
          <label className="flex flex-col gap-1">
            {copy('qaInput')}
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
          <p className="text-xs text-muted">{copy('qaPrivacy')}</p>
          <Button disabled={busy || !question.trim()} onClick={send}>
            {copy('qaSend')}
          </Button>
          {busy && <p className="text-muted">{copy('qaWaiting')}</p>}
        </>
      )}
      {result && (
        <div className="rounded-lg border border-line p-2" role="status">
          {result.status === 'excerpt' ? (
            <>
              <p className="text-xs font-semibold">{copy('qaExcerpt')}</p>
              <p className="mt-1 font-semibold">{result.answer}</p>
              <blockquote className="mt-2 whitespace-pre-wrap break-words text-muted">
                {result.citation}
              </blockquote>
              <p className="mt-2 text-xs text-muted">{copy('qaMatch')}</p>
            </>
          ) : (
            <p>{copy('qaNoExtract')}</p>
          )}
        </div>
      )}
    </section>
  )
}
