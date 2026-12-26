import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ApiError,
  checkStatementRound,
  getStatementRound,
  type StatementReceipt,
  type StatementRound
} from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useGate } from '../gate/gate-host'
import {
  countFromMarks,
  outcomeText,
  reasoningWarning,
  type StatementMark
} from './statement-count'

function describe(error: unknown): string {
  if (error instanceof ApiError) {
    const message = (error.body as { detail?: unknown } | null)?.detail
    if (typeof message === 'string') return message
  }
  return 'Statement round load nahi hua. Try again.'
}

export function StatementCountPanel({ onBack }: { onBack: () => void }): React.JSX.Element {
  const { privacyPending, privacyUncertain, privacyRevision, annotationsLocked, gateRevision } =
    useGate()
  if (privacyPending || privacyUncertain || annotationsLocked) {
    return (
      <section>
        <Button onClick={onBack}>Back to PYQ Lab</Button>
        <p role="status">Finish the recall or privacy check before opening source practice.</p>
      </section>
    )
  }
  return <StatementWorkspace key={`${privacyRevision}:${gateRevision}`} onBack={onBack} />
}

function StatementWorkspace({ onBack }: { onBack: () => void }): React.JSX.Element {
  const [variant, setVariant] = useState(0)
  const [refresh, setRefresh] = useState(0)
  return (
    <StatementWorkspaceRound
      key={`${variant}:${refresh}`}
      variant={variant}
      onBack={onBack}
      onNext={() => setVariant((v) => (v + 1) % 100001)}
      onRefresh={() => setRefresh((v) => v + 1)}
    />
  )
}

function StatementWorkspaceRound({
  variant,
  onBack,
  onNext,
  onRefresh
}: {
  variant: number
  onBack: () => void
  onNext: () => void
  onRefresh: () => void
}): React.JSX.Element {
  const [round, setRound] = useState<StatementRound | null>(null)
  const [marks, setMarks] = useState<StatementMark[]>([])
  const [choice, setChoice] = useState<number | null>(null)
  const [receipt, setReceipt] = useState<StatementReceipt | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const generation = useRef(0)
  const inFlight = useRef(false)

  // A key change unmounts the previous round before any late receipt can render.
  // The generation also rejects StrictMode's discarded effect lifetime.
  useLayoutEffect(() => {
    generation.current += 1
    return () => {
      generation.current += 1
    }
  }, [])
  useEffect(() => {
    let live = true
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
    if (!round?.pyq || !round.fingerprint || receipt || inFlight.current) return
    const exact = round
    const id = round.pyq.question_id
    const fingerprint = round.fingerprint
    const epoch = generation.current
    const current = (): boolean => generation.current === epoch
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      const next = await checkStatementRound({
        pyq_id: id,
        fingerprint,
        chosen_count: chosen,
        marks: [...marks],
        variant: exact.variant
      })
      if (!current()) return
      // The server rechecks at submit time. A second bounded read rejects a
      // source/edition or question change while the response was in transit.
      const fresh = await getStatementRound(variant)
      if (!current()) return
      const same =
        fresh.available &&
        fresh.fingerprint === exact.fingerprint &&
        fresh.pyq?.question_id === id &&
        fresh.variant === exact.variant &&
        JSON.stringify(fresh.statements) === JSON.stringify(exact.statements)
      const aligned =
        next.chosen_count === chosen &&
        next.verdicts.length === exact.statements.length &&
        next.verdicts.every(
          (v, i) =>
            v.statement === exact.statements[i] && v.truth === (v.statement === v.source.line)
        ) &&
        next.correct_count === next.verdicts.filter((v) => v.truth).length
      if (!same || !aligned) {
        setRound(null)
        setError('This statement round changed or its source is gone. Refresh the round.')
        return
      }
      setReceipt(next)
    } catch (e) {
      if (current()) {
        setRound(null)
        setError(describe(e))
      }
    } finally {
      if (current()) {
        inFlight.current = false
        setBusy(false)
      }
    }
  }

  const implied = countFromMarks(marks)
  const warning = receipt
    ? reasoningWarning(
        receipt.outcome,
        receipt.verdicts.map((v) => v.mark_correct)
      )
    : null

  return (
    <section className="flex max-w-3xl flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <Button onClick={onBack}>Back to PYQ Lab</Button>
        <h1 className="text-xl font-semibold">Statement trainer</h1>
        <Button variant="ghost" onClick={onRefresh}>
          Refresh round
        </Button>
      </header>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {!round && !error && <p role="status">Checking current local book sources…</p>}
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
            {round.label} Anchored to {round.pyq.year} Prelims GS-I Question {round.pyq.number}: “
            {round.pyq.stem}” Match the text, not factual truth. Some statements reproduce exact
            source lines; one may have an altered number. The original lines appear only after
            checking or skipping.
          </p>
          <Card className="flex flex-col gap-3">
            <h2 className="font-semibold">Consider the following statements</h2>
            <ol aria-label="Statements" className="list-decimal space-y-3 pl-5 text-sm">
              {round.statements.map((text, index) => (
                <li key={text}>
                  <p>{text}</p>
                  <div
                    className="mt-1 flex flex-wrap gap-3"
                    aria-label={`Mark statement ${index + 1}`}
                  >
                    {(
                      [
                        ['Matches source', true],
                        ['Altered', false],
                        ['Unsure', null]
                      ] as const
                    ).map(([label, value]) => (
                      <label key={label} className="flex min-h-10 items-center gap-2">
                        <input
                          type="radio"
                          name={`statement-mark-${index}`}
                          checked={marks[index] === value}
                          disabled={receipt !== null || busy}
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
            <fieldset className="flex flex-wrap gap-4" disabled={receipt !== null || busy}>
              <legend className="mb-2 font-semibold">
                How many statements match the source verbatim?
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
              <p className="text-sm text-muted">
                Your source-match marks imply a count of {implied}.
              </p>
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
                  Skip — not sure which lines match
                </Button>
              </div>
            )}
          </Card>
        </>
      )}
      {receipt && (
        <Card className="flex flex-col gap-3">
          <p role="status" className="font-semibold">
            {outcomeText(receipt.outcome)} Match count: {receipt.correct_count}.
            {receipt.chosen_count !== null && ` You chose ${receipt.chosen_count}.`}
          </p>
          {warning && <p className="text-sm text-muted">{warning}</p>}
          <ol aria-label="Statement verdicts" className="list-decimal space-y-3 pl-5 text-sm">
            {receipt.verdicts.map((verdict) => (
              <li key={verdict.statement}>
                <p className="font-medium">{verdict.statement}</p>
                <p>
                  {verdict.truth ? 'Matches source' : 'Altered from source'}
                  {verdict.mark_correct === false && ' — your source-match mark differed'}
                  {verdict.mark_correct === true && ' — your source-match mark agreed'}
                </p>
                <p className="text-muted">
                  Source ({verdict.source.title}, page {verdict.source.page}): “
                  {verdict.source.line}”
                </p>
              </li>
            ))}
          </ol>
          <p className="text-sm text-muted">{receipt.label}</p>
          <div>
            <Button onClick={onNext}>Next statement round</Button>
          </div>
        </Card>
      )}
    </section>
  )
}
