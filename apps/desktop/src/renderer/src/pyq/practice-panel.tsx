import { ReportWrong } from '../screens/platform-status'
import { useEffect, useState } from 'react'
import {
  ApiError,
  finishPyqPractice,
  savePyqMistake,
  type PyqMistakeType,
  type PyqConfidencePct,
  type PyqPractice,
  type PyqPracticeChoice,
  type PyqPracticeHandoff,
  type PyqPracticeResult
} from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { WeakFoundation } from '../foundations/weak-foundation'
import { usePyqPracticeText } from '../i18n/screens/pyq-practice'
import { PracticeSourcePanel } from './practice-source-panel'
import { DistractorNotes } from './distractor-notes'
import { WordingCues } from './trap-lab'

const choices = ['a', 'b', 'c', 'd'] as const
const probabilities = [25, 50, 75, 90, 100] as const
const kinds: PyqMistakeType[] = ['conceptual', 'revision', 'silly', 'over_elimination']

type PracticeMessage = { key: 'attemptError' } | { detail: string }
function explain(error: unknown): PracticeMessage | null {
  if (error instanceof ApiError) {
    const detail = (error.body as { detail?: unknown } | null)?.detail
    if (typeof detail === 'string') return detail ? { detail } : null
  }
  return { key: 'attemptError' }
}

