import { useEffect, useState } from 'react'
import {
  ApiError,
  getThreePass,
  enrollThreePass,
  findPracticeSources,
  confirmThreePassSource,
  confirmThreePassAnalysis,
  openThreePass,
  resetThreePass,
  type ThreePassPlan,
  type CheckedPyqPassage,
  type PyqPractice
} from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { PracticePanel } from './practice-panel'
import { WordingCues } from './trap-lab'

const labels: Record<ThreePassPlan['stage'], string> = {
  baseline: 'Pass 1 recorded — review a local reading candidate',
  source_confirmed: 'Source confirmed — open the second solve when ready',
  second_open: 'Pass 2 in progress',
  second_failed: 'Pass 2 did not produce a current scored receipt',
  second_complete: 'Pass 2 recorded — review the wording and add your analysis',
  trap_confirmed: 'Analysis confirmed — open the third solve when ready',
  third_open: 'Pass 3 in progress',
  third_failed: 'Pass 3 did not produce a current scored receipt',
  complete: 'Three distinct scored local solves recorded',
  invalidated: 'Question revision changed or a receipt is no longer current',
  source_unavailable: 'Source proof unavailable — review your PDF edition',
  analysis_unavailable: 'Analysis evidence changed — reset or review the plan',
  clock_blocked: 'Device clock is behind a recorded milestone'
}

function DelayField({
  label,
  value,
  onChange
}: {
  label: string
  value: string
  onChange: (v: string) => void
}): React.JSX.Element {
  return (
    <label className="flex flex-col gap-1 text-sm">
      {label}
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="min-h-10 rounded-lg border border-line bg-app-bg px-2"
      >
        <option value="">Choose delay</option>
        <option value="0">0 hours (separate attempt today)</option>
        <option value="24">24 hours</option>
        <option value="48">48 hours</option>
        <option value="72">72 hours</option>
      </select>
    </label>
  )
}

function reason(error: unknown): string {
  if (error instanceof ApiError) {
    const detail = (error.body as { detail?: unknown } | null)?.detail
    if (typeof detail === 'string') return detail
  }
  return 'Could not update this local progression. Refresh and try again.'
}

