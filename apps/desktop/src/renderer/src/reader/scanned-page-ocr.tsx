import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { ScannedTranscript } from './scanned-transcript'

type Suggestion = {
  status: 'machine-suggestion'
  engine: 'tesseract'
  language: 'eng'
  source_sha256: string
  pages: { page: number; text: string }[]
  text: string
}

/** Key this component by the actual loaded document, page and edition. */
export function ScannedPageOcr({
  documentId,
  page,
  bookSha256,
  onOpenPage
}: {
  documentId: number
  page: number
  bookSha256: string
  onOpenPage?: (page: number) => void
}): React.JSX.Element {
  const generation = useRef(0)
  const [busy, setBusy] = useState(false)
  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState(false)
  useEffect(
    () => () => {
      generation.current += 1
    },
    []
  )

  async function preview(): Promise<void> {
    const nonce = ++generation.current
    setBusy(true)
    setError(false)
    setText(null)
    try {
      const result = await api<Suggestion>(
        'POST',
        `/library/documents/${documentId}/pages/${page}/ocr-preview`,
        {
          book_sha256: bookSha256,
          confirmed: true
        }
      )
      if (nonce !== generation.current) return
      if (
        result.status !== 'machine-suggestion' ||
        result.engine !== 'tesseract' ||
        result.language !== 'eng' ||
        result.source_sha256 !== bookSha256 ||
        result.pages?.length !== 1 ||
        result.pages[0].page !== page ||
        typeof result.text !== 'string' ||
        result.text.length === 0 ||
        result.text.length > 16_000 ||
        result.pages[0].text.trim() !== result.text
      )
        throw new Error('Mismatched machine suggestion')
      setText(result.text)
    } catch {
      if (nonce === generation.current) setError(true)
    } finally {
      if (nonce === generation.current) setBusy(false)
    }
  }

  function clear(): void {
    generation.current += 1
    setBusy(false)
    setText(null)
    setError(false)
  }

  return (
    <section
      aria-label="Scanned page OCR preview"
      className="max-h-48 shrink-0 overflow-auto rounded-card border border-line bg-surface p-3 text-sm"
    >
      <h2 className="font-semibold">Scanned page {page} — local OCR preview</h2>
      <p className="mt-1 text-xs text-muted">
        English machine suggestion only, not a verified PDF quotation. It reads one page of a PDF up
        to 8 MiB with Tesseract on this computer; no AI upload or study credit. To search and study
        the whole book, use “Make searchable” in the library. Temporary files are normally cleaned,
        but a crash may leave residue.
      </p>
      <div className="mt-2 flex gap-2">
        <Button disabled={busy} onClick={() => void preview()}>
          Preview this page with local OCR
        </Button>
        {(busy || text || error) && <Button onClick={clear}>Discard OCR preview</Button>}
      </div>
      {busy && (
        <p role="status">
          Reading this page locally… Discard hides the result; bounded work may finish in the
          background.
        </p>
      )}
      {error && (
        <p role="alert">
          Local OCR unavailable, unreadable, oversized, busy or edition changed. No suggestion
          retained.
        </p>
      )}
      {text && (
        <pre
          aria-label="Unverified OCR machine suggestion"
          className="mt-2 whitespace-pre-wrap break-words"
        >
          {text}
        </pre>
      )}
      <ScannedTranscript
        documentId={documentId}
        page={page}
        bookSha256={bookSha256}
        machineSuggestion={text}
        onOpenPage={onOpenPage}
      />
    </section>
  )
}
