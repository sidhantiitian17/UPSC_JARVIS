import { useState } from 'react'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import {
  compareExpected,
  compareScenario,
  type ExpectedScenario,
  type Scenario
} from './attempt-strategy'

const EMPTY: Scenario = { correct: '', wrong: '', skipped: '' }
const EXPECTED_EMPTY: ExpectedScenario = { attempted: '', accuracy: '' }
const KEYS = ['correct', 'wrong', 'skipped'] as const

function CountFields({
  name,
  value,
  onChange
}: {
  name: string
  value: Scenario
  onChange: (value: Scenario) => void
}): React.JSX.Element {
  return (
    <fieldset className="flex min-w-0 flex-col gap-3">
      <legend className="mb-2 font-semibold">{name}</legend>
      {KEYS.map((key) => (
        <label key={key} className="flex flex-col gap-1 text-sm">
          {name} {key}
          <input
            type="text"
            inputMode="numeric"
            value={value[key]}
            onChange={(event) => onChange({ ...value, [key]: event.target.value })}
            className="min-h-10 rounded-lg border border-line bg-app-bg px-2"
          />
        </label>
      ))}
    </fieldset>
  )
}

function ExpectedFields({
  name,
  value,
  onChange
}: {
  name: string
  value: ExpectedScenario
  onChange: (value: ExpectedScenario) => void
}): React.JSX.Element {
  return (
    <fieldset className="flex min-w-0 flex-col gap-3">
      <legend className="mb-2 font-semibold">{name}</legend>
      <label className="flex flex-col gap-1 text-sm">
        {name} attempted
        <input
          type="text"
          inputMode="numeric"
          value={value.attempted}
          onChange={(event) => onChange({ ...value, attempted: event.target.value })}
          className="min-h-10 rounded-lg border border-line bg-app-bg px-2"
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {name} accuracy assumption (%)
        <input
          type="text"
          inputMode="decimal"
          value={value.accuracy}
          onChange={(event) => onChange({ ...value, accuracy: event.target.value })}
          className="min-h-10 rounded-lg border border-line bg-app-bg px-2"
        />
      </label>
    </fieldset>
  )
}

