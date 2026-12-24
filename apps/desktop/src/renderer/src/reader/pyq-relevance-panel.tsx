import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type ChunkInfo } from '../api/client'
import { Button } from '../components/ui/button'
import type { CheckedPassage } from './checked-source'

type Question = {
  id: string
  revision: string
  year: number
  paper: string
  number: number
  page: number
  stem: string
  source_url: string
  source_sha256: string
}
type Relevance = {
  status: 'no-mapping' | 'unverified-mapping' | 'ambiguous' | 'linked'
  source: CheckedPassage
  node_id: string | null
  node_title: string | null
  mapping_revision: string | null
  questions: Question[]
}

const messages = {
  'no-mapping': 'No owner-reviewed syllabus source mapping for this exact paragraph.',
  'unverified-mapping': 'The saved topic mapping no longer matches the current source.',
  ambiguous:
    'More than one topic is mapped to this paragraph. Review the mappings before using a topic match.'
}

export function PyqRelevancePanel({
  documentId,
  chunk,
  loadedBookSha256,
  onClose
}: {
  documentId: number
  chunk: ChunkInfo
  loadedBookSha256: string
  onClose: () => void
}): React.JSX.Element {
  const [result, setResult] = useState<Relevance | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const generation = useRef(0)
  const navigate = useNavigate()
  const route = `/library/documents/${documentId}/chunks/${chunk.id}/pyq-relevance`
  const matchesChunk = (response: Relevance): boolean =>
    /^[a-f0-9]{64}$/.test(loadedBookSha256) &&
    response.source.book_sha256 === loadedBookSha256 &&
    response.source.document_id === documentId &&
    response.source.chunk_id === chunk.id &&
    response.source.page === chunk.page &&
    response.source.ordinal === chunk.ordinal &&
    response.source.char_start === chunk.char_start &&
    response.source.char_end === chunk.char_end &&
    response.source.quote === chunk.text

  useEffect(() => {
    const current = ++generation.current
    api<Relevance>('GET', route)
      .then((data) => {
        if (current !== generation.current) return
        if (!matchesChunk(data)) throw new Error('Source mismatch')
        setResult(data)
      })
      .catch(() => {
        if (current === generation.current)
          setError('This exact passage could not be rechecked against the loaded PDF edition.')
      })
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps -- invalidate every pending request, not a DOM ref
      generation.current++
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- parent remounts the panel on exact chunk change
  }, [route, loadedBookSha256])

  const open = async (question: Question): Promise<void> => {
    if (!result || busy) return
    const current = ++generation.current
    setBusy(true)
    setError('')
    try {
      const data = await api<Relevance>('GET', route)
      if (current !== generation.current) return
      if (
        !matchesChunk(data) ||
        data.status !== 'linked' ||
        data.source.source_digest !== result.source.source_digest ||
        data.source.book_sha256 !== result.source.book_sha256 ||
        data.node_id !== result.node_id ||
        data.mapping_revision !== result.mapping_revision ||
        !data.questions.some((q) => q.id === question.id && q.revision === question.revision)
      )
        throw new Error('Relevance changed')
      navigate(
        `/pyq/question/${encodeURIComponent(question.id)}?revision=${encodeURIComponent(question.revision)}`
      )
    } catch {
      if (current === generation.current) {
        setResult(null)
        setError('The source, topic mapping or PYQ revision changed. Reopen the panel.')
      }
    } finally {
      if (current === generation.current) setBusy(false)
    }
  }

  return (
    <section
      aria-label="Related PYQs"
      className="mt-2 flex flex-col gap-3 rounded-lg border border-line bg-surface p-3"
    >
      <header className="flex items-center justify-between">
        <h3 className="font-semibold">Related PYQs</h3>
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
      </header>
      <p className="text-xs text-muted">
        Link-based topic matches from the local owner-confirmed GS-I bank, not semantic or official
        validation.
      </p>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {!result && !error && <p role="status">Checking the current source…</p>}
      {result && result.status !== 'linked' && <p>{messages[result.status]}</p>}
      {result?.status === 'linked' && (
        <>
          <p className="text-sm font-semibold">{result.node_title}</p>
          <p className="text-xs text-muted">
            Exact PDF passage: page {result.source.page}, paragraph {result.source.ordinal + 1}.
            Topic ID: {result.node_id}.
          </p>
          {result.questions.length === 0 && (
            <p>No eligible owner-confirmed PYQs linked to this topic.</p>
          )}
          {result.questions.map((q) => (
            <div key={q.id} className="flex flex-col gap-2 border-t border-line pt-2">
              <p className="text-xs text-muted">
                {q.year} · {q.paper} · Q{q.number} · recorded paper page {q.page}
              </p>
              <p className="whitespace-pre-wrap break-words">{q.stem}</p>
              <p className="break-all text-xs text-muted">
                PYQ ID: {q.id} · recorded source: {q.source_url}
              </p>
              <Button disabled={busy} onClick={() => void open(q)}>
                Recheck and open PYQ {q.number}
              </Button>
            </div>
          ))}
        </>
      )}
    </section>
  )
}
