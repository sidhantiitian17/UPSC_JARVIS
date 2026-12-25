import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

const PATH = '/current-affairs/upsc-notices'
const LINKS = [
  ['Examination notifications', 'https://www.upsc.gov.in/exam-notification/'],
  ['Active examinations', 'https://www.upsc.gov.in/active-examinations/'],
  ['Examination calendar', 'https://www.upsc.gov.in/examination-calendar/'],
  ['Notification archives', 'https://cms.upsc.gov.in/exam-notification/archives/']
] as const
const KINDS = ['notification', 'calendar', 'admit-card', 'result', 'other'] as const
const CUES = {
  'conflicting-snapshot':
    'Conflicting saved metadata. Review official sources before using any deadline.',
  'clock-mismatch': 'Recorded owner check date is ahead of this clock. Recheck before using dates.',
  'unknown-deadline': 'Deadline unknown. Check the official notice.',
  'saved-deadline-passed':
    'Saved deadline reached or passed. Check the official notice for changes.',
  'today-time-unknown':
    'Saved deadline date is today; exact time unknown. Check the official notice.',
  'due-soon': 'Saved deadline is approaching. Recheck official dates.',
  later: 'Saved deadline is later; recheck before planning.'
} as const
type Kind = (typeof KINDS)[number]
type Notice = {
  title: string
  kind: Kind
  source_url: string
  checked_on: string
  notice_date: string | null
  exam_date: string | null
  deadline_date: string | null
  deadline_time_ist: string | null
}
type Item = Notice & {
  id: string
  provenance: 'owner_supplied_official_locator'
  cue: keyof typeof CUES
  freshness: 'recent-owner-check' | 'recheck' | 'future-check-date'
  days_until_deadline: number | null
}
type InboxNotice = {
  id: string
  title: string
  kind: Kind
  url: string
  first_seen: string
  status: 'unconfirmed' | 'opened'
}
type Snapshot = {
  revision: string
  items: Item[]
  as_of_ist: string
  live_fetch_enabled: boolean
  inbox?: InboxNotice[]
  official_links: string[]
}
type ImportResult = { inserted: number; duplicates: number; rechecked: number; snapshot: Snapshot }
type Draft = {
  title: string
  kind: Kind
  source_url: string
  checked_on: string
  notice_date: string
  exam_date: string
  deadline_date: string
  deadline_time_ist: string
}
const empty: Draft = {
  title: '',
  kind: 'notification',
  source_url: LINKS[0][1],
  checked_on: '',
  notice_date: '',
  exam_date: '',
  deadline_date: '',
  deadline_time_ist: ''
}
const field = 'mt-1 w-full rounded border border-line bg-app-bg p-2 text-sm'
const dateOk = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const ms = Date.parse(value + 'T00:00:00Z')
  return (
    Number.isFinite(ms) &&
    new Date(ms).toISOString().slice(0, 10) === value &&
    value >= '1900-01-01' &&
    value <= '2200-12-31'
  )
}
const timeOk = (value: unknown): value is string =>
  typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