export function AttemptStrategyPanel({ onBack }: { onBack: () => void }): React.JSX.Element {
  const [mode, setMode] = useState<'counts' | 'expected'>('counts')
  const [paperTotal, setPaperTotal] = useState('')
  const [expectedA, setExpectedA] = useState<ExpectedScenario>(EXPECTED_EMPTY)
  const [expectedB, setExpectedB] = useState<ExpectedScenario>(EXPECTED_EMPTY)
  const [reward, setReward] = useState('')
  const [deduction, setDeduction] = useState('')
  const [a, setA] = useState<Scenario>(EMPTY)
  const [b, setB] = useState<Scenario>(EMPTY)
  const [result, setResult] = useState<ReturnType<typeof compareScenario> | null>(null)
  const [error, setError] = useState<string | null>(null)

  function invalidate(): void {
    setResult(null)
    setError(null)
  }

  function compare(): void {
    try {
      setResult(
        mode === 'counts'
          ? compareScenario(reward, deduction, a, b)
          : compareExpected(reward, deduction, paperTotal, expectedA, expectedB)
      )
      setError(null)
    } catch (reason) {
      setResult(null)
      setError(reason instanceof Error ? reason.message : 'Check the scenario assumptions.')
    }
  }

  return (
    <section className="flex max-w-3xl flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <Button onClick={onBack}>Back to PYQ Lab</Button>
        <h1 className="text-xl font-semibold">Attempt strategy</h1>
      </header>
      <p className="text-sm text-muted">
        A what-if calculation, not a prediction of your UPSC marks, accuracy or rank. Enter your own
        assumptions for both scenarios. Nothing is saved or counted as an actual attempt or XP.
      </p>
      <fieldset className="flex flex-wrap gap-4">
        <legend className="mb-2 font-semibold">Comparison type</legend>
        <label className="flex items-center gap-2 min-h-10">
          <input
            type="radio"
            name="strategy-mode"
            checked={mode === 'counts'}
            onChange={() => {
              setMode('counts')
              invalidate()
            }}
          />
          Explicit counts
        </label>
        <label className="flex items-center gap-2 min-h-10">
          <input
            type="radio"
            name="strategy-mode"
            checked={mode === 'expected'}
            onChange={() => {
              setMode('expected')
              invalidate()
            }}
          />
          Expected value
        </label>
      </fieldset>
      <Card className="flex flex-col gap-4">
        <fieldset className="grid gap-3 sm:grid-cols-2">
          <legend className="mb-2 font-semibold">Hypothetical marking rule</legend>
          <label className="flex flex-col gap-1 text-sm">
            Correct points
            <input
              value={reward}
              type="text"
              onChange={(event) => {
                setReward(event.target.value)
                invalidate()
              }}
              className="min-h-10 rounded-lg border border-line bg-app-bg px-2"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Wrong deduction
            <input
              value={deduction}
              type="text"
              onChange={(event) => {
                setDeduction(event.target.value)
                invalidate()
              }}
              className="min-h-10 rounded-lg border border-line bg-app-bg px-2"
            />
          </label>
        </fieldset>
        <p className="text-xs text-muted">
          Enter a decimal (up to three decimal places) or a fraction, for example 2/3. Deduction is
          a nonnegative value to subtract; skipped questions earn zero.
        </p>
        {mode === 'counts' ? (
          <>
            <div className="grid gap-5 sm:grid-cols-2">
              <CountFields
                name="Scenario A"
                value={a}
                onChange={(next) => {
                  setA(next)
                  invalidate()
                }}
              />
              <CountFields
                name="Scenario B"
                value={b}
                onChange={(next) => {
                  setB(next)
                  invalidate()
                }}
              />
            </div>
            <p className="text-xs text-muted">
              Both sets must have the same total questions (1 to 1000).
            </p>
          </>
        ) : (
          <>
            <p className="text-sm text-muted">
              Accuracy is your own assumed percentage, not inferred from your history. Expected
              value is an average under these assumptions, not a predicted result or probability of
              passing.
            </p>
            <label className="flex flex-col gap-1 text-sm">
              Paper total
              <input
                type="text"
                inputMode="numeric"
                value={paperTotal}
                onChange={(event) => {
                  setPaperTotal(event.target.value)
                  invalidate()
                }}
                className="min-h-10 rounded-lg border border-line bg-app-bg px-2"
              />
            </label>
            <div className="grid gap-5 sm:grid-cols-2">
              <ExpectedFields
                name="Scenario A"
                value={expectedA}
                onChange={(next) => {
                  setExpectedA(next)
                  invalidate()
                }}
              />
              <ExpectedFields
                name="Scenario B"
                value={expectedB}
                onChange={(next) => {
                  setExpectedB(next)
                  invalidate()
                }}
              />
            </div>
            <p className="text-xs text-muted">
              Shared total 1 to 1000; accuracy 0 to 100%, up to three decimal places. All
              unattempted questions count as skips.
            </p>
          </>
        )}
        <div>
          <Button variant="primary" onClick={compare}>
            Compare scenarios
          </Button>
        </div>
      </Card>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {result && (
        <Card className="flex flex-col gap-2">
          <div role="status" className="space-y-2">
            <h2 className="font-semibold">
              {mode === 'counts'
                ? 'Hypothetical points, exact arithmetic'
                : 'Expected points under your assumptions'}
            </h2>
            <p>
              Scenario A: {result.aPoints} points ({result.aAttempted}/{result.total} attempted)
            </p>
            <p>
              Scenario B: {result.bPoints} points ({result.bAttempted}/{result.total} attempted)
            </p>
            <p className="font-semibold">B minus A: {result.difference} points</p>
          </div>
          <p className="text-xs text-muted">
            {mode === 'counts'
              ? 'Points = correct count × correct points − wrong count × wrong deduction. This difference only follows from your given hypothetical counts.'
              : 'Expected points = attempted × (assumed accuracy probability × correct points − (1 − assumed accuracy probability) × wrong deduction).'}{' '}
            Fractions are exact, not rounded.
          </p>
        </Card>
      )}
    </section>
  )
}
