import { Link } from 'react-router-dom'
import { SECOND_LOOK_EN as T } from '../i18n/screens/second-look'

export type SecondLookQuestion = { id: string; stem: string; year: number }

/** Only the question and a way to try it again: no old choice, no answer, no score. */
export function SecondLookQuestions({
  questions
}: {
  questions: SecondLookQuestion[]
}): React.JSX.Element {
  return (
    <ul className="flex flex-col gap-2">
      {questions.map(({ id, stem, year }) => (
        <li key={id} className="flex items-start justify-between gap-3 text-sm">
          <span className="line-clamp-2 min-w-0">
            {stem} <span className="text-muted">({year})</span>
          </span>
          <Link
            className="shrink-0 underline"
            to={`/pyq/question/${encodeURIComponent(id)}`}
            aria-label={T.tryAgainAria.replace('{stem}', stem)}
          >
            {T.tryAgain}
          </Link>
        </li>
      ))}
    </ul>
  )
}
