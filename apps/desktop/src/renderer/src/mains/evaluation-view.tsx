import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { problem } from './problem'

type Schemas = components['schemas']
export type Evaluation = Schemas['EvaluationOut']
type Check = Schemas['AnswerCheck']
type Score = Schemas['PracticeScore']

const DIMENSIONS: [Check['dimension'], string][] = [
  ['directive', 'What the question asks'],
  ['introduction', 'Introduction'],
  ['body', 'Body'],
  ['conclusion', 'Conclusion'],
  ['language', 'Language'],
  ['facts', 'Facts to verify'],
  ['diagram', 'Diagram or map'],
  ['word_limit', 'Word limit']
]
const STATUS: Record<Check['status'], string> = { ok: 'Found', look: 'Look again', info: 'Note' }
const POLL_MS = 2000

function Quote({
  text,
  paragraph
}: {
  text: string
  paragraph?: number | null
}): React.JSX.Element {
  return (
    <blockquote className="mt-1 border-l-2 border-line pl-3 text-muted whitespace-pre-line wrap-anywhere">
      {text}
      {paragraph != null && (
        <footer className="text-xs">Paragraph {paragraph} of your answer</footer>
      )}
    </blockquote>
  )
}

export function RemarkItem({ remark }: { remark: Schemas['Remark'] }): React.JSX.Element {
  return (
    <li>
      <p className="wrap-anywhere">
        <span className="font-semibold">
          {remark.kind === 'strength' ? 'AI: works well.' : 'AI: could be better.'}
        </span>{' '}
        {remark.comment}
      </p>
      <Quote text={remark.quote} paragraph={remark.paragraph} />
    </li>
  )
}

export function FactItem({ fact }: { fact: Schemas['FactFlag'] }): React.JSX.Element {
  return (
    <li>
      <p>
        <span className="font-semibold">AI is not sure.</span> {fact.text}
      </p>
      <Quote text={fact.quote} paragraph={fact.paragraph} />
    </li>
  )
}

