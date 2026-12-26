import {
  useInterviewProfileText,
  type InterviewProfileKey
} from '../../i18n/screens/interview-profile'
import { useEffect, useId, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../../api/client'
import { Button } from '../../components/ui/button'
import { Card } from '../../components/ui/card'
import { ContentScoreView } from './content-score'
import { field } from './styles'
import { useRun } from './use-run'

type Schemas = components['schemas']
type Answer = Schemas['InterviewAnswerOut']
type Item = Schemas['InterviewAnswerItem']
type Check = Schemas['ContentCheck']
const PATH = '/interview/answers'
const POLL_MS = 2000
const MAX_ANSWER = 6000
const CRITERIA: [Check['criterion'], InterviewProfileKey][] = [
  ['facts', 'factsCheck'],
  ['balance', 'balance'],
  ['ethics', 'ethics'],
  ['structure', 'structure']
]
const STATUS: Record<Check['status'], InterviewProfileKey> = {
  ok: 'found',
  look: 'look',
  info: 'note'
}

function Quote({ text }: { text: string }): React.JSX.Element {
  return (
    <blockquote className="mt-1 border-l-2 border-line pl-3 text-muted whitespace-pre-line wrap-anywhere">
      {text}
    </blockquote>
  )
}

/** Shows one saved answer: code checks first, then the AI readings when there are any. */
export function AnswerReviewView({ value }: { value: Answer }): React.JSX.Element {
  const txt = useInterviewProfileText()
  return (
    <div className="flex min-w-0 flex-col gap-4 [overflow-wrap:anywhere]">
      {value.result?.score && <ContentScoreView score={value.result.score} />}
      {value.result?.notes.map((note) => (
        <p key={note} className="text-sm">
          {note}
        </p>
      ))}
      {CRITERIA.map(([id, title]) => (
        <section key={id} aria-label={txt(title)} className="border-t border-line pt-3 text-sm">
          <h4 className="font-semibold">{txt(title)}</h4>
          <ul className="mt-1 flex flex-col gap-2">
            {id === 'facts' &&
              value.result?.facts_to_check.map((quote) => (
                <li key={quote}>
                  {txt('aiUnsure')}
                  <Quote text={quote} />
                </li>
              ))}
            {value.checks
              .filter((c) => c.criterion === id)
              .map((c, i) => (
                <li key={i}>
                  <span className="font-semibold">{txt(STATUS[c.status])}.</span> {c.text}
                  {c.quote && <Quote text={c.quote} />}
                </li>
              ))}
          </ul>
        </section>
      ))}
      <p className="text-sm text-muted">{txt('wordCheckNote')}</p>
    </div>
  )
}

type ReviewProps = { question: string } & (
  | { onQuestion: (text: string) => void; practice?: never }
  | { practice: { draft: string; transcript?: string }; onQuestion?: never }
)

export function AnswerReview({ question, onQuestion, practice }: ReviewProps): React.JSX.Element {
  const txt = useInterviewProfileText()
  const ids = useId()
  const [answer, setAnswer] = useState('')
  const [open, setOpen] = useState<Answer | null>(null)
  const [items, setItems] = useState<Item[]>([])
  const [sure, setSure] = useState(false)
  const [tries, setTries] = useState(0)
  const { busy, localizedError: error, run } = useRun()
  const running = open?.state === 'running'
  const openId = open?.id

  useEffect(() => {
    if (practice) return
    let current = true
    api<Item[]>('GET', PATH)
      .then((found) => current && setItems(found))
      .catch(() => undefined) // a new answer can still be checked without the list
    return () => {
      current = false
    }
  }, [open, practice])
  useEffect(() => {
    if (!running || openId === undefined) return
    let current = true
    const timer = setTimeout(() => {
      api<Answer>('GET', `${PATH}/${openId}`)
        .then((next) => current && setOpen((now) => (now?.id === next.id ? next : now)))
        .catch(() => undefined)
        .finally(() => current && setTries((n) => n + 1))
    }, POLL_MS)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [running, openId, tries])

  const show = (method: 'GET' | 'POST', path: string, body?: unknown): void => {
    setSure(false)
    void run(async (alive) => {
      const next = await api<Answer>(method, path, body)
      if (alive()) setOpen(next)
    })
  }
  return (
    <Card
      role="region"
      aria-label={practice ? txt('practiceReview') : txt('answerReview')}
      className="flex min-w-0 flex-col gap-4 [overflow-wrap:anywhere]"
    >
      {practice ? (
        <div className="flex flex-wrap gap-2">
          <p className="w-full text-sm text-muted">{txt('practiceSaveNote')}</p>
          {!open && practice.draft.trim() && (
            <Button
              disabled={busy}
              onClick={() =>
                show('POST', PATH, { question, answer: practice.draft, source: 'typed' })
              }
            >
              {txt('saveDraft')}
            </Button>
          )}
          {!open && practice.transcript?.trim() && (
            <Button
              disabled={busy}
              onClick={() =>
                show('POST', PATH, { question, answer: practice.transcript, source: 'spoken' })
              }
            >
              {txt('saveTranscript')}
            </Button>
          )}
          {open && (
            <p>
              {txt('reviewing')}{' '}
              {open.source === 'typed' ? txt('savedDraft') : txt('savedTranscript')}
              {txt('savedRemain')}
            </p>
          )}
        </div>
      ) : (
        <>
          <div>
            <h2 className="text-xl font-semibold">{txt('oneAnswer')}</h2>
            <p className="mt-1 text-sm text-muted">{txt('answerSaveNote')}</p>
          </div>
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              if (question.trim() && answer.trim())
                show('POST', PATH, { question, answer, source: 'typed' })
            }}
          >
            <label htmlFor={`${ids}-q`} className="text-sm font-semibold">
              {txt('questionToAnswer')}
              <input
                id={`${ids}-q`}
                className={field}
                maxLength={500}
                value={question}
                onChange={(e) => onQuestion(e.target.value)}
              />
            </label>
            <label htmlFor={`${ids}-a`} className="text-sm font-semibold">
              {txt('answerToReview')}
              <textarea
                id={`${ids}-a`}
                className={field}
                rows={6}
                maxLength={MAX_ANSWER}
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
              />
            </label>
            <div>
              <Button
                type="submit"
                variant="primary"
                disabled={busy || !question.trim() || !answer.trim()}
              >
                {txt('saveAnswer')}
              </Button>
            </div>
          </form>
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {'raw' in error ? error.raw : txt(error.key)}
        </p>
      )}
      {open && (
        <section aria-label={txt('checkedAnswer')} className="flex flex-col gap-3">
          <h3 className="font-semibold wrap-anywhere">{open.question}</h3>
          <p className="text-sm whitespace-pre-line wrap-anywhere">{open.answer}</p>
          <p className="text-sm text-muted">{txt('aiReviewConsent')}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={busy || running}
              onClick={() => show('POST', `${PATH}/${open.id}/review`)}
            >
              {open.state === 'done' ? txt('aiReviewAgain') : txt('aiReview')}
            </Button>
            {sure ? (
              <>
                <Button
                  variant="danger"
                  disabled={busy}
                  onClick={() =>
                    void run(async (alive) => {
                      await api('DELETE', `${PATH}/${open.id}`)
                      if (alive()) setOpen(null)
                    })
                  }
                >
                  {txt('deleteYes')}
                </Button>
                <Button onClick={() => setSure(false)}>{txt('keepAnswer')}</Button>
              </>
            ) : (
              <Button variant="ghost" disabled={busy} onClick={() => setSure(true)}>
                {txt('deleteAnswer')}
              </Button>
            )}
          </div>
          {running && (
            <p role="status" className="text-sm">
              {txt('aiReading', {
                current: Math.min(open.steps_done + 1, open.steps_total),
                total: open.steps_total
              })}
            </p>
          )}
          {open.state === 'stopped' && <p className="text-sm">{txt('aiStopped')}</p>}
          <AnswerReviewView value={open} />
        </section>
      )}
      {items.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-semibold">
            {txt('reviewedAnswers', { count: items.length })}
          </summary>
          <ul className="mt-2 flex flex-col gap-1">
            {items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  disabled={busy}
                  className="min-h-10 text-left text-sm text-accent underline wrap-anywhere"
                  onClick={() => show('GET', `${PATH}/${item.id}`)}
                >
                  {item.question}
                </button>{' '}
                <span className="text-sm text-muted">
                  {new Date(item.created_at).toLocaleDateString()}
                  {item.source === 'spoken' && txt('spokenSuffix')}
                  {item.median !== null && txt('practiceScoreSuffix', { value: item.median })}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  )
}
