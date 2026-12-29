import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { localStudyDay } from '../today/daily-coach'
import { useLocale } from '../i18n/locale-context'
import {
  BACKWARD_PLANNER_MESSAGES,
  type BackwardPlannerKey
} from '../i18n/screens/planner-backward'
import { screenText } from '../i18n/screens/types'

type CopyVars = Record<string, string | number>
type CopyReceipt = { key: BackwardPlannerKey; vars?: CopyVars }
function usePlannerCopy(): {
  locale: 'en' | 'hi'
  msg: (key: BackwardPlannerKey, vars?: CopyVars) => string
} {
  const { locale } = useLocale()
  return { locale, msg: (key, vars) => screenText(BACKWARD_PLANNER_MESSAGES, locale, key, vars) }
}

type SavedView = components['schemas']['BackwardPlanView']
type Estimates = components['schemas']['Estimates']
const SAVED = '/planner/backward-plan'
const PATH = '/planner/long-range'
const DAY = 86_400_000
const WEEKDAYS = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday'
] as const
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
  const { locale, msg } = usePlannerCopy()
  const o = range.observation
  return (
    <section
      lang={locale}
      className="space-y-2 rounded border border-line p-3"
      aria-label={msg('completionHeading')}
    >
      <h3 className="font-semibold">{msg('completionHeading')}</h3>
      <p className="text-sm">
        {msg('workloadSnapshot', { minutes: range.requested_minutes, day: range.as_of })}
      </p>
      {range.conditional_range ? (
        <p>
          {msg('dateRange', { from: range.conditional_range[0], to: range.conditional_range[1] })}
        </p>
      ) : (
        <p>{msg('noRange')}</p>
      )}
      {[
        { key: 'entered', name: msg('enteredCapacity'), scenario: range.higher },
        { key: 'reduced', name: msg('reducedCapacity'), scenario: range.conservative }
      ].map(({ key, name, scenario: s }) => (
        <div key={key} className="rounded border border-line p-2 text-sm">
          <p className="font-medium">
            {name}: {s.status}
          </p>
          <p>
            {msg('netMinutes', {
              known: s.known_available_minutes,
              shortfall: s.known_shortfall_minutes
            })}
          </p>
          <p>
            {msg('scenarioDays', {
              unknown: s.unknown_learning_days,
              overbooked: s.overbooked_learning_days
            })}
          </p>
          {s.completion_day && <p>{msg('earliestFit', { day: s.completion_day })}</p>}
        </div>
      ))}
      <h4 className="font-medium">{msg('receiptHistory')}</h4>
      <p className="text-sm">
        {msg('receiptDays', {
          from: o.start_day,
          to: o.end_day,
          known: o.known_days,
          unknown: o.unknown_days,
          zero: o.zero_days,
          nonzero: o.nonzero_days
        })}
      </p>
      <p className="text-sm">
        {msg('receiptSeconds', { seconds: o.recorded_verified_seconds })}{' '}
        {o.recorded_average_seconds === null
          ? msg('noAverage')
          : msg('mean', { seconds: o.recorded_average_seconds })}
      </p>
      <p className="text-xs text-muted">{msg('receiptDisclaimer')}</p>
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
function Result({ plan }: { plan: Plan }): React.JSX.Element {
  const { locale, msg } = usePlannerCopy()
  const minLabel = (value: number | null): string => (value === null ? msg('unknown') : `${value}m`)
  const [expanded, setExpanded] = useState<string | null>(null)
  const weeks = new Map<string, PlanDay[]>()
  for (const day of plan.days) {
    const key = weekStart(day.day)
    weeks.set(key, [...(weeks.get(key) ?? []), day])
  }
  const conflicts = plan.days.filter((day) => day.status === 'overbooked').length
  return (
    <section
      lang={locale}
      aria-label={msg('resultAria')}
      className="space-y-3 rounded border border-line p-3 text-sm"
    >
      <h3 className="font-semibold">{msg('readOnly')}</h3>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <div className="rounded border border-line p-2">
          <p className="text-muted">{msg('requested')}</p>
          <p className="font-semibold tabular-nums">{plan.total_requested_minutes} min</p>
        </div>
        <div className="rounded border border-line p-2">
          <p className="text-muted">{msg('allocated')}</p>
          <p className="font-semibold tabular-nums">{plan.total_allocated_minutes} min</p>
        </div>
        <div className="rounded border border-line p-2">
          <p className="text-muted">{msg('unallocated')}</p>
          <p className="font-semibold tabular-nums">{plan.total_shortfall_minutes} min</p>
        </div>
      </div>
      <p role="status">
        {plan.total_shortfall_minutes > 0
          ? msg('notEnough')
          : plan.unknown_days || conflicts
            ? msg('uncertainAllocation')
            : msg('allAllocated')}{' '}
        {msg('dayCounts', { unknown: plan.unknown_days, overbooked: conflicts })}
      </p>
      <p className="text-xs text-muted">{msg('examDisclaimer', { day: plan.deadline_day })}</p>
      <h4 className="font-semibold">{msg('remainingByTheme')}</h4>
      <ul className="space-y-1">
        {plan.targets.map((target) => (
          <li key={target.node_id}>
            {msg('targetAllocation', {
              title: target.title,
              allocated: target.allocated_minutes,
              requested: target.requested_minutes,
              shortfall: target.shortfall_minutes
            })}
          </li>
        ))}
      </ul>
      <h4 className="font-semibold">{msg('weeklyAllocation')}</h4>
      <p className="text-xs text-muted">{msg('weekHelp')}</p>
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
                {msg('weekSummary', { day: key, allocated, unknown, overbooked, revision })}
              </Button>
              {expanded === key && (
                <ul className="space-y-2">
                  {days.map((day) => (
                    <li key={day.day} className="border-t border-line pt-2">
                      <p className="font-medium">
                        {day.day} · {day.status}
                      </p>
                      <p>
                        {msg('dayCapacity', {
                          capacity: minLabel(day.capacity_minutes),
                          allocated: day.allocated_minutes,
                          unused: minLabel(day.unallocated_minutes),
                          overbooked: minLabel(day.overbooked_minutes)
                        })}
                      </p>
                      <p className="text-xs text-muted">
                        {msg('reservation', {
                          mock: minLabel(day.mock_reserved_minutes),
                          commitment: minLabel(day.commitment_reserved_minutes),
                          elapsed: minLabel(day.elapsed_reserved_minutes),
                          review: minLabel(day.review_reserved_minutes),
                          revision: minLabel(day.revision_reserved_minutes),
                          available: minLabel(day.study_available_minutes)
                        })}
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
      <p className="text-xs text-muted">{msg('readOnlyFooter')}</p>
    </section>
  )
}

export function BackwardPlanner(): React.JSX.Element {
  const { locale, msg } = usePlannerCopy()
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
  const [notice, setNotice] = useState<CopyReceipt | null>(null)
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
  const [error, setError] = useState<CopyReceipt | null>(null)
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
    setError(null)
    setNotice(null)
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
          setError({ key: 'ontologyChanged' })
        } else setError({ key: 'previewFailed' })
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
  const savedStep = async (
    work: () => Promise<void>,
    changed: BackwardPlannerKey
  ): Promise<void> => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await work()
    } catch (err) {
      setReplacing(false)
      setError({ key: err instanceof ApiError && err.status === 409 ? changed : 'serviceFailed' })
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
      setNotice({ key: 'saved' })
    }, 'saveChanged')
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
      setNotice({ key: 'withdrawn' })
    }, 'withdrawChanged')
  }
  const openSaved = (): void => {
    void savedStep(async () => {
      const view = await api<SavedView>('GET', SAVED)
      setSaved(view)
      if (!view.plan) {
        setNotice({ key: 'noSaved' })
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
      setNotice(dropped ? { key: 'loadedDropped', vars: { dropped } } : { key: 'loaded' })
    }, 'openChanged')
  }
  const suggestMinutes = (): void => {
    void savedStep(async () => {
      const got = await api<Estimates>('GET', `${SAVED}/estimates`)
      if (got.minutes_per_page === null) {
        setNotice({ key: 'thinEvidence', vars: { sessions: got.sessions, pages: got.pages } })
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
      setNotice({
        key: 'filled',
        vars: { filled: fills.length, total: selected.length, speed: got.minutes_per_page }
      })
    }, 'estimateChanged')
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
      lang={locale}
      className="space-y-3 rounded border border-line p-3 [&_button]:min-w-0 [&_button]:max-w-full [&_button]:whitespace-normal [&_button]:break-words"
      aria-label={msg('plannerAria')}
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
        {open ? msg('close') : msg('open')}
      </Button>
      {open && (
        <>
          <p className="text-sm text-muted">{msg('intro')}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={busy} onClick={openSaved}>
              {msg('openSaved')}
            </Button>
            {saved?.plan && (
              <Button type="button" variant="danger" disabled={busy} onClick={withdrawPlan}>
                {msg('removeSaved')}
              </Button>
            )}
          </div>
          {saved?.plan && (
            <div className="text-sm">
              <p>
                {msg('savedSummary', {
                  day: saved.plan.request.deadline_day,
                  minutes: saved.plan.total_allocated_minutes,
                  count: saved.plan.targets.length
                })}
                {saved.state === 'needs_revision' && msg('savedNeedsRevision')}
                {saved.state === 'ended' && msg('savedEnded')}
              </p>
              <p className="text-muted">
                {msg('today', {
                  topics: saved.today.length
                    ? saved.today.map((t) => `${t.title} (${t.minutes} min)`).join(', ')
                    : msg('noneToday')
                })}
              </p>
            </div>
          )}
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-sm">
              {msg('studyStart')}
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
              {msg('deadline')}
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
              {msg('finalBuffer')}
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
              {msg('reviewReserve')}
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
            <legend className="font-medium text-sm">{msg('weekdayCapacity')}</legend>
            <p className="text-xs text-muted">{msg('capacityHelp')}</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {WEEKDAYS.map((day, i) => (
                <label className="text-xs" key={day}>
                  {msg('weekdayMinutes', { day: msg(day) })}
                  <input
                    className={FIELD}
                    type="number"
                    min={0}
                    max={960}
                    step={1}
                    placeholder={msg('unknown')}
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
            <summary>{msg('overridesHeading')}</summary>
            {overrides.map((item, i) => (
              <div key={i} className="mt-2 flex flex-wrap items-end gap-2">
                <label>
                  {msg('overrideDate', { index: i + 1 })}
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
                  {msg('overrideMinutes', { index: i + 1 })}
                  <input
                    className={FIELD}
                    type="number"
                    min={0}
                    max={960}
                    step={1}
                    placeholder={msg('unknown')}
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
                  {msg('removeOverride', { index: i + 1 })}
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
              {msg('addOverride')}
            </Button>
          </details>
          <div className="space-y-2">
            <h3 className="font-medium">{msg('selectMicrothemes')}</h3>
            <Button type="button" disabled={busy} onClick={load}>
              {eligible ? msg('reloadEligible') : msg('loadEligible')}
            </Button>
            {eligible && (
              <>
                <label className="block text-sm">
                  {msg('findMicrotheme')}
                  <input
                    className={FIELD}
                    value={query}
                    disabled={busy}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </label>
                <p className="text-xs text-muted">
                  {msg('rosterCount', { count: eligible.nodes.length })}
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
                  {visible.length > 100 && <p className="text-xs">{msg('first100')}</p>}
                </div>
              </>
            )}
            {selected.length > 0 && (
              <Button type="button" disabled={busy} onClick={suggestMinutes}>
                {msg('suggest')}
              </Button>
            )}
            {selected.length > 0 && (
              <ol className="space-y-2" aria-label={msg('ownerWorkload')}>
                {selected.map((item, i) => (
                  <li key={item.node.node_id} className="rounded border border-line p-2">
                    <p className="text-sm">
                      {msg('priority', { index: i + 1, title: item.node.title })}
                    </p>
                    <label className="text-sm">
                      {msg('remaining', { title: item.node.title })}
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
                        {msg('move', { title: item.node.title })}
                      </Button>
                      <Button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setSelected((previous) => previous.filter((_, j) => j !== i))
                          clear()
                        }}
                      >
                        {msg('removeTarget', { title: item.node.title })}
                      </Button>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </div>
          <Button type="button" disabled={busy || !valid} onClick={() => preview()}>
            {msg('preview')}
          </Button>
          <details className="space-y-2 rounded border border-line p-2">
            <summary className="cursor-pointer font-medium">{msg('compareHeading')}</summary>
            <p className="text-sm text-muted">{msg('compareIntro')}</p>
            <label className="text-sm">
              {msg('reducedField')}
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
              {msg('historyDays')}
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
              {msg('compare')}
            </Button>
          </details>
          {range && range.as_of === localDay && <CompletionResult range={range} />}
          {range && range.as_of !== localDay && <p role="status">{msg('dayChanged')}</p>}
          {busy && <p role="status">{msg('busy')}</p>}
          {error && (
            <p role="alert" className="text-sm">
              {msg(error.key, error.vars)}
            </p>
          )}
          {notice && (
            <p role="status" className="text-sm">
              {msg(notice.key, notice.vars)}
            </p>
          )}
          {result && <Result key={result.preview_digest} plan={result} />}
          {result && !replacing && (
            <Button type="button" variant="primary" disabled={busy} onClick={() => savePlan(false)}>
              {msg('save')}
            </Button>
          )}
          {result && replacing && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <p>{msg('replaceQuestion')}</p>
              <Button type="button" disabled={busy} onClick={() => savePlan(true)}>
                {msg('replace')}
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => setReplacing(false)}
              >
                {msg('keep')}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  )
}
