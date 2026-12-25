import { useRef, useState } from 'react'
import { AnswerReview } from './answer-review'
import { ProfilePanel } from './profile-panel'

/** The profile and the answer form side by side, so that a question can be taken over with one press. */
export function InterviewPreparation(): React.JSX.Element {
  const [question, setQuestion] = useState('')
  const review = useRef<HTMLDivElement>(null)
  return (
    <div className="grid max-w-4xl gap-6">
      <ProfilePanel
        onPractise={(text) => {
          setQuestion(text)
          review.current?.querySelector('textarea')?.focus()
        }}
      />
      <div ref={review}>
        <AnswerReview question={question} onQuestion={setQuestion} />
      </div>
    </div>
  )
}
