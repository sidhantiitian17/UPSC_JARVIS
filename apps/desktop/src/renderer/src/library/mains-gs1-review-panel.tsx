import { useEffect, useRef, useState } from 'react'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useGate } from '../gate/gate-host'
import {
  MAINS_REVIEW_MAX_BYTES,
  MAINS_REVIEW_PAGE_SIZE,
  parseMainsGs1Review,
  type MainsLabel,
  type MainsReview
} from './mains-gs1-review-metadata'
import { parseMainsGs4Review, type Gs4Review } from './mains-gs4-review-metadata'

function parseReview(text: string): MainsReview | Gs4Review {
  try {
    return parseMainsGs1Review(text)
  } catch {
    return parseMainsGs4Review(text)
  }
}

const LABEL: Record<MainsLabel, string> = {
  D: 'Partial direct support — not verified',
  T: 'Topic context — not direct support',
  R: 'Rejected candidate',
  U: 'Unresolved — held'
}

export function MainsGs1ReviewPanel(): React.JSX.Element | null {
  const gate = useGate()
  if (gate.annotationsLocked || gate.privacyPending || gate.privacyUncertain) return null
  return <LocalPanel key={`${gate.gateRevision}:${gate.privacyRevision}`} />
}

function LocalPanel(): React.JSX.Element {
  const [review, setReview] = useState<MainsReview | Gs4Review | null>(null)
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const [page, setPage] = useState(0)
  const reader = useRef<FileReader | null>(null)
  const generation = useRef(0)
  const input = useRef<HTMLInputElement>(null)
  function cancel(): void {
    generation.current++
    const r = reader.current
    reader.current = null
    if (r) {
      r.onload = null
      r.onerror = null
      r.onabort = null
      if (r.readyState === FileReader.LOADING) r.abort()
    }
  }
  useEffect(() => () => cancel(), [])
  function clear(): void {
    cancel()
    setReview(null)
    setError(false)
    setBusy(false)
    setPage(0)
    if (input.current) input.current.value = ''
  }
  function open(file: File | undefined): void {
    clear()
    if (!file) return
    if (file.size <= 0 || file.size > MAINS_REVIEW_MAX_BYTES) {
      setError(true)
      return
    }
    const token = ++generation.current
    const r = new FileReader()
    reader.current = r
    setBusy(true)
    const finish = (): void => {
      r.onload = null
      r.onerror = null
      r.onabort = null
      if (token === generation.current) {
        reader.current = null
        setBusy(false)
      }
    }
    r.onload = () => {
      if (token !== generation.current) {
        finish()
        return
      }
      try {
        const data = r.result
        if (!(data instanceof ArrayBuffer) || data.byteLength !== file.size) throw Error()
        const result = parseReview(new TextDecoder('utf-8', { fatal: true }).decode(data))
        if (token === generation.current) setReview(result)
      } catch {
        if (token === generation.current) setError(true)
      } finally {
        finish()
      }
    }
    r.onerror = () => {
      if (token === generation.current) setError(true)
      finish()
    }
    r.onabort = () => finish()
    try {
      r.readAsArrayBuffer(file)
    } catch {
      setError(true)
      finish()
    }
  }
  return (
    <Card className="space-y-3 p-4 min-w-0">
      <h3 className="font-medium">Mains GS-I / GS-IV • private review metadata (English)</h3>
      <p className="text-sm text-muted">
        Read-only receipt viewer for the supported English GS-I and GS-IV EN24 metadata schemas. The
        labels are imported metadata claims, not local source proof, owner review or answer
        verification. No question or paragraph text is opened, and no tag is saved.
      </p>
      <label className="flex flex-col items-start gap-2 text-sm">
        Choose private Mains review JSON
        <input
          ref={input}
          aria-label="Choose private Mains review JSON"
          type="file"
          accept=".json,application/json"
          className="max-w-full text-sm file:mr-3 file:min-h-10 file:rounded-lg file:border file:border-line file:bg-control file:px-4 file:font-semibold file:text-fg"
          onChange={(e) => open(e.currentTarget.files?.[0])}
        />
      </label>
      <Button type="button" variant="ghost" onClick={clear}>
        Clear metadata
      </Button>
      {busy && (
        <p role="status" className="text-sm">
          Reading local metadata…
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm">
          Invalid or unsupported Mains review metadata.
        </p>
      )}
      {review && (
        <>
          <p className="text-sm">{review.rows.length} metadata rows in this receipt</p>
          {'excludedScopeCount' in review && (
            <p className="text-xs text-muted">
              {review.excludedScopeCount} excluded source scopes from {review.sourceScopeCount}{' '}
              scored scopes. Exclusions remain held; scores are receipt claims, not a local source
              check.
            </p>
          )}
          <p className="text-xs text-muted">
            D {review.counts.D} · T {review.counts.T} · R {review.counts.R} · U {review.counts.U}.
            These counts cover only this receipt, not question or book coverage.
          </p>
          <p className="text-xs">Declared retrieval roster digest (not authenticated)</p>
          <code className="block break-all text-xs">{review.rosterSha256}</code>
          <ul className="space-y-2">
            {review.rows
              .slice(page * MAINS_REVIEW_PAGE_SIZE, (page + 1) * MAINS_REVIEW_PAGE_SIZE)
              .map((row) => (
                <li
                  key={`${row.paper}:${row.year}:${row.printedNumber}:${row.paper === 'GS-IV' ? row.subpart : ''}:${row.edition}:${row.bookPage}:${row.paragraphId}`}
                  className="rounded border border-line p-2 min-w-0"
                >
                  <p className="text-sm font-medium">
                    {row.paper} {row.year} Q{row.printedNumber}
                    {row.paper === 'GS-IV' ? row.subpart : ''}
                  </p>
                  <p className="text-sm">{LABEL[row.label]}</p>
                  {row.paper === 'GS-IV' && (
                    <p className="text-xs text-muted">
                      Source physical page {row.sourcePhysicalPage} ·{' '}
                      {row.conventionOnly ? 'Convention-only exact score' : 'Strict exact score'}{' '}
                      (declared, not verified)
                    </p>
                  )}
                  <p className="text-xs break-words">
                    {row.edition} · book page {row.bookPage} · retrieval rank {row.rank}
                  </p>
                  <details className="text-xs">
                    <summary>Declared source and paragraph identity hashes</summary>
                    <dl className="space-y-1">
                      {row.paper === 'GS-I' ? (
                        <>
                          <dt>Printed question slot</dt>
                          <dd className="break-all">{row.sourceSlotHash}</dd>
                        </>
                      ) : (
                        <>
                          <dt>Source frame PPM SHA-256</dt>
                          <dd className="break-all">{row.framePpmSha256}</dd>
                          <dt>Source frame RGB SHA-256</dt>
                          <dd className="break-all">{row.frameRgbSha256}</dd>
                          <dt>Frozen reference SHA-256</dt>
                          <dd className="break-all">{row.referenceSha256}</dd>
                          <dt>Raw OCR receipt SHA-256</dt>
                          <dd className="break-all">{row.rawSha256}</dd>
                        </>
                      )}
                      <dt>Original paper SHA-256</dt>
                      <dd className="break-all">{row.paperSha256}</dd>
                      <dt>External crop RGB SHA-256</dt>
                      <dd className="break-all">{row.cropRgbSha256}</dd>
                      <dt>External OCR SHA-256</dt>
                      <dd className="break-all">{row.ocrSha256}</dd>
                      <dt>Book index SHA-256</dt>
                      <dd className="break-all">{row.indexSha256}</dd>
                      <dt>Book PDF SHA-256</dt>
                      <dd className="break-all">{row.bookPdfSha256}</dd>
                      <dt>Paragraph ID</dt>
                      <dd className="break-all">{row.paragraphId}</dd>
                      <dt>Raw paragraph text SHA-256</dt>
                      <dd className="break-all">{row.paragraphTextSha256}</dd>
                    </dl>
                  </details>
                </li>
              ))}
          </ul>
          <div className="flex flex-wrap gap-2 items-center">
            <Button
              type="button"
              variant="secondary"
              disabled={page === 0}
              onClick={() => setPage((p) => p - 1)}
            >
              Previous metadata
            </Button>
            <span className="text-xs">
              Page {page + 1} of {Math.ceil(review.rows.length / MAINS_REVIEW_PAGE_SIZE)}
            </span>
            <Button
              type="button"
              variant="secondary"
              disabled={(page + 1) * MAINS_REVIEW_PAGE_SIZE >= review.rows.length}
              onClick={() => setPage((p) => p + 1)}
            >
              Next metadata
            </Button>
          </div>
        </>
      )}
    </Card>
  )
}
