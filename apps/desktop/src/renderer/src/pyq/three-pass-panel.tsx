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
import { usePyqProgressionText } from '../i18n/screens/pyq-progression'
import { Card } from '../components/ui/card'
import { PracticePanel } from './practice-panel'
import { WordingCues } from './trap-lab'

function DelayField({
  label,
  value,
  onChange
}: {
  label: string
  value: string
  onChange: (v: string) => void
}): React.JSX.Element {
  const text = usePyqProgressionText()
  return (
    <label className="flex flex-col gap-1 text-sm">
      {label}
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="min-h-10 rounded-lg border border-line bg-app-bg px-2"
      >
        <option value="">{text('chooseDelay')}</option>
        <option value="0">{text('zeroHours')}</option>
        <option value="24">{text('hours', { hours: 24 })}</option>
        <option value="48">{text('hours', { hours: 48 })}</option>
        <option value="72">{text('hours', { hours: 72 })}</option>
      </select>
    </label>
  )
}

type PlanError = { key: 'planError' } | { detail: string }
function reason(error: unknown): PlanError | null {
  if (error instanceof ApiError) {
    const detail = (error.body as { detail?: unknown } | null)?.detail
    if (typeof detail === 'string') return detail ? { detail } : null
  }
  return { key: 'planError' }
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
  const text = usePyqProgressionText()
  const [plan, setPlan] = useState<ThreePassPlan | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<PlanError | null>(null)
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
        <Button onClick={onBack}>{text('backQuestions')}</Button>
        <h1 className="text-xl font-semibold">{text('threePass')}</h1>
      </header>
      <p className="text-sm text-muted">{text('threePassIntro')}</p>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {'detail' in error ? error.detail : text(error.key)}
        </p>
      )}
      {!loaded && <p role="status">{text('loadingPlan')}</p>}
      {loaded && !plan && (
        <Card className="flex flex-col gap-3">
          <p>{text('noPlan')}</p>
          {baselineId ? (
            <Button
              disabled={busy}
              onClick={() => void act(async () => accept(await enrollThreePass(baselineId)))}
            >
              {text('enroll')}
            </Button>
          ) : (
            <p className="text-sm text-muted">{text('enrollHelp')}</p>
          )}
        </Card>
      )}
      {plan && (
        <>
          <Card className="flex flex-col gap-2">
            <p role="status" className="font-semibold">
              {text(plan.stage)}
            </p>
            <p className="text-sm text-muted">
              {text('pass1')} {plan.second_attempt_id ? text('pass2Assigned') : ''}
              {plan.third_attempt_id ? text('pass3Assigned') : ''}
            </p>
            {plan.second_not_before && (
              <p className="text-sm">{text('pass2NotBefore', { time: plan.second_not_before })}</p>
            )}
            {plan.third_not_before && (
              <p className="text-sm">{text('pass3NotBefore', { time: plan.third_not_before })}</p>
            )}
          </Card>
          {plan.stage === 'baseline' && (
            <Card className="flex flex-col gap-3">
              <h2 className="font-semibold">{text('mapping')}</h2>
              <p className="text-sm text-muted">{text('mappingIntro')}</p>
              <Button disabled={busy} onClick={() => void loadCandidates()}>
                {text('candidates')}
              </Button>
              {candidates && candidates.length === 0 && <p>{text('noCandidates')}</p>}
              {candidates && candidates.length > 0 && (
                <fieldset className="flex flex-col gap-3">
                  <legend>{text('chooseCandidate')}</legend>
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
                        {text('titlePage', { title: p.title, page: p.page })}
                      </span>
                      <span className="whitespace-pre-wrap text-sm">{p.text}</span>
                    </label>
                  ))}
                </fieldset>
              )}
              {selected && (
                <>
                  <DelayField label={text('pass2Delay')} value={delay} onChange={setDelay} />
                  <label className="min-h-10 flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={sourceConfirmed}
                      onChange={(e) => setSourceConfirmed(e.target.checked)}
                    />{' '}
                    {text('sourceConsent')}
                  </label>
                  <Button
                    disabled={busy || !sourceConfirmed || delay === ''}
                    onClick={() => void selectSource()}
                  >
                    {text('confirmSource')}
                  </Button>
                </>
              )}
            </Card>
          )}
          {plan.stage === 'second_complete' && plan.second_attempt_id && (
            <Card className="flex flex-col gap-3">
              <WordingCues attemptId={plan.second_attempt_id} />
              <label className="flex flex-col gap-1 text-sm">
                {text('privateAnalysis')}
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
              <DelayField label={text('pass3Delay')} value={delay} onChange={setDelay} />
              <label className="min-h-10 flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={analysisConfirmed}
                  onChange={(e) => setAnalysisConfirmed(e.target.checked)}
                />{' '}
                {text('analysisConsent')}
              </label>
              <Button
                disabled={busy || !note.trim() || !analysisConfirmed || delay === ''}
                onClick={() => void confirmAnalysis()}
              >
                {text('confirmAnalysis')}
              </Button>
            </Card>
          )}
          {secondAction && (
            <div>
              <Button disabled={busy} onClick={() => void open(2)}>
                {text(
                  plan.stage === 'second_open'
                    ? 'resume2'
                    : plan.stage === 'second_failed'
                      ? 'retry2'
                      : 'open2'
                )}
              </Button>
            </div>
          )}
          {thirdAction && (
            <div>
              <Button disabled={busy} onClick={() => void open(3)}>
                {text(
                  plan.stage === 'third_open'
                    ? 'resume3'
                    : plan.stage === 'third_failed'
                      ? 'retry3'
                      : 'open3'
                )}
              </Button>
            </div>
          )}
          <Card className="flex flex-col gap-2">
            <p className="text-sm text-muted">{text('resetHelp')}</p>
            <label className="min-h-10 flex items-center gap-2">
              <input
                type="checkbox"
                checked={resetConfirmed}
                onChange={(e) => setResetConfirmed(e.target.checked)}
              />{' '}
              {text('resetConsent')}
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
              {text('reset')}
            </Button>
          </Card>
        </>
      )}
      <div>
        <Button disabled={busy} onClick={() => void refresh()}>
          {text('refresh')}
        </Button>
      </div>
    </section>
  )
}
