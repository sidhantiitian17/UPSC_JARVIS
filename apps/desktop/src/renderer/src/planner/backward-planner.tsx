import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { localStudyDay } from '../today/daily-coach'

type SavedView = components['schemas']['BackwardPlanView']
type Estimates = components['schemas']['Estimates']
const SAVED = '/planner/backward-plan'
const PATH = '/planner/long-range'
const DAY = 86_400_000
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const FIELD = 'mt-1 w-full rounded border border-line bg-app-bg p-2 text-sm'
const digest = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const integer = (value: unknown, max = Number.MAX_SAFE_INTEGER): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max
const number = (text: string, max: number, min = 0): number | null =>
  /^\d+$/.test(text) && integer(Number(text), max) && Number(text) >= min ? Number(text) : null
const capacity = (text: string): number | null => (text === '' ? null : number(text, 960))
function instant(day: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  const ms = Date.parse(`${day}T00:00:00Z`)
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === day ? ms : null
}
const iso = (ms: number): string => new Date(ms).toISOString().slice(0, 10)

type Node = {
  node_id: string
  title: string
  path: { node_id: string; title: string; kind: string }[]
  lineage_sha256: string
}
type Eligible = { ontology_generation: string; roster_sha256: string; nodes: Node[] }
type OwnerTarget = { node_id: string; remaining_minutes: number; lineage_sha256: string }
type Request = {
  start_day: string
  deadline_day: string
  expected_generation: string
  targets: OwnerTarget[]
  weekday_capacity: (number | null)[]
  day_overrides: { day: string; capacity_minutes: number | null }[]
  revision_buffer_days: number
  review_reserve_minutes: number
}
type PlanDay = {
  day: string
  capacity_minutes: number | null
  mock_booked_minutes: number | null
  existing_commitment_minutes: number | null
  recorded_focus_seconds: number | null
  review_reserve_minutes: number | null
  mock_reserved_minutes: number | null
  commitment_reserved_minutes: number | null
  elapsed_reserved_minutes: number | null
  review_reserved_minutes: number | null
  revision_reserved_minutes: number | null
  study_available_minutes: number | null
  allocated_minutes: number
  unallocated_minutes: number | null
  overbooked_minutes: number | null
  status: 'ready' | 'unknown' | 'overbooked' | 'revision-buffer'
  allocations: { node_id: string; minutes: number }[]
}
type Plan = {
  today: string
  ontology_generation: string
  roster_sha256: string
  start_day: string
  deadline_day: string
  days: PlanDay[]
  targets: {
    node_id: string
    title: string
    requested_minutes: number
    allocated_minutes: number
    shortfall_minutes: number
  }[]
  total_requested_minutes: number
  total_allocated_minutes: number
  total_shortfall_minutes: number
  unknown_days: number
  preview_digest: string
  preview_only: true
  notes: string[]
}
type Scenario = {
  status: 'feasible' | 'shortfall' | 'unknown'
  known_available_minutes: number
  known_shortfall_minutes: number
  unknown_learning_days: number
  overbooked_learning_days: number
  completion_day: string | null
}
type CompletionRange = {
  as_of: string
  ontology_generation: string
  roster_sha256: string
  requested_minutes: number
  deadline_day: string
  conservative_capacity_percent: number
  higher: Scenario
  conservative: Scenario
  conditional_range: [string, string] | null
  observation: {
    start_day: string
    end_day: string
    known_days: number
    unknown_days: number
    zero_days: number
    nonzero_days: number
    recorded_verified_seconds: number
    recorded_average_seconds: number | null
  }
  preview_only: true
}
function validRange(
  value: CompletionRange,
  request: Request,
  roster: Eligible,
  percent: number,
  history: number
): boolean {
  if (!value || !value.higher || !value.conservative || !value.observation) return false
  const requested = request.targets.reduce((sum, t) => sum + t.remaining_minutes, 0)
  const exam = instant(request.deadline_day)
  const today = instant(value.as_of)
  if (exam === null || today === null || value.as_of !== localStudyDay(new Date())) return false
  const end = iso(exam - request.revision_buffer_days * DAY)
  const o = value.observation
  const validScenario = (s: Scenario): boolean => {
    if (
      !integer(s.known_available_minutes) ||
      !integer(s.known_shortfall_minutes) ||
      s.known_shortfall_minutes !== Math.max(0, requested - s.known_available_minutes) ||
      !integer(s.unknown_learning_days, 730) ||
      !integer(s.overbooked_learning_days, 730)
    )
      return false
    if (s.unknown_learning_days > 0) return s.status === 'unknown' && s.completion_day === null
    if (s.known_shortfall_minutes > 0) return s.status === 'shortfall' && s.completion_day === null
    return (
      s.status === 'feasible' &&
      s.completion_day !== null &&
      instant(s.completion_day) !== null &&
      s.completion_day >= request.start_day &&
      s.completion_day < end
    )
  }
  const earlier = value.higher.completion_day,
    later = value.conservative.completion_day
  const validDates =
    earlier !== null && later !== null
      ? Array.isArray(value.conditional_range) &&
        value.conditional_range.length === 2 &&
        earlier <= later &&
        value.conditional_range[0] === earlier &&
        value.conditional_range[1] === later
      : value.conditional_range === null
  return (
    value.preview_only === true &&
    value.ontology_generation === roster.ontology_generation &&
    value.roster_sha256 === roster.roster_sha256 &&
    value.requested_minutes === requested &&
    value.deadline_day === request.deadline_day &&
    value.conservative_capacity_percent === percent &&
    validScenario(value.higher) &&
    validScenario(value.conservative) &&
    value.conservative.known_available_minutes <= value.higher.known_available_minutes &&
    validDates &&
    o.start_day === iso(today - history * DAY) &&
    o.end_day === iso(today - DAY) &&
    integer(o.known_days, history) &&
    integer(o.unknown_days, history) &&
    o.known_days + o.unknown_days === history &&
    integer(o.nonzero_days, history) &&
    integer(o.zero_days, history) &&
    o.nonzero_days + o.zero_days === o.known_days &&
    integer(o.recorded_verified_seconds, history * 86400) &&
    o.recorded_average_seconds ===
      (o.unknown_days === 0 && o.known_days >= 7 && o.nonzero_days >= 3
        ? Math.floor(o.recorded_verified_seconds / o.known_days)
        : null)
  )
}
function CompletionResult({ range }: { range: CompletionRange }): React.JSX.Element {
  const o = range.observation
  return (
    <section
      className="space-y-2 rounded border border-line p-3"
      aria-label="Conditional completion range"
    >
      <h3 className="font-semibold">Conditional completion range</h3>
      <p className="text-sm">
        Selected workload only: {range.requested_minutes} owner-estimated minutes. Snapshot{' '}
        {range.as_of}.
      </p>
      {range.conditional_range ? (
        <p>
          Estimated workload fits the entered capacity scenarios between{' '}
          {range.conditional_range[0]} and {range.conditional_range[1]}.
        </p>
      ) : (
        <p>
          No conditional date range: one or both capacity scenarios are unknown or insufficient
          before the exam.
        </p>
      )}
      {[
        { name: 'Entered capacity', scenario: range.higher },
        { name: 'Reduced capacity', scenario: range.conservative }
      ].map(({ name, scenario: s }) => (
        <div key={name} className="rounded border border-line p-2 text-sm">
          <p className="font-medium">
            {name}: {s.status}
          </p>
          <p>
            {s.known_available_minutes} known net minutes; {s.known_shortfall_minutes} min not
            covered by known capacity.
          </p>
          <p>
            {s.unknown_learning_days} unknown learning days; {s.overbooked_learning_days} overbooked
            days.
          </p>
          {s.completion_day && <p>Conditional earliest fit: {s.completion_day}.</p>}
        </div>
      ))}
      <h4 className="font-medium">Recorded source-checked receipt history</h4>
      <p className="text-sm">
        {o.start_day} to {o.end_day}: {o.known_days} readable days, {o.unknown_days} unknown,{' '}
        {o.zero_days} with no qualifying receipt, {o.nonzero_days} with recorded receipts.
      </p>
      <p className="text-sm">
        {o.recorded_verified_seconds} recorded receipt seconds.{' '}
        {o.recorded_average_seconds === null
          ? 'No descriptive daily average: insufficient or unreadable evidence.'
          : `Descriptive mean: ${o.recorded_average_seconds} recorded seconds per calendar day.`}
      </p>
      <p className="text-xs text-muted">
        Receipt history is not time spent on these selected topics or evidence of mastery. Zeros
        mean no qualifying receipt recorded, not no study. Dates are conditional arithmetic from
        your estimates, not a prediction, guarantee or plan commitment. Refresh when evidence or
        assumptions change.
      </p>
    </section>
  )
}
function validEligible(value: Eligible): boolean {
  return (
    !!value &&
    digest(value.ontology_generation) &&
    digest(value.roster_sha256) &&
    Array.isArray(value.nodes) &&
    new Set(value.nodes.map((node) => node?.node_id)).size === value.nodes.length &&
    value.nodes.every(
      (node) =>
        !!node &&
        typeof node.node_id === 'string' &&
        !!node.node_id &&
        typeof node.title === 'string' &&
        !!node.title &&
        digest(node.lineage_sha256) &&
        Array.isArray(node.path) &&
        node.path.length > 0 &&
        node.path.every(
          (part) =>
            !!part &&
            typeof part.node_id === 'string' &&
            typeof part.title === 'string' &&
            typeof part.kind === 'string'
        ) &&
        node.path.at(-1)?.node_id === node.node_id &&
        node.path.at(-1)?.kind === 'microtheme'
    )
  )
}
function validPlan(value: Plan, request: Request, roster: Eligible): boolean {
  const start = instant(request.start_day)
  const deadline = instant(request.deadline_day)
  if (
    start === null ||
    deadline === null ||
    !value ||
    value.preview_only !== true ||
    !digest(value.preview_digest) ||
    value.ontology_generation !== request.expected_generation ||
    value.roster_sha256 !== roster.roster_sha256 ||
    value.start_day !== request.start_day ||
    value.deadline_day !== request.deadline_day ||
    !Array.isArray(value.days) ||
    value.days.length !== (deadline - start) / DAY ||
    !Array.isArray(value.targets) ||
    value.targets.length !== request.targets.length ||
    !Array.isArray(value.notes) ||
    !value.notes.every((note) => typeof note === 'string')
  )
    return false
  const assigned = new Map(request.targets.map((target) => [target.node_id, 0]))
  for (const [i, day] of value.days.entries()) {
    if (
      !day ||
      day.day !== iso(start + i * DAY) ||
      !['ready', 'unknown', 'overbooked', 'revision-buffer'].includes(day.status) ||
      !integer(day.allocated_minutes, 960) ||
      !Array.isArray(day.allocations)
    )
      return false
    const reserveFields = [
      'capacity_minutes',
      'mock_booked_minutes',
      'existing_commitment_minutes',
      'recorded_focus_seconds',
      'review_reserve_minutes',
      'mock_reserved_minutes',
      'commitment_reserved_minutes',
      'elapsed_reserved_minutes',
      'review_reserved_minutes',
      'revision_reserved_minutes',
      'study_available_minutes',
      'unallocated_minutes',
      'overbooked_minutes'
    ] as const
    if (!reserveFields.every((field) => day[field] === null || integer(day[field]))) return false
    const override = request.day_overrides.find((item) => item.day === day.day)
    const weekdayIndex = (new Date(start + i * DAY).getUTCDay() + 6) % 7
    const expectedCapacity = override
      ? override.capacity_minutes
      : request.weekday_capacity[weekdayIndex]
    if (
      day.capacity_minutes !== expectedCapacity ||
      day.review_reserve_minutes !== request.review_reserve_minutes
    )
      return false
    if (day.status !== 'unknown') {
      const {
        capacity_minutes: capacity,
        mock_reserved_minutes: mock,
        commitment_reserved_minutes: committed,
        elapsed_reserved_minutes: recorded,
        review_reserved_minutes: review,
        revision_reserved_minutes: revision,
        study_available_minutes: available,
        unallocated_minutes: unused
      } = day
      if (
        capacity === null ||
        mock === null ||
        committed === null ||
        recorded === null ||
        review === null ||
        revision === null ||
        available === null ||
        unused === null ||
        capacity !== mock + committed + recorded + review + revision + available ||
        available !== day.allocated_minutes + unused
      )
        return false
    }
    if (day.status !== 'ready' && day.allocated_minutes !== 0) return false
    if (
      request.revision_buffer_days > 0 &&
      i >= value.days.length - request.revision_buffer_days &&
      day.allocated_minutes !== 0
    )
      return false
    let total = 0
    for (const allocation of day.allocations) {
      if (
        !allocation ||
        !assigned.has(allocation.node_id) ||
        !integer(allocation.minutes, 960) ||
        allocation.minutes === 0
      )
        return false
      assigned.set(allocation.node_id, (assigned.get(allocation.node_id) ?? 0) + allocation.minutes)
      total += allocation.minutes
    }
    if (total !== day.allocated_minutes) return false
  }
  let requested = 0,
    allocated = 0,
    shortfall = 0
  for (const [i, target] of value.targets.entries()) {
    const expected = request.targets[i]
    if (
      !target ||
      target.node_id !== expected.node_id ||
      target.requested_minutes !== expected.remaining_minutes ||
      target.title !== roster.nodes.find((node) => node.node_id === target.node_id)?.title ||
      !integer(target.allocated_minutes) ||
      target.allocated_minutes !== assigned.get(target.node_id) ||
      target.allocated_minutes > target.requested_minutes ||
      target.shortfall_minutes !== target.requested_minutes - target.allocated_minutes
    )
      return false
    requested += target.requested_minutes
    allocated += target.allocated_minutes
    shortfall += target.shortfall_minutes
  }
  return (
    value.total_requested_minutes === requested &&
    value.total_allocated_minutes === allocated &&
    value.total_shortfall_minutes === shortfall &&
    value.unknown_days === value.days.filter((day) => day.status === 'unknown').length
  )
}
function weekStart(day: string): string {
  const start = instant(day) ?? 0
  const offset = (new Date(start).getUTCDay() + 6) % 7
  return iso(start - offset * DAY)
}
const minLabel = (value: number | null): string => (value === null ? 'Unknown' : `${value}m`)
function Result({ plan }: { plan: Plan }): React.JSX.Element {
  const [expanded, setExpanded] = useState<string | null>(null)
  const weeks = new Map<string, PlanDay[]>()
  for (const day of plan.days) {
    const key = weekStart(day.day)
    weeks.set(key, [...(weeks.get(key) ?? []), day])
  }
  const conflicts = plan.days.filter((day) => day.status === 'overbooked').length
  return (
    <section
      aria-label="Backward plan result"
      className="space-y-3 rounded border border-line p-3 text-sm"
    >
      <h3 className="font-semibold">Read-only plan preview</h3>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <div className="rounded border border-line p-2">
          <p className="text-muted">Requested</p>
          <p className="font-semibold tabular-nums">{plan.total_requested_minutes} min</p>
        </div>
        <div className="rounded border border-line p-2">
          <p className="text-muted">Allocated</p>
          <p className="font-semibold tabular-nums">{plan.total_allocated_minutes} min</p>
        </div>
        <div className="rounded border border-line p-2">
          <p className="text-muted">Unallocated workload</p>
          <p className="font-semibold tabular-nums">{plan.total_shortfall_minutes} min</p>
        </div>
      </div>
      <p role="status">
        {plan.total_shortfall_minutes > 0
          ? 'Not enough known study capacity to allocate all requested minutes.'
          : plan.unknown_days || conflicts
            ? 'All entered minutes allocated, but unknown or overbooked dates require review.'
            : 'All entered minutes allocated within the supplied known capacity.'}{' '}
        {plan.unknown_days} unknown days · {conflicts} overbooked days.
      </p>
      <p className="text-xs text-muted">
        Exam day {plan.deadline_day} excluded. Final revision buffer reserves time, not new topic
        allocation. Feasibility is arithmetic for owner estimates, not proof of completion, future
        review demand or exam results.
      </p>
      <h4 className="font-semibold">Remaining workload by selected microtheme</h4>
      <ul className="space-y-1">
        {plan.targets.map((target) => (
          <li key={target.node_id}>
            {target.title}: {target.allocated_minutes}/{target.requested_minutes} min allocated ·{' '}
            {target.shortfall_minutes} min unallocated
          </li>
        ))}
      </ul>
      <h4 className="font-semibold">Weekly allocation</h4>
      <p className="text-xs text-muted">
        Open one week to review exact day reservations and conflicts. Weeks containing unknown
        capacity are never counted as zero capacity.
      </p>
      <div className="max-h-96 overflow-auto space-y-1">
        {Array.from(weeks.entries()).map(([key, days]) => {
          const unknown = days.filter((day) => day.status === 'unknown').length
          const overbooked = days.filter((day) => day.status === 'overbooked').length
          const revision = days.filter((day) => day.status === 'revision-buffer').length
          const allocated = days.reduce((sum, day) => sum + day.allocated_minutes, 0)
          return (
            <section key={key} className="rounded border border-line p-2">
              <Button
                type="button"
                variant="ghost"
                className="h-auto w-full justify-start whitespace-normal text-left"
                aria-expanded={expanded === key}
                onClick={() => setExpanded(expanded === key ? null : key)}
              >
                Week of {key} · {allocated}m allocated · {unknown} unknown · {overbooked} overbooked
                · {revision} revision days
              </Button>
              {expanded === key && (
                <ul className="space-y-2">
                  {days.map((day) => (
                    <li key={day.day} className="border-t border-line pt-2">
                      <p className="font-medium">
                        {day.day} · {day.status}
                      </p>
                      <p>
                        Capacity {minLabel(day.capacity_minutes)} · Allocated{' '}
                        {day.allocated_minutes}m · Unused study {minLabel(day.unallocated_minutes)}{' '}
                        · Overbooked {minLabel(day.overbooked_minutes)}
                      </p>
                      <p className="text-xs text-muted">
                        Mock {minLabel(day.mock_reserved_minutes)} · Existing commitment{' '}
                        {minLabel(day.commitment_reserved_minutes)} · Recorded time{' '}
                        {minLabel(day.elapsed_reserved_minutes)} · Review{' '}
                        {minLabel(day.review_reserved_minutes)} · Revision{' '}
                        {minLabel(day.revision_reserved_minutes)} · Study available{' '}
                        {minLabel(day.study_available_minutes)}
                      </p>
                      {day.allocations.map((allocation, i) => (
                        <p key={`${allocation.node_id}-${i}`} className="text-xs">
                          {
                            plan.targets.find((target) => target.node_id === allocation.node_id)
                              ?.title
                          }
                          : {allocation.minutes}m
                        </p>
                      ))}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )
        })}
      </div>
      {plan.notes.map((note, index) => (
        <p key={index} className="text-xs text-muted">
          {note}
        </p>
      ))}
      <p className="text-xs text-muted">
        This preview changes no saved plan, coverage, review count or study credit.
      </p>
    </section>
  )
}

export function BackwardPlanner(): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [eligible, setEligible] = useState<Eligible | null>(null)
  const [start, setStart] = useState(() => localStudyDay(new Date()))
  const [exam, setExam] = useState('')
  const [weekday, setWeekday] = useState<string[]>(Array(7).fill(''))
  const [overrides, setOverrides] = useState<{ day: string; minutes: string }[]>([])
  const [buffer, setBuffer] = useState('0')
  const [review, setReview] = useState('0')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<{ node: Node; minutes: string }[]>([])
  const [result, setResult] = useState<Plan | null>(null)
  const [requested, setRequested] = useState<Request | null>(null)
  const [saved, setSaved] = useState<SavedView | null>(null)
  const [replacing, setReplacing] = useState(false)
  const [notice, setNotice] = useState('')
  const [range, setRange] = useState<CompletionRange | null>(null)
  const [percent, setPercent] = useState('60')
  const [history, setHistory] = useState('14')
  const [localDay, setLocalDay] = useState(() => localStudyDay(new Date()))
  useEffect(() => {
    const refreshDay = (): void => setLocalDay(localStudyDay(new Date()))
    const timer = window.setInterval(refreshDay, 15_000)
    window.addEventListener('focus', refreshDay)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refreshDay)
    }
  }, [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)
  const sequence = useRef(0)
  useEffect(
    () => () => {
      sequence.current += 1
    },
    []
  )
  const clear = (): void => {
    setResult(null)
    setRange(null)
    setError('')
    setNotice('')
    setReplacing(false)
  }
  const run = async (work: (current: () => boolean) => Promise<void>): Promise<void> => {
    if (lock.current) return
    lock.current = true
    const id = ++sequence.current
    const current = (): boolean => sequence.current === id
    setBusy(true)
    clear()
    try {
      await work(current)
    } catch (err) {
      if (current()) {
        if (err instanceof ApiError && err.status === 409) {
          setEligible(null)
          setSelected([])
          setError(
            'The active local ontology changed or is unavailable. Reload eligible microthemes and select your workload again.'
          )
        } else
          setError(
            'Could not verify this preview. Check owner dates, capacities and workload, then try again.'
          )
      }
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  const load = (): void => {
    void run(async (current) => {
      setEligible(null)
      setSelected([])
      const roster = await api<Eligible>('GET', `${PATH}/eligible`)
      if (!current()) return
      if (!validEligible(roster)) throw Error('invalid eligible roster')
      setEligible(roster)
    })
  }
  /** Saved-plan steps keep the visible preview, so they do not go through run(). */
  const savedStep = async (work: () => Promise<void>, changed: string): Promise<void> => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await work()
    } catch (err) {
      setReplacing(false)
      setError(
        err instanceof ApiError && err.status === 409
          ? changed
          : 'The local service did not answer as expected. Try again.'
      )
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  const savePlan = (replace: boolean): void => {
    if (!result || !requested) return
    const digestShown = result.preview_digest
    void savedStep(async () => {
      const existing = replace ? saved : await api<SavedView>('GET', SAVED)
      setSaved(existing)
      if (existing?.plan && !replace) {
        setReplacing(true)
        return
      }
      setSaved(
        await api<SavedView>('POST', `${SAVED}/save`, {
          request: requested,
          preview_digest: digestShown,
          expected_revision: existing?.plan?.revision ?? null,
          confirmed: true
        })
      )
      setReplacing(false)
      setNotice('Exam plan saved. Your daily plan now starts with its topics for the day.')
    }, 'This preview or your saved plan changed. Preview again, then save.')
  }
  const withdrawPlan = (): void => {
    const revision = saved?.plan?.revision
    if (!revision) return
    void savedStep(async () => {
      setSaved(
        await api<SavedView>('POST', `${SAVED}/withdraw`, {
          expected_revision: revision,
          confirmed: true
        })
      )
      setReplacing(false)
      setNotice('Exam plan removed. Daily plans you already committed stay as they are.')
    }, 'Your saved plan changed. Open it again before removing it.')
  }
  const openSaved = (): void => {
    void savedStep(async () => {
      const view = await api<SavedView>('GET', SAVED)
      setSaved(view)
      if (!view.plan) {
        setNotice('No exam plan is saved yet. Preview one below, then save it.')
        return
      }
      const roster = await api<Eligible>('GET', `${PATH}/eligible`)
      if (!validEligible(roster)) throw Error('invalid eligible roster')
      const r = view.plan.request
      const today = localStudyDay(new Date())
      const from = r.start_day > today ? r.start_day : today
      const kept = r.targets.flatMap((target) => {
        const node = roster.nodes.find(
          (n) => n.node_id === target.node_id && n.lineage_sha256 === target.lineage_sha256
        )
        return node ? [{ node, minutes: String(target.remaining_minutes) }] : []
      })
      setEligible(roster)
      setStart(from)
      setExam(r.deadline_day)
      setWeekday(r.weekday_capacity.map((value) => (value === null ? '' : String(value))))
      setOverrides(
        r.day_overrides
          .filter((item) => item.day >= from)
          .map((item) => ({
            day: item.day,
            minutes: item.capacity_minutes === null ? '' : String(item.capacity_minutes)
          }))
      )
      setBuffer(String(r.revision_buffer_days))
      setReview(String(r.review_reserve_minutes))
      setSelected(kept)
      setResult(null)
      setRange(null)
      setReplacing(false)
      const dropped = r.targets.length - kept.length
      setNotice(
        `Saved plan loaded. Update the minutes still left, preview, then save.${
          dropped ? ` ${dropped} changed topics were left out; select them again.` : ''
        }`
      )
    }, 'Your saved plan or the syllabus list could not be read. Reload and try again.')
  }
  const suggestMinutes = (): void => {
    void savedStep(async () => {
      const got = await api<Estimates>('GET', `${SAVED}/estimates`)
      if (got.minutes_per_page === null) {
        setNotice(
          `Not enough reading evidence yet: ${got.sessions} source-checked sessions over ${got.pages} pages. It needs 3 sessions and 10 pages.`
        )
        return
      }
      const minutes = new Map(got.items.map((item) => [item.node_id, item.minutes]))
      const fills = selected.filter((item) => item.minutes === '' && minutes.get(item.node.node_id))
      setSelected((previous) =>
        previous.map((item) => {
          const value = minutes.get(item.node.node_id)
          return item.minutes === '' && value ? { ...item, minutes: String(value) } : item
        })
      )
      if (fills.length) {
        setResult(null)
        setRange(null)
      }
      setNotice(
        `${fills.length} of ${selected.length} topics filled at your measured ${got.minutes_per_page} min per page. Topics you filled in, or without pages left to a target, were not changed.`
      )
    }, 'The syllabus list changed. Reload eligible microthemes and try again.')
  }
  const startMs = instant(start),
    examMs = instant(exam)
  const span = startMs !== null && examMs !== null ? (examMs - startMs) / DAY : 0
  const bufferValue = number(buffer, 730),
    reviewValue = number(review, 960)
  const valid =
    eligible !== null &&
    start >= localStudyDay(new Date()) &&
    span >= 1 &&
    span <= 730 &&
    bufferValue !== null &&
    bufferValue <= span &&
    reviewValue !== null &&
    weekday.every((text) => text === '' || capacity(text) !== null) &&
    new Set(overrides.map((item) => item.day)).size === overrides.length &&
    overrides.every(
      (item) =>
        instant(item.day) !== null &&
        item.day >= start &&
        item.day < exam &&
        (item.minutes === '' || capacity(item.minutes) !== null)
    ) &&
    selected.length >= 1 &&
    selected.length <= 64 &&
    selected.every((item) => number(item.minutes, 100000, 1) !== null)
  function preview(mode: 'plan' | 'range' = 'plan'): void {
    if (!valid || !eligible || bufferValue === null || reviewValue === null) return
    const roster = eligible
    const request: Request = {
      start_day: start,
      deadline_day: exam,
      expected_generation: eligible.ontology_generation,
      targets: selected.map((item) => ({
        node_id: item.node.node_id,
        remaining_minutes: Number(item.minutes),
        lineage_sha256: item.node.lineage_sha256
      })),
      weekday_capacity: weekday.map(capacity),
      day_overrides: overrides.map((item) => ({
        day: item.day,
        capacity_minutes: capacity(item.minutes)
      })),
      revision_buffer_days: bufferValue,
      review_reserve_minutes: reviewValue
    }
    void run(async (current) => {
      if (mode === 'range') {
        const p = number(percent, 100, 10),
          h = number(history, 28, 7)
        if (p === null || h === null) throw Error('invalid scenario')
        const response = await api<CompletionRange>('POST', '/planner/completion-range', {
          plan: request,
          conservative_capacity_percent: p,
          history_days: h
        })
        if (!current()) return
        if (!validRange(response, request, roster, p, h)) throw Error('invalid completion range')
        setRange(response)
        return
      }
      const plan = await api<Plan>('POST', PATH, request)
      if (!current()) return
      if (!validPlan(plan, request, roster)) throw Error('invalid plan')
      setRequested(request)
      setResult(plan)
    })
  }
  const visible =
    eligible?.nodes.filter((node) =>
      `${node.path.map((part) => part.title).join(' ')} ${node.node_id}`
        .toLowerCase()
        .includes(query.trim().toLowerCase())
    ) ?? []
  return (
    <section
      className="space-y-3 rounded border border-line p-3"
      aria-label="Backward exam-date planner"
    >
      <Button
        type="button"
        variant="secondary"
        aria-expanded={open}
        disabled={busy}
        onClick={() => {
          setOpen(!open)
          clear()
          if (!open) load()
        }}
      >
        {open ? 'Close backward planner' : 'Plan backward from exam date'}
      </Button>
      {open && (
        <>
          <p className="text-sm text-muted">
            Allocate your remaining minutes to active, reviewed microthemes before an exam date. The
            preview reserves commitments, mocks, recorded study, review time and final revision
            buffer. Nothing changes until you save it as your exam plan.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={busy} onClick={openSaved}>
              Open my exam plan
            </Button>
            {saved?.plan && (
              <Button type="button" variant="danger" disabled={busy} onClick={withdrawPlan}>
                Remove my exam plan
              </Button>
            )}
          </div>
          {saved?.plan && (
            <div className="text-sm">
              <p>
                Saved exam plan up to {saved.plan.request.deadline_day}:{' '}
                {saved.plan.total_allocated_minutes} min on {saved.plan.targets.length} topics.
                {saved.state === 'needs_revision' &&
                  ' Some topics changed in the syllabus, so revise it.'}
                {saved.state === 'ended' && ' Its exam date has passed.'}
              </p>
              <p className="text-muted">
                Today:{' '}
                {saved.today.length
                  ? saved.today.map((t) => `${t.title} (${t.minutes} min)`).join(', ')
                  : 'no minutes set for today; work is placed as close to the exam as your hours allow'}
                .
              </p>
            </div>
          )}
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-sm">
              Study start date
              <input
                className={FIELD}
                type="date"
                min={localStudyDay(new Date())}
                value={start}
                disabled={busy}
                onChange={(event) => {
                  setStart(event.target.value)
                  clear()
                }}
              />
            </label>
            <label className="text-sm">
              Exam deadline date (excluded)
              <input
                className={FIELD}
                type="date"
                value={exam}
                disabled={busy}
                onChange={(event) => {
                  setExam(event.target.value)
                  clear()
                }}
              />
            </label>
            <label className="text-sm">
              Final revision buffer days
              <input
                className={FIELD}
                type="number"
                min={0}
                max={730}
                step={1}
                value={buffer}
                disabled={busy}
                onChange={(event) => {
                  setBuffer(event.target.value)
                  clear()
                }}
              />
            </label>
            <label className="text-sm">
              Review reserve per available day (minutes)
              <input
                className={FIELD}
                type="number"
                min={0}
                max={960}
                step={1}
                value={review}
                disabled={busy}
                onChange={(event) => {
                  setReview(event.target.value)
                  clear()
                }}
              />
            </label>
          </div>
          <fieldset disabled={busy} className="space-y-2">
            <legend className="font-medium text-sm">Owner capacity by weekday (minutes)</legend>
            <p className="text-xs text-muted">
              Blank = unknown, 0 = day off. Whole minutes, 0–960. Do not assume unknown dates have
              study capacity.
            </p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {WEEKDAYS.map((day, i) => (
                <label className="text-xs" key={day}>
                  {day} minutes
                  <input
                    className={FIELD}
                    type="number"
                    min={0}
                    max={960}
                    step={1}
                    placeholder="Unknown"
                    value={weekday[i]}
                    onChange={(event) => {
                      setWeekday((previous) =>
                        previous.map((value, j) => (i === j ? event.target.value : value))
                      )
                      clear()
                    }}
                  />
                </label>
              ))}
            </div>
          </fieldset>
          <details className="text-sm">
            <summary>Optional one-day capacity overrides</summary>
            {overrides.map((item, i) => (
              <div key={i} className="mt-2 flex flex-wrap items-end gap-2">
                <label>
                  Override date {i + 1}
                  <input
                    className={FIELD}
                    type="date"
                    value={item.day}
                    disabled={busy}
                    onChange={(event) => {
                      setOverrides((previous) =>
                        previous.map((previousItem, j) =>
                          i === j ? { ...previousItem, day: event.target.value } : previousItem
                        )
                      )
                      clear()
                    }}
                  />
                </label>
                <label>
                  Override minutes {i + 1}
                  <input
                    className={FIELD}
                    type="number"
                    min={0}
                    max={960}
                    step={1}
                    placeholder="Unknown"
                    value={item.minutes}
                    disabled={busy}
                    onChange={(event) => {
                      setOverrides((previous) =>
                        previous.map((previousItem, j) =>
                          i === j ? { ...previousItem, minutes: event.target.value } : previousItem
                        )
                      )
                      clear()
                    }}
                  />
                </label>
                <Button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setOverrides((previous) => previous.filter((_, j) => i !== j))
                    clear()
                  }}
                >
                  Remove override {i + 1}
                </Button>
              </div>
            ))}
            <Button
              type="button"
              className="mt-2"
              disabled={busy || overrides.length >= 730}
              onClick={() => {
                setOverrides((previous) => [...previous, { day: '', minutes: '' }])
                clear()
              }}
            >
              Add capacity override
            </Button>
          </details>
          <div className="space-y-2">
            <h3 className="font-medium">Select active reviewed microthemes</h3>
            <Button type="button" disabled={busy} onClick={load}>
              {eligible ? 'Reload eligible microthemes' : 'Load eligible microthemes'}
            </Button>
            {eligible && (
              <>
                <label className="block text-sm">
                  Find eligible microtheme
                  <input
                    className={FIELD}
                    value={query}
                    disabled={busy}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </label>
                <p className="text-xs text-muted">
                  {eligible.nodes.length} locally reviewed active microthemes. Select up to 64.
                  Minutes stay blank until you enter them or ask for a suggestion.
                </p>
                <div className="max-h-48 overflow-auto border border-line rounded p-2 space-y-1">
                  {visible.slice(0, 100).map((node) => (
                    <label key={node.node_id} className="flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={selected.some((item) => item.node.node_id === node.node_id)}
                        disabled={
                          busy ||
                          (!selected.some((item) => item.node.node_id === node.node_id) &&
                            selected.length >= 64)
                        }
                        onChange={(event) => {
                          setSelected((previous) =>
                            event.target.checked
                              ? [...previous, { node, minutes: '' }]
                              : previous.filter((item) => item.node.node_id !== node.node_id)
                          )
                          clear()
                        }}
                      />
                      {node.path.map((part) => part.title).join(' / ')}
                    </label>
                  ))}
                  {visible.length > 100 && (
                    <p className="text-xs">Showing first 100 matches. Search to narrow.</p>
                  )}
                </div>
              </>
            )}
            {selected.length > 0 && (
              <Button type="button" disabled={busy} onClick={suggestMinutes}>
                Suggest minutes from my reading speed
              </Button>
            )}
            {selected.length > 0 && (
              <ol className="space-y-2" aria-label="Owner estimated remaining workload">
                {selected.map((item, i) => (
                  <li key={item.node.node_id} className="rounded border border-line p-2">
                    <p className="text-sm">
                      Priority {i + 1}: {item.node.title}
                    </p>
                    <label className="text-sm">
                      Remaining minutes for {item.node.title}
                      <input
                        className={FIELD}
                        type="number"
                        min={1}
                        max={100000}
                        step={1}
                        value={item.minutes}
                        disabled={busy}
                        onChange={(event) => {
                          setSelected((previous) =>
                            previous.map((entry, j) =>
                              i === j ? { ...entry, minutes: event.target.value } : entry
                            )
                          )
                          clear()
                        }}
                      />
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        disabled={busy || i === 0}
                        onClick={() => {
                          setSelected((previous) => {
                            const items = [...previous]
                            ;[items[i - 1], items[i]] = [items[i], items[i - 1]]
                            return items
                          })
                          clear()
                        }}
                      >
                        Move {item.node.title} earlier
                      </Button>
                      <Button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setSelected((previous) => previous.filter((_, j) => j !== i))
                          clear()
                        }}
                      >
                        Remove {item.node.title}
                      </Button>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </div>
          <Button type="button" disabled={busy || !valid} onClick={() => preview()}>
            Preview backward study plan
          </Button>
          <details className="space-y-2 rounded border border-line p-2">
            <summary className="cursor-pointer font-medium">
              Compare conditional completion capacity
            </summary>
            <p className="text-sm text-muted">
              Use the same selected workload, entered daily capacity, reservations and exam buffer.
              Compare the entered capacity with a lower-capacity scenario; recorded history is shown
              separately.
            </p>
            <label className="text-sm">
              Reduced capacity (% of entered)
              <input
                className={FIELD}
                type="number"
                min={10}
                max={100}
                value={percent}
                disabled={busy}
                onChange={(event) => {
                  setPercent(event.target.value)
                  clear()
                }}
              />
            </label>
            <label className="text-sm">
              Completed history days
              <input
                className={FIELD}
                type="number"
                min={7}
                max={28}
                value={history}
                disabled={busy}
                onChange={(event) => {
                  setHistory(event.target.value)
                  clear()
                }}
              />
            </label>
            <Button
              type="button"
              disabled={
                busy ||
                !valid ||
                number(percent, 100, 10) === null ||
                number(history, 28, 7) === null
              }
              onClick={() => preview('range')}
            >
              Compare capacity scenarios
            </Button>
          </details>
          {range && range.as_of === localDay && <CompletionResult range={range} />}
          {range && range.as_of !== localDay && (
            <p role="status">
              The local day changed. Compare capacity scenarios again for a current snapshot.
            </p>
          )}
          {busy && <p role="status">Reading the current local planner evidence…</p>}
          {error && (
            <p role="alert" className="text-sm">
              {error}
            </p>
          )}
          {notice && (
            <p role="status" className="text-sm">
              {notice}
            </p>
          )}
          {result && <Result key={result.preview_digest} plan={result} />}
          {result && !replacing && (
            <Button type="button" variant="primary" disabled={busy} onClick={() => savePlan(false)}>
              Save this exam plan
            </Button>
          )}
          {result && replacing && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <p>You already have a saved exam plan. Replace it with this one?</p>
              <Button type="button" disabled={busy} onClick={() => savePlan(true)}>
                Replace saved plan
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => setReplacing(false)}
              >
                Keep the old one
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  )
}
