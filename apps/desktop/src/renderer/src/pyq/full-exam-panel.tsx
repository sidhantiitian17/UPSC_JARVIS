import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { useGate } from '../gate/gate-host'
import manifest from './booklet-manifest.json'

const base = '/pyq/full-exams'
const letters = ['a', 'b', 'c', 'd'] as const
const seriesLabels = ['A', 'B', 'C', 'D'] as const
const inputClass = 'min-h-10 min-w-0 rounded-md border border-line bg-app-bg px-2'
type Choice = (typeof letters)[number] | null
type Series = (typeof seriesLabels)[number]
type Paper = 'gs-paper-1' | 'csat'
type Spec = {
  year: number
  paper: Paper
  series: Series
  question_count: number
  duration_seconds: number
  correct_points: string
  wrong_deduction: string
}
type Preview = {
  can_start: boolean
  eligible: number
  expected: number
  preview_id: string
  reason: string | null
}
type Result = {
  correct: number
  incorrect: number
  skipped: number
  points: string
  max_points: string
}
type Run = {
  run_id: string
  version: number
  spec: Spec
  expires_at: string
  status: 'active' | 'finished' | 'timed_out' | 'invalidated'
  blocked_reason: string | null
  result: Result | null
  items: {
    position: number
    number: number
    page: number
    stem: string
    options: string[]
    choice: Choice
  }[]
}
type Edit = { run_id: string; version: number; position: number; choice: Choice }
type Strategy = {
  status: 'insufficient_history' | 'hypothetical'
  editions: number
  attempted: number
  correct: number
  a_expected_points?: string
  b_expected_points?: string
  difference?: string
}

function describe(error: unknown): string {
  if (error instanceof ApiError) {
    const detail = (error.body as { detail?: unknown } | null)?.detail
    if (typeof detail === 'string') return detail
  }
  return 'Could not update the local full paper. Reload it and try again.'
}

function paperOf(id: string): Paper {
  return id.startsWith('cs') ? 'csat' : 'gs-paper-1'
}

