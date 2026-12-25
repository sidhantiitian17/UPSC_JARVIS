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
const CRITERIA: [Check['criterion'], string][] = [
  ['facts', 'Facts to check'],
  ['balance', 'Balance'],
  ['ethics', 'Ethics and fairness'],
  ['structure', 'Structure']
]
const STATUS: Record<Check['status'], string> = { ok: 'Found', look: 'Look again', info: 'Note' }

function Quote({ text }: { text: string }): React.JSX.Element {
  return (
    <blockquote className="mt-1 border-l-2 border-line pl-3 text-muted whitespace-pre-line wrap-anywhere">
      {text}
    </blockquote>
  )
}

/** Shows one saved answer: code checks first, then the AI readings when there are any. */
export function AnswerReviewView({ value }: { value: Answer }): React.JSX.Element {
  return (
    <div className="flex flex-col gap-4">
      {value.result?.score && <ContentScoreView score={value.result.score} />}
      {value.result?.notes.map((note) => (
        <p key={note} className="text-sm">
          {note}
        </p>
      ))}
      {CRITERIA.map(([id, title]) => (
        <section key={id} aria-label={title} className="border-t border-line pt-3 text-sm">
          <h4 className="font-semibold">{title}</h4>
          <ul className="mt-1 flex flex-col gap-2">
            {id === 'facts' &&
              value.result?.facts_to_check.map((quote) => (
                <li key={quote}>
                  AI is not sure about this. Check it in a reliable source.
                  <Quote text={quote} />
                </li>
              ))}
            {value.checks
              .filter((c) => c.criterion === id)
              .map((c, i) => (
                <li key={i}>
                  <span className="font-semibold">{STATUS[c.status]}.</span> {c.text}
                  {c.quote && <Quote text={c.quote} />}
                </li>
              ))}
          </ul>
        </section>
      ))}
      <p className="text-sm text-muted">
        “Found”, “Look again” and “Note” come from matching words on this PC, not from judging your
        points.
      </p>
    </div>
  )
}

type ReviewProps = { question: string } & (
  | { onQuestion: (text: string) => void; practice?: never }
  | { practice: { draft: string; transcript?: string }; onQuestion?: never }
)

export function AnswerReview({ question, onQuestion, practice }: ReviewProps): React.JSX.Element {
  const ids = useId()
  const [answer, setAnswer] = useState('')
  const [open, setOpen] = useState<Answer | null>(null)
  const [items, setItems] = useState<Item[]>([])
  const [sure, setSure] = useState(false)
  const [tries, setTries] = useState(0)
  const { busy, error, run } = useRun()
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
      aria-label={practice ? 'Practice content review' : 'Answer review'}
      className="flex flex-col gap-4"
    >
      {practice ? (
        <div className="flex flex-wrap gap-2">
          <p className="w-full text-sm text-muted">
            Save the question and selected text on this PC until deleted. No audio or video is
            saved. AI review is optional.
          </p>
          {!open && practice.draft.trim() && (
            <Button
              disabled={busy}
              onClick={() =>
                show('POST', PATH, { question, answer: practice.draft, source: 'typed' })
              }
            >
              Save and check draft
            </Button>
          )}
          {!open && practice.transcript?.trim() && (
            <Button
              disabled={busy}
              onClick={() =>
                show('POST', PATH, { question, answer: practice.transcript, source: 'spoken' })
              }
            >
              Save and check transcript
            </Button>
          )}
          {open && (
            <p>
              Reviewing {open.source === 'typed' ? 'saved draft' : 'saved transcript'}. Saved
              answers remain in Answer review after practice.
            </p>
          )}
        </div>
      ) : (
        <>
          <div>
            <h2 className="text-xl font-semibold">Review one answer</h2>
            <p className="mt-1 text-sm text-muted">
              The answer is saved on this PC until you delete it. The checks need no AI.
            </p>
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
              Question to answer
              <input
                id={`${ids}-q`}
                className={field}
                maxLength={500}
                value={question}
                onChange={(e) => onQuestion(e.target.value)}
              />
            </label>
            <label htmlFor={`${ids}-a`} className="text-sm font-semibold">
              Answer to review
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
                Save and check answer
              </Button>
            </div>
          </form>
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {open && (
        <section aria-label="Checked answer" className="flex flex-col gap-3">
          <h3 className="font-semibold wrap-anywhere">{open.question}</h3>
          <p className="text-sm whitespace-pre-line wrap-anywhere">{open.answer}</p>
          <p className="text-sm text-muted">
            AI review sends only this question and answer to the AI you allowed in Settings. With
            study AI set to local, they stay on this PC.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={busy || running}
              onClick={() => show('POST', `${PATH}/${open.id}/review`)}
            >
              {open.state === 'done' ? 'Get AI review again' : 'Get AI review'}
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
                  Yes, delete this answer
                </Button>
                <Button onClick={() => setSure(false)}>Keep answer</Button>
              </>
            ) : (
              <Button variant="ghost" disabled={busy} onClick={() => setSure(true)}>
                Delete this answer
              </Button>
            )}
          </div>
          {running && (
            <p role="status" className="text-sm">
              AI is reading: step {Math.min(open.steps_done + 1, open.steps_total)} of{' '}
              {open.steps_total}. You can leave this page; the result is saved.
            </p>
          )}
          {open.state === 'stopped' && (
            <p className="text-sm">The last AI review did not finish. You can start it again.</p>
          )}
          <AnswerReviewView value={open} />
        </section>
      )}
      {items.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-semibold">
            Reviewed answers ({items.length})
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
                  {item.source === 'spoken' && ' · spoken'}
                  {item.median !== null && ` · practice score ${item.median}`}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  )
}
