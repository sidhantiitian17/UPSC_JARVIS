import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { OcrCorrectionPractice } from './ocr-correction-practice'

type Status = { available: boolean; engine: 'tesseract'; language: 'eng'; limitations: string }
type Preview = {
  status: 'machine-suggestion'
  engine: 'tesseract'
  language: 'eng'
  source_sha256: string
  pages: { page: number; text: string }[]
  text: string
  limitations: string
}
const MAX_TEXT = 16_000
const MAX_PDF = 8 * 1024 * 1024
const MAX_BASE64 = Math.ceil(MAX_PDF / 3) * 4

/** Verify the actual chosen bytes, not a claimed digest or filename. */
async function pickedPdfDigest(base64: string): Promise<string> {
  if (
    typeof base64 !== 'string' ||
    !base64 ||
    base64.length > MAX_BASE64 ||
    base64.length % 4 !== 0
  )
    throw Error('invalid PDF bytes')
  const decoded = globalThis.atob(base64)
  if (
    decoded.length > MAX_PDF ||
    !decoded.startsWith('%PDF-') ||
    globalThis.btoa(decoded) !== base64
  )
    throw Error('invalid PDF bytes')
  const bytes = new Uint8Array(decoded.length)
  for (let i = 0; i < decoded.length; i++) bytes[i] = decoded.charCodeAt(i)
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes.buffer)
  if (digest.byteLength !== 32) throw Error('invalid PDF digest')
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}
const validStatus = (value: Status): boolean =>
  !!value &&
  typeof value.available === 'boolean' &&
  value.engine === 'tesseract' &&
  value.language === 'eng' &&
  typeof value.limitations === 'string'
function validPreview(value: Preview): boolean {
  return (
    !!value &&
    value.status === 'machine-suggestion' &&
    value.engine === 'tesseract' &&
    value.language === 'eng' &&
    typeof value.source_sha256 === 'string' &&
    /^[a-f0-9]{64}$/.test(value.source_sha256) &&
    Array.isArray(value.pages) &&
    value.pages.length >= 1 &&
    value.pages.length <= 3 &&
    value.pages.every(
      (page, index) =>
        !!page &&
        page.page === index + 1 &&
        typeof page.text === 'string' &&
        page.text.length <= MAX_TEXT
    ) &&
    typeof value.text === 'string' &&
    !!value.text.trim() &&
    value.text.length <= MAX_TEXT &&
    value.text ===
      value.pages
        .map((page) => page.text)
        .join('\n\n')
        .trim() &&
    typeof value.limitations === 'string'
  )
}

