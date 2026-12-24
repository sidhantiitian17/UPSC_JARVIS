import { useState } from 'react'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { makeStatementRound, type StatementRound } from './statement-count'

export function StatementCountPanel({ onBack }: { onBack: () => void }): React.JSX.Element {
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 0x100000000))
  const [round, setRound] = useState(() => makeStatementRound(seed))
  const [choice, setChoice] = useState<number | null>(null)
  const [receipt, setReceipt] = useState<ReturnType<StatementRound['check']> | null>(null)

  function startNext(): void {
    const next = (seed + 1) >>> 0
    setSeed(next)
    setRound(makeStatementRound(next))
    setChoice(null)
    setReceipt(null)
  }

  function submit(): void {
    if (choice !== null && !receipt) setReceipt(round.check(choice))
  }

  return (
    <section className="flex max-w-3xl flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <Button onClick={onBack}>Back to PYQ Lab</Button>
        <h1 className="text-xl font-semibold">Statement count trainer</h1>
      </header>
      <p className="text-sm text-muted">
        Use only the fictional premises below; no outside knowledge is needed. These are original
        logic drills, not official UPSC questions, and no score, attempt or XP is saved.
      </p>
      <Card className="flex flex-col gap-3">
        <h2 className="font-semibold">Provided facts</h2>
        <ul aria-label="Premises" className="list-disc space-y-1 pl-5 text-sm">
          {round.view.premises.map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
        <h2 className="font-semibold">Consider the following statements</h2>
        <ol aria-label="Statements" className="list-decimal space-y-1 pl-5 text-sm">
          {round.view.statements.map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ol>
        <fieldset className="flex flex-wrap gap-4" disabled={receipt !== null}>
          <legend className="mb-2 font-semibold">How many statements are true?</legend>
          {round.view.choices.map((count) => (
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
        {!receipt && (
          <div>
            <Button variant="primary" disabled={choice === null} onClick={submit}>
              Check count
            </Button>
          </div>
        )}
      </Card>
      {receipt && (
        <Card className="flex flex-col gap-3">
          <p role="status" className="font-semibold">
            Correct count: {receipt.correctCount}. You chose {receipt.chosenCount}.
          </p>
          <ol aria-label="Statement verdicts" className="list-decimal space-y-3 pl-5 text-sm">
            {receipt.verdicts.map((verdict, index) => (
              <li key={round.view.statements[index]}>
                <p className="font-medium">{round.view.statements[index]}</p>
                <p>
                  {verdict.truth ? 'True — supported' : 'False — contradicted'} by the provided
                  facts:
                </p>
                {verdict.evidence.map((text) => (
                  <p key={text} className="text-muted">
                    {text}
                  </p>
                ))}
              </li>
            ))}
          </ol>
          <div>
            <Button onClick={startNext}>New fictional round</Button>
          </div>
        </Card>
      )}
    </section>
  )
}
