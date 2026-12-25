import { useEffect, useState } from 'react'
import {
  ApiError,
  checkStatementRound,
  getStatementRound,
  type StatementReceipt,
  type StatementRound
} from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { countFromMarks, outcomeText, reasoningWarning, type StatementMark } from './statement-count'

function describe(error: unknown): string {
  if (error instanceof ApiError) {
    const message = (error.body as { detail?: unknown } | null)?.detail
    if (typeof message === 'string') return message
  }
  return 'Statement round load nahi hua. Try again.'
}

export function StatementCountPanel({ onBack }: { onBack: () => void }): React.JSX.Element {
  const [variant, setVariant] = useState(0)
  const [round, setRound] = useState<StatementRound | null>(null)
  const [marks, setMarks] = useState<StatementMark[]>([])
  const [choice, setChoice] = useState<number | null>(null)
  const [receipt, setReceipt] = useState<StatementReceipt | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    setRound(null)
    setReceipt(null)
    setChoice(null)
    setError(null)
    getStatementRound(variant)
      .then((next) => {
        if (!live) return
        setRound(next)
        setMarks(next.statements.map(() => null))
      })
      .catch((e) => live && setError(describe(e)))
    return () => {
      live = false
    }
  }, [variant])

  async function submit(chosen: number | null): Promise<void> {
    if (!round?.pyq || !round.fingerprint || receipt) return
    setBusy(true)
    setError(null)
    try {
      setReceipt(
        await checkStatementRound({
          pyq_id: round.pyq.question_id,
          fingerprint: round.fingerprint,
          chosen_count: chosen,
          marks,
          variant: round.variant
        })
      )
    } catch (e) {
      setError(describe(e))
    } finally {
      setBusy(false)
    }
  }

  const implied = countFromMarks(marks)
  const warning = receipt
    ? reasoningWarning(receipt.outcome, receipt.verdicts.map((v) => v.mark_correct))
    : null

  return (
    <section className="flex max-w-3xl flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <Button onClick={onBack}>Back to PYQ Lab</Button>
        <h1 className="text-xl font-semibold">Statement trainer</h1>
      </header>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {!round && !error && <p role="status">Studied book se source lines dhoondh raha hoon…</p>}
      {round && !round.available && (
        <Card className="flex flex-col gap-3">
          <p className="font-semibold">Abhi koi statement question nahi ban sakta.</p>
          <p className="text-sm text-muted">{round.reason}</p>
          <p className="text-sm text-muted">{round.label}</p>
        </Card>
      )}
      {round?.available && round.pyq && (
        <>
          <p className="text-sm text-muted">
            {round.label} Anchored to {round.pyq.year} Prelims GS-I Question {round.pyq.number}:
            “{round.pyq.stem}” Har statement tumhari studied book ki exact line hai — ek statement
            mein sirf number badla gaya hai. Answer ya skip ke baad har statement ki exact source
            line dikhegi.
          </p>
          <Card className="flex flex-col gap-3">
            <h2 className="font-semibold">Consider the following statements</h2>
            <ol aria-label="Statements" className="list-decimal space-y-3 pl-5 text-sm">
              {round.statements.map((text, index) => (
                <li key={text}>
                  <p>{text}</p>
                  <div className="mt-1 flex flex-wrap gap-3" aria-label={`Mark statement ${index + 1}`}>
                    {(
                      [
                        ['True', true],
                        ['False', false],
                        ['Unsure', null]
                      ] as const
                    ).map(([label, value]) => (
                      <label key={label} className="flex min-h-10 items-center gap-2">
                        <input
                          type="radio"
                          name={`statement-mark-${index}`}
                          checked={marks[index] === value}
                          disabled={receipt !== null}
                          onChange={() =>
                            setMarks((prev) => prev.map((m, i) => (i === index ? value : m)))
                          }
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                </li>
              ))}
            </ol>
            <fieldset className="flex flex-wrap gap-4" disabled={receipt !== null}>
              <legend className="mb-2 font-semibold">
                How many of the above statements are correct?
              </legend>
              {round.choices.map((count) => (
                <label key={count} className="flex min-h-10 items-center gap-2">
                  <input
                    type="radio"
                    name="statement-count"
                    checked={choice === count}
                    onChange={() => setChoice(count)}
                  />
                  {count}
                </label>
              ))}
            </fieldset>
            {implied !== null && !receipt && (
              <p className="text-sm text-muted">Tumhare marks se count {implied} banta hai.</p>
            )}
            {!receipt && (
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="primary"
                  disabled={busy || choice === null}
                  onClick={() => void submit(choice)}
                >
                  Check count
                </Button>
                <Button disabled={busy} onClick={() => void submit(null)}>
                  Skip — source confidence nahi hai
                </Button>
              </div>
            )}
          </Card>
        </>
      )}
      {receipt && (
        <Card className="flex flex-col gap-3">
          <p role="status" className="font-semibold">
            {outcomeText(receipt.outcome)} Correct count: {receipt.correct_count}.
            {receipt.chosen_count !== null && ` You chose ${receipt.chosen_count}.`}
          </p>
          {warning && <p className="text-sm text-muted">{warning}</p>}
          <ol aria-label="Statement verdicts" className="list-decimal space-y-3 pl-5 text-sm">
            {receipt.verdicts.map((verdict) => (
              <li key={verdict.statement}>
                <p className="font-medium">{verdict.statement}</p>
                <p>
                  {verdict.truth ? 'True' : 'False'}
                  {verdict.mark_correct === false && ' — tumhara mark galat tha'}
                  {verdict.mark_correct === true && ' — tumhara mark sahi tha'}
                </p>
                <p className="text-muted">
                  Source ({verdict.source.title}, page {verdict.source.page}): “{verdict.source.line}”
                </p>
              </li>
            ))}
          </ol>
          <p className="text-sm text-muted">{receipt.label}</p>
          <div>
            <Button onClick={() => setVariant((v) => v + 1)}>Next statement round</Button>
          </div>
        </Card>
      )}
    </section>
  )
}
