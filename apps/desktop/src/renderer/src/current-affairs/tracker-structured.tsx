import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'

type Schemas = components['schemas']
type Passage = Schemas['ComparedPassage']
type Related = Schemas['RelatedOut']
export type Structured = {
  name: string | null
  edition: string | null
  year: number | null
  reporting_body: string | null
  rank: number | null
  value: string | null
  units: string | null
}
export type PassageRef = { target_id: string; receipt: string }
export type TrackerFields = { structured?: Structured | null; passage_ref?: PassageRef | null }
type Preview = { status: 'verified' | 'pending'; passage: Passage | null; receipt: string | null }
type Used = Preview & { structured: Structured | null }
const PATH = '/current-affairs/tracker'
const hex = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
const integer = (value: unknown, min = 0): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min
const validPassage = (value: Passage | null, target: string): boolean =>
  !!value &&
  integer(value.document_id, 1) &&
  integer(value.chunk_id, 1) &&
  String(value.chunk_id) === target &&
  integer(value.page, 1) &&
  integer(value.ordinal) &&
  integer(value.char_start) &&
  integer(value.char_end) &&
  value.char_end > value.char_start &&
  typeof value.quote === 'string' &&
  !!value.quote.trim() &&
  Array.from(value.quote).length <= 900 &&
  Array.from(value.quote).length === value.char_end - value.char_start &&
  hex(value.book_sha256) &&
  hex(value.source_digest)
const complete = (value: Preview, target: string): boolean =>
  !!value &&
  value.status === 'verified' &&
  hex(value.receipt) &&
  validPassage(value.passage, target)