function officialUrl(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    value.trim() !== value ||
    value.length > 500 ||
    !/^https:\/\/(?:www\.upsc\.gov\.in|upsc\.gov\.in|cms\.upsc\.gov\.in)\/[A-Za-z0-9._/-]*$/.test(
      value
    )
  )
    return false
  const path = value.split('/').slice(3).join('/')
  return (
    !path.includes('//') &&
    !path.startsWith('/') &&
    !path.split('/').some((part) => part === '.' || part === '..')
  )
}
function validInbox(rows: unknown): boolean {
  if (rows === undefined) return true
  return (
    Array.isArray(rows) &&
    rows.length <= 250 &&
    rows.every(
      (row: InboxNotice) =>
        !!row &&
        /^[a-f0-9]{64}$/.test(row.id) &&
        typeof row.title === 'string' &&
        !!row.title.trim() &&
        KINDS.includes(row.kind) &&
        typeof row.url === 'string' &&
        /^https:\/\/(?:www\.)?upsc\.gov\.in\/whats-new\//.test(row.url) &&
        ['unconfirmed', 'opened'].includes(row.status)
    )
  )
}
function validSnapshot(s: Snapshot): boolean {
  if (
    !s ||
    !/^[a-f0-9]{32}$/.test(s.revision) ||
    typeof s.live_fetch_enabled !== 'boolean' ||
    !validInbox(s.inbox) ||
    typeof s.as_of_ist !== 'string' ||
    !s.as_of_ist.endsWith('+05:30') ||
    !Number.isFinite(Date.parse(s.as_of_ist)) ||
    !Array.isArray(s.official_links) ||
    s.official_links.length !== LINKS.length ||
    !LINKS.every((entry, i) => s.official_links[i] === entry[1]) ||
    !Array.isArray(s.items) ||
    s.items.length > 100 ||
    new Set(s.items.map((item) => item?.id)).size !== s.items.length
  )
    return false
  const today = s.as_of_ist.slice(0, 10)
  return (
    dateOk(today) &&
    s.items.every((item) => {
      if (
        !item ||
        !/^[a-f0-9]{64}$/.test(item.id) ||
        item.provenance !== 'owner_supplied_official_locator' ||
        typeof item.title !== 'string' ||
        !item.title.trim() ||
        Array.from(item.title).length > 300 ||
        !KINDS.includes(item.kind) ||
        !officialUrl(item.source_url) ||
        !dateOk(item.checked_on) ||
        ![item.notice_date, item.exam_date, item.deadline_date].every(
          (d) => d === null || dateOk(d)
        ) ||
        (item.deadline_time_ist !== null &&
          (!timeOk(item.deadline_time_ist) || item.deadline_date === null)) ||
        !Object.keys(CUES).includes(item.cue) ||
        !['recent-owner-check', 'recheck', 'future-check-date'].includes(item.freshness)
      )
        return false
      const age = (Date.parse(today) - Date.parse(item.checked_on)) / 86400000
      if (
        item.freshness !==
        (age < 0 ? 'future-check-date' : age > 7 ? 'recheck' : 'recent-owner-check')
      )
        return false
      if (item.cue === 'conflicting-snapshot') return item.days_until_deadline === null
      if (age < 0) return item.cue === 'clock-mismatch' && item.days_until_deadline === null
      if (item.deadline_date === null)
        return item.cue === 'unknown-deadline' && item.days_until_deadline === null
      const days = (Date.parse(item.deadline_date) - Date.parse(today)) / 86400000
      if (item.days_until_deadline !== days) return false
      const passed =
        days < 0 ||
        (item.deadline_time_ist !== null &&
          Date.parse(s.as_of_ist) >=
            Date.parse(item.deadline_date + 'T' + item.deadline_time_ist + ':00+05:30'))
      return (
        item.cue ===
        (passed
          ? 'saved-deadline-passed'
          : days === 0 && item.deadline_time_ist === null
            ? 'today-time-unknown'
            : days <= 7
              ? 'due-soon'
              : 'later')
      )
    })
  )
}
function itemPayload(d: Draft): Notice {
  return {
    title: d.title.trim(),
    kind: d.kind,
    source_url: d.source_url,
    checked_on: d.checked_on,
    notice_date: d.notice_date || null,
    exam_date: d.exam_date || null,
    deadline_date: d.deadline_date || null,
    deadline_time_ist: d.deadline_time_ist || null
  }
}
export function UpscNoticeCard(): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [data, setData] = useState<Snapshot | null>(null)
  const [draft, setDraft] = useState<Draft>(empty)
  const [confirmed, setConfirmed] = useState(false)
  const [stale, setStale] = useState(false)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [removeId, setRemoveId] = useState<string | null>(null)
  const lock = useRef(true)
  const sequence = useRef(0)
  const receive = useCallback((value: Snapshot): void => {
    if (!validSnapshot(value)) throw Error('Invalid notice snapshot')
    setData(value)
    setDraft((d) => (d.checked_on ? d : { ...d, checked_on: value.as_of_ist.slice(0, 10) }))
  }, [])
  useEffect(() => {
    const id = ++sequence.current
    api<Snapshot>('GET', PATH)
      .then((value) => {
        if (sequence.current !== id) return
        receive(value)
      })
      .catch(() => {
        if (sequence.current === id) setError('Local notice tracker unavailable.')
      })
      .finally(() => {
        if (sequence.current === id) {
          lock.current = false
          setBusy(false)
        }
      })
    return () => {
      sequence.current += 1
    }
  }, [receive])
  const run = async (work: (alive: () => boolean) => Promise<void>): Promise<void> => {
    if (lock.current) return
    lock.current = true
    const id = ++sequence.current
    const alive = (): boolean => sequence.current === id
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await work(alive)
    } catch (failure) {
      if (alive()) {
        if (failure instanceof ApiError && failure.status === 409) {
          setStale(true)
          setConfirmed(false)
          setRemoveId(null)
        }
        setError('Notice metadata could not be changed or checked. Refresh before trying again.')
      }
    } finally {
      lock.current = false
      if (alive()) setBusy(false)
    }
  }
  const edit = (patch: Partial<Draft>): void => {
    setDraft((d) => ({ ...d, ...patch }))
    setConfirmed(false)
    setMessage('')
  }
  const valid =
    !!data &&
    !!draft.title.trim() &&
    Array.from(draft.title.trim()).length <= 300 &&
    officialUrl(draft.source_url) &&
    dateOk(draft.checked_on) &&
    draft.checked_on <= data.as_of_ist.slice(0, 10) &&
    [draft.notice_date, draft.exam_date, draft.deadline_date].every((d) => !d || dateOk(d)) &&
    (!draft.deadline_time_ist || (!!draft.deadline_date && timeOk(draft.deadline_time_ist)))
  const due =
    data?.items.filter((item) => item.cue === 'due-soon' || item.cue === 'today-time-unknown') ?? []
  const inbox = data?.inbox ?? []
  const unopened = inbox.filter((row) => row.status === 'unconfirmed')
  const conflicts = data?.items.filter((item) => item.cue === 'conflicting-snapshot') ?? []
  return (
    <Card className="space-y-3" role="region" aria-label="UPSC notice snapshots">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-semibold">UPSC notice snapshots</h2>
          <p className="text-xs text-muted">
            Owner-reviewed official locator metadata ·{' '}
            {data?.live_fetch_enabled
              ? 'UPSC’s public list is checked once a day while the app is open.'
              : 'no live monitoring.'}
          </p>
        </div>
        <Button variant="secondary" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Close notice tracker' : 'Manage notice snapshots'}
        </Button>
      </div>
      {data && (
        <p className="text-sm">
          {data.items.length} saved · {due.length} saved deadline cue(s) · {conflicts.length}{' '}
          conflicting record(s).{' '}
          {unopened.length > 0 && `${unopened.length} found online, unconfirmed. `}Snapshot{' '}
          {data.as_of_ist.slice(0, 16).replace('T', ' ')} IST.
        </p>
      )}
      {!data && busy && <p className="text-xs text-muted">Reading local notice register…</p>}
      {!data && error && !open && (
        <p className="text-xs text-muted">Local notice tracker unavailable. Open to retry.</p>
      )}
      {!open &&
        due.slice(0, 3).map((item) => (
          <p key={item.id} className="rounded border border-line p-2 text-sm">
            {item.title} · {item.deadline_date}
            {item.deadline_time_ist
              ? ' ' + item.deadline_time_ist + ' IST'
              : ' (time unknown)'}. {CUES[item.cue]}
          </p>
        ))}
      {open && (
        <>
          <p className="text-sm text-muted">
            Check the actual UPSC notice or amendment before taking action. Owner metadata is not a
            live official feed or an application reminder service.
          </p>
          <div className="flex flex-wrap gap-3 text-sm">
            {LINKS.map(([label, url]) => (
              <a
                key={url}
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="underline"
              >
                {label}
              </a>
            ))}
          </div>
          <Button
            disabled={busy}
            onClick={() =>
              void run(async (alive) => {
                const value = await api<Snapshot>('GET', PATH)
                if (alive()) {
                  receive(value)
                  setStale(false)
                  setConfirmed(false)
                  setRemoveId(null)
                }
              })
            }
          >
            Refresh local notice snapshots
          </Button>
          {error && <p role="alert">{error}</p>}
          {message && <p role="status">{message}</p>}
          {inbox.length > 0 && (
            <section aria-label="Notices found online" className="space-y-2">
              <h3 className="font-medium">Found on UPSC’s What’s New page</h3>
              <p className="text-xs text-muted">
                Unconfirmed until you open the official page. No date or deadline is read from it.
              </p>
              <ul className="max-h-72 space-y-2 overflow-auto">
                {inbox.map((row) => (
                  <li key={row.id} className="rounded border border-line p-2 text-sm">
                    <a
                      className="break-words underline"
                      href={row.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        if (row.status === 'unconfirmed')
                          void run(async (alive) => {
                            const next = await api<Snapshot>(
                              'POST',
                              `${PATH}/inbox/${row.id}/opened`
                            )
                            if (alive()) receive(next)
                          })
                      }}
                    >
                      {row.title}
                    </a>
                    <p className="text-xs text-muted">
                      {row.kind} ·{' '}
                      {row.status === 'opened' ? 'Opened by you, not verified' : 'Unconfirmed'}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {data && (
            <>
              <div className="space-y-2 max-h-96 overflow-auto">
                {data.items.map((item) => (
                  <div key={item.id} className="rounded border border-line p-2 space-y-1 text-sm">
                    <p className="font-medium break-words">{item.title}</p>
                    <p>
                      {item.kind} · checked by owner {item.checked_on}{' '}
                      {item.freshness === 'recheck' ? '· recheck recommended' : ''}
                    </p>
                    <p>
                      Notice: {item.notice_date ?? 'Unknown'} · Exam: {item.exam_date ?? 'Unknown'}{' '}
                      · Deadline: {item.deadline_date ?? 'Unknown'}{' '}
                      {item.deadline_date
                        ? item.deadline_time_ist
                          ? item.deadline_time_ist + ' IST'
                          : '(time unknown)'
                        : ''}
                    </p>
                    <p className="text-muted">{CUES[item.cue]}</p>
                    <a
                      className="underline"
                      href={item.source_url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Open saved official-domain locator
                    </a>
                    {removeId === item.id ? (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="danger"
                          disabled={busy || stale}
                          onClick={() =>
                            void run(async (alive) => {
                              const next = await api<Snapshot>('DELETE', PATH + '/' + item.id, {
                                expected_revision: data.revision,
                                confirmed: true
                              })
                              if (alive()) {
                                receive(next)
                                setRemoveId(null)
                                setConfirmed(false)
                                setMessage('Saved metadata removed.')
                              }
                            })
                          }
                        >
                          Confirm removal
                        </Button>
                        <Button disabled={busy} onClick={() => setRemoveId(null)}>
                          Keep record
                        </Button>
                      </div>
                    ) : (
                      <Button
                        variant="ghost"
                        disabled={busy || stale}
                        onClick={() => setRemoveId(item.id)}
                      >
                        Remove saved notice
                      </Button>
                    )}
                  </div>
                ))}
              </div>
              <form
                className="rounded border border-line p-3 space-y-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (!valid || !confirmed || stale || busy) return
                  void run(async (alive) => {
                    const result = await api<ImportResult>('POST', PATH, {
                      expected_revision: data.revision,
                      confirmed: true,
                      items: [itemPayload(draft)]
                    })
                    if (
                      !result ||
                      ![result.inserted, result.duplicates, result.rechecked].every(
                        (n) => Number.isInteger(n) && n >= 0
                      ) ||
                      result.inserted + result.duplicates + result.rechecked !== 1
                    )
                      throw Error('Invalid import')
                    if (alive()) {
                      receive(result.snapshot)
                      setDraft({
                        ...empty,
                        source_url: draft.source_url,
                        checked_on: result.snapshot.as_of_ist.slice(0, 10)
                      })
                      setConfirmed(false)
                      setMessage(
                        result.inserted
                          ? 'Saved owner-reviewed snapshot.'
                          : result.rechecked
                            ? 'Owner check date refreshed.'
                            : 'Identical metadata already saved.'
                      )
                    }
                  })
                }}
              >
                <h3 className="font-medium">Import one owner-reviewed notice</h3>
                <label className="block text-sm">
                  Notice title
                  <input
                    className={field}
                    value={draft.title}
                    maxLength={300}
                    onChange={(e) => edit({ title: e.target.value })}
                    disabled={busy}
                  />
                </label>
                <label className="block text-sm">
                  Notice type
                  <select
                    className={field}
                    value={draft.kind}
                    onChange={(e) => {
                      const kind = KINDS.find((k) => k === e.target.value)
                      if (kind) edit({ kind })
                    }}
                    disabled={busy}
                  >
                    {KINDS.map((kind) => (
                      <option key={kind}>{kind}</option>
                    ))}
                  </select>
                </label>
                <label className="block text-sm">
                  Official HTTPS locator
                  <input
                    className={field}
                    value={draft.source_url}
                    maxLength={500}
                    onChange={(e) => edit({ source_url: e.target.value })}
                    disabled={busy}
                  />
                </label>
                <div className="grid gap-2 sm:grid-cols-2">
                  {(
                    [
                      ['checked_on', 'Date I checked the source'],
                      ['notice_date', 'Notice date (optional)'],
                      ['exam_date', 'Exam date (optional)'],
                      ['deadline_date', 'Deadline date (optional)']
                    ] as const
                  ).map(([key, label]) => (
                    <label className="text-sm" key={key}>
                      {label}
                      <input
                        className={field}
                        type="date"
                        value={draft[key]}
                        onChange={(e) => edit({ [key]: e.target.value })}
                        disabled={busy}
                      />
                    </label>
                  ))}
                  <label className="text-sm">
                    Deadline time IST (optional)
                    <input
                      className={field}
                      type="time"
                      value={draft.deadline_time_ist}
                      onChange={(e) => edit({ deadline_time_ist: e.target.value })}
                      disabled={busy}
                    />
                  </label>
                </div>
                <p className="text-xs text-muted">
                  Blank dates/time remain unknown. No end-of-day time is inferred. Use a clean
                  official locator without query, fragment or account credentials.
                </p>
                <label className="flex gap-2 text-sm items-start">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    disabled={busy || stale}
                    onChange={(e) => setConfirmed(e.target.checked)}
                  />{' '}
                  I reviewed this public official locator and choose to save this metadata locally.
                </label>
                <Button
                  variant="primary"
                  type="submit"
                  disabled={!valid || !confirmed || busy || stale}
                >
                  Save notice snapshot
                </Button>
              </form>
            </>
          )}
        </>
      )}
    </Card>
  )
}