export function OcrPreview({
  draft,
  disabled,
  onUse
}: {
  draft: string
  disabled: boolean
  onUse: (text: string) => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<Status | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [corrected, setCorrected] = useState('')
  const [correctionRevision, setCorrectionRevision] = useState(0)
  const [approval, setApproval] = useState<{ draft: string; text: string } | null>(null)
  const request = useRef(0)
  const running = useRef(false)
  useEffect(
    () => () => {
      request.current += 1
    },
    []
  )
  const cancel = (): void => {
    request.current += 1
    setOpen(false)
    setPreview(null)
    setCorrected('')
    setApproval(null)
    setMessage('')
  }
  const run = async (work: (stillCurrent: () => boolean) => Promise<void>): Promise<void> => {
    if (running.current || disabled) return
    running.current = true
    const id = ++request.current
    const stillCurrent = (): boolean => request.current === id
    setBusy(true)
    setMessage('')
    try {
      await work(stillCurrent)
    } catch {
      if (stillCurrent())
        setMessage('Local OCR could not complete. Your original draft has not changed.')
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  const check = (): void => {
    void run(async (active) => {
      const found = await api<Status>('GET', '/mains/ocr/status')
      if (!active()) return
      if (!validStatus(found)) throw Error('invalid OCR status')
      setStatus(found)
    })
  }
  const pick = (): void => {
    void run(async (active) => {
      if (!status?.available) return
      setPreview(null)
      setCorrected('')
      setApproval(null)
      const selected = await window.jarvis.pickMainsOcrPdf()
      if (!active()) return
      if (selected.kind !== 'selected') {
        setMessage(
          selected.kind === 'cancelled'
            ? 'No PDF selected. Your draft is unchanged.'
            : 'Select a readable PDF no larger than 8 MiB. Your draft is unchanged.'
        )
        return
      }
      const pdfBase64 = selected.pdf_base64
      const expectedDigest = await pickedPdfDigest(pdfBase64)
      if (!active()) return
      const result = await api<Preview>('POST', '/mains/ocr/preview', {
        pdf_base64: pdfBase64
      })
      if (!active()) return
      if (!validPreview(result) || result.source_sha256 !== expectedDigest)
        throw Error('invalid OCR preview')
      setPreview(result)
      setCorrected(result.text)
    })
  }
  const replaceApproved =
    draft.length === 0 || (approval?.draft === draft && approval.text === corrected)
  return (
    <section
      className="rounded-lg border border-line p-3 space-y-2"
      aria-label="Local scanned answer OCR"
    >
      {!open ? (
        <Button
          type="button"
          variant="secondary"
          disabled={disabled || busy}
          onClick={() => {
            setOpen(true)
            setStatus(null)
            check()
          }}
        >
          Preview scanned PDF answer
        </Button>
      ) : (
        <>
          <h3 className="font-semibold text-sm">Review machine transcription</h3>
          <p className="text-sm text-muted">
            English, up to three PDF pages and 8 MiB. Local OCR is an unverified text suggestion,
            not handwriting accuracy or grading. It sends no document to an AI provider and never
            saves or submits your answer to the study database. Local OCR uses temporary files; an
            abnormal shutdown may leave temporary data.
          </p>
          {status?.available === false && (
            <p role="status" className="text-sm">
              Local Tesseract OCR is unavailable on this computer. You can still type or paste your
              answer manually.
            </p>
          )}
          {status === null && !busy && (
            <Button type="button" disabled={disabled} onClick={check}>
              Check local OCR availability
            </Button>
          )}
          {status?.available && !preview && (
            <Button type="button" disabled={disabled || busy} onClick={pick}>
              Choose PDF and preview locally
            </Button>
          )}
          {busy && (
            <p role="status" className="text-sm">
              Checking or reading locally… Cancel discards the result; the bounded local worker may
              continue briefly.
            </p>
          )}
          {preview && (
            <>
              <p className="text-xs text-muted">
                Machine suggestion · {preview.pages.length} page(s) · Review against your PDF before
                using it. No handwriting efficacy has been established.
              </p>
              <details className="text-sm">
                <summary>View original machine text by page</summary>
                {preview.pages.map((page) => (
                  <section key={page.page}>
                    <h4 className="font-medium">Page {page.page}</h4>
                    <p className="whitespace-pre-wrap break-words">
                      {page.text || 'No machine text'}
                    </p>
                  </section>
                ))}
              </details>
              <label className="block text-sm">
                Correct machine transcription
                <textarea
                  className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm"
                  rows={8}
                  maxLength={MAX_TEXT}
                  value={corrected}
                  disabled={disabled || busy}
                  onChange={(event) => {
                    setCorrected(event.target.value)
                    setCorrectionRevision((revision) => revision + 1)
                    setApproval(null)
                  }}
                />
              </label>
              <OcrCorrectionPractice
                key={`${preview.source_sha256}:${correctionRevision}`}
                machine={preview.text}
                corrected={corrected}
                disabled={disabled || busy}
              />
              {draft.length > 0 && (
                <label className="flex gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={replaceApproved}
                    disabled={disabled || busy}
                    onChange={(event) =>
                      setApproval(event.target.checked ? { draft, text: corrected } : null)
                    }
                  />
                  Replace my existing unsaved answer text with this corrected transcription
                </label>
              )}
              <Button
                type="button"
                disabled={disabled || busy || !corrected.trim() || !replaceApproved}
                onClick={() => {
                  if (!replaceApproved || !corrected.trim() || disabled || busy) return
                  onUse(corrected)
                  cancel()
                }}
              >
                Use corrected text in draft
              </Button>
            </>
          )}
          {message && (
            <p role="status" className="text-sm">
              {message}
            </p>
          )}
          <Button type="button" variant="ghost" onClick={cancel}>
            Cancel OCR preview
          </Button>
        </>
      )}
    </section>
  )
}