function FullExamWorkspace({ onBack }: { onBack: () => void }): React.JSX.Element {
  const [edition, setEdition] = useState('gs25')
  const [series, setSeries] = useState<Series>('A')
  const [duration, setDuration] = useState('120')
  const [reward, setReward] = useState('2')
  const [deduction, setDeduction] = useState('2/3')
  const [preview, setPreview] = useState<{ key: string; receipt: Preview } | null>(null)
  const [run, setRun] = useState<Run | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [position, setPosition] = useState(1)
  const [finishOpen, setFinishOpen] = useState(false)
  const [now, setNow] = useState(Date.now)
  const [strategy, setStrategy] = useState<Strategy | null>(null)
  const [attemptA, setAttemptA] = useState('60')
  const [attemptB, setAttemptB] = useState('70')
  const inFlight = useRef(false)
  const mounted = useRef(false)

  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  useEffect(() => {
    let alive = true
    api<Run | null>('GET', base + '/current').then(
      (saved) => {
        if (!alive) return
        setRun(saved)
        setPosition(saved?.items.find((item) => item.choice === null)?.position ?? 1)
        setLoaded(true)
      },
      (failure) => {
        if (alive) setError(describe(failure))
      }
    )
    return () => {
      alive = false
    }
  }, [])

  const paper = paperOf(edition)
  const spec: Spec = {
    year: 2000 + Number(edition.slice(2)),
    paper,
    series,
    question_count: paper === 'csat' ? 80 : 100,
    duration_seconds: 60 * Number(duration),
    correct_points: reward.trim(),
    wrong_deduction: deduction.trim()
  }
  const key = JSON.stringify(spec)
  const checked = preview?.key === key ? preview.receipt : undefined
  const active = run?.status === 'active'
  const deadline = active ? Date.parse(run.expires_at) : null
  const remaining =
    deadline !== null && Number.isFinite(deadline)
      ? Math.max(0, Math.ceil((deadline - now) / 1000))
      : 0
  const selected = run?.items.find((item) => item.position === position)
  const answered = run?.items.filter((item) => item.choice !== null).length ?? 0
  const setupValid =
    /^\d{1,3}$/.test(duration) &&
    Number(duration) > 0 &&
    Number(duration) <= 360 &&
    spec.correct_points.length > 0 &&
    spec.wrong_deduction.length > 0

  useEffect(() => {
    if (deadline === null) return
    const interval = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(interval)
  }, [deadline])

  async function request(action: () => Promise<void>): Promise<void> {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (failure) {
      if (mounted.current) setError(describe(failure))
    } finally {
      inFlight.current = false
      if (mounted.current) setBusy(false)
    }
  }

  function applyRun(saved: Run | null): void {
    if (!mounted.current) return
    setRun(saved)
    setPosition(saved?.items.find((item) => item.choice === null)?.position ?? 1)
    setFinishOpen(false)
    setNow(Date.now())
    setLoaded(true)
  }

  function editSetup(): void {
    setPreview(null)
    setError(null)
  }

  function nextEdition(next: string): void {
    if (paperOf(next) !== paper) {
      setReward(paperOf(next) === 'csat' ? '5/2' : '2')
      setDeduction(paperOf(next) === 'csat' ? '5/6' : '2/3')
    }
    setEdition(next)
    editSetup()
  }

  const reload = (): void => {
    void request(async () => applyRun(await api<Run | null>('GET', base + '/current')))
  }

  const check = (): void => {
    if (!setupValid || !loaded || inFlight.current) return
    setPreview(null)
    void request(async () => {
      const receipt = await api<Preview>('POST', base + '/preview', spec, false)
      if (mounted.current) setPreview({ key, receipt })
    })
  }

  const start = (): void => {
    if (!checked?.can_start || inFlight.current) return
    setPreview(null)
    void request(async () =>
      applyRun(await api<Run>('POST', base, { ...spec, preview_id: checked.preview_id }, false))
    )
  }

  function choose(choice: Choice): void {
    if (!active || !selected || run.blocked_reason || remaining <= 0) return
    void request(async () => {
      const edit = await api<Edit>(
        'PUT',
        `${base}/${encodeURIComponent(run.run_id)}/choices/${selected.position}`,
        { choice, expected_version: run.version },
        false
      )
      if (!mounted.current) return
      setRun((latest) =>
        latest?.run_id === edit.run_id &&
        latest.status === 'active' &&
        edit.version === latest.version + 1 &&
        edit.position === selected.position
          ? {
              ...latest,
              version: edit.version,
              items: latest.items.map((item) =>
                item.position === edit.position ? { ...item, choice: edit.choice } : item
              )
            }
          : latest
      )
    })
  }

  function finish(): void {
    if (!active || !finishOpen) return
    void request(async () =>
      applyRun(
        await api<Run>('POST', `${base}/${encodeURIComponent(run.run_id)}/finish`, undefined, false)
      )
    )
  }

  function compare(): void {
    if (!run || run.status === 'active') return
    const a = Number(attemptA)
    const b = Number(attemptB)
    if (
      ![attemptA, attemptB].every((value) => /^\d{1,3}$/.test(value)) ||
      [a, b].some((value) => value > run.spec.question_count)
    ) {
      setError('Use whole attempt counts within this paper.')
      return
    }
    setStrategy(null)
    void request(async () => {
      const receipt = await api<Strategy>(
        'POST',
        base + '/strategy',
        {
          ...run.spec,
          attempts_a: a,
          attempts_b: b
        },
        false
      )
      if (mounted.current) setStrategy(receipt)
    })
  }

  return (
    <section aria-label="Full Prelims mock" className="flex max-w-3xl flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3 border-b border-line pb-3">
        <Button onClick={onBack} disabled={busy}>
          Back to PYQs
        </Button>
        <h1 className="text-xl font-semibold">Full Prelims mock</h1>
        {active && (
          <time className="ml-auto tabular-nums" aria-label="Time remaining">
            {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}
          </time>
        )}
      </header>
      <p className="text-sm text-muted">
        Your local paper and owner-confirmed key. Results are practice scores, not predictions.
      </p>
      {!loaded && !error && <p role="status">Checking your saved paper…</p>}
      {error && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
          <Button disabled={busy} onClick={reload}>
            Reload saved paper
          </Button>
        </div>
      )}
      {loaded && !run && (
        <fieldset disabled={busy} className="grid gap-3 rounded-lg border border-line p-4">
          <legend className="px-1 font-semibold">Paper and marking</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-sm">
              Booklet
              <select
                className={inputClass}
                value={edition}
                onChange={(event) => nextEdition(event.target.value)}
              >
                {manifest.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              Series
              <select
                className={inputClass}
                value={series}
                onChange={(event) => {
                  setSeries(event.target.value as Series)
                  editSetup()
                }}
              >
                {seriesLabels.map((label) => (
                  <option key={label}>{label}</option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              Duration (minutes)
              <input
                className={inputClass}
                inputMode="numeric"
                maxLength={3}
                value={duration}
                onChange={(event) => {
                  setDuration(event.target.value)
                  editSetup()
                }}
              />
            </label>
            <label className="grid gap-1 text-sm">
              Correct points
              <input
                className={inputClass}
                maxLength={9}
                value={reward}
                onChange={(event) => {
                  setReward(event.target.value)
                  editSetup()
                }}
              />
            </label>
            <label className="grid gap-1 text-sm">
              Wrong deduction
              <input
                className={inputClass}
                maxLength={9}
                value={deduction}
                onChange={(event) => {
                  setDeduction(event.target.value)
                  editSetup()
                }}
              />
            </label>
          </div>
          <p className="text-sm text-muted">
            Exact fractions such as 2/3 work. A skipped question earns zero.
          </p>
          <p className="text-sm text-muted">
            Prepare missing questions in Repair queue and apply the complete series in Official
            answer key. Viewing a booklet alone does not mark it ready.
          </p>
          {checked && (
            <div role="status" className="border-t border-line pt-2 text-sm">
              <p>
                {checked.eligible} of {checked.expected} questions checked.
              </p>
              {checked.reason && <p>{checked.reason}</p>}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button disabled={!setupValid || busy} onClick={check}>
              Check local paper
            </Button>
            <Button variant="primary" disabled={!checked?.can_start || busy} onClick={start}>
              Start timed paper
            </Button>
          </div>
        </fieldset>
      )}
      {active && (
        <>
          <div className="flex flex-wrap gap-3 text-sm">
            <span>
              {answered} / {run.spec.question_count} answered
            </span>
            <span>
              +{run.spec.correct_points} correct; −{run.spec.wrong_deduction} wrong
            </span>
          </div>
          {run.blocked_reason && (
            <p role="alert">{run.blocked_reason} The score will be withheld.</p>
          )}
          {remaining === 0 && (
            <p role="status">Time is up. Finish to score only your saved answers.</p>
          )}
          {selected && (
            <div className="grid gap-3 rounded-lg border border-line p-4">
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-2 text-sm">
                  Question
                  <select
                    className={inputClass}
                    value={position}
                    disabled={busy}
                    onChange={(event) => {
                      setPosition(Number(event.target.value))
                    }}
                  >
                    {run.items.map((item) => (
                      <option key={item.position} value={item.position}>
                        {item.number}
                        {item.choice !== null ? ' (saved)' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <span className="text-sm text-muted">Booklet page {selected.page}</span>
              </div>
              <p className="whitespace-pre-wrap leading-relaxed">{selected.stem}</p>
              {selected.options.map((option, index) => (
                <Button
                  key={letters[index]}
                  aria-pressed={selected.choice === letters[index]}
                  variant={selected.choice === letters[index] ? 'primary' : 'secondary'}
                  className="h-auto justify-start whitespace-normal py-2 text-left"
                  disabled={busy || remaining === 0 || Boolean(run.blocked_reason)}
                  onClick={() => choose(letters[index])}
                >
                  {letters[index].toUpperCase()}. {option}
                </Button>
              ))}
              <div className="flex flex-wrap gap-2 border-t border-line pt-2">
                <Button disabled={busy || position <= 1} onClick={() => setPosition(position - 1)}>
                  Previous
                </Button>
                <Button
                  disabled={busy || position >= run.items.length}
                  onClick={() => setPosition(position + 1)}
                >
                  Next
                </Button>
                <Button
                  disabled={
                    busy ||
                    remaining === 0 ||
                    selected.choice === null ||
                    Boolean(run.blocked_reason)
                  }
                  onClick={() => choose(null)}
                >
                  Clear choice
                </Button>
              </div>
            </div>
          )}
          {finishOpen ? (
            <div
              role="group"
              aria-label="Confirm paper finish"
              className="flex flex-wrap items-center gap-2"
            >
              <p className="text-sm">Finishing locks your saved choices.</p>
              <Button variant="primary" disabled={busy} onClick={finish}>
                Confirm finish
              </Button>
              <Button disabled={busy} onClick={() => setFinishOpen(false)}>
                Keep paper open
              </Button>
            </div>
          ) : (
            <Button className="self-start" disabled={busy} onClick={() => setFinishOpen(true)}>
              Finish paper
            </Button>
          )}
        </>
      )}
      {run && !active && (
        <>
          <div className="grid gap-2 border-y border-line py-3">
            {run.result ? (
              <>
                <h2 className="font-semibold">Practice score</h2>
                <p className="text-2xl tabular-nums">
                  {run.result.points} / {run.result.max_points}
                </p>
                <p className="text-sm">
                  {run.result.correct} correct, {run.result.incorrect} wrong, {run.result.skipped}{' '}
                  skipped
                </p>
              </>
            ) : (
              <p role="status">No score. {run.blocked_reason}</p>
            )}
          </div>
          <fieldset disabled={busy} className="grid gap-2 rounded-lg border border-line p-3">
            <legend className="px-1 font-semibold">Compare attempt strategies</legend>
            <p className="text-sm text-muted">
              Hypothetical only, not a prediction. Uses the first still-valid result per year with
              the same paper and marking.
            </p>
            <div className="flex flex-wrap items-end gap-2">
              <label className="grid gap-1 text-sm">
                Attempts A
                <input
                  className={inputClass + ' w-24'}
                  inputMode="numeric"
                  maxLength={3}
                  value={attemptA}
                  onChange={(event) => {
                    setAttemptA(event.target.value)
                    setStrategy(null)
                  }}
                />
              </label>
              <label className="grid gap-1 text-sm">
                Attempts B
                <input
                  className={inputClass + ' w-24'}
                  inputMode="numeric"
                  maxLength={3}
                  value={attemptB}
                  onChange={(event) => {
                    setAttemptB(event.target.value)
                    setStrategy(null)
                  }}
                />
              </label>
              <Button onClick={compare}>Compare attempt counts</Button>
            </div>
            {strategy && (
              <div role="status" className="text-sm">
                {strategy.status === 'insufficient_history' ? (
                  <p>
                    Not enough comparable history: {strategy.editions} paper editions,{' '}
                    {strategy.attempted} answered questions. Need at least two editions and 20
                    answered questions.
                  </p>
                ) : (
                  <>
                    <p>
                      {strategy.correct} correct out of {strategy.attempted} answered across{' '}
                      {strategy.editions} editions.
                    </p>
                    <p>
                      Hypothetical points: {strategy.a_expected_points} vs{' '}
                      {strategy.b_expected_points}. Difference: {strategy.difference}.
                    </p>
                  </>
                )}
              </div>
            )}
          </fieldset>
          <Button
            className="self-start"
            disabled={busy}
            onClick={() => {
              setRun(null)
              setStrategy(null)
              editSetup()
            }}
          >
            Prepare another paper
          </Button>
        </>
      )}
    </section>
  )
}

export function FullExamPanel({ onBack }: { onBack: () => void }): React.JSX.Element {
  const { privacyPending, privacyUncertain, privacyRevision } = useGate()
  if (privacyPending || privacyUncertain) {
    return <p role="status">Saved full papers are unavailable while Study history changes.</p>
  }
  return <FullExamWorkspace key={privacyRevision} onBack={onBack} />
}
