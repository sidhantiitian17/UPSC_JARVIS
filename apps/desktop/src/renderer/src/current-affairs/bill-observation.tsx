import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useGate } from '../gate/gate-host'
import { TrackerPassagePicker, type PassageRef, Quote } from './tracker-structured'
import { complete, type Preview } from './tracker-passage-proof'

const PATH = '/current-affairs/tracker/bill'
const field = 'mt-1 w-full rounded border border-line bg-app-bg p-2 text-sm'
const houses = ['lok-sabha', 'rajya-sabha', 'both', 'other'] as const
const stages = [
  'proposed',
  'introduced',
  'committee',
  'passed-one-house',
  'passed-both-houses',
  'assent-reported',
  'enacted',
  'withdrawn',
  'lapsed',
  'other'
] as const
export type BillObservation = {
  name: string | null
  house: (typeof houses)[number] | null
  year: number | null
  stage: (typeof stages)[number] | null
  checked_on: string | null
}
export type BillFields = {
  bill?: BillObservation | null
  bill_source_digest?: string | null
  bill_source_current?: boolean | null
}
type Headline = { source_id: string; url: string; title: string }
type Existing = Headline &
  BillFields & {
    record_id: string
    revision: number
    category: string
    note: string
    review_on?: string | null
    passage_ref?: PassageRef | null
  }
type Snapshot = { revision: string; items: Existing[] }
type Saved = { revision: string; item: Existing }
type Used = Preview & { bill?: BillObservation | null }
const revision = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{32}$/.test(value)
const sameBill = (a: BillObservation | null | undefined, b: BillObservation): boolean =>
  !!a &&
  a.name === b.name &&
  a.house === b.house &&
  a.year === b.year &&
  a.stage === b.stage &&
  a.checked_on === b.checked_on
const initial = (x: BillObservation | null | undefined): BillObservation => ({
  name: x?.name ?? null,
  house: x?.house ?? null,
  year: x?.year ?? null,
  stage: x?.stage ?? null,
  checked_on: x?.checked_on ?? null
})

export function BillObservationSummary({ item }: { item: Existing }): React.JSX.Element {
  const { privacyPending, privacyUncertain, privacyRevision } = useGate()
  if (privacyPending || privacyUncertain)
    return (
      <p className="text-xs text-muted">Bill source review hidden pending privacy verification.</p>
    )
  return <BillObservationSummaryCurrent key={privacyRevision} item={item} />
}

function BillObservationSummaryCurrent({ item }: { item: Existing }): React.JSX.Element {
  const [approval, setApproval] = useState(false)
  const [busy, setBusy] = useState(false)
  const [checked, setChecked] = useState<Used | null>(null)
  const [message, setMessage] = useState('')
  const request = useRef(0)
  useEffect(
    () => () => {
      request.current += 1
    },
    []
  )
  const bill = initial(item.bill)
  if (!item.bill)
    return (
      <p className="text-xs text-muted">No owner Bill/Act observation; legal status unknown.</p>
    )
  const use = async (): Promise<void> => {
    if (!approval || busy || !item.passage_ref) return
    const id = ++request.current
    setBusy(true)
    setApproval(false)
    setChecked(null)
    setMessage('')
    try {
      const result = await api<Used>('POST', PATH + '/use', {
        source_id: item.source_id,
        url: item.url,
        record_id: item.record_id,
        revision: item.revision,
        receipt: item.passage_ref.receipt,
        confirm: true
      })
      if (request.current !== id) return
      if (
        !complete(result, item.passage_ref.target_id) ||
        result.receipt !== item.passage_ref.receipt ||
        !sameBill(result.bill, bill)
      )
        throw Error('stale')
      setChecked(result)
    } catch {
      if (request.current === id)
        setMessage('Pending: current linked source or observation could not be rechecked.')
    } finally {
      if (request.current === id) setBusy(false)
    }
  }
  return (
    <div className="space-y-2 rounded border border-line p-2 text-sm">
      <p className="font-semibold">Owner-reported observation, not current legal status</p>
      <dl className="grid grid-cols-2 gap-1 text-xs">
        <dt>Bill / Act name</dt>
        <dd>{bill.name ?? 'Unknown'}</dd>
        <dt>House (reported)</dt>
        <dd>{bill.house ?? 'Unknown'}</dd>
        <dt>Year</dt>
        <dd>{bill.year ?? 'Unknown'}</dd>
        <dt>Stage (reported)</dt>
        <dd>{bill.stage ?? 'Unknown'}</dd>
        <dt>Checked date (IST)</dt>
        <dd>{bill.checked_on ?? 'Unknown'}</dd>
      </dl>
      {item.bill_source_current !== true && (
        <p className="text-xs text-danger">
          Saved headline changed or cannot be checked; review again.
        </p>
      )}
      {!!item.passage_ref && (
        <>
          <label className="flex gap-2 text-xs">
            <input
              type="checkbox"
              checked={approval}
              disabled={busy}
              onChange={(e) => {
                setApproval(e.target.checked)
                setChecked(null)
                setMessage('')
              }}
            />{' '}
            Recheck this saved local source for revision
          </label>
          <Button disabled={!approval || busy} onClick={() => void use()}>
            Recheck Bill passage
          </Button>
        </>
      )}
      {!item.passage_ref && (
        <p className="text-xs text-muted">No checked local passage attached.</p>
      )}
      {message && <p role="status">{message}</p>}
      {checked?.passage && <Quote passage={checked.passage} />}
    </div>
  )
}

