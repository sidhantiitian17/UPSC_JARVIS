import { useEffect, useState } from 'react'
import { Button } from '../components/ui/button'
import { usePyqExamText, privateMockError } from '../i18n/screens/pyq-exams'
import { Card } from '../components/ui/card'
import {
  parsePrivateMock,
  practiceScore,
  toCents,
  type PrivateMockItem
} from './private-mock-model'

const sample = JSON.stringify(
  [
    {
      question: 'Which shape has three straight sides?',
      options: ['Circle', 'Square', 'Triangle', 'Hexagon'],
      answerIndex: 2
    }
  ],
  null,
  2
)
const letters = ['A', 'B', 'C', 'D']
const field = 'rounded-lg border border-line bg-surface-2 p-2 text-fg'

export function PrivateMockPanel({ onBack }: { onBack: () => void }): React.JSX.Element {
  const text = usePyqExamText()
  const [source, setSource] = useState('')
  const [allowed, setAllowed] = useState(false)
  const [error, setError] = useState('')
  const [items, setItems] = useState<PrivateMockItem[]>([])
  const [duration, setDuration] = useState('')
  const [points, setPoints] = useState('2')
  const [usePenalty, setUsePenalty] = useState(false)
  const [negative, setNegative] = useState('0.67')
  const [answers, setAnswers] = useState<(number | null)[]>([])
  const [active, setActive] = useState(0)
  const [end, setEnd] = useState<number | null>(null)
  const [left, setLeft] = useState<number | null>(null)
  const [stage, setStage] = useState<'setup' | 'practice' | 'result'>('setup')
  const award = toCents(points)
  const penalty = usePenalty ? toCents(negative) : 0
  const validDuration =
    !duration || (/^\d{1,3}$/.test(duration) && Number(duration) >= 1 && Number(duration) <= 180)

  useEffect(() => {
    if (stage !== 'practice' || end === null) return
    const tick = (): void => {
      const remaining = Math.max(0, Math.ceil((end - performance.now()) / 1000))
      setLeft(remaining)
      if (remaining === 0) setStage('result')
    }
    const id = window.setInterval(tick, 250)
    return () => window.clearInterval(id)
  }, [end, stage])

  const preview = (): void => {
    setItems([])
    setError('')
    if (!allowed) return
    try {
      setItems(parsePrivateMock(source))
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not validate these questions.')
    }
  }
  const start = (): void => {
    if (
      !allowed ||
      !items.length ||
      !award ||
      penalty === null ||
      penalty > award ||
      !validDuration
    )
      return
    setAnswers(items.map(() => null))
    setActive(0)
    setLeft(duration ? Number(duration) * 60 : null)
    setEnd(duration ? performance.now() + Number(duration) * 60_000 : null)
    setStage('practice')
  }
  const choose = (choice: number | null, now: number): void => {
    if (end !== null && now >= end) {
      setStage('result')
      return
    }
    setAnswers((previous) => previous.map((value, index) => (index === active ? choice : value)))
  }
  const item = items[active]

  return (
    <section className="flex flex-col gap-4" aria-label={text('privateHeading')}>
      <header className="flex flex-wrap items-center gap-3">
        <Button onClick={onBack}>{text('discard')}</Button>
        <h2 className="text-xl font-semibold">{text('privateHeading')}</h2>
      </header>
      <p className="text-sm text-muted">{text('privateIntro')}</p>
      {stage === 'setup' && (
        <Card className="flex flex-col gap-3 p-4">
          <div>
            <Button
              onClick={() => {
                setSource(sample)
                setItems([])
                setError('')
              }}
            >
              {text('example')}
            </Button>
          </div>
          <label className="grid gap-1 text-sm">
            {text('json')}
            <textarea
              autoComplete="off"
              className={field}
              value={source}
              rows={8}
              maxLength={65_536}
              spellCheck={false}
              onChange={(event) => {
                setSource(event.target.value)
                setItems([])
                setError('')
              }}
            />
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={allowed}
              onChange={(event) => {
                setAllowed(event.target.checked)
                if (!event.target.checked) {
                  setItems([])
                  setError('')
                }
              }}
            />
            {text('authorize')}
          </label>
          <div>
            <Button disabled={!allowed} onClick={preview}>
              {text('validate')}
            </Button>
          </div>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {privateMockError(error, text)}
            </p>
          )}
          {!!items.length && (
            <details open className="rounded-lg border border-line p-3">
              <summary className="cursor-pointer font-semibold">
                {text(items.length === 1 ? 'validOne' : 'validMany', { count: items.length })}
              </summary>
              <ol className="grid gap-3 whitespace-pre-wrap break-words pt-3">
                {items.map((entry, index) => (
                  <li key={index}>
                    <p>
                      {index + 1}. {entry.question}
                    </p>
                    <ol className="pl-4 text-sm">
                      {entry.options.map((option, i) => (
                        <li key={i}>
                          {letters[i]}. {option}
                          {i === entry.answerIndex && text('answerKey')}
                        </li>
                      ))}
                    </ol>
                  </li>
                ))}
              </ol>
            </details>
          )}
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="grid gap-1 text-sm">
              {text('minutes')}
              <input
                className={field}
                inputMode="numeric"
                value={duration}
                onChange={(event) => setDuration(event.target.value)}
              />
            </label>
            <label className="grid gap-1 text-sm">
              {text('reward')}
              <input
                className={field}
                inputMode="decimal"
                value={points}
                onChange={(event) => setPoints(event.target.value)}
              />
            </label>
            <div className="grid gap-1 text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={usePenalty}
                  onChange={(event) => setUsePenalty(event.target.checked)}
                />
                {text('usePenalty')}
              </label>
              {usePenalty && (
                <label className="grid gap-1">
                  {text('penalty')}
                  <input
                    className={field}
                    inputMode="decimal"
                    value={negative}
                    onChange={(event) => setNegative(event.target.value)}
                  />
                </label>
              )}
            </div>
          </div>
          {!validDuration && <p className="text-sm text-danger">{text('durationInvalid')}</p>}
          {(!award || penalty === null || penalty > award) && (
            <p className="text-sm text-danger">{text('pointsInvalid')}</p>
          )}
          <div>
            <Button
              variant="primary"
              onClick={start}
              disabled={
                !allowed ||
                !items.length ||
                !award ||
                penalty === null ||
                penalty > award ||
                !validDuration
              }
            >
              {text('start')}
            </Button>
          </div>
        </Card>
      )}
      {stage === 'practice' && item && (
        <Card className="flex flex-col gap-3 p-4">
          <div className="flex flex-wrap justify-between gap-2 text-sm">
            <p>{text('question', { number: active + 1, total: items.length })}</p>
            {left !== null && (
              <p role="timer">
                {text('timer', {
                  time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
                })}
              </p>
            )}
          </div>
          <fieldset className="grid gap-2 whitespace-pre-wrap break-words">
            <legend className="mb-2 font-semibold">{item.question}</legend>
            {item.options.map((option, index) => (
              <label
                key={index}
                className="flex items-start gap-2 rounded-lg border border-line p-2"
              >
                <input
                  type="radio"
                  name="private-mock-option"
                  checked={answers[active] === index}
                  onChange={() => choose(index, performance.now())}
                />
                <span>
                  {letters[index]}. {option}
                </span>
              </label>
            ))}
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => choose(null, performance.now())}>{text('clear')}</Button>
            <Button disabled={active === 0} onClick={() => setActive(active - 1)}>
              {text('previous')}
            </Button>
            <Button disabled={active === items.length - 1} onClick={() => setActive(active + 1)}>
              {text('next')}
            </Button>
            <Button variant="primary" onClick={() => setStage('result')}>
              {text('finish')}
            </Button>
          </div>
        </Card>
      )}
      {stage === 'result' &&
        award !== null &&
        penalty !== null &&
        (() => {
          const score = practiceScore(items, answers, award, penalty)
          return (
            <Card className="grid gap-3 p-4">
              <h3 className="font-semibold">{text('practiceResult')}</h3>
              <p role="status">
                {text('score', {
                  points: (score.points / 100).toFixed(2),
                  total: ((items.length * award) / 100).toFixed(2),
                  correct: score.correct,
                  wrong: score.wrong,
                  skipped: score.skipped
                })}
              </p>
              <ol className="grid gap-2 whitespace-pre-wrap break-words text-sm">
                {items.map((entry, index) => (
                  <li key={index}>
                    {text('answerResult', {
                      number: index + 1,
                      question: entry.question,
                      answer:
                        answers[index] == null
                          ? text('skippedAnswer')
                          : letters[answers[index] ?? -1],
                      key: letters[entry.answerIndex]
                    })}
                  </li>
                ))}
              </ol>
              <div>
                <Button onClick={() => setStage('setup')}>{text('editAgain')}</Button>
              </div>
            </Card>
          )
        })()}
    </section>
  )
}
