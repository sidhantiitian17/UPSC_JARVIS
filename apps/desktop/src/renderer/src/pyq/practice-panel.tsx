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
import { PracticeSourcePanel } from './practice-source-panel'
import { DistractorNotes } from './distractor-notes'
import { WordingCues } from './trap-lab'

const choices = ['a', 'b', 'c', 'd'] as const
const probabilities = [25, 50, 75, 90, 100] as const
const kinds: Record<PyqMistakeType, string> = {
  conceptual: 'Concept gap',
  revision: 'Recall or revision gap',
  silly: 'Avoidable reading or arithmetic slip',
  over_elimination: 'Wrong elimination'
}
const outcomes: Record<PyqPracticeResult['outcome'], string> = {
  correct: 'Correct for this local practice answer.',
  incorrect: 'Incorrect for this local practice answer.',
  unscored: 'Saved as unscored. There is no verified owner answer for this question.',
  skipped: 'Skipped. No score was recorded.',
  expired: 'Time was up. No score was recorded.',
  stale: 'The question or answer changed. Start a new attempt. No score was recorded.'
}

function explain(error: unknown): string {
  if (error instanceof ApiError) {
    const detail = (error.body as { detail?: unknown } | null)?.detail
    if (typeof detail === 'string') return detail
  }
  return 'Could not save the attempt. Try again when the local service is running.'
}

export function PracticePanel({
  attempt,
  initialResult = null,
  onFinished,
  onThreePass,
  backLabel = 'Back to questions',
  onBack
}: {
  attempt: PyqPractice
  initialResult?: PyqPracticeResult | null
  onFinished?: () => void
  onThreePass?: (attempt: PyqPractice) => void
  backLabel?: string
  onBack: () => void
}): React.JSX.Element {
  const deadline = Date.parse(attempt.expires_at)
  const [now, setNow] = useState(Date.now)
  const [chosen, setChosen] = useState<PyqPracticeChoice>(null)
  const [confidence, setConfidence] = useState<PyqConfidencePct | ''>('')
  const [result, setResult] = useState<PyqPracticeResult | null>(initialResult)
  const [mistake, setMistake] = useState<PyqMistakeType | ''>('')
  const [handoff, setHandoff] = useState<PyqPracticeHandoff | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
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
      <section aria-label="Timed PYQ practice" className="flex flex-col gap-4">
        <header className="flex flex-wrap items-center gap-3">
          <Button disabled={busy} onClick={onBack}>
            {backLabel}
          </Button>
          <h2 className="font-semibold">
            Timed practice · {attempt.year} Prelims {attempt.paper === 'csat' ? 'CSAT' : 'GS-I'} · Q
            {attempt.number}
          </h2>
          {!result && (
            <time aria-label="Time remaining" className="ml-auto font-mono tabular-nums">
              {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
            </time>
          )}
        </header>

        <p className="text-sm text-muted">
          Two minutes. An owner-confirmed answer can give a practice verdict. This is not an
          official score.
        </p>
        <ReportWrong
          key={attempt.question_id}
          kind="pyq"
          target={attempt.question_id}
          disabled={busy}
          onReported={onBack}
        />
        {attempt.resumed && (
          <p role="status" className="text-sm text-muted">
            Resumed your unfinished attempt. The original deadline still applies.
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
            Confidence before reveal (optional)
            <select
              className="min-h-10 max-w-xs rounded-lg border border-line bg-app-bg px-2"
              disabled={busy || chosen === null || seconds === 0}
              value={confidence}
              onChange={(e) =>
                setConfidence(e.target.value ? (Number(e.target.value) as PyqConfidencePct) : '')
              }
            >
              <option value="">No estimate</option>
              {probabilities.map((p) => (
                <option key={p} value={p}>
                  {p}% likely correct
                </option>
              ))}
            </select>
          </label>
        )}
        {attempt.source_url ? (
          <p className="break-all text-sm text-muted">
            Recorded paper source{attempt.page ? `, page ${attempt.page}` : ''}:{' '}
            {attempt.source_url}
          </p>
        ) : (
          <p className="text-sm text-muted">An official-format paper reference was not recorded.</p>
        )}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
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
                Submit practice answer
              </Button>
            )}
            <Button disabled={busy} onClick={() => void complete(null)}>
              {seconds === 0 ? 'Record timeout' : 'Skip question'}
            </Button>
          </div>
        )}
        {result && (
          <p role="status" className="font-semibold">
            {outcomes[result.outcome]}
            {result.correct_choice &&
              ` Owner-confirmed answer: ${result.correct_choice.toUpperCase()}.`}
          </p>
        )}
        {(result?.outcome === 'correct' || result?.outcome === 'incorrect') && (
          <PracticeSourcePanel attemptId={attempt.attempt_id} questionId={attempt.question_id} />
        )}
        {onThreePass &&
          attempt.paper === 'gs-paper-1' &&
          (result?.outcome === 'correct' || result?.outcome === 'incorrect') && (
            <div>
              <Button onClick={() => onThreePass(attempt)}>Open three-pass plan</Button>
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
          <p className="text-sm text-muted">Recorded confidence: {result.confidence_pct}%</p>
        )}
        {result?.outcome === 'incorrect' && !handoff && (
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-sm">
              Mistake type
              <select
                value={mistake}
                disabled={busy}
                onChange={(e) => setMistake(e.target.value as PyqMistakeType | '')}
                className="min-h-10 min-w-40 rounded-lg border border-line bg-app-bg px-2"
              >
                <option value="">Choose a mistake type</option>
                {Object.entries(kinds).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <Button disabled={busy || !mistake} onClick={() => void addReview()}>
              Add mistake to Review
            </Button>
          </div>
        )}
        {handoff && (
          <p role="status" className="text-sm text-muted">
            {handoff.card_id === null
              ? 'The Review card was deleted. Start a new attempt to add it again.'
              : 'Added to your review queue. It will appear when due.'}
          </p>
        )}
      </section>
    </Card>
  )
}
