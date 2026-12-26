import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api, ApiError } from '../api/client'
import { Button } from '../components/ui/button'

type Quiz = components['schemas']['DailyQuizOut']
const ORIGIN = {
  today: 'From this day',
  prior_week: 'Top-up from the previous week',
  prior_30d: 'Top-up from the previous 30 days'
} as const
const QUIZ = '/current-affairs/daily/quiz'

export function DailyQuiz({ day }: { day: string }): React.JSX.Element {
  const [quiz, setQuiz] = useState<Quiz | null>(null)
  const [choices, setChoices] = useState<(number | null)[]>([])
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    void api<Quiz | null>('GET', `${QUIZ}?day=${encodeURIComponent(day)}`)
      .then((found) => {
        if (!mounted.current) return
        setQuiz(found)
        setChoices(found?.questions.map(() => null) ?? [])
      })
      .catch(() => {
        if (mounted.current) setError('Could not load the quiz of this day.')
      })
      .finally(() => {
        if (mounted.current) setReady(true)
      })
    return () => {
      mounted.current = false
    }
  }, [day])

  async function run(path: string, body: object): Promise<void> {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const next = await api<Quiz>('POST', path, body)
      if (!mounted.current) return
      setQuiz(next)
      if (next.status === 'open') setChoices(next.questions.map(() => null))
    } catch (failure) {
      if (!mounted.current) return
      const text =
        failure instanceof ApiError ? (failure.body as { detail?: unknown } | null)?.detail : null
      setError(typeof text === 'string' ? text : 'The quiz did not work. Try again.')
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  const make = (useAi: boolean): void =>
    void run(QUIZ, { day, use_ai: useAi, replace: quiz !== null })
  const done = quiz?.status === 'done'
  const answered = choices.filter((choice) => choice !== null).length

  return (
    <section aria-label="Daily quiz" className="space-y-3 border-t border-line pt-3">
      <div>
        <h3 className="font-semibold">Daily quiz</h3>
        <p className="mt-1 text-xs text-muted">
          Ten questions from the exact words of saved news when enough is saved: blanks and headline
          matches from this day first, topped up from the previous week and then the previous 30
          days. It checks what the publisher wrote, not whether it is true. No XP or study credit.
        </p>
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {quiz?.notice && (
        <p role="status" className="text-sm text-muted">
          {quiz.notice}
        </p>
      )}
      {done && (
        <p role="status" className="font-medium">
          Practice score: {quiz.correct} of {quiz.questions.length}
        </p>
      )}
      {quiz && (
        <ol className="space-y-4">
          {quiz.questions.map((question, place) => {
            const result = done ? quiz.results[place] : undefined
            return (
              <li key={`${quiz.quiz_id}:${place}`}>
                <fieldset disabled={busy || done} className="space-y-1 text-sm">
                  <legend className="break-words font-medium">
                    {place + 1}. {question.stem}
                  </legend>
                  {question.options.map((option, index) => (
                    <label key={option} className="flex min-h-8 items-center gap-2">
                      <input
                        type="radio"
                        name={`${quiz.quiz_id}:${place}`}
                        checked={(result ? result.choice : choices[place]) === index}
                        onChange={() =>
                          setChoices(choices.map((old, at) => (at === place ? index : old)))
                        }
                      />
                      <span>
                        {option}
                        {result?.choice === index && ' (your choice)'}
                        {result?.answer_index === index && ' (in the source)'}
                      </span>
                    </label>
                  ))}
                </fieldset>
                <p className="text-xs text-muted">
                  {question.kind === 'headline_match' ? 'Headline match' : 'Fill in the blank'} ·{' '}
                  {ORIGIN[question.origin]}
                </p>
                {question.by === 'ai' && (
                  <p className="text-xs text-muted">
                    AI chose this blank and the wrong options; AI-generated choices are not
                    verified. The answer is from the source.
                  </p>
                )}
                {result && (
                  <div className="mt-1 text-xs text-muted">
                    <p>
                      {result.correct ? 'Correct.' : result.choice === null ? 'Skipped.' : 'Wrong.'}
                    </p>
                    <blockquote className="mt-1 break-words border-l-2 border-line pl-2">
                      {result.source_quote}
                    </blockquote>
                    <a
                      className="underline underline-offset-4"
                      href={result.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Source: {result.title}
                    </a>
                  </div>
                )}
              </li>
            )
          })}
        </ol>
      )}
      <div className="flex flex-wrap gap-2">
        {quiz && !done && (
          <Button
            variant="primary"
            disabled={busy || answered === 0}
            onClick={() => void run(`${QUIZ}/answers`, { day, quiz_id: quiz.quiz_id, choices })}
          >
            Submit {answered} of {quiz.questions.length}
          </Button>
        )}
        {(!quiz || done) && (
          <>
            <Button variant="primary" disabled={busy || !ready} onClick={() => make(false)}>
              {busy ? 'Making the quiz…' : quiz ? 'New quiz for this day' : 'Start quiz'}
            </Button>
            <Button disabled={busy || !ready} onClick={() => make(true)}>
              {quiz ? 'New quiz with AI help' : 'Start with AI help'}
            </Button>
          </>
        )}
      </div>
    </section>
  )
}