export function ThreePassPanel({
  questionId,
  baselineId,
  onBack
}: {
  questionId: string
  baselineId?: string
  onBack: () => void
}): React.JSX.Element {
  const [plan, setPlan] = useState<ThreePassPlan | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [candidates, setCandidates] = useState<CheckedPyqPassage[] | null>(null)
  const [selected, setSelected] = useState<CheckedPyqPassage | null>(null)
  const [sourceConfirmed, setSourceConfirmed] = useState(false)
  const [delay, setDelay] = useState('')
  const [note, setNote] = useState('')
  const [analysisConfirmed, setAnalysisConfirmed] = useState(false)
  const [resetConfirmed, setResetConfirmed] = useState(false)
  const [attempt, setAttempt] = useState<PyqPractice | null>(null)

  useEffect(() => {
    let live = true
    getThreePass(questionId)
      .then((next) => {
        if (next && next.question_id !== questionId) throw new Error('Wrong plan.')
        if (live) setPlan(next)
      })
      .catch((error) => {
        if (live) setError(reason(error))
      })
      .finally(() => {
        if (live) setLoaded(true)
      })
    return () => {
      live = false
    }
  }, [questionId])

  function clearDrafts(): void {
    setCandidates(null)
    setSelected(null)
    setSourceConfirmed(false)
    setDelay('')
    setNote('')
    setAnalysisConfirmed(false)
    setResetConfirmed(false)
  }

  async function act(operation: () => Promise<void>): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      await operation()
    } catch (err) {
      setError(reason(err))
      setCandidates(null)
      setSelected(null)
      setSourceConfirmed(false)
    } finally {
      setBusy(false)
    }
  }

  function accept(next: ThreePassPlan): void {
    if (next.question_id !== questionId) throw new Error('Wrong plan.')
    setPlan(next)
    clearDrafts()
  }

  function refresh(): Promise<void> {
    return act(async () => {
      const next = await getThreePass(questionId)
      if (next && next.question_id !== questionId) throw new Error('Wrong plan.')
      setPlan(next)
      clearDrafts()
      setLoaded(true)
    })
  }

  function loadCandidates(): Promise<void> {
    if (!plan) return Promise.resolve()
    return act(async () => {
      const result = await findPracticeSources(plan.baseline_attempt_id)
      if (result.attempt_id !== plan.baseline_attempt_id || result.question_id !== questionId)
        throw new Error('Wrong receipt.')
      setCandidates([...result.saved, ...result.suggestions])
      setSelected(null)
      setSourceConfirmed(false)
    })
  }

  function selectSource(): Promise<void> {
    if (!plan || !selected || delay === '' || !sourceConfirmed) return Promise.resolve()
    return act(async () =>
      accept(
        await confirmThreePassSource(plan.plan_id, {
          version: plan.version,
          confirmed: true,
          chunk_id: selected.chunk_id,
          book_sha256: selected.book_sha256,
          quote: selected.text,
          page: selected.page,
          char_start: selected.char_start,
          char_end: selected.char_end,
          delay_hours: Number(delay)
        })
      )
    )
  }

  function confirmAnalysis(): Promise<void> {
    if (!plan?.second_attempt_id || !note.trim() || delay === '' || !analysisConfirmed)
      return Promise.resolve()
    return act(async () =>
      accept(
        await confirmThreePassAnalysis(plan.plan_id, {
          version: plan.version,
          confirmed: true,
          second_attempt_id: plan.second_attempt_id!,
          note,
          delay_hours: Number(delay)
        })
      )
    )
  }

  function open(number: 2 | 3): Promise<void> {
    if (!plan) return Promise.resolve()
    return act(async () => {
      const next = await openThreePass(
        plan.plan_id,
        plan.version,
        number,
        plan.stage === 'second_failed' || plan.stage === 'third_failed'
      )
      if (next.attempt.question_id !== questionId) throw new Error('Wrong assigned question.')
      accept(next.plan)
      setAttempt(next.attempt)
    })
  }

  if (attempt)
    return (
      <PracticePanel
        key={attempt.attempt_id}
        attempt={attempt}
        backLabel="Back to three-pass plan"
        onBack={() => {
          setAttempt(null)
          void refresh()
        }}
      />
    )

  const secondAction =
    plan && ['source_confirmed', 'second_open', 'second_failed'].includes(plan.stage)
  const thirdAction = plan && ['trap_confirmed', 'third_open', 'third_failed'].includes(plan.stage)
  return (
    <section className="flex max-w-3xl flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <Button onClick={onBack}>Back to questions</Button>
        <h1 className="text-xl font-semibold">Three-pass local progression</h1>
      </header>
      <p className="text-sm text-muted">
        Three distinct local practice solves on the exact question; no learning proof, exam score,
        or extra XP. Delays are elapsed hours, not calendar reminders.
      </p>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {!loaded && <p role="status">Loading local plan…</p>}
      {loaded && !plan && (
        <Card className="flex flex-col gap-3">
          <p>No progression plan is enrolled for this exact question.</p>
          {baselineId ? (
            <Button
              disabled={busy}
              onClick={() => void act(async () => accept(await enrollThreePass(baselineId)))}
            >
              Enroll this receipt as pass 1
            </Button>
          ) : (
            <p className="text-sm text-muted">
              Complete a scored ordinary practice attempt and explicitly enroll it from its result.
            </p>
          )}
        </Card>
      )}
      {plan && (
        <>
          <Card className="flex flex-col gap-2">
            <p role="status" className="font-semibold">
              {labels[plan.stage]}
            </p>
            <p className="text-sm text-muted">
              Pass 1 receipt recorded. {plan.second_attempt_id ? 'Pass 2 attempt assigned. ' : ''}
              {plan.third_attempt_id ? 'Pass 3 attempt assigned.' : ''}
            </p>
            {plan.second_not_before && (
              <p className="text-sm">Pass 2 not before (UTC): {plan.second_not_before}</p>
            )}
            {plan.third_not_before && (
              <p className="text-sm">Pass 3 not before (UTC): {plan.third_not_before}</p>
            )}
          </Card>
          {plan.stage === 'baseline' && (
            <Card className="flex flex-col gap-3">
              <h2 className="font-semibold">Confirm your source mapping</h2>
              <p className="text-sm text-muted">
                These are lexical reading candidates, not answers. You must assess relevance
                yourself. The exact passage and PDF must match the indexed edition at confirmation.
              </p>
              <Button disabled={busy} onClick={() => void loadCandidates()}>
                Find source candidates
              </Button>
              {candidates && candidates.length === 0 && <p>No matching local passages.</p>}
              {candidates && candidates.length > 0 && (
                <fieldset className="flex flex-col gap-3">
                  <legend>Choose one reading candidate</legend>
                  {candidates.map((p) => (
                    <label
                      key={p.chunk_id}
                      className="flex flex-col gap-1 rounded-lg border border-line p-3"
                    >
                      <span className="flex gap-2 font-semibold">
                        <input
                          type="radio"
                          name="three-pass-source"
                          checked={selected?.chunk_id === p.chunk_id}
                          onChange={() => {
                            setSelected(p)
                            setSourceConfirmed(false)
                          }}
                        />
                        {p.title} · Page {p.page}
                      </span>
                      <span className="whitespace-pre-wrap text-sm">{p.text}</span>
                    </label>
                  ))}
                </fieldset>
              )}
              {selected && (
                <>
                  <DelayField label="Pass 2 delay" value={delay} onChange={setDelay} />
                  <label className="min-h-10 flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={sourceConfirmed}
                      onChange={(e) => setSourceConfirmed(e.target.checked)}
                    />{' '}
                    I reviewed this candidate and confirm its relevance.
                  </label>
                  <Button
                    disabled={busy || !sourceConfirmed || delay === ''}
                    onClick={() => void selectSource()}
                  >
                    Confirm source and delay
                  </Button>
                </>
              )}
            </Card>
          )}
          {plan.stage === 'second_complete' && plan.second_attempt_id && (
            <Card className="flex flex-col gap-3">
              <WordingCues attemptId={plan.second_attempt_id} />
              <label className="flex flex-col gap-1 text-sm">
                Private owner analysis
                <textarea
                  rows={4}
                  maxLength={1000}
                  value={note}
                  onChange={(e) => {
                    setNote(e.target.value)
                    setAnalysisConfirmed(false)
                  }}
                  className="rounded-lg border border-line bg-app-bg p-2"
                />
              </label>
              <DelayField label="Pass 3 delay" value={delay} onChange={setDelay} />
              <label className="min-h-10 flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={analysisConfirmed}
                  onChange={(e) => setAnalysisConfirmed(e.target.checked)}
                />{' '}
                I reviewed the wording and confirm my own analysis.
              </label>
              <Button
                disabled={busy || !note.trim() || !analysisConfirmed || delay === ''}
                onClick={() => void confirmAnalysis()}
              >
                Confirm analysis and delay
              </Button>
            </Card>
          )}
          {secondAction && (
            <div>
              <Button disabled={busy} onClick={() => void open(2)}>
                {plan.stage === 'second_open'
                  ? 'Resume pass 2'
                  : plan.stage === 'second_failed'
                    ? 'Retry failed pass 2'
                    : 'Open pass 2'}
              </Button>
            </div>
          )}
          {thirdAction && (
            <div>
              <Button disabled={busy} onClick={() => void open(3)}>
                {plan.stage === 'third_open'
                  ? 'Resume pass 3'
                  : plan.stage === 'third_failed'
                    ? 'Retry failed pass 3'
                    : 'Open pass 3'}
              </Button>
            </div>
          )}
          <Card className="flex flex-col gap-2">
            <p className="text-sm text-muted">
              Reset only removes this progression; ordinary attempts and saved questions remain.
            </p>
            <label className="min-h-10 flex items-center gap-2">
              <input
                type="checkbox"
                checked={resetConfirmed}
                onChange={(e) => setResetConfirmed(e.target.checked)}
              />{' '}
              Reset this plan
            </label>
            <Button
              disabled={busy || !resetConfirmed}
              onClick={() =>
                void act(async () => {
                  await resetThreePass(plan.plan_id, plan.version)
                  setPlan(null)
                  clearDrafts()
                })
              }
            >
              Reset progression
            </Button>
          </Card>
        </>
      )}
      <div>
        <Button disabled={busy} onClick={() => void refresh()}>
          Refresh plan
        </Button>
      </div>
    </section>
  )
}
