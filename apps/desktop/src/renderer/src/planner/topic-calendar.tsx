import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ApiError, api, getSyllabusTree, type SyllabusNode } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { localStudyDay } from '../today/daily-coach'

type Topic = { id: string; title: string; subject: string; kind: string }
type Allocation = {
  node_id: string
  title: string
  subject_title: string
  kind: string
  minutes: number
  coverage_percent: number | null
  verified_pages: number
  target_pages: number | null
  source: string
  reviewed: boolean
  subject_due_today: number | null
}
type Draft = {
  day: string
  available_minutes: number
  mock_booked_minutes: number
  mock_reserved_minutes: number
  mock_over_budget_minutes: number
  review_eligible_now: number | null
  review_minutes: number
  study_minutes: number
  unallocated_minutes: number
  status: 'ready' | 'needs_adjustment' | 'existing_commitment'
  topics: Allocation[]
  subjects: { subject_id: string; title: string; minutes: number }[]
  notes: string[]
  preview_digest: string
  schedule_revision: string
  existing_topic_plan: boolean
}
type Schedule = {
  revision: string
  day: string
  confirmed_dates: string[]
  saved: { confirmed_at: string; draft: Draft } | null
  saved_authority_matches?: boolean | null
}
const control = 'mt-1 block w-full rounded-md border border-line bg-surface p-2'
function flatten(nodes: SyllabusNode[], subject = ''): Topic[] {
  return nodes.flatMap((node) => {
    const name = node.kind === 'subject' ? node.title : subject
    return [
      ...(name && ['subject', 'topic', 'microtheme'].includes(node.kind)
        ? [{ id: node.id, title: node.title, subject: name, kind: node.kind }]
        : []),
      ...flatten(node.children, name)
    ]
  })
}
function message(error: unknown): string {
  if (error instanceof ApiError) {
    const detail = (error.body as { detail?: unknown } | null)?.detail
    if (typeof detail === 'string') return detail
  }
  return 'Could not prepare your date. Refresh before trying again.'
}

function Budget({
  draft,
  historical = false
}: {
  draft: Draft
  historical?: boolean
}): React.JSX.Element {
  return (
    <div className="space-y-3 rounded-lg border border-line p-3">
      <p className="font-semibold">
        {draft.day} · {draft.available_minutes} owner minutes
      </p>
      <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
        <div>
          <p className="text-muted">Mock reserve</p>
          <p className="text-lg font-semibold">{draft.mock_reserved_minutes}m</p>
        </div>
        <div>
          <p className="text-muted">Review</p>
          <p className="text-lg font-semibold">{draft.review_minutes}m</p>
        </div>
        <div>
          <p className="text-muted">Study</p>
          <p className="text-lg font-semibold">{draft.study_minutes}m</p>
        </div>
        <div>
          <p className="text-muted">Unallocated</p>
          <p className="text-lg font-semibold">{draft.unallocated_minutes}m</p>
        </div>
      </div>
      <p className="text-sm text-muted">
        {historical ? 'Saved mock bookings' : 'Mock bookings'}: {draft.mock_booked_minutes}m
        {draft.mock_over_budget_minutes > 0
          ? ` (${draft.mock_over_budget_minutes}m over budget)`
          : ''}
        .{' '}
        {historical
          ? 'Saved minute allocations only.'
          : draft.review_eligible_now == null
            ? 'Future review demand unknown.'
            : `${draft.review_eligible_now} currently eligible review cards.`}
      </p>
      <h4 className="font-semibold">Subject minutes</h4>
      <ul>
        {draft.subjects.map((s) => (
          <li key={s.subject_id}>
            {s.title}: {s.minutes}m
          </li>
        ))}
      </ul>
      <h4 className="font-semibold">Topic and microtheme minutes</h4>
      <ul className="space-y-2">
        {draft.topics.map((t) => (
          <li key={t.node_id} className="rounded border border-line p-2">
            <p>
              {t.subject_title} / {t.title} · {t.minutes}m
            </p>
            {!historical && (
              <p className="text-xs text-muted">
                Coverage: {t.coverage_percent == null ? 'unknown target' : `${t.coverage_percent}%`}{' '}
                · {t.verified_pages} verified pages
                {t.target_pages !== null ? ` of ${t.target_pages} target` : ''} ·{' '}
                {t.subject_due_today == null
                  ? 'future subject review demand unknown'
                  : `${t.subject_due_today} eligible due in subject today`}{' '}
                · source {t.source} · {t.reviewed ? 'reviewed' : 'not reviewed'}
              </p>
            )}
          </li>
        ))}
      </ul>
      {!historical &&
        draft.notes.map((note) => (
          <p key={note} className="text-xs text-muted">
            {note}
          </p>
        ))}
    </div>
  )
}

