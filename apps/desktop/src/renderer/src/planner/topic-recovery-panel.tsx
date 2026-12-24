import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

const PATH = '/planner/topic-recovery'
const field = 'mt-1 w-full min-w-0 rounded border border-line bg-app-bg p-2 text-sm'
type Source = {
  source_day: string
  node_id: string
  title: string
  minutes: number
  source_plan_digest: string
}
type Move = Pick<Source, 'source_day' | 'node_id' | 'source_plan_digest'> & {
  destination_day: string
}
type Resolved = Move & {
  minutes: number
  source_snapshot_sha256: string
  title: string
  source_focus_seconds: number | null
  source_verified_seconds: number | null
}
type LedgerMove = Move & { minutes: number; source_snapshot_sha256: string }
type Batch = {
  id: string
  confirmed_at: string
  moves: LedgerMove[]
  destinations: Record<string, string>
}
type Eligibility = {
  today: string
  revision: string
  roster_available: boolean
  sources: Source[]
  recoveries: { batch: Batch; can_withdraw: boolean }[]
}
type Capacity = {
  day: string
  capacity_minutes: number | null
  review_reserve_minutes: number | null
}
type Request = {
  expected_revision: string
  owner_uncompleted: true
  moves: Move[]
  future: Capacity[]
  exam_day: string
  revision_buffer_days: number
}
type Draft = {
  day: string
  status: 'ready'
  preview_digest: string
  study_minutes: number
  review_minutes: number
  mock_reserved_minutes: number
  unallocated_minutes: number
  topics: { node_id: string; minutes: number }[]
}
type Destination = {
  day: string
  capacity_minutes: number | null
  review_reserve_minutes: number | null
  mock_minutes: number
  recorded_focus_seconds: number | null
  requested_minutes: number
  remaining_minutes: number | null
  shortfall_minutes: number | null
  status: 'ready' | 'unknown' | 'collision' | 'insufficient'
  draft: Draft | null
}
type Preview = {
  today: string
  schedule_revision: string
  preview_digest: string
  ready: boolean
  moves: Resolved[]
  destinations: Destination[]
  total_moved_minutes: number
  preview_only: true
}
type Committed = { revision: string; batch: Batch; added_dates: string[] }
type Withdrawn = { revision: string; removed_dates: string[] }
type Selection = { source: Source; day: string }
const sha = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
const rev = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{32}$/.test(v)
const int = (v: unknown, max = Number.MAX_SAFE_INTEGER): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max
const num = (v: string, max: number): number | null =>
  /^\d+$/.test(v) && int(Number(v), max) ? Number(v) : null
