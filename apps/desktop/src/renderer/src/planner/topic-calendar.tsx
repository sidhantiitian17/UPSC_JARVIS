import { usePlannerExtraText, type PlannerExtraKey } from '../i18n/screens/planner-extra'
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
type CalendarMessage = { raw: string } | { key: PlannerExtraKey }
function message(error: unknown): CalendarMessage {
  if (error instanceof ApiError) {
    const detail = (error.body as { detail?: unknown } | null)?.detail
    if (typeof detail === 'string') return { raw: detail }
  }
  return { key: 'calendarError' }
}

function Budget({
  draft,
  historical = false
}: {
  draft: Draft
  historical?: boolean
}): React.JSX.Element {
  const txt = usePlannerExtraText()
  return (
    <div className="space-y-3 rounded-lg border border-line p-3">
      <p className="font-semibold">
        {draft.day} · {draft.available_minutes} {txt('ownerMinutes')}
      </p>
      <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4 [overflow-wrap:anywhere]">
        <div>
          <p className="text-muted">{txt('mockReserve')}</p>
          <p className="text-lg font-semibold">
            {draft.mock_reserved_minutes}
            {txt('unitM')}
          </p>
        </div>
        <div>
          <p className="text-muted">{txt('review')}</p>
          <p className="text-lg font-semibold">
            {draft.review_minutes}
            {txt('unitM')}
          </p>
        </div>
        <div>
          <p className="text-muted">{txt('study')}</p>
          <p className="text-lg font-semibold">
            {draft.study_minutes}
            {txt('unitM')}
          </p>
        </div>
        <div>
          <p className="text-muted">{txt('unallocated')}</p>
          <p className="text-lg font-semibold">
            {draft.unallocated_minutes}
            {txt('unitM')}
          </p>
        </div>
      </div>
      <p className="text-sm text-muted">
        {historical ? txt('savedMockBookings') : txt('mockBookings')}: {draft.mock_booked_minutes}
        {txt('unitM')}
        {draft.mock_over_budget_minutes > 0
          ? txt('overBudget', { value: draft.mock_over_budget_minutes })
          : ''}
        .{' '}
        {historical
          ? txt('savedAllocations')
          : draft.review_eligible_now == null
            ? txt('futureReviewUnknown')
            : txt('eligibleReviewCards', { count: draft.review_eligible_now })}
      </p>
      <h4 className="font-semibold">{txt('subjectMinutes')}</h4>
      <ul>
        {draft.subjects.map((s) => (
          <li key={s.subject_id}>
            {s.title}: {s.minutes}
            {txt('unitM')}
          </li>
        ))}
      </ul>
      <h4 className="font-semibold">{txt('topicMinutes')}</h4>
      <ul className="space-y-2">
        {draft.topics.map((t) => (
          <li key={t.node_id} className="rounded border border-line p-2">
            <p>
              {t.subject_title} / {t.title} · {t.minutes}
              {txt('unitM')}
            </p>
            {!historical && (
              <p className="text-xs text-muted">
                {txt('coverage')}{' '}
                {t.coverage_percent == null ? txt('targetUnknown') : `${t.coverage_percent}%`} ·{' '}
                {t.verified_pages} {txt('verifiedPages')}
                {t.target_pages !== null ? txt('ofTarget', { count: t.target_pages }) : ''} ·{' '}
                {t.subject_due_today == null
                  ? txt('subjectReviewUnknown')
                  : txt('eligibleSubjectToday', { count: t.subject_due_today })}{' '}
                {txt('sourceSuffix')} {t.source} ·{' '}
                {t.reviewed ? txt('reviewed') : txt('notReviewed')}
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
  const txt = usePlannerExtraText()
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
  const [error, setError] = useState<CalendarMessage | null>(null)
  const lock = useRef(false)

  async function run(work: () => Promise<void>): Promise<void> {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError(null)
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
    <Card className="space-y-4 min-w-0 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">{txt('calendarTitle')}</h2>
          <p className="text-sm text-muted">{txt('calendarIntro')}</p>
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
          {open ? txt('calendarClose') : txt('calendarOpen')}
        </Button>
      </div>
      {open && (
        <>
          <p className="text-sm text-muted">
            {txt('calendarNote')}{' '}
            <Link className="underline" to="/syllabus">
              {txt('reviewSyllabus')}
            </Link>
            {txt('calendarPrivate')}
          </p>
          {error && <p role="alert">{'raw' in error ? error.raw : txt(error.key)}</p>}
          {schedule?.confirmed_dates.length ? (
            <label className="block">
              {txt('confirmedDates')}
              <select
                className={control}
                disabled={busy}
                value={schedule.confirmed_dates.includes(day) ? day : ''}
                onChange={(e) => {
                  if (e.target.value) changeDay(e.target.value)
                }}
              >
                <option value="">{txt('selectConfirmed')}</option>
                {schedule.confirmed_dates.map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </select>
            </label>
          ) : null}
          <label>
            {txt('calendarDay')}
            <input
              className={control}
              type="date"
              disabled={busy}
              value={day}
              onChange={(e) => changeDay(e.target.value)}
            />
          </label>
          {schedule?.saved && (
            <section className="space-y-2" aria-label={txt('confirmedSchedule')}>
              <h3 className="font-semibold">{txt('confirmedSchedule')}</h3>
              <p className="text-xs text-muted">
                {schedule.saved_authority_matches === true
                  ? txt('ontologyMatches')
                  : schedule.saved_authority_matches === false
                    ? txt('ontologyStale')
                    : txt('ontologyUnverified')}
              </p>
              <p className="text-xs text-muted">{txt('reservationNote')}</p>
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
                {txt('useSaved')}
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
                    {txt('confirmRemove')}
                  </Button>
                  <Button disabled={busy} onClick={() => setRemoving(false)}>
                    {txt('cancelRemoval')}
                  </Button>
                </>
              ) : (
                <Button disabled={busy} onClick={() => setRemoving(true)}>
                  {txt('removeSchedule')}
                </Button>
              )}
            </section>
          )}
          <label>
            {txt('availableMinutes')}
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
            {txt('findTopic')}
            <input
              className={control}
              disabled={busy}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <p className="text-sm">
            {selected.length} {txt('selectedNodes')}
          </p>
          <div className="max-h-56 overflow-y-auto space-y-1 rounded border border-line p-2">
            {visible.slice(0, 100).map((t) => (
              <label key={t.id} className="flex gap-2 text-sm min-w-0 [overflow-wrap:anywhere]">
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
            {visible.length > 100 && <p className="text-xs text-muted">{txt('firstMatches')}</p>}
          </div>
          {unavailable.length > 0 && (
            <section aria-label={txt('missingTopics')} className="space-y-2">
              <p className="text-sm text-muted">{txt('missingNote')}</p>
              {unavailable.map((id) => (
                <Button
                  key={id}
                  disabled={busy}
                  onClick={() => {
                    setSelected(selected.filter((value) => value !== id))
                    setDraft(null)
                  }}
                >
                  {txt('removeTopic')} {id}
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
              {txt('clearTopics')}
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
            {txt('topicPreview')}
          </Button>
          {draft && (
            <section className="space-y-2" aria-label={txt('topicDraft')}>
              <h3 className="font-semibold">{txt('unconfirmedDraft')}</h3>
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
                  {draft.existing_topic_plan ? txt('replaceSchedule') : txt('confirmSchedule')}
                </Button>
              )}
            </section>
          )}
          {busy && <p role="status">{txt('updatingCalendar')}</p>}
        </>
      )}
    </Card>
  )
}