export function PracticePanel({
  attempt,
  initialResult = null,
  onFinished,
  onThreePass,
  backLabel,
  onBack
}: {
  attempt: PyqPractice
  initialResult?: PyqPracticeResult | null
  onFinished?: () => void
  onThreePass?: (attempt: PyqPractice) => void
  backLabel?: string
  onBack: () => void
}): React.JSX.Element {
  const text = usePyqPracticeText()
  const deadline = Date.parse(attempt.expires_at)
  const [now, setNow] = useState(Date.now)
  const [chosen, setChosen] = useState<PyqPracticeChoice>(null)
  const [confidence, setConfidence] = useState<PyqConfidencePct | ''>('')
  const [result, setResult] = useState<PyqPracticeResult | null>(initialResult)
  const [mistake, setMistake] = useState<PyqMistakeType | ''>('')
  const [handoff, setHandoff] = useState<PyqPracticeHandoff | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<PracticeMessage | null>(null)
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000))

  useEffect(() => {
    if (result) return
    const timer = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(timer)
  }, [result])

  async function complete(choice: PyqPracticeChoice): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      setResult(
        await finishPyqPractice(
          attempt.attempt_id,
          choice,
          choice && confidence ? confidence : undefined
        )
      )
      onFinished?.()
    } catch (e) {
      setError(explain(e))
    } finally {
      setBusy(false)
    }
  }

  async function addReview(): Promise<void> {
    if (!mistake) return
    setBusy(true)
    setError(null)
    try {
      setHandoff(await savePyqMistake(attempt.attempt_id, mistake))
    } catch (e) {
      setError(explain(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="max-w-3xl">
      <section aria-label={text('practice')} className="flex flex-col gap-4">
        <header className="flex flex-wrap items-center gap-3">
          <Button disabled={busy} onClick={onBack}>
            {backLabel === 'Back to three-pass plan'
              ? text('backThreePass')
              : (backLabel ?? text('backQuestions'))}
          </Button>
          <h2 className="font-semibold">
            {text('practiceHeading', {
              year: attempt.year,
              paper: attempt.paper === 'csat' ? 'CSAT' : 'GS-I',
              number: attempt.number
            })}
          </h2>
          {!result && (
            <time aria-label={text('timeRemaining')} className="ml-auto font-mono tabular-nums">
              {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
            </time>
          )}
        </header>

        <p className="text-sm text-muted">{text('intro')}</p>
        <ReportWrong
          key={attempt.question_id}
          kind="pyq"
          target={attempt.question_id}
          disabled={busy}
          onReported={onBack}
        />
        {attempt.resumed && (
          <p role="status" className="text-sm text-muted">
            {text('resumed')}
          </p>
        )}
        <fieldset
          disabled={busy || result !== null || seconds === 0}
          className="flex flex-col gap-2"
        >
          <legend className="mb-2 whitespace-pre-wrap font-semibold">{attempt.stem}</legend>
          {attempt.options.map((option, i) => (
            <label
              key={choices[i]}
              className="flex items-start gap-2 rounded-lg border border-line p-2"
            >
              <input
                type="radio"
                name="practice-choice"
                checked={(result ? result.choice : chosen) === choices[i]}
                onChange={() => {
                  setChosen(choices[i])
                  setConfidence('')
                }}
                className="mt-1"
              />
              <span>
                {choices[i]?.toUpperCase()}. {option}
              </span>
            </label>
          ))}
        </fieldset>
        {!result && (
          <label className="flex flex-col gap-1 text-sm">
            {text('confidence')}
            <select
              className="min-h-10 max-w-xs rounded-lg border border-line bg-app-bg px-2"
              disabled={busy || chosen === null || seconds === 0}
              value={confidence}
              onChange={(e) =>
                setConfidence(e.target.value ? (Number(e.target.value) as PyqConfidencePct) : '')
              }
            >
              <option value="">{text('noEstimate')}</option>
              {probabilities.map((p) => (
                <option key={p} value={p}>
                  {text('likely', { pct: p })}
                </option>
              ))}
            </select>
          </label>
        )}
        {attempt.source_url ? (
          <p className="break-all text-sm text-muted">
            {attempt.page
              ? text('paperSourcePage', { page: attempt.page, url: attempt.source_url })
              : text('paperSource', { url: attempt.source_url })}
          </p>
        ) : (
          <p className="text-sm text-muted">{text('missingPaper')}</p>
        )}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {'detail' in error ? error.detail : text(error.key)}
          </p>
        )}
        {!result && (
          <div className="flex flex-wrap gap-2">
            {seconds > 0 && (
              <Button
                variant="primary"
                disabled={busy || chosen === null}
                onClick={() => void complete(chosen)}
              >
                {text('submit')}
              </Button>
            )}
            <Button disabled={busy} onClick={() => void complete(null)}>
              {text(seconds === 0 ? 'timeout' : 'skip')}
            </Button>
          </div>
        )}
        {result && (
          <p role="status" className="font-semibold">
            {text(result.outcome)}
            {result.correct_choice &&
              ` ${text('ownerAnswer', { letter: result.correct_choice.toUpperCase() })}`}
          </p>
        )}
        {(result?.outcome === 'correct' || result?.outcome === 'incorrect') && (
          <PracticeSourcePanel attemptId={attempt.attempt_id} questionId={attempt.question_id} />
        )}
        {onThreePass &&
          attempt.paper === 'gs-paper-1' &&
          (result?.outcome === 'correct' || result?.outcome === 'incorrect') && (
            <div>
              <Button onClick={() => onThreePass(attempt)}>{text('openThreePass')}</Button>
            </div>
          )}
        {(result?.outcome === 'correct' || result?.outcome === 'incorrect') && (
          <DistractorNotes key={attempt.attempt_id} attemptId={attempt.attempt_id} />
        )}
        {result && <WordingCues attemptId={attempt.attempt_id} />}
        {result?.outcome === 'incorrect' && (
          <WeakFoundation source="pyq" id={attempt.question_id} />
        )}
        {result?.confidence_pct != null && (
          <p className="text-sm text-muted">
            {text('recordedConfidence', { pct: result.confidence_pct })}
          </p>
        )}
        {result?.outcome === 'incorrect' && !handoff && (
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-sm">
              {text('mistake')}
              <select
                value={mistake}
                disabled={busy}
                onChange={(e) => setMistake(e.target.value as PyqMistakeType | '')}
                className="min-h-10 min-w-40 rounded-lg border border-line bg-app-bg px-2"
              >
                <option value="">{text('chooseMistake')}</option>
                {kinds.map((id) => (
                  <option key={id} value={id}>
                    {text(id)}
                  </option>
                ))}
              </select>
            </label>
            <Button disabled={busy || !mistake} onClick={() => void addReview()}>
              {text('addMistake')}
            </Button>
          </div>
        )}
        {handoff && (
          <p role="status" className="text-sm text-muted">
            {text(handoff.card_id === null ? 'deletedReview' : 'addedReview')}
          </p>
        )}
      </section>
    </Card>
  )
}
