import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { useTrackerProofText, type CaTrackerProofKey } from '../i18n/screens/ca-tracker-proof'
import { Button } from '../components/ui/button'
import { complete, type Preview } from './tracker-passage-proof'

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
type Used = Preview & { structured: Structured | null }
const PATH = '/current-affairs/tracker'
export function Quote({ passage }: { passage: Passage }): React.JSX.Element {
  const t = useTrackerProofText()
  return (
    <div className="space-y-1 rounded border border-line p-2 text-sm">
      <blockquote className="whitespace-pre-wrap break-words">{passage.quote}</blockquote>
      <p className="text-xs text-muted">
        {t('document', {
          id: passage.document_id,
          page: passage.page,
          start: passage.char_start,
          end: passage.char_end
        })}
      </p>
      <p className="text-xs break-all text-muted">{t('bookHash', { hash: passage.book_sha256 })}</p>
      <p className="text-xs break-all text-muted">
        {t('exactDigest', { digest: passage.source_digest })}
      </p>
      <p className="text-xs text-muted">{t('quoteDisclaimer')}</p>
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
  const t = useTrackerProofText()
  return (
    <dl className="grid grid-cols-2 gap-x-2 gap-y-1 rounded border border-line p-2 text-xs">
      <dt>{t('name')}</dt>
      <dd className="break-words">{value.name ?? t('unknown')}</dd>
      <dt>{t('edition')}</dt>
      <dd className="break-words">{value.edition ?? t('unknown')}</dd>
      <dt>{t('year')}</dt>
      <dd>{value.year ?? t('unknown')}</dd>
      <dt>{t('reportingBody')}</dt>
      <dd className="break-words">{value.reporting_body ?? t('unknown')}</dd>
      {(showRank || value.rank !== null) && (
        <>
          <dt>{t('rank')}</dt>
          <dd>{value.rank ?? t('unknown')}</dd>
        </>
      )}
      <dt>{t('valueUnits')}</dt>
      <dd className="break-words">
        {value.value === null ? t('unknown') : `${value.value} ${value.units ?? ''}`}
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
  const t = useTrackerProofText()
  const [targets, setTargets] = useState<
    { target_id: string; title: string; page: number | null }[] | null
  >(null)
  const [selected, setSelected] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [approved, setApproved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<CaTrackerProofKey | null>(null)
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
    setMessage(null)
    clear()
    try {
      await work(active)
    } catch {
      if (active()) setMessage('verifyError')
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
          setMessage('previewPending')
          return
        }
        setPreview(result)
      })
  }
  return (
    <section aria-label={t('attachRegion')} className="space-y-2 rounded border border-line p-2">
      <p className="text-xs text-muted">{t('pickerHelp')}</p>
      <Button type="button" variant="secondary" disabled={disabled || busy} onClick={load}>
        {t(targets ? 'reload' : 'find')}
      </Button>
      {targets &&
        (!targets.length ? (
          <p className="text-xs text-muted">{t('noSaved')}</p>
        ) : (
          <>
            <label className="block text-sm">
              {t('linked')}
              <select
                className="mt-1 w-full rounded border border-line bg-app-bg p-2"
                value={selected}
                disabled={disabled || busy}
                onChange={(event) => {
                  setSelected(event.target.value)
                  clear()
                }}
              >
                <option value="">{t('choose')}</option>
                {targets.map((target) => (
                  <option key={target.target_id} value={target.target_id}>
                    {target.title}
                    {target.page ? ` · ${t('page', { page: target.page })}` : ''}
                  </option>
                ))}
              </select>
            </label>
            <Button type="button" disabled={disabled || busy || !selected} onClick={check}>
              {t('preview')}
            </Button>
          </>
        ))}
      {busy && (
        <p role="status" className="text-sm">
          {t('checking')}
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
            {t('attach')}
          </label>
        </>
      )}
      {message && (
        <p role="status" className="text-xs text-muted">
          {t(message)}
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
  const t = useTrackerProofText()
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [used, setUsed] = useState<Used | null>(null)
  const [message, setMessage] = useState<CaTrackerProofKey | null>(null)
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
    setMessage(null)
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
        setMessage('sourceChanged')
        return
      }
      setUsed(result)
    } catch {
      if (seq.current === request) setMessage('recheckError')
    } finally {
      lock.current = false
      if (seq.current === request) setBusy(false)
    }
  }
  if (!item.passage_ref) return <p className="text-xs text-muted">{t('noReceipt')}</p>
  return (
    <section aria-label={t('recheckRegion')} className="space-y-2">
      <p className="text-xs text-muted">{t('recheckHelp')}</p>
      <label className="flex gap-2 text-sm">
        <input
          type="checkbox"
          checked={confirm}
          disabled={disabled || busy}
          onChange={(event) => {
            setConfirm(event.target.checked)
            setUsed(null)
            setMessage(null)
          }}
        />
        {t('confirmRecheck')}
      </label>
      <Button type="button" disabled={disabled || busy || !confirm} onClick={() => void use()}>
        {t('recheck')}
      </Button>
      {busy && (
        <p role="status" className="text-sm">
          {t('rechecking')}
        </p>
      )}
      {message && (
        <p role="status" className="text-xs text-muted">
          {t(message)}
        </p>
      )}
      {!disabled && used?.passage && (
        <div className="space-y-1">
          <p className="text-xs text-muted">{t('explicitRevision')}</p>
          <Quote passage={used.passage} />
        </div>
      )}
    </section>
  )
}