function day(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const ms = Date.parse(v + 'T00:00:00Z')
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === v
}
const DAY_MS = 86400000
function distance(from: string, to: string): number {
  return (Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / DAY_MS
}
function offset(date: string, days: number): string {
  return new Date(Date.parse(date + 'T00:00:00Z') + days * DAY_MS).toISOString().slice(0, 10)
}
const sourceKey = (s: Pick<Source, 'source_day' | 'node_id'>): string =>
  JSON.stringify([s.source_day, s.node_id])
const sameMove = (a: Move, b: Move): boolean =>
  a.source_day === b.source_day &&
  a.node_id === b.node_id &&
  a.source_plan_digest === b.source_plan_digest &&
  a.destination_day === b.destination_day
function validBatch(b: Batch): boolean {
  return (
    !!b &&
    rev(b.id) &&
    typeof b.confirmed_at === 'string' &&
    Number.isFinite(Date.parse(b.confirmed_at)) &&
    Array.isArray(b.moves) &&
    b.moves.length >= 1 &&
    b.moves.length <= 12 &&
    new Set(b.moves.map(sourceKey)).size === b.moves.length &&
    b.moves.every(
      (m) =>
        day(m.source_day) &&
        day(m.destination_day) &&
        m.source_day < m.destination_day &&
        typeof m.node_id === 'string' &&
        !!m.node_id &&
        sha(m.source_plan_digest) &&
        sha(m.source_snapshot_sha256) &&
        int(m.minutes, 960) &&
        m.minutes >= 25
    ) &&
    !!b.destinations &&
    Object.keys(b.destinations).length === new Set(b.moves.map((m) => m.destination_day)).size &&
    b.moves.every((m) => sha(b.destinations[m.destination_day]))
  )
}
function validEligibility(e: Eligibility): boolean {
  return (
    !!e &&
    rev(e.revision) &&
    day(e.today) &&
    typeof e.roster_available === 'boolean' &&
    Array.isArray(e.sources) &&
    e.sources.length <= 360 &&
    new Set(e.sources.map(sourceKey)).size === e.sources.length &&
    e.sources.every(
      (s) =>
        day(s.source_day) &&
        s.source_day < e.today &&
        typeof s.node_id === 'string' &&
        !!s.node_id &&
        typeof s.title === 'string' &&
        !!s.title &&
        int(s.minutes, 960) &&
        s.minutes >= 25 &&
        sha(s.source_plan_digest)
    ) &&
    Array.isArray(e.recoveries) &&
    e.recoveries.length <= 366 &&
    e.recoveries.every((r) => typeof r.can_withdraw === 'boolean' && validBatch(r.batch))
  )
}
function validPreview(p: Preview, request: Request, eligible: Eligibility): boolean {
  if (
    !p ||
    p.preview_only !== true ||
    p.today !== eligible.today ||
    p.schedule_revision !== request.expected_revision ||
    !sha(p.preview_digest) ||
    typeof p.ready !== 'boolean' ||
    !Array.isArray(p.moves) ||
    p.moves.length !== request.moves.length ||
    !Array.isArray(p.destinations) ||
    p.destinations.length !== request.future.length
  )
    return false
  const chosen = new Map(eligible.sources.map((s) => [sourceKey(s), s]))
  if (
    !p.moves.every(
      (m, i) =>
        sameMove(m, request.moves[i]) &&
        sha(m.source_snapshot_sha256) &&
        m.minutes === chosen.get(sourceKey(m))?.minutes &&
        m.title === chosen.get(sourceKey(m))?.title &&
        (m.source_focus_seconds === null || int(m.source_focus_seconds)) &&
        (m.source_verified_seconds === null || int(m.source_verified_seconds))
    )
  )
    return false
  if (
    p.total_moved_minutes !== p.moves.reduce((n, m) => n + m.minutes, 0) ||
    new Set(p.destinations.map((d) => d.day)).size !== p.destinations.length
  )
    return false
  return (
    p.ready === p.destinations.every((d) => d.status === 'ready') &&
    p.destinations.every((d) => {
      const cap = request.future.find((c) => c.day === d.day)
      const moves = p.moves.filter((m) => m.destination_day === d.day)
      if (
        !cap ||
        !moves.length ||
        d.capacity_minutes !== cap.capacity_minutes ||
        d.review_reserve_minutes !== cap.review_reserve_minutes ||
        !int(d.mock_minutes) ||
        d.requested_minutes !== moves.reduce((n, m) => n + m.minutes, 0) ||
        !['ready', 'unknown', 'collision', 'insufficient'].includes(d.status)
      )
        return false
      if (d.status !== 'ready') return d.draft === null
      const draft = d.draft
      const topics = new Map<string, number>()
      for (const move of moves)
        topics.set(move.node_id, (topics.get(move.node_id) ?? 0) + move.minutes)
      return (
        !!draft &&
        draft.day === d.day &&
        draft.status === 'ready' &&
        sha(draft.preview_digest) &&
        d.recorded_focus_seconds === 0 &&
        int(d.capacity_minutes, 960) &&
        int(d.review_reserve_minutes, 960) &&
        int(d.remaining_minutes, 960) &&
        d.shortfall_minutes === 0 &&
        d.capacity_minutes ===
          d.mock_minutes + d.review_reserve_minutes + d.requested_minutes + d.remaining_minutes &&
        draft.study_minutes === d.requested_minutes &&
        draft.review_minutes === d.review_reserve_minutes &&
        draft.mock_reserved_minutes === d.mock_minutes &&
        draft.unallocated_minutes === d.remaining_minutes &&
        Array.isArray(draft.topics) &&
        draft.topics.length === topics.size &&
        new Set(draft.topics.map((t) => t.node_id)).size === topics.size &&
        draft.topics.every((t) => topics.get(t.node_id) === t.minutes)
      )
    })
  )
}

export function TopicRecoveryPanel(): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [eligible, setEligible] = useState<Eligibility | null>(null)
  const [selected, setSelected] = useState<Selection[]>([])
  const [capacities, setCapacities] = useState<Record<string, { minutes: string; review: string }>>(
    {}
  )
  const [exam, setExam] = useState('')
  const [buffer, setBuffer] = useState('0')
  const [attested, setAttested] = useState(false)
  const [approval, setApproval] = useState(false)
  const [prepared, setPrepared] = useState<{ request: Request; preview: Preview } | null>(null)
  const [withdrawId, setWithdrawId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [stale, setStale] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const sequence = useRef(0),
    lock = useRef(false)
  useEffect(
    () => () => {
      sequence.current += 1
    },
    []
  )
  const clear = (): void => {
    setAttested(false)
    setApproval(false)
    setPrepared(null)
    setError('')
    setMessage('')
  }
  const receive = (data: Eligibility): void => {
    if (!validEligibility(data)) throw Error('invalid recovery roster')
    setEligible(data)
    setSelected([])
    setCapacities({})
    setAttested(false)
    setApproval(false)
    setPrepared(null)
    setWithdrawId(null)
    setStale(false)
  }
  const run = async (action: (alive: () => boolean) => Promise<void>): Promise<void> => {
    if (lock.current) return
    lock.current = true
    const id = ++sequence.current,
      alive = (): boolean => sequence.current === id
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await action(alive)
    } catch {
      if (alive()) {
        setPrepared(null)
        setApproval(false)
        setAttested(false)
        // A lost or malformed result is also ambiguous: do not authorize anything
        // against the previous roster until a valid fresh GET succeeds.
        setStale(true)
        setWithdrawId(null)
        setError(
          'Could not verify or save recovery. Check the local schedule and refresh before retrying.'
        )
      }
    } finally {
      lock.current = false
      if (alive()) setBusy(false)
    }
  }
  const refresh = (): void => {
    setStale(true)
    clear()
    setWithdrawId(null)
    void run(async (alive) => {
      const data = await api<Eligibility>('GET', PATH + '/eligible')
      if (alive()) receive(data)
    })
  }
  const dates = [...new Set(selected.map((s) => s.day).filter(day))].sort()
  const bufferDays = num(buffer, 730)
  const examDistance = eligible && day(exam) ? distance(eligible.today, exam) : null
  const validExam =
    examDistance !== null &&
    examDistance >= 1 &&
    examDistance <= 730 &&
    bufferDays !== null &&
    bufferDays <= examDistance
  const destinationMax =
    eligible && validExam && examDistance !== null && bufferDays !== null
      ? offset(eligible.today, Math.min(7, examDistance - bufferDays - 1))
      : eligible
        ? offset(eligible.today, 7)
        : undefined
  const canPreview =
    !!eligible &&
    eligible.roster_available &&
    !stale &&
    attested &&
    selected.length > 0 &&
    validExam &&
    selected.every(
      (s) =>
        day(s.day) &&
        distance(eligible.today, s.day) >= 1 &&
        !!destinationMax &&
        s.day <= destinationMax
    ) &&
    dates.length <= 7 &&
    dates.every((d) => {
      const cap = capacities[d]
      return (
        (!cap?.minutes || num(cap.minutes, 960) !== null) &&
        (!cap?.review || num(cap.review, 960) !== null)
      )
    })
  function preview(): void {
    if (!canPreview || !eligible) return
    const request: Request = {
      expected_revision: eligible.revision,
      owner_uncompleted: true,
      moves: selected.map(({ source, day: destination_day }) => ({
        source_day: source.source_day,
        node_id: source.node_id,
        source_plan_digest: source.source_plan_digest,
        destination_day
      })),
      future: dates.map((d) => ({
        day: d,
        capacity_minutes: num(capacities[d]?.minutes ?? '', 960),
        review_reserve_minutes: num(capacities[d]?.review ?? '', 960)
      })),
      exam_day: exam,
      revision_buffer_days: Number(buffer)
    }
    void run(async (alive) => {
      setPrepared(null)
      setApproval(false)
      const result = await api<Preview>('POST', PATH + '/preview', request)
      if (!validPreview(result, request, eligible)) throw Error('invalid recovery receipt')
      if (alive()) setPrepared({ request, preview: result })
    })
  }
  return (
    <Card role="region" aria-label="Whole-allocation topic recovery" className="space-y-3 min-w-0">
      <Button
        variant="ghost"
        className="w-full justify-between px-0 text-left"
        aria-expanded={open}
        disabled={busy}
        onClick={() => {
          setOpen(!open)
          clear()
          if (!open) refresh()
        }}
      >
        Recover whole topic allocations <span aria-hidden="true">{open ? '−' : '+'}</span>
      </Button>
      {open && (
        <>
          <p className="text-sm text-muted">
            Choose a prior reviewed microtheme allocation only if you know it remains wholly
            uncompleted. JARVIS does not detect missed topics from focus, coverage or recall.
            Historic commitments remain unchanged.
          </p>
          <Button disabled={busy} onClick={refresh}>
            Refresh recovery sources
          </Button>
          {error && <p role="alert">{error}</p>}
          {message && <p role="status">{message}</p>}
          {eligible && (
            <>
              {stale && (
                <p role="status">Previous roster is read-only until a successful refresh.</p>
              )}
              {!eligible.roster_available && (
                <p>Current reviewed edition unavailable. No new recovery can be approved.</p>
              )}
              <div className="max-h-64 overflow-auto space-y-1">
                {eligible.sources.map((source) => (
                  <label
                    key={sourceKey(source)}
                    className="flex gap-2 text-sm items-start [overflow-wrap:anywhere]"
                  >
                    <input
                      type="checkbox"
                      checked={selected.some((s) => sourceKey(s.source) === sourceKey(source))}
                      disabled={
                        busy ||
                        stale ||
                        !eligible.roster_available ||
                        (!selected.some((s) => sourceKey(s.source) === sourceKey(source)) &&
                          selected.length >= 12)
                      }
                      onChange={(e) => {
                        setSelected((s) =>
                          e.target.checked
                            ? [...s, { source, day: '' }]
                            : s.filter((item) => sourceKey(item.source) !== sourceKey(source))
                        )
                        clear()
                      }}
                    />
                    {source.source_day} · {source.title} · {source.minutes} min
                  </label>
                ))}
                {!eligible.sources.length && (
                  <p className="text-sm text-muted">
                    No eligible uncarried reviewed allocation in the last 30 days.
                  </p>
                )}
              </div>
              {selected.length > 0 && (
                <>
                  {selected.map((s, i) => (
                    <label
                      className="block min-w-0 text-sm [overflow-wrap:anywhere]"
                      key={sourceKey(s.source)}
                    >
                      Destination date for {s.source.title} ({s.source.source_day})
                      <input
                        className={field}
                        type="date"
                        aria-label={`Destination date for ${s.source.title} (${s.source.source_day})`}
                        min={offset(eligible.today, 1)}
                        max={destinationMax}
                        value={s.day}
                        disabled={busy || stale}
                        onChange={(e) => {
                          setSelected((items) =>
                            items.map((item, j) =>
                              i === j ? { ...item, day: e.target.value } : item
                            )
                          )
                          clear()
                        }}
                      />
                    </label>
                  ))}
                  <p className="text-xs text-muted">
                    Choose dates in the next seven days, before the exam/revision buffer. Blank
                    capacity or review reserve means unknown, not zero.
                  </p>
                  {dates.map((d) => (
                    <div
                      className="grid gap-2 rounded border border-line p-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,14rem),1fr))]"
                      key={d}
                    >
                      <p className="col-span-full text-sm font-medium">Capacity on {d}</p>
                      <label className="min-w-0 text-sm [overflow-wrap:anywhere]">
                        Total minutes {d}
                        <input
                          className={field}
                          type="number"
                          min={0}
                          max={960}
                          value={capacities[d]?.minutes ?? ''}
                          disabled={busy || stale}
                          onChange={(e) => {
                            setCapacities((c) => ({
                              ...c,
                              [d]: { minutes: e.target.value, review: c[d]?.review ?? '' }
                            }))
                            clear()
                          }}
                        />
                      </label>
                      <label className="min-w-0 text-sm [overflow-wrap:anywhere]">
                        Review reserve {d}
                        <input
                          className={field}
                          type="number"
                          min={0}
                          max={960}
                          value={capacities[d]?.review ?? ''}
                          disabled={busy || stale}
                          onChange={(e) => {
                            setCapacities((c) => ({
                              ...c,
                              [d]: { review: e.target.value, minutes: c[d]?.minutes ?? '' }
                            }))
                            clear()
                          }}
                        />
                      </label>
                    </div>
                  ))}
                  <div className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,14rem),1fr))]">
                    <label className="min-w-0 text-sm [overflow-wrap:anywhere]">
                      Exam date (excluded)
                      <input
                        className={field}
                        type="date"
                        aria-label="Exam date (excluded)"
                        min={offset(eligible.today, 1)}
                        max={offset(eligible.today, 730)}
                        value={exam}
                        disabled={busy || stale}
                        onChange={(e) => {
                          setExam(e.target.value)
                          clear()
                        }}
                      />
                    </label>
                    <label className="min-w-0 text-sm [overflow-wrap:anywhere]">
                      Revision buffer days
                      <input
                        className={field}
                        type="number"
                        min={0}
                        max={730}
                        value={buffer}
                        disabled={busy || stale}
                        onChange={(e) => {
                          setBuffer(e.target.value)
                          clear()
                        }}
                      />
                    </label>
                  </div>
                  <label className="flex gap-2 text-sm items-start">
                    <input
                      type="checkbox"
                      checked={attested}
                      disabled={busy || stale}
                      onChange={(e) => {
                        setAttested(e.target.checked)
                        setPrepared(null)
                        setApproval(false)
                      }}
                    />{' '}
                    I attest every selected whole allocation remains uncompleted, and the future
                    capacity and review reserves are my own estimates.
                  </label>
                  <Button disabled={!canPreview || busy} onClick={preview}>
                    Preview exact recovery
                  </Button>
                </>
              )}
              {prepared && (
                <section
                  aria-label="Recovery before and after"
                  className="space-y-2 rounded border border-line p-3 text-sm"
                >
                  <h3 className="font-medium">
                    {prepared.preview.ready ? 'Exact recovery fits' : 'Recovery blocked'}
                  </h3>
                  <p>
                    Before: {prepared.preview.total_moved_minutes} proposed whole minutes from
                    recorded past commitments. Past history remains.
                  </p>
                  <ul>
                    {prepared.preview.moves.map((m) => (
                      <li key={sourceKey(m)}>
                        {m.source_day} · {m.title}: {m.minutes} min → {m.destination_day}. Recorded
                        source focus:{' '}
                        {m.source_focus_seconds === null
                          ? 'Unknown'
                          : m.source_focus_seconds + ' sec'}{' '}
                        (not completion).
                      </li>
                    ))}
                  </ul>
                  <p className="font-medium">After (proposed only)</p>
                  {prepared.preview.destinations.map((d) => (
                    <div className="rounded border border-line p-2" key={d.day}>
                      <p>
                        {d.day} · {d.status}
                      </p>
                      <p>
                        Capacity {d.capacity_minutes ?? 'Unknown'} min · mock {d.mock_minutes} min ·
                        review {d.review_reserve_minutes ?? 'Unknown'} min · proposed{' '}
                        {d.requested_minutes} min.
                      </p>
                      <p>
                        Remaining {d.remaining_minutes ?? 'Unknown'} min · shortfall{' '}
                        {d.shortfall_minutes ?? 'Unknown'} min.
                      </p>
                      {d.status === 'collision' && (
                        <p>Existing commitment or recorded focus prevents this move.</p>
                      )}
                      {d.status === 'unknown' && <p>Capacity/reserve/focus evidence is unknown.</p>}
                    </div>
                  ))}
                  {prepared.preview.ready && (
                    <>
                      <label className="flex gap-2 items-start">
                        <input
                          type="checkbox"
                          checked={approval}
                          disabled={busy || stale}
                          onChange={(e) => setApproval(e.target.checked)}
                        />{' '}
                        I approve these exact destinations and preserved minute totals.
                      </label>
                      <Button
                        variant="primary"
                        disabled={!approval || busy || stale}
                        onClick={() =>
                          void run(async (alive) => {
                            const result = await api<Committed>('POST', PATH + '/confirm', {
                              ...prepared.request,
                              preview_digest: prepared.preview.preview_digest,
                              confirmed: true
                            })
                            if (
                              !result ||
                              !rev(result.revision) ||
                              result.revision === prepared.request.expected_revision ||
                              !validBatch(result.batch) ||
                              result.batch.moves.length !== prepared.preview.moves.length ||
                              !result.batch.moves.every(
                                (m, i) =>
                                  sameMove(m, prepared.preview.moves[i]) &&
                                  m.minutes === prepared.preview.moves[i].minutes &&
                                  m.source_snapshot_sha256 ===
                                    prepared.preview.moves[i].source_snapshot_sha256
                              ) ||
                              !Array.isArray(result.added_dates) ||
                              result.added_dates.length !== prepared.preview.destinations.length ||
                              !prepared.preview.destinations.every(
                                (d) =>
                                  result.added_dates.includes(d.day) &&
                                  result.batch.destinations[d.day] === d.draft?.preview_digest
                              )
                            )
                              throw Error('invalid committed recovery')
                            if (alive()) {
                              setPrepared(null)
                              setApproval(false)
                              setAttested(false)
                              setStale(true)
                              setMessage(
                                'Recovery confirmed. Refresh to view it and any withdrawal option.'
                              )
                            }
                          })
                        }
                      >
                        Confirm exact recovery
                      </Button>
                    </>
                  )}
                </section>
              )}
              {eligible.recoveries.length > 0 && (
                <section className="space-y-2 text-sm" aria-label="Saved recoveries">
                  <h3 className="font-medium">Saved recovery records</h3>
                  {eligible.recoveries.map(({ batch, can_withdraw }) => (
                    <div key={batch.id} className="rounded border border-line p-2">
                      <p>
                        {batch.moves.reduce((n, m) => n + m.minutes, 0)} min carried ·{' '}
                        {Object.keys(batch.destinations).join(', ')}
                      </p>
                      {can_withdraw ? (
                        withdrawId === batch.id ? (
                          <div className="flex flex-wrap gap-2">
                            <Button
                              variant="danger"
                              disabled={busy || stale}
                              onClick={() =>
                                void run(async (alive) => {
                                  const result = await api<Withdrawn>('POST', PATH + '/withdraw', {
                                    batch_id: batch.id,
                                    expected_revision: eligible.revision,
                                    confirmed: true
                                  })
                                  const expected = Object.keys(batch.destinations)
                                  if (
                                    !result ||
                                    !rev(result.revision) ||
                                    result.revision === eligible.revision ||
                                    !Array.isArray(result.removed_dates) ||
                                    result.removed_dates.length !== expected.length ||
                                    !expected.every((d) => result.removed_dates.includes(d))
                                  )
                                    throw Error('invalid withdrawal')
                                  if (alive()) {
                                    setWithdrawId(null)
                                    setStale(true)
                                    setMessage(
                                      'Recovery withdrawn. The original dated plans remain. Refresh to view current sources.'
                                    )
                                  }
                                })
                              }
                            >
                              Confirm whole withdrawal
                            </Button>
                            <Button disabled={busy} onClick={() => setWithdrawId(null)}>
                              Keep recovery
                            </Button>
                          </div>
                        ) : (
                          <Button disabled={busy || stale} onClick={() => setWithdrawId(batch.id)}>
                            Withdraw recovery
                          </Button>
                        )
                      ) : (
                        <p className="text-muted">
                          Cannot withdraw after destination day or with recorded/unknown focus.
                        </p>
                      )}
                    </div>
                  ))}
                </section>
              )}
            </>
          )}
          <p className="text-xs text-muted">
            No automatic plan, completion credit, study time or exam score. Ordinary existing plans
            are never replaced.
          </p>
        </>
      )}
    </Card>
  )
}
