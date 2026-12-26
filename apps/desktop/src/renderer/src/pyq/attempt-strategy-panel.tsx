import { useState } from 'react'
import { Button } from '../components/ui/button'
import { usePyqExamText, strategyError } from '../i18n/screens/pyq-exams'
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
  const text = usePyqExamText()
  return (
    <fieldset className="flex min-w-0 flex-col gap-3">
      <legend className="mb-2 font-semibold">{name}</legend>
      {KEYS.map((key) => (
        <label key={key} className="flex flex-col gap-1 text-sm">
          {text(
            key === 'correct'
              ? 'scenarioCorrect'
              : key === 'wrong'
                ? 'scenarioWrong'
                : 'scenarioSkipped',
            { name }
          )}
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
  const text = usePyqExamText()
  return (
    <fieldset className="flex min-w-0 flex-col gap-3">
      <legend className="mb-2 font-semibold">{name}</legend>
      <label className="flex flex-col gap-1 text-sm">
        {text('scenarioAttempted', { name })}
        <input
          type="text"
          inputMode="numeric"
          value={value.attempted}
          onChange={(event) => onChange({ ...value, attempted: event.target.value })}
          className="min-h-10 rounded-lg border border-line bg-app-bg px-2"
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {text('scenarioAccuracy', { name })}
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
  const text = usePyqExamText()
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
        <Button onClick={onBack}>{text('back')}</Button>
        <h1 className="text-xl font-semibold">{text('strategy')}</h1>
      </header>
      <p className="text-sm text-muted">{text('strategyIntro')}</p>
      <fieldset className="flex flex-wrap gap-4">
        <legend className="mb-2 font-semibold">{text('comparisonType')}</legend>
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
          {text('explicit')}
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
          {text('expected')}
        </label>
      </fieldset>
      <Card className="flex flex-col gap-4">
        <fieldset className="grid gap-3 sm:grid-cols-2">
          <legend className="mb-2 font-semibold">{text('rule')}</legend>
          <label className="flex flex-col gap-1 text-sm">
            {text('correctPoints')}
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
            {text('wrongDeduction')}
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
        <p className="text-xs text-muted">{text('pointHelp')}</p>
        {mode === 'counts' ? (
          <>
            <div className="grid gap-5 sm:grid-cols-2">
              <CountFields
                name={text('scenario', { id: 'A' })}
                value={a}
                onChange={(next) => {
                  setA(next)
                  invalidate()
                }}
              />
              <CountFields
                name={text('scenario', { id: 'B' })}
                value={b}
                onChange={(next) => {
                  setB(next)
                  invalidate()
                }}
              />
            </div>
            <p className="text-xs text-muted">{text('totalsHelp')}</p>
          </>
        ) : (
          <>
            <p className="text-sm text-muted">{text('accuracyHelp')}</p>
            <label className="flex flex-col gap-1 text-sm">
              {text('paperTotal')}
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
                name={text('scenario', { id: 'A' })}
                value={expectedA}
                onChange={(next) => {
                  setExpectedA(next)
                  invalidate()
                }}
              />
              <ExpectedFields
                name={text('scenario', { id: 'B' })}
                value={expectedB}
                onChange={(next) => {
                  setExpectedB(next)
                  invalidate()
                }}
              />
            </div>
            <p className="text-xs text-muted">{text('expectedHelp')}</p>
          </>
        )}
        <div>
          <Button variant="primary" onClick={compare}>
            {text('compare')}
          </Button>
        </div>
      </Card>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {strategyError(error, text)}
        </p>
      )}
      {result && (
        <Card className="flex flex-col gap-2">
          <div role="status" className="space-y-2">
            <h2 className="font-semibold">
              {text(mode === 'counts' ? 'exact' : 'expectedPoints')}
            </h2>
            <p>
              {text('scenarioPoints', {
                id: 'A',
                points: result.aPoints,
                attempted: result.aAttempted,
                total: result.total
              })}
            </p>
            <p>
              {text('scenarioPoints', {
                id: 'B',
                points: result.bPoints,
                attempted: result.bAttempted,
                total: result.total
              })}
            </p>
            <p className="font-semibold">{text('difference', { difference: result.difference })}</p>
          </div>
          <p className="text-xs text-muted">
            {text(mode === 'counts' ? 'exactRule' : 'expectedRule')} {text('exactFractions')}
          </p>
        </Card>
      )}
    </section>
  )
}