type Suggestions = components['schemas']['BillSuggestionsOut']

/** Bill names a live check found. Nothing enters the tracker until the owner adds it. */
export function BillSuggestions({ onAdded }: { onAdded: () => void }): React.JSX.Element | null {
  const { privacyPending, privacyUncertain, privacyRevision } = useGate()
  if (privacyPending || privacyUncertain) return null
  return <BillSuggestionsCurrent key={privacyRevision} onAdded={onAdded} />
}

function BillSuggestionsCurrent({ onAdded }: { onAdded: () => void }): React.JSX.Element | null {
  const [items, setItems] = useState<Suggestions['items']>([])
  const [notices, setNotices] = useState<NonNullable<Suggestions['notices']>>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    void api<Suggestions>('GET', PATH + '/suggestions')
      .then((result) => {
        if (alive.current && Array.isArray(result?.items)) {
          setItems(result.items)
          setNotices(Array.isArray(result.notices) ? result.notices : [])
        }
      })
      .catch(() => {
        // The bill tracker below reports its own load problem.
      })
    return () => {
      alive.current = false
    }
  }, [])
  async function decide(id: string, action: 'add' | 'dismiss' | 'dismiss-notice'): Promise<void> {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const result = await api<Suggestions>('POST', `${PATH}/suggestions/${id}`, {
        action,
        confirm: true
      })
      if (!alive.current) return
      setItems(result.items)
      setNotices(Array.isArray(result.notices) ? result.notices : [])
      if (action === 'add') onAdded()
    } catch {
      if (alive.current) setError('This suggestion could not be saved. Reopen the page and retry.')
    } finally {
      if (alive.current) setBusy(false)
    }
  }
  if (items.length === 0 && notices.length === 0 && !error) return null
  return (
    <Card role="region" aria-label="Bill suggestions" className="space-y-3">
      <div>
        <h2 className="text-lg font-semibold">Bill suggestions</h2>
        <p className="mt-1 text-sm text-muted">
          Names found by a live check. Adding one saves it to your bill tracker with house and stage
          unknown; dismissing one hides it for good. Row words and status changes are unconfirmed
          candidates from the list page, not confirmed facts.
        </p>
      </div>
      {notices.length > 0 && (
        <ul className="space-y-2">
          {notices.map((notice) => (
            <li key={notice.id} className="space-y-1 rounded border border-line p-2 text-sm">
              <p className="font-medium">Unconfirmed status change: {notice.title}</p>
              <p className="text-xs text-muted">
                List row said “{notice.previous_status}”, now says “{notice.new_status}” (
                {notice.source_name}). Your saved observation was not changed; open the bill page to
                check before recording anything.
              </p>
              <div className="flex flex-wrap gap-2">
                <a
                  className="text-xs underline"
                  href={notice.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open bill page
                </a>
                <Button
                  variant="ghost"
                  disabled={busy}
                  aria-label={`Dismiss status notice: ${notice.title}`}
                  onClick={() => void decide(notice.id, 'dismiss-notice')}
                >
                  Dismiss notice
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <ul className="max-h-96 divide-y divide-line overflow-auto">
        {items.map((item) => (
          <li key={item.id} className="space-y-2 py-3 text-sm">
            <a
              className="break-words font-medium underline"
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              {item.title}
            </a>
            <p className="text-xs text-muted">{item.source_name}</p>
            {!!item.row_context && (
              <p className="text-xs text-muted">Row words (unconfirmed): {item.row_context}</p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={busy}
                aria-label={`Add to bill tracker: ${item.title}`}
                onClick={() => void decide(item.id, 'add')}
              >
                Add to bill tracker
              </Button>
              <Button
                variant="ghost"
                disabled={busy}
                aria-label={`Dismiss: ${item.title}`}
                onClick={() => void decide(item.id, 'dismiss')}
              >
                Dismiss
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  )
}

type BillFormProps = {
  entry: Headline
  previous?: Existing
  disabled: boolean
  onChanged: () => void
}

export function BillObservationForm(props: BillFormProps): React.JSX.Element {
  const { privacyPending, privacyUncertain, privacyRevision } = useGate()
  if (privacyPending || privacyUncertain)
    return (
      <p className="text-xs text-muted">Bill source review hidden pending privacy verification.</p>
    )
  return <BillObservationFormCurrent key={privacyRevision} {...props} />
}

function BillObservationFormCurrent({
  entry,
  previous,
  disabled,
  onChanged
}: BillFormProps): React.JSX.Element {
  const [opened, setOpened] = useState(false)
  const [current, setCurrent] = useState<Snapshot | null>(null)
  const [value, setValue] = useState(() => initial(previous?.bill))
  const [year, setYear] = useState(previous?.bill?.year?.toString() ?? '')
  const [note, setNote] = useState(previous?.note ?? '')
  const [review, setReview] = useState(previous?.review_on ?? '')
  const [attachment, setAttachment] = useState<PassageRef | undefined>(undefined)
  const [clear, setClear] = useState(false)
  const [approval, setApproval] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [sourceBusy, setSourceBusy] = useState(false)
  const [busy, setBusy] = useState(false)
  const [stale, setStale] = useState(false)
  const [message, setMessage] = useState('')
  const sequence = useRef(0),
    lock = useRef(false)
  useEffect(
    () => () => {
      sequence.current += 1
    },
    []
  )
  function change<K extends keyof BillObservation>(key: K, next: BillObservation[K]): void {
    setValue((old) => ({ ...old, [key]: next }))
    setApproval(false)
  }
  async function action(fn: (alive: () => boolean) => Promise<void>): Promise<void> {
    if (disabled || lock.current) return
    lock.current = true
    const id = ++sequence.current,
      alive = (): boolean => sequence.current === id
    setBusy(true)
    setMessage('')
    try {
      await fn(alive)
    } catch {
      if (alive()) {
        setStale(true)
        setApproval(false)
        setMessage(
          'Could not confirm current Bill register. Close and reopen after refreshing the tracker.'
        )
      }
    } finally {
      lock.current = false
      if (alive()) setBusy(false)
    }
  }
  function open(): void {
    setOpened(true)
    setCurrent(null)
    setStale(false)
    setApproval(false)
    setRemoving(false)
    void action(async (alive) => {
      const snapshot = await api<Snapshot>('GET', PATH)
      if (
        !revision(snapshot?.revision) ||
        !Array.isArray(snapshot.items) ||
        snapshot.items.length > 100
      )
        throw Error('invalid snapshot')
      const saved = snapshot.items.find(
        (i) => i.source_id === entry.source_id && i.url === entry.url
      )
      if (saved?.record_id !== previous?.record_id || saved?.revision !== previous?.revision)
        throw Error('stale snapshot')
      if (alive()) setCurrent(snapshot)
    })
  }
  const validYear =
    year === '' || (/^\d{4}$/.test(year) && Number(year) >= 1800 && Number(year) <= 2100)
  const savingDisabled =
    disabled || busy || stale || !current || !approval || sourceBusy || !validYear
  const fields = { ...value, name: value.name?.trim() || null, year: year ? Number(year) : null }
  return (
    <section
      aria-label="Bill and Act revision register"
      className="mt-3 rounded border border-line p-3 space-y-2"
    >
      <Button
        disabled={disabled || busy || sourceBusy}
        aria-expanded={opened}
        onClick={() => {
          if (opened) {
            setOpened(false)
            setApproval(false)
            setRemoving(false)
          } else open()
        }}
      >
        {opened ? 'Close Bill observation' : 'Review Bill / Act observation'}
      </Button>
      {opened && (
        <>
          <p className="text-xs text-muted">
            Record only your own review of this saved headline. Unknown fields stay unknown.
            Conflicting headlines are separate observations, never combined into an official status
            or timeline.
          </p>
          {message && <p role="status">{message}</p>}
          <label className="block text-sm">
            Bill / Act name
            <input
              className={field}
              maxLength={200}
              value={value.name ?? ''}
              disabled={busy || stale}
              onChange={(e) => change('name', e.target.value || null)}
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-sm">
              Reported house
              <select
                className={field}
                value={value.house ?? ''}
                disabled={busy || stale}
                onChange={(e) => change('house', houses.find((h) => h === e.target.value) ?? null)}
              >
                <option value="">Unknown</option>
                {houses.map((h) => (
                  <option key={h}>{h}</option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              Reported year
              <input
                className={field}
                type="number"
                min={1800}
                max={2100}
                value={year}
                disabled={busy || stale}
                onChange={(e) => {
                  setYear(e.target.value)
                  setApproval(false)
                }}
              />
            </label>
            <label className="text-sm">
              Reported stage
              <select
                className={field}
                value={value.stage ?? ''}
                disabled={busy || stale}
                onChange={(e) => change('stage', stages.find((s) => s === e.target.value) ?? null)}
              >
                <option value="">Unknown</option>
                {stages.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              Owner checked date (IST)
              <input
                className={field}
                type="date"
                value={value.checked_on ?? ''}
                disabled={busy || stale}
                onChange={(e) => change('checked_on', e.target.value || null)}
              />
            </label>
          </div>
          <label className="block text-sm">
            Revisit date (IST, optional)
            <input
              className={field}
              type="date"
              value={review}
              disabled={busy || stale}
              onChange={(e) => {
                setReview(e.target.value)
                setApproval(false)
              }}
            />
          </label>
          <label className="block text-sm">
            Private Bill note
            <textarea
              className={field}
              maxLength={1000}
              value={note}
              disabled={busy || stale}
              onChange={(e) => {
                setNote(e.target.value)
                setApproval(false)
              }}
            />
          </label>
          <TrackerPassagePicker
            sourceId={entry.source_id}
            url={entry.url}
            disabled={busy || stale || !current}
            onAttach={(ref) => {
              setAttachment(ref)
              setClear(false)
              setApproval(false)
            }}
            onBusy={setSourceBusy}
          />
          {previous?.passage_ref && (
            <label className="flex gap-2 text-sm">
              <input
                type="checkbox"
                checked={clear}
                disabled={busy || stale || sourceBusy}
                onChange={(e) => {
                  setClear(e.target.checked)
                  setApproval(false)
                }}
              />{' '}
              Clear saved local passage receipt
            </label>
          )}
          <label className="flex gap-2 text-sm">
            <input
              type="checkbox"
              disabled={!current || busy || stale || sourceBusy}
              checked={approval}
              onChange={(e) => setApproval(e.target.checked)}
            />{' '}
            I confirm these owner-reported fields, not a verified legal status.
          </label>
          <Button
            disabled={savingDisabled}
            onClick={() =>
              void action(async (alive) => {
                if (!current) return
                const result = await api<Saved>('PUT', PATH, {
                  source_id: entry.source_id,
                  url: entry.url,
                  category: 'bill',
                  bill: fields,
                  note,
                  review_on: review || null,
                  record_id: previous?.record_id ?? null,
                  revision: previous?.revision ?? null,
                  expected_tracker_revision: current.revision,
                  confirm: true,
                  ...(clear ? { passage_ref: null } : attachment ? { passage_ref: attachment } : {})
                })
                if (
                  !revision(result?.revision) ||
                  result.revision === current.revision ||
                  !result.item ||
                  result.item.source_id !== entry.source_id ||
                  result.item.url !== entry.url ||
                  !sameBill(result.item.bill, fields)
                )
                  throw Error('unconfirmed save')
                if (alive()) {
                  setOpened(false)
                  onChanged()
                }
              })
            }
          >
            Save owner Bill observation
          </Button>
          {previous?.bill &&
            (removing ? (
              <div className="flex gap-2">
                <Button
                  variant="danger"
                  disabled={busy || stale || sourceBusy || !current}
                  onClick={() =>
                    void action(async (alive) => {
                      if (!current) return
                      await api<null>('DELETE', PATH, {
                        source_id: entry.source_id,
                        url: entry.url,
                        record_id: previous.record_id,
                        revision: previous.revision,
                        expected_tracker_revision: current.revision,
                        confirm: true
                      })
                      if (alive()) {
                        setOpened(false)
                        onChanged()
                      }
                    })
                  }
                >
                  Confirm removal of Bill observation and note
                </Button>
                <Button disabled={busy} onClick={() => setRemoving(false)}>
                  Keep observation
                </Button>
              </div>
            ) : (
              <Button
                disabled={busy || stale || !current}
                onClick={() => {
                  setRemoving(true)
                  setApproval(false)
                }}
              >
                Remove Bill observation
              </Button>
            ))}
        </>
      )}
    </section>
  )
}