function PracticeScore({ score }: { score: Score }): React.JSX.Element {
  return (
    <section aria-label="Practice score" className="rounded-lg border border-line p-3">
      <p>
        <span className="text-2xl font-semibold tabular-nums">
          {score.low === score.high ? score.low : `${score.low} to ${score.high}`}
        </span>{' '}
        out of 100 · practice score
      </p>
      <p className="mt-1 text-sm text-muted">
        Middle value {score.median}, from {score.passes} separate readings by AI with your rubric
        weights. This is not a UPSC mark.
        {score.deduction_pct > 0 &&
          ` Up to ${score.deduction_pct} points were taken off for late submission, as your rubric says.`}
      </p>
      {score.wide && (
        <p className="mt-1 text-sm">
          The readings differ a lot, so trust the remarks more than the number.
        </p>
      )}
      <details className="mt-2">
        <summary className="cursor-pointer text-sm font-semibold">Each criterion</summary>
        <table className="mt-2 w-full text-left text-sm">
          <thead>
            <tr>
              <th scope="col">Criterion</th>
              <th scope="col">Weight</th>
              <th scope="col">Rating, 0 to 4</th>
            </tr>
          </thead>
          <tbody>
            {score.criteria.map((c) => (
              <tr key={c.id} className="border-t border-line">
                <th scope="row" className="py-1 font-normal">
                  {c.title}
                </th>
                <td className="tabular-nums">{c.weight}</td>
                <td className="tabular-nums">
                  {c.low === c.high ? c.low : `${c.low} to ${c.high}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  )
}

/** Code checks and, when there are any, the AI remarks beside them. */
export function EvaluationView({ value }: { value: Evaluation }): React.JSX.Element {
  const { checks, feedback } = value
  return (
    <div className="flex flex-col gap-4">
      {feedback?.score && <PracticeScore score={feedback.score} />}
      {feedback && feedback.notes.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm">
          {feedback.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
      <ul className="flex flex-col gap-4">
        {DIMENSIONS.map(([id, title]) => (
          <li key={id} className="border-t border-line pt-3">
            <section aria-label={title}>
              <h4 className="font-semibold">{title}</h4>
              <ul className="mt-1 flex flex-col gap-3 text-sm">
                {feedback?.remarks
                  .filter((r) => r.dimension === id)
                  .map((r) => (
                    <RemarkItem key={`ai:${r.quote}`} remark={r} />
                  ))}
                {id === 'facts' &&
                  feedback?.facts.map((f) => <FactItem key={`fact:${f.quote}`} fact={f} />)}
                {checks.items
                  .filter((c) => c.dimension === id)
                  .map((c, i) => (
                    <li key={i}>
                      <p className="wrap-anywhere">
                        <span className="font-semibold">{STATUS[c.status]}.</span> {c.text}
                      </p>
                      {c.quote && <Quote text={c.quote} />}
                    </li>
                  ))}
              </ul>
            </section>
          </li>
        ))}
      </ul>
      <p className="text-sm text-muted">
        “Found”, “Look again” and “Note” come from counting and matching words on this PC, not from
        judging your points.
        {feedback && feedback.models.length > 0 && (
          <> AI remarks are by {feedback.models.join(', ')} and can be mistaken.</>
        )}
      </p>
    </div>
  )
}

/** Asks for AI feedback and follows it until it ends; `value` always holds the newest copy. */
export function EvaluationRunner({
  value,
  startPath,
  disabled,
  onChange
}: {
  value: Evaluation
  startPath: string
  disabled?: boolean
  onChange: (next: Evaluation) => void
}): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [tries, setTries] = useState(0)
  const change = useRef(onChange)
  useEffect(() => {
    change.current = onChange
  })
  const running = value.state === 'running'
  const { id } = value

  useEffect(() => {
    if (!running || id === null) return
    let current = true
    const timer = setTimeout(() => {
      api<Evaluation>('GET', `/mains/evaluations/${id}`)
        .then((next) => current && change.current(next))
        .catch(() => undefined)
        .finally(() => current && setTries((n) => n + 1)) // asks again after a failed read too
    }, POLL_MS)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [running, id, tries])

  const start = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      change.current(await api<Evaluation>('POST', startPath))
    } catch (e) {
      setError(problem(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-muted">
        AI feedback sends the question and the whole text to the AI you allowed in Settings, and
        nothing else. With study AI set to local, it stays on this PC.
      </p>
      <div>
        <Button
          type="button"
          variant="primary"
          disabled={disabled || busy || running}
          onClick={() => void start()}
        >
          {value.state === 'checks' || running ? 'Get AI feedback' : 'Get AI feedback again'}
        </Button>
      </div>
      {running && (
        <p role="status" className="text-sm">
          AI is reading: step {Math.min(value.steps_done + 1, value.steps_total)} of{' '}
          {value.steps_total}. You can leave this page; the result is saved.
        </p>
      )}
      {value.state === 'stopped' && (
        <p className="text-sm">The last AI feedback did not finish. You can start it again.</p>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  )
}

export function AnswerEvaluation({
  attemptId,
  disabled
}: {
  attemptId: number
  disabled: boolean
}): React.JSX.Element {
  const [value, setValue] = useState<Evaluation | null>(null)
  const [failed, setFailed] = useState(false)
  const [loadKey, setLoadKey] = useState(0)
  const path = `/mains/evaluations/attempts/${attemptId}`
  useEffect(() => {
    let current = true
    api<Evaluation>('GET', path)
      .then((next) => current && setValue(next))
      .catch(() => current && setFailed(true))
    return () => {
      current = false
    }
  }, [path, loadKey])
  return (
    <section
      aria-label="Feedback on this answer"
      className="mt-4 flex flex-col gap-4 rounded-lg border border-line p-3"
    >
      <h3 className="text-lg font-semibold">Feedback on this answer</h3>
      {value ? (
        <>
          <EvaluationRunner
            value={value}
            startPath={path}
            disabled={disabled}
            onChange={setValue}
          />
          <EvaluationView value={value} />
        </>
      ) : failed ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>The checks for this answer could not load.</span>
          <Button
            type="button"
            onClick={() => {
              setFailed(false)
              setLoadKey((n) => n + 1)
            }}
          >
            Load checks again
          </Button>
        </div>
      ) : (
        <p className="text-sm text-muted">Checking your answer…</p>
      )}
    </section>
  )
}
