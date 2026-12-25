import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { useGate } from '../gate/gate-host'
import { Button } from '../components/ui/button'
import { OcrCorrectionPractice } from './ocr-correction-practice'
import { rasterPdf, rasterPhoto } from './ocr-photo-pdf'

type Status = { available: boolean; engine: 'tesseract'; language: 'eng'; limitations: string }
type Preview = {
  status: 'machine-suggestion'
  engine: 'tesseract'
  language: 'eng'
  source_sha256: string
  pages: {
    page: number
    text: string
    width?: number
    height?: number
    unclear?: { text: string; box: [number, number, number, number] }[]
    unclear_truncated?: boolean
  }[]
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
function validPageMarks(page: Preview['pages'][number]): boolean {
  const { width, height, unclear, unclear_truncated } = page
  if (
    width === undefined &&
    height === undefined &&
    unclear === undefined &&
    unclear_truncated === undefined
  )
    return true
  return (
    typeof width === 'number' &&
    Number.isInteger(width) &&
    width >= 1 &&
    width <= 3200 &&
    typeof height === 'number' &&
    Number.isInteger(height) &&
    height >= 1 &&
    height <= 3200 &&
    typeof unclear_truncated === 'boolean' &&
    Array.isArray(unclear) &&
    unclear.length <= 60 &&
    unclear.every((word) => {
      if (
        !word ||
        typeof word.text !== 'string' ||
        !word.text.trim() ||
        word.text.length > 120 ||
        !Array.isArray(word.box) ||
        word.box.length !== 4 ||
        !word.box.every(Number.isInteger)
      )
        return false
      const [x, y, w, h] = word.box
      return x >= 0 && y >= 0 && w >= 1 && h >= 1 && x + w <= width && y + h <= height
    })
  )
}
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
        page.text.length <= MAX_TEXT &&
        validPageMarks(page)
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

type OcrPreviewProps = { draft: string; disabled: boolean; onUse: (text: string) => void }

export function OcrPreview(props: OcrPreviewProps): React.JSX.Element | null {
  const { annotationsLocked, privacyRevision, privacyPending, privacyUncertain } = useGate()
  if (annotationsLocked || privacyPending || privacyUncertain) return null
  return <ActiveOcrPreview key={privacyRevision} {...props} />
}

function ActiveOcrPreview({ draft, disabled, onUse }: OcrPreviewProps): React.JSX.Element {
  const [showMarkSheet, setShowMarkSheet] = useState(false)
  const [photos, setPhotos] = useState<Awaited<ReturnType<typeof rasterPhoto>>[]>([])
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
    setPhotos([])
    setShowMarkSheet(false)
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
  const readPdf = async (
    pdfBase64: string,
    active: () => boolean,
    expectedPages?: number
  ): Promise<void> => {
    const expectedDigest = await pickedPdfDigest(pdfBase64)
    if (!active()) return
    const result = await api<Preview>('POST', '/mains/ocr/preview', { pdf_base64: pdfBase64 })
    if (!active()) return
    if (
      !validPreview(result) ||
      result.source_sha256 !== expectedDigest ||
      (expectedPages !== undefined && result.pages.length !== expectedPages)
    )
      throw Error('invalid OCR preview')
    setPreview(result)
    setCorrected(result.text)
  }
  const pick = (): void => {
    void run(async (active) => {
      if (!status?.available) return
      setPhotos([])
      setPreview(null)
      setCorrected('')
      setApproval(null)
      const selected = await window.jarvis.pickMainsOcrPdf()
      if (!active()) return
      if (selected.kind === 'photos') {
        if (!selected.images.length || selected.images.length > 3)
          throw Error('invalid photo count')
        const raster: Awaited<ReturnType<typeof rasterPhoto>>[] = []
        for (const photo of selected.images) {
          raster.push(await rasterPhoto(photo))
          if (!active()) return
        }
        setPhotos(raster)
      } else if (selected.kind === 'selected') {
        await readPdf(selected.pdf_base64, active)
      } else {
        setMessage(
          selected.kind === 'cancelled'
            ? 'No PDF selected. Your draft is unchanged.'
            : 'Select up to three JPG/PNG photos or one PDF, no larger than 8 MiB total.'
        )
      }
    })
  }
  const reorder = (index: number, next: number): void => {
    if (disabled || busy || next < 0 || next >= photos.length) return
    setPhotos((pages) => {
      const updated = [...pages]
      ;[updated[index], updated[next]] = [updated[next], updated[index]]
      return updated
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
          Preview scanned answer
        </Button>
      ) : (
        <>
          <h3 className="font-semibold text-sm">Review machine transcription</h3>
          <p className="text-sm text-muted">
            English, up to three JPG/PNG photos or one PDF of up to three pages, 8 MiB total. Local
            OCR is an unverified text suggestion, not handwriting accuracy or grading. It sends no
            document to an AI provider and never saves or submits your answer to the study database.
            Local OCR uses temporary files; an abnormal shutdown may leave temporary data.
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
          {status?.available && !preview && photos.length === 0 && (
            <Button type="button" disabled={disabled || busy} onClick={pick}>
              Choose photos or PDF
            </Button>
          )}
          {photos.length > 0 && !preview && (
            <div className="space-y-2">
              <p className="text-sm">
                Check photo order. Only fresh raster pixels are sent to local OCR.
              </p>
              {photos.map((photo, index) => (
                <div className="flex items-center gap-2" key={index}>
                  <img
                    className="max-h-32"
                    alt={`Photo page ${index + 1}`}
                    src={`data:image/jpeg;base64,${photo.jpeg}`}
                  />
                  <Button
                    type="button"
                    disabled={disabled || busy || index === 0}
                    onClick={() => reorder(index, index - 1)}
                  >
                    Move page {index + 1} up
                  </Button>
                  <Button
                    type="button"
                    disabled={disabled || busy || index + 1 === photos.length}
                    onClick={() => reorder(index, index + 1)}
                  >
                    Move page {index + 1} down
                  </Button>
                </div>
              ))}
              <Button
                type="button"
                disabled={disabled || busy}
                onClick={() =>
                  void run((active) => readPdf(rasterPdf(photos), active, photos.length))
                }
              >
                Read ordered photos locally
              </Button>
              <Button type="button" disabled={disabled || busy} onClick={() => setPhotos([])}>
                Discard photos
              </Button>
            </div>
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
              {preview.pages.some((page) => page.unclear?.length) && (
                <details className="text-sm">
                  <summary>Review low-confidence machine words</summary>
                  <p>
                    Boxes are OCR review cues, not a handwriting score. Compare against the source.
                  </p>
                  {preview.pages.map((page, index) => {
                    const { width, height, unclear } = page
                    if (!unclear?.length || !width || !height) return null
                    const photo = photos[index]
                    return (
                      <section key={page.page} className="space-y-2">
                        <h4>Page {page.page}</h4>
                        {photo && (
                          <div className="relative max-w-lg">
                            <img
                              className="block w-full"
                              alt={`OCR source page ${page.page}`}
                              src={`data:image/jpeg;base64,${photo.jpeg}`}
                            />
                            {unclear.map(({ text, box: [x, y, w, h] }, n) => (
                              <span
                                key={n}
                                aria-hidden="true"
                                title={text}
                                className="absolute border-2 border-amber-600"
                                style={{
                                  left: `${(100 * x) / width}%`,
                                  top: `${(100 * y) / height}%`,
                                  width: `${(100 * w) / width}%`,
                                  height: `${(100 * h) / height}%`
                                }}
                              />
                            ))}
                          </div>
                        )}
                        <p>{unclear.map((word) => word.text).join(' · ')}</p>
                        {page.unclear_truncated && (
                          <p>More review cues exist; only the first 60 are shown.</p>
                        )}
                      </section>
                    )
                  })}
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={disabled}
                    onClick={() => setShowMarkSheet(!showMarkSheet)}
                  >
                    Toggle word review practice sheet
                  </Button>
                  {showMarkSheet && (
                    <label className="block">
                      Verify the source before practising these machine readings
                      <textarea
                        className="block w-full"
                        readOnly
                        rows={5}
                        value={preview.pages
                          .flatMap((page) =>
                            (page.unclear ?? []).map(
                              (word) => `Page ${page.page}: ${word.text} → ______`
                            )
                          )
                          .join('\n')}
                      />
                    </label>
                  )}
                </details>
              )}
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
