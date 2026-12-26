import { useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../../api/client'
import { AnswerReviewView } from '../profile/answer-review'

type Answer = components['schemas']['InterviewAnswerOut']
const POLL_MS = 2000

/** The answers of the interview just saved. Practice scores appear one after another. */
export function SavedAnswers({
  ids,
  scored
}: {
  ids: number[]
  scored: boolean
}): React.JSX.Element {
  const [answers, setAnswers] = useState<Answer[]>([])

  useEffect(() => {
    let current = true
    let timer: ReturnType<typeof setTimeout>
    const load = async (): Promise<void> => {
      const found: Answer[] = []
      for (const id of ids) {
        // A deleted answer, or a busy service, must not hide the others.
        const answer = await api<Answer | null>('GET', `/interview/answers/${id}`).catch(() => null)
        if (!current) return
        if (answer) found.push(answer)
      }
      setAnswers(found)
      if (
        scored &&
        (!found.length || found.some((a) => a.state === 'running' || a.state === 'checks'))
      )
        timer = setTimeout(() => void load(), POLL_MS)
    }
    void load()
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [ids, scored])

  const state = (answer: Answer): string => {
    if (answer.state === 'running') return 'AI is reading it now.'
    if (answer.state === 'stopped') return 'The AI review did not finish.'
    if (answer.state === 'checks') return scored ? 'Waiting for its turn.' : 'No AI score asked.'
    const score = answer.result?.score
    return score ? `Practice score ${score.median} of 100.` : 'No practice score.'
  }
  return (
    <section aria-label="Saved answers" className="flex flex-col gap-2 text-sm">
      <p>
        Saved {ids.length} {ids.length === 1 ? 'answer' : 'answers'} on this PC. You can leave this
        screen; they stay under “Reviewed answers” in Answer review.
      </p>
      {answers.map((answer) => (
        <details key={answer.id} className="rounded-lg border border-line p-3">
          <summary className="cursor-pointer wrap-anywhere">
            <span className="font-semibold">{answer.question}</span> <span>{state(answer)}</span>
          </summary>
          <p className="my-3 whitespace-pre-line wrap-anywhere">{answer.answer}</p>
          <AnswerReviewView value={answer} />
        </details>
      ))}
    </section>
  )
}
