import { useEffect, useRef, useState } from 'react'
import { api, listDocuments, listChunks, type ChunkInfo, type LibraryDocument } from '../api/client'
import { Button } from '../components/ui/button'
import { recheckPassage, type CheckedPassage } from '../reader/checked-source'
import type { Attempt } from './attempt-forms'

const field = 'mt-1 w-full min-w-0 rounded border border-line bg-surface p-2 text-sm'
const sha = /^[a-f0-9]{64}$/
type SavedAnswer = Pick<Attempt, 'id' | 'revision' | 'answer' | 'status'>
type Result = { passage: CheckedPassage; title: string }
function matches(p: CheckedPassage, docId: number, chunk: ChunkInfo): boolean {
  return (
    !p.syllabus_reference &&
    p.document_id === docId &&
    p.chunk_id === chunk.id &&
    p.page === chunk.page &&
    p.ordinal === chunk.ordinal &&
    p.char_start === chunk.char_start &&
    p.char_end === chunk.char_end &&
    p.quote === chunk.text &&
    !!p.quote.trim() &&
    sha.test(p.source_digest) &&
    sha.test(p.book_sha256)
  )
}
export function ReferencePdf({
  attempt,
  onCompare,
  onClear
}: {
  attempt: SavedAnswer
  onCompare: (result: Result) => void
  onClear: () => void
}): React.JSX.Element {
  const [docs, setDocs] = useState<Pick<LibraryDocument, 'id' | 'title' | 'page_count'>[]>([])
  const [docId, setDocId] = useState(0)
  const [page, setPage] = useState('1')
  const [chunks, setChunks] = useState<ChunkInfo[]>([])
  const [preview, setPreview] = useState<Result | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const generation = useRef(0)
  const doc = docs.find((d) => d.id === docId)
  useEffect(
    () => () => {
      generation.current++
    },
    []
  )
  const clear = (): void => {
    generation.current++
    setBusy(false)
    setPreview(null)
    setError('')
    onClear()
  }
  async function run(action: (current: () => boolean) => Promise<void>): Promise<void> {
    const token = ++generation.current
    const current = (): boolean => token === generation.current
    setBusy(true)
    setError('')
    try {
      await action(current)
    } catch {
      if (current()) {
        setPreview(null)
        onClear()
        setError(
          'Could not verify the current local passage or saved answer. Check the source and reload the saved practice before trying again.'
        )
      }
    } finally {
      if (current()) setBusy(false)
    }
  }
  const pageNumber = Number(page)
  const validPage =
    !!doc &&
    Number.isSafeInteger(pageNumber) &&
    pageNumber >= 1 &&
    !!doc.page_count &&
    pageNumber <= doc.page_count
  return (
    <section aria-label="Local PDF reference" className="space-y-3 min-w-0">
      <Button
        disabled={busy}
        onClick={() => {
          clear()
          setDocs([])
          setDocId(0)
          setChunks([])
          void run(async (current) => {
            const all = await listDocuments()
            if (current())
              setDocs(
                all
                  .filter((d) => !d.scanned && d.page_count && d.chunks > 0)
                  .map(({ id, title, page_count }) => ({ id, title, page_count }))
              )
          })
        }}
      >
        Load indexed local PDFs
      </Button>
      <label className="block text-sm">
        Reference PDF
        <select
          aria-label="Reference PDF"
          className={field}
          value={docId}
          disabled={busy}
          onChange={(e) => {
            clear()
            setDocId(Number(e.target.value))
            setPage('1')
            setChunks([])
          }}
        >
          <option value={0}>Select a local PDF</option>
          {docs.map((d) => (
            <option key={d.id} value={d.id}>
              {d.title}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-sm">
        Reference page
        <input
          aria-label="Reference page"
          className={field}
          type="number"
          min={1}
          max={doc?.page_count ?? 1}
          value={page}
          disabled={!doc || busy}
          onChange={(e) => {
            clear()
            setPage(e.target.value)
            setChunks([])
          }}
        />
      </label>
      <Button
        disabled={!validPage || busy}
        onClick={() => {
          clear()
          setChunks([])
          void run(async (current) => {
            const result = await listChunks(docId, pageNumber)
            if (result.some((c) => c.page !== pageNumber)) throw Error('Wrong page')
            if (current()) setChunks(result)
          })
        }}
      >
        Load reference paragraphs
      </Button>
      {chunks.length > 0 && (
        <div className="space-y-2 max-h-60 overflow-auto">
          {chunks.map((chunk) => (
            <div key={chunk.id} className="rounded border border-line p-2 min-w-0">
              <p className="text-xs">
                Page {chunk.page} · paragraph {chunk.ordinal + 1}
              </p>
              <p className="text-sm [overflow-wrap:anywhere]">
                {chunk.text.slice(0, 160)}
                {chunk.text.length > 160 ? '…' : ''}
              </p>
              <Button
                disabled={busy}
                onClick={() => {
                  clear()
                  void run(async (current) => {
                    const passage = await api<CheckedPassage>('POST', '/mains/value-bank/preview', {
                      document_id: docId,
                      chunk_id: chunk.id
                    })
                    if (!doc || !matches(passage, docId, chunk)) throw Error('Wrong passage')
                    if (current()) setPreview({ passage, title: doc.title })
                  })
                }}
              >
                Preview reference paragraph {chunk.ordinal + 1}
              </Button>
            </div>
          ))}
        </div>
      )}
      {preview && (
        <section
          aria-label="Exact reference preview"
          className="space-y-2 rounded border border-line p-3 min-w-0"
        >
          <h4 className="font-semibold [overflow-wrap:anywhere]">{preview.title}</h4>
          <p className="text-xs">
            Page {preview.passage.page} · paragraph {preview.passage.ordinal + 1} · extracted
            characters {preview.passage.char_start}–{preview.passage.char_end}
          </p>
          <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">
            {preview.passage.quote}
          </p>
          <Button
            disabled={busy}
            onClick={() => {
              const selected = preview
              onClear()
              void run(async (current) => {
                const verified = await recheckPassage(selected.passage)
                if (!current()) return
                const saved = await api<SavedAnswer>('GET', '/mains/attempts/' + attempt.id)
                if (!current()) return
                if (
                  saved.id !== attempt.id ||
                  saved.revision !== attempt.revision ||
                  saved.status !== 'submitted' ||
                  attempt.status !== 'submitted' ||
                  saved.answer !== attempt.answer
                )
                  throw Error('Answer revision changed')
                onCompare({ passage: verified, title: selected.title })
              })
            }}
          >
            Recheck PDF and saved answer to compare
          </Button>
        </section>
      )}
      {busy && <p role="status">Checking local reference…</p>}
      {error && (
        <p role="alert" className="text-sm">
          {error}
        </p>
      )}
      <Button
        onClick={() => {
          clear()
          setDocs([])
          setDocId(0)
          setChunks([])
        }}
      >
        Clear PDF selection
      </Button>
    </section>
  )
}