function Quote({ passage }: { passage: Passage }): React.JSX.Element {
  return (
    <div className="space-y-1 rounded border border-line p-2 text-sm">
      <blockquote className="whitespace-pre-wrap break-words">{passage.quote}</blockquote>
      <p className="text-xs text-muted">
        Local PDF document {passage.document_id} · page {passage.page} · characters{' '}
        {passage.char_start}–{passage.char_end} (end exclusive)
      </p>
      <p className="text-xs break-all text-muted">PDF SHA-256 {passage.book_sha256}</p>
      <p className="text-xs break-all text-muted">Exact passage digest {passage.source_digest}</p>
      <p className="text-xs text-muted">
        Checked local text only. This does not validate owner-entered fields or article, scheme,
        rank or legal facts.
      </p>
    </div>
  )
}
export function StructuredSummary({
  value,
  showRank = false
}: {
  value: Structured
  showRank?: boolean
}): React.JSX.Element {
  return (
    <dl className="grid grid-cols-2 gap-x-2 gap-y-1 rounded border border-line p-2 text-xs">
      <dt>Name</dt>
      <dd className="break-words">{value.name ?? 'Unknown'}</dd>
      <dt>Edition</dt>
      <dd className="break-words">{value.edition ?? 'Unknown'}</dd>
      <dt>Year</dt>
      <dd>{value.year ?? 'Unknown'}</dd>
      <dt>Reporting body</dt>
      <dd className="break-words">{value.reporting_body ?? 'Unknown'}</dd>
      {(showRank || value.rank !== null) && (
        <>
          <dt>Rank (owner-entered)</dt>
          <dd>{value.rank ?? 'Unknown'}</dd>
        </>
      )}
      <dt>Value / units</dt>
      <dd className="break-words">
        {value.value === null ? 'Unknown' : `${value.value} ${value.units ?? ''}`}
      </dd>
    </dl>
  )
}
export function TrackerPassagePicker({
  sourceId,
  url,
  disabled,
  onAttach,
  onBusy
}: {
  sourceId: string
  url: string
  disabled: boolean
  onAttach: (value: PassageRef | undefined) => void
  onBusy: (value: boolean) => void
}): React.JSX.Element {
  const [targets, setTargets] = useState<
    { target_id: string; title: string; page: number | null }[] | null
  >(null)
  const [selected, setSelected] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [approved, setApproved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const request = useRef(0)
  const lock = useRef(false)
  useEffect(
    () => () => {
      request.current += 1
    },
    []
  )
  const clear = (): void => {
    setApproved(false)
    setPreview(null)
    onAttach(undefined)
  }
  const run = async (work: (active: () => boolean) => Promise<void>): Promise<void> => {
    if (lock.current || disabled) return
    lock.current = true
    const id = ++request.current
    const active = (): boolean => request.current === id
    setBusy(true)
    onBusy(true)
    setMessage('')
    clear()
    try {
      await work(active)
    } catch {
      if (active()) setMessage('Could not verify this saved local passage. No source was attached.')
    } finally {
      lock.current = false
      if (active()) {
        setBusy(false)
        onBusy(false)
      }
    }
  }
  function load(): void {
    void run(async (active) => {
      const result = await api<Related>('POST', '/current-affairs/related', {
        source_id: sourceId,
        url
      })
      if (!active()) return
      if (!result || !Array.isArray(result.saved)) throw Error('Invalid links')
      setTargets(
        result.saved
          .filter((item) => item.kind === 'chunk' && /^[1-9]\d*$/.test(item.target_id))
          .map((item) => ({
            target_id: item.target_id,
            title: item.title,
            page: item.page ?? null
          }))
      )
      setSelected('')
    })
  }
  function check(): void {
    if (selected)
      void run(async (active) => {
        const result = await api<Preview>('POST', `${PATH}/passage/preview`, {
          source_id: sourceId,
          url,
          target_id: selected
        })
        if (!active()) return
        if (!complete(result, selected)) {
          setMessage(
            'Pending: exact currently linked PDF text could not be verified. No source was attached.'
          )
          return
        }
        setPreview(result)
      })
  }
  return (
    <section
      aria-label="Attach checked local tracker passage"
      className="space-y-2 rounded border border-line p-2"
    >
      <p className="text-xs text-muted">
        Optional source: only an existing owner-linked PDF chunk. Select and check it before
        attaching; nothing is inferred from the headline.
      </p>
      <Button type="button" variant="secondary" disabled={disabled || busy} onClick={load}>
        {targets ? 'Reload linked passages' : 'Find saved linked passages'}
      </Button>
      {targets &&
        (!targets.length ? (
          <p className="text-xs text-muted">
            No saved linked passages. Use Local study links to select a passage first.
          </p>
        ) : (
          <>
            <label className="block text-sm">
              Linked local passage
              <select
                className="mt-1 w-full rounded border border-line bg-app-bg p-2"
                value={selected}
                disabled={disabled || busy}
                onChange={(event) => {
                  setSelected(event.target.value)
                  clear()
                }}
              >
                <option value="">Choose saved passage</option>
                {targets.map((target) => (
                  <option key={target.target_id} value={target.target_id}>
                    {target.title}
                    {target.page ? ` · page ${target.page}` : ''}
                  </option>
                ))}
              </select>
            </label>
            <Button type="button" disabled={disabled || busy || !selected} onClick={check}>
              Preview exact tracker passage
            </Button>
          </>
        ))}
      {busy && (
        <p role="status" className="text-sm">
          Checking local PDF…
        </p>
      )}
      {preview?.passage && (
        <>
          <Quote passage={preview.passage} />
          <label className="flex gap-2 text-sm">
            <input
              type="checkbox"
              checked={approved}
              disabled={disabled || busy}
              onChange={(event) => {
                setApproved(event.target.checked)
                onAttach(
                  event.target.checked && preview.receipt
                    ? { target_id: selected, receipt: preview.receipt }
                    : undefined
                )
              }}
            />
            Attach this exact checked passage on save
          </label>
        </>
      )}
      {message && (
        <p role="status" className="text-xs text-muted">
          {message}
        </p>
      )}
    </section>
  )
}
function sameStructured(a: Structured | null, b: Structured | null): boolean {
  return a === null || b === null
    ? a === b
    : (['name', 'edition', 'year', 'reporting_body', 'rank', 'value', 'units'] as const).every(
        (key) => a[key] === b[key]
      )
}
export function StructuredRevisionUse({
  item,
  disabled
}: {
  item: {
    source_id: string
    url: string
    record_id: string
    revision: number
    structured?: Structured | null
    passage_ref?: PassageRef | null
  }
  disabled: boolean
}): React.JSX.Element {
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [used, setUsed] = useState<Used | null>(null)
  const [message, setMessage] = useState('')
  const seq = useRef(0)
  const lock = useRef(false)
  useEffect(
    () => () => {
      seq.current += 1
    },
    []
  )
  const use = async (): Promise<void> => {
    if (!confirm || lock.current || disabled || !item.passage_ref) return
    lock.current = true
    const request = ++seq.current
    setBusy(true)
    setConfirm(false)
    setUsed(null)
    setMessage('')
    try {
      const result = await api<Used>('POST', `${PATH}/structured/use`, {
        source_id: item.source_id,
        url: item.url,
        record_id: item.record_id,
        revision: item.revision,
        receipt: item.passage_ref.receipt,
        confirm: true
      })
      if (seq.current !== request) return
      if (
        !complete(result, item.passage_ref.target_id) ||
        result.receipt !== item.passage_ref.receipt ||
        !sameStructured(result.structured, item.structured ?? null)
      ) {
        setMessage(
          'Pending: source or saved tracker changed. No checked passage available; refresh and preview again.'
        )
        return
      }
      setUsed(result)
    } catch {
      if (seq.current === request)
        setMessage(
          'Pending: the current tracker or source could not be checked. Reload before another use.'
        )
    } finally {
      lock.current = false
      if (seq.current === request) setBusy(false)
    }
  }
  if (!item.passage_ref)
    return (
      <p className="text-xs text-muted">
        No saved local passage receipt. Owner-entered details are not independently verified.
      </p>
    )
  return (
    <section aria-label="Recheck saved tracker source for revision" className="space-y-2">
      <p className="text-xs text-muted">
        Saved source receipt · recheck exact current link and file before each revision use. No
        automatic fact verification or study credit.
      </p>
      <label className="flex gap-2 text-sm">
        <input
          type="checkbox"
          checked={confirm}
          disabled={disabled || busy}
          onChange={(event) => {
            setConfirm(event.target.checked)
            setUsed(null)
            setMessage('')
          }}
        />
        I want to recheck this saved source for my local revision
      </label>
      <Button type="button" disabled={disabled || busy || !confirm} onClick={() => void use()}>
        Recheck saved tracker passage
      </Button>
      {busy && (
        <p role="status" className="text-sm">
          Rechecking exact local text…
        </p>
      )}
      {message && (
        <p role="status" className="text-xs text-muted">
          {message}
        </p>
      )}
      {!disabled && used?.passage && (
        <div className="space-y-1">
          <p className="text-xs text-muted">
            Checked for this explicit revision request. No grades or coverage recorded.
          </p>
          <Quote passage={used.passage} />
        </div>
      )}
    </section>
  )
}