export function TopicCalendar(): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [day, setDay] = useState(() => localStudyDay(new Date()))
  const [minutes, setMinutes] = useState(180)
  const [topics, setTopics] = useState<Topic[]>([])
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [draft, setDraft] = useState<Draft | null>(null)
  const [schedule, setSchedule] = useState<Schedule | null>(null)
  const [removing, setRemoving] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)

  async function run(work: () => Promise<void>): Promise<void> {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await work()
    } catch (e) {
      setDraft(null)
      setError(message(e))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  const loadDay = async (date: string): Promise<void> => {
    setSchedule(
      await api<Schedule>('GET', `/planner/topic-schedule?day=${encodeURIComponent(date)}`)
    )
  }
  function changeDay(value: string): void {
    setDay(value)
    setDraft(null)
    setSchedule(null)
    setRemoving(false)
    if (value) void run(() => loadDay(value))
  }
  const unavailable = selected.filter((id) => !topics.some((t) => t.id === id))
  const visible = topics.filter((t) =>
    `${t.title} ${t.subject} ${t.id}`.toLowerCase().includes(query.toLowerCase())
  )
  return (
    <Card className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Everyday topic calendar</h2>
          <p className="text-sm text-muted">
            Allocate a dated study budget to exact syllabus subjects and microthemes.
          </p>
        </div>
        <Button
          aria-expanded={open}
          disabled={busy}
          onClick={() => {
            setOpen(!open)
            setDraft(null)
            if (!open)
              void run(async () => {
                setTopics(flatten(await getSyllabusTree()))
                await loadDay(day)
              })
          }}
        >
          {open ? 'Close topic calendar' : 'Open topic calendar'}
        </Button>
      </div>
      {open && (
        <>
          <p className="text-sm text-muted">
            Uses the current local syllabus and verified coverage, not a guessed PDF interpretation.{' '}
            <Link className="underline" to="/syllabus">
              Review syllabus
            </Link>
            . This is a private minute-budget calendar, not a timed appointment or recorded study.
          </p>
          {error && <p role="alert">{error}</p>}
          {schedule?.confirmed_dates.length ? (
            <label className="block">
              Confirmed dates
              <select
                className={control}
                disabled={busy}
                value={schedule.confirmed_dates.includes(day) ? day : ''}
                onChange={(e) => {
                  if (e.target.value) changeDay(e.target.value)
                }}
              >
                <option value="">Select confirmed date</option>
                {schedule.confirmed_dates.map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </select>
            </label>
          ) : null}
          <label>
            Local calendar day
            <input
              className={control}
              type="date"
              disabled={busy}
              value={day}
              onChange={(e) => changeDay(e.target.value)}
            />
          </label>
          {schedule?.saved && (
            <section className="space-y-2" aria-label="Confirmed topic schedule">
              <h3 className="font-semibold">Confirmed topic schedule</h3>
              <p className="text-xs text-muted">
                {schedule.saved_authority_matches === true
                  ? 'Saved ontology matches the current loaded ontology at last refresh.'
                  : schedule.saved_authority_matches === false
                    ? 'Saved ontology is stale.'
                    : 'Current ontology binding is unverified.'}
              </p>
              <p className="text-xs text-muted">
                Historical time reservation only, not current coverage or completed study. Use a
                fresh preview and explicitly reconfirm to check topics, appointments, coverage and
                review demand.
              </p>
              <Budget draft={schedule.saved.draft} historical />
              <Button
                disabled={busy}
                onClick={() => {
                  if (!schedule.saved) return
                  setMinutes(schedule.saved.draft.available_minutes)
                  setSelected(schedule.saved.draft.topics.map((t) => t.node_id))
                  setDraft(null)
                }}
              >
                Use saved topics and minutes
              </Button>
              {removing ? (
                <>
                  <Button
                    variant="danger"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        setSchedule(
                          await api<Schedule>('POST', '/planner/topic-schedule/clear', {
                            day,
                            expected_revision: schedule.revision,
                            confirmed: true
                          })
                        )
                        setDraft(null)
                        setRemoving(false)
                      })
                    }
                  >
                    Confirm remove schedule
                  </Button>
                  <Button disabled={busy} onClick={() => setRemoving(false)}>
                    Cancel removal
                  </Button>
                </>
              ) : (
                <Button disabled={busy} onClick={() => setRemoving(true)}>
                  Remove confirmed schedule
                </Button>
              )}
            </section>
          )}
          <label>
            Available minutes including mock appointments
            <input
              type="number"
              className={control}
              min={15}
              max={960}
              disabled={busy}
              value={minutes}
              onChange={(e) => {
                setMinutes(Number(e.target.value))
                setDraft(null)
              }}
            />
          </label>
          <label>
            Find subject or microtheme
            <input
              className={control}
              disabled={busy}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <p className="text-sm">
            {selected.length} selected · choose up to 12 distinct nodes; avoid overlapping parent
            and child
          </p>
          <div className="max-h-56 overflow-y-auto space-y-1 rounded border border-line p-2">
            {visible.slice(0, 100).map((t) => (
              <label key={t.id} className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={selected.includes(t.id)}
                  disabled={busy || (!selected.includes(t.id) && selected.length >= 12)}
                  onChange={() => {
                    setSelected(
                      selected.includes(t.id)
                        ? selected.filter((id) => id !== t.id)
                        : [...selected, t.id]
                    )
                    setDraft(null)
                  }}
                />
                <span>
                  {t.subject} / {t.title} ({t.kind})
                </span>
              </label>
            ))}
            {visible.length > 100 && (
              <p className="text-xs text-muted">Showing first 100 matches. Search to narrow.</p>
            )}
          </div>
          {unavailable.length > 0 && (
            <section aria-label="Selected topics not in loaded syllabus" className="space-y-2">
              <p className="text-sm text-muted">
                Some selected saved topic IDs are unavailable. Remove them from this draft or choose
                different topics before a fresh preview. Your saved reservation is unchanged.
              </p>
              {unavailable.map((id) => (
                <Button
                  key={id}
                  disabled={busy}
                  onClick={() => {
                    setSelected(selected.filter((value) => value !== id))
                    setDraft(null)
                  }}
                >
                  Remove unavailable topic {id}
                </Button>
              ))}
            </section>
          )}
          {selected.length > 0 && (
            <Button
              disabled={busy}
              onClick={() => {
                setSelected([])
                setDraft(null)
              }}
            >
              Clear selected topics
            </Button>
          )}
          <Button
            disabled={
              busy ||
              !schedule ||
              !day ||
              selected.length === 0 ||
              unavailable.length > 0 ||
              minutes < 15 ||
              minutes > 960 ||
              !Number.isInteger(minutes)
            }
            onClick={() =>
              void run(async () =>
                setDraft(
                  await api<Draft>('POST', '/planner/topic-day', {
                    day,
                    available_minutes: minutes,
                    node_ids: selected
                  })
                )
              )
            }
          >
            Preview topical budget
          </Button>
          {draft && (
            <section className="space-y-2" aria-label="Topic budget draft">
              <h3 className="font-semibold">Unconfirmed topical draft</h3>
              <Budget draft={draft} />
              {draft.status === 'ready' && (
                <Button
                  variant="primary"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      setSchedule(
                        await api<Schedule>('POST', '/planner/topic-schedule/confirm', {
                          day,
                          available_minutes: minutes,
                          node_ids: selected,
                          preview_digest: draft.preview_digest,
                          expected_revision: draft.schedule_revision,
                          confirmed: true,
                          replace_existing: draft.existing_topic_plan
                        })
                      )
                      setDraft(null)
                      setRemoving(false)
                    })
                  }
                >
                  {draft.existing_topic_plan
                    ? 'Replace confirmed topic schedule'
                    : 'Confirm topic schedule'}
                </Button>
              )}
            </section>
          )}
          {busy && <p role="status">Updating local calendar…</p>}
        </>
      )}
    </Card>
  )
}
