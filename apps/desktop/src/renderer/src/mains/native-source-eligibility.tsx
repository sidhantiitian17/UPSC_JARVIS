import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api, getDocumentInfo, type LibraryDocument } from '../api/client'
import { Button } from '../components/ui/button'
import { useGate } from '../gate/gate-host'

type Schemas = components['schemas']
type Question = Schemas['MainsQuestionOut']
type NativeInput = Schemas['NativeSourceIn']
type Preflight = Schemas['NativePreflightOut']
type Display = Schemas['NativeCropDisplayOut']
type Confirmed = Schemas['NativeConfirmedOut']
type Association = {
  year: number
  slot: string
  choice: string
  status: string
  revision: string
  document_id: number | null
  document_sha256: string | null
}
type Ready = { association: Association; document: LibraryDocument }
type Checked = { request: NativeInput; preflight: Preflight; display: Display }
type CropField = 'left' | 'bottom' | 'right' | 'top'
const cropFields: Array<[CropField, string]> = [
  ['left', 'Left'],
  ['bottom', 'Bottom'],
  ['right', 'Right'],
  ['top', 'Top']
]
const emptyCrop = { left: '', bottom: '', right: '', top: '' }
const sha = /^[a-f0-9]{64}$/
const prefix = '/ncert-tags/mains-native-source-'
const held =
  'Source eligibility held. Only revision-zero, whole English GS-I questions 1–19 (2016–2026), with a same-page following boundary, are supported.'
const fail =
  'Source eligibility held: the current local original, crop, or challenge could not be checked. No proof was saved.'
function eligible(q: Question): boolean {
  return (
    q.origin === 'official-pdf' &&
    q.provenance === 'manual-supplied' &&
    q.revision === 0 &&
    q.paper === 'gs-1' &&
    Number.isInteger(q.year) &&
    (q.year ?? 0) >= 2016 &&
    (q.year ?? 0) <= 2026 &&
    typeof q.source_number === 'string' &&
    /^([1-9]|1[0-9])$/.test(q.source_number) &&
    Number.isSafeInteger(q.source_page) &&
    (q.source_page ?? 0) > 0 &&
    (q.source_page ?? 0) <= 200 &&
    typeof q.source_sha256 === 'string' &&
    sha.test(q.source_sha256) &&
    typeof q.prompt === 'string' &&
    q.prompt.trim().length > 0 &&
    q.prompt.length <= 2000 &&
    !Array.from(q.prompt).some((character) => {
      const code = character.codePointAt(0) ?? 0
      return code === 0xfffd || (code >= 0x0900 && code <= 0x097f)
    }) &&
    [150, 250].includes(q.word_limit ?? 0) &&
    [10, 15].includes(q.marks)
  )
}
async function digest(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const result = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(result), (n) => n.toString(16).padStart(2, '0')).join('')
}
function validProof(p: Preflight, request: NativeInput): boolean {
  return (
    p?.status === 'confirmation-required' &&
    p.proof === 'native-exact-whole-question' &&
    sha.test(p.challenge_digest) &&
    sha.test(p.crop_raster_sha256) &&
    p.native_transcription_sha256 === request.transcription_sha256 &&
    p.eligible_for_candidate_preview === false &&
    p.owner_reviewed === false &&
    p.owner_verified === false &&
    p.importable === false
  )
}
async function validDisplay(p: Display, c: Preflight, request: NativeInput): Promise<boolean> {
  const { crop } = request
  if (
    !p ||
    p.challenge_digest !== c.challenge_digest ||
    p.crop_raster_sha256 !== c.crop_raster_sha256 ||
    p.eligible_for_candidate_preview !== false ||
    p.content_type !== 'image/png' ||
    p.width !== 2 * (crop.right - crop.left) ||
    p.height !== 2 * (crop.top - crop.bottom) ||
    p.width * p.height > 2_000_000 ||
    !sha.test(p.png_sha256) ||
    typeof p.png_base64 !== 'string' ||
    p.png_base64.length > 2_800_000 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(p.png_base64)
  )
    return false
  const binary = atob(p.png_base64)
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0))
  if (
    bytes.length < 24 ||
    bytes.length > 2_100_000 ||
    ![137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82].every(
      (value, i) => bytes[i] === value
    )
  )
    return false
  const header = new DataView(bytes.buffer)
  return (
    header.getUint32(16) === p.width &&
    header.getUint32(20) === p.height &&
    (await digest(bytes)) === p.png_sha256
  )
}
function validConfirm(r: Confirmed, proof: Preflight): boolean {
  return (
    r?.status === 'native-source-eligible' &&
    r.proof === proof.proof &&
    r.challenge_digest === proof.challenge_digest &&
    r.crop_raster_sha256 === proof.crop_raster_sha256 &&
    r.native_transcription_sha256 === proof.native_transcription_sha256 &&
    r.eligible_for_candidate_preview === true &&
    r.owner_reviewed === false &&
    r.owner_verified === false &&
    r.importable === false
  )
}

export function NativeSourceEligibility({
  question
}: {
  question: Question
}): React.JSX.Element | null {
  const gate = useGate()
  if (gate.annotationsLocked || gate.privacyPending || gate.privacyUncertain) return null
  if (!eligible(question)) return <p className="text-xs text-muted">{held}</p>
  return (
    <ActiveSource
      key={JSON.stringify([
        gate.gateRevision,
        gate.privacyRevision,
        question.id,
        question.revision,
        question.prompt,
        question.year,
        question.paper,
        question.source_sha256,
        question.source_page,
        question.source_number,
        question.word_limit,
        question.marks
      ])}
      question={question}
    />
  )
}

function ActiveSource({ question }: { question: Question }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [ready, setReady] = useState<Ready | null>(null)
  const [geometry, setGeometry] = useState(emptyCrop)
  const [checked, setChecked] = useState<Checked | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [ack, setAck] = useState(false)
  const [result, setResult] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const generation = useRef(0)
  const lock = useRef(false)
  useEffect(
    () => () => {
      generation.current++
    },
    []
  )
  function clearProof(): void {
    setChecked(null)
    setLoaded(false)
    setAck(false)
    setResult(false)
  }
  function close(): void {
    generation.current++
    lock.current = false
    setBusy(false)
    setOpen(false)
    setReady(null)
    setGeometry(emptyCrop)
    clearProof()
    setError('')
  }
  async function run(work: (alive: () => boolean) => Promise<void>): Promise<void> {
    if (lock.current) return
    lock.current = true
    const token = ++generation.current
    const alive = (): boolean => token === generation.current
    setBusy(true)
    setError('')
    try {
      await work(alive)
    } catch {
      if (alive()) {
        clearProof()
        setError(fail)
      }
    } finally {
      if (alive()) {
        lock.current = false
        setBusy(false)
      }
    }
  }
  function loadAssociation(): void {
    setOpen(true)
    setReady(null)
    clearProof()
    void run(async (alive) => {
      const status = await api<Association>('POST', '/mains/archive/association/status', {
        year: question.year,
        slot: 'gs-1',
        choice: ''
      })
      if (!alive()) return
      if (
        !status ||
        status.year !== question.year ||
        status.slot !== 'gs-1' ||
        status.choice !== '' ||
        status.status !== 'pending-check' ||
        !sha.test(status.revision) ||
        status.document_sha256 !== question.source_sha256 ||
        !Number.isSafeInteger(status.document_id) ||
        (status.document_id ?? 0) <= 0
      )
        throw Error('No exact saved association')
      const document = await getDocumentInfo(status.document_id!)
      if (!alive()) return
      if (
        !document ||
        document.id !== status.document_id ||
        !Number.isSafeInteger(document.page_count) ||
        (document.page_count ?? 0) < (question.source_page ?? 0) ||
        typeof document.scanned !== 'boolean'
      )
        throw Error('Original unavailable')
      if (document.scanned) {
        setError('Scanned original is held. This native-text-only check does not authenticate OCR.')
        return
      }
      setReady({ association: status, document })
    })
  }
  const cropValid =
    cropFields.every(
      ([field]) => /^\d{1,4}$/.test(geometry[field]) && Number(geometry[field]) <= 1440
    ) &&
    Number(geometry.left) < Number(geometry.right) &&
    Number(geometry.bottom) < Number(geometry.top)
  function checkCrop(): void {
    if (!ready || !cropValid || busy) return
    clearProof()
    void run(async (alive) => {
      // The backend independently computes the actual native-crop transcript.
      const text = question.prompt.normalize('NFC').trim().split(/\s+/u).join(' ')
      const transcription = await digest(new TextEncoder().encode(text))
      if (!alive()) return
      const request: NativeInput = {
        mains_question_id: question.id,
        question_revision: 0,
        year: question.year!,
        paper: 'gs-1',
        language: 'en',
        question_number: Number(question.source_number),
        subpart: null,
        question_prompt_sha256: transcription,
        paper_document_id: ready.association.document_id!,
        paper_sha256: question.source_sha256!,
        question_page: question.source_page!,
        archive_revision: ready.association.revision,
        transcription_sha256: transcription,
        crop: {
          left: Number(geometry.left),
          bottom: Number(geometry.bottom),
          right: Number(geometry.right),
          top: Number(geometry.top)
        }
      }
      const preflight = await api<Preflight>('POST', prefix + 'preflight', request)
      if (!alive()) return
      if (!validProof(preflight, request)) throw Error('Native proof mismatch')
      const display = await api<Display>('POST', prefix + 'crop', {
        ...request,
        expected_digest: preflight.challenge_digest
      })
      if (!alive()) return
      if (!(await validDisplay(display, preflight, request))) throw Error('Crop display mismatch')
      if (alive()) setChecked({ request, preflight, display })
    })
  }
  function confirm(): void {
    if (!checked || !loaded || !ack || result || busy) return
    const frozen = checked
    void run(async (alive) => {
      const answer = await api<Confirmed>('POST', prefix + 'confirm', {
        ...frozen.request,
        expected_digest: frozen.preflight.challenge_digest,
        confirmed: true
      })
      if (!alive()) return
      if (!validConfirm(answer, frozen.preflight)) throw Error('Native confirmation differs')
      setResult(true)
      setAck(false)
    })
  }
  if (!open)
    return (
      <Button type="button" variant="secondary" onClick={loadAssociation}>
        Check local Mains source
      </Button>
    )
  return (
    <section
      aria-label="Local Mains source eligibility"
      className="space-y-3 mt-3 rounded border border-line p-3"
    >
      <p className="text-sm">
        English native-text source check only. No NCERT passage, answer or OCR is being verified.
      </p>
      <Button type="button" variant="ghost" onClick={close}>
        Close source check
      </Button>
      {error && (
        <p role="alert" className="text-sm">
          {error}
        </p>
      )}
      {busy && (
        <p role="status" className="text-sm">
          Checking local source…
        </p>
      )}
      {!ready && !busy && (
        <Button type="button" variant="secondary" onClick={loadAssociation}>
          Recheck saved association
        </Button>
      )}
      {ready && (
        <>
          <p className="text-sm break-words">{ready.document.title}</p>
          <p className="text-xs">
            GS-I {question.year}, question {question.source_number}, source page{' '}
            {question.source_page}. Crop coordinates are unrotated PDF points from bottom-left.
          </p>
          <code className="block break-all text-xs">{question.source_sha256}</code>
          <div className="grid grid-cols-2 gap-2">
            {cropFields.map(([field, label]) => (
              <label className="block text-sm" key={field}>
                {label}
                <input
                  aria-label={label}
                  type="number"
                  min={0}
                  max={1440}
                  step={1}
                  className="w-full rounded border border-line bg-surface p-2"
                  value={geometry[field]}
                  disabled={busy}
                  onChange={(e) => {
                    clearProof()
                    setError('')
                    setGeometry((g) => ({ ...g, [field]: e.target.value }))
                  }}
                />
              </label>
            ))}
          </div>
          <Button type="button" disabled={!cropValid || busy} onClick={checkCrop}>
            Check exact native crop
          </Button>
        </>
      )}
      {checked && (
        <>
          <div className="rounded border border-line p-2">
            <p className="text-sm font-medium">Saved question</p>
            <p className="whitespace-pre-wrap text-sm break-words">{question.prompt}</p>
            <p className="text-xs">Fresh local source challenge</p>
            <code className="block break-all text-xs">{checked.preflight.challenge_digest}</code>
            <img
              key={checked.preflight.challenge_digest}
              src={'data:image/png;base64,' + checked.display.png_base64}
              alt="Exact local original question crop"
              className="block max-w-full object-contain mt-2 bg-white"
              onLoad={(e) => {
                if (
                  e.currentTarget.naturalWidth === checked.display.width &&
                  e.currentTarget.naturalHeight === checked.display.height
                )
                  setLoaded(true)
                else {
                  clearProof()
                  setError(fail)
                }
              }}
              onError={() => {
                clearProof()
                setError(fail)
              }}
            />
          </div>
          <label className="flex gap-2 text-sm">
            <input
              type="checkbox"
              checked={ack}
              disabled={!loaded || busy || result}
              onChange={(e) => setAck(e.target.checked)}
            />
            I inspected the exact original crop and saved prompt, including question number, marks
            and word limit, and want to check eligibility only.
          </label>
          <Button type="button" disabled={!loaded || !ack || busy || result} onClick={confirm}>
            Confirm this exact native source
          </Button>
        </>
      )}
      {result && (
        <p role="status" className="text-sm">
          Eligible for candidate preview only. No NCERT passage checked and no tag saved.
        </p>
      )}
    </section>
  )
}
