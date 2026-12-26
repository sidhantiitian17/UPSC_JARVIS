import { useEffect, useRef, useState } from 'react'
import { askBooks, lineHint, reasonOr, type OpenTopic } from '../../api/subject-books'
import { Button } from '../../components/ui/button'
import { useSubjectText } from '../../i18n/screens/subject-books'
import type { AskedBooks } from './topic-trail'

export type AskRequest = { line: string; question: string }

/** What all books of the subject say, asked for by the owner. Every point names its book and page. */
export function SubjectAsk({
  topic,
  books,
  request,
  kept,
  onOpen,
  onKeepDoubt,
  onClose
}: {
  topic: OpenTopic
  books: number[]
  request: AskRequest
  /** An answer that is already here, after opening one of its sources. */
  kept?: AskedBooks
  onOpen: (documentId: number, page: number, words: string, asked: AskedBooks) => void
  onKeepDoubt?: (asked: AskedBooks) => void
  onClose: () => void
}): React.JSX.Element {
  const txt = useSubjectText()
  const [asked, setAsked] = useState<AskedBooks | null>(kept ?? null)
  const [question, setQuestion] = useState(kept?.question ?? request.question)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(!kept)
  const [hint, setHint] = useState<string | null>(null)
  const turn = useRef(0)

  const ask = async (words: string): Promise<void> => {
    const mine = ++turn.current
    setBusy(true)
    setError('')
    setHint(null)
    setAsked(null)
    try {
      const answer = await askBooks({
        ...topic,
        line: request.line,
        question: words.trim(),
        book_ids: books
      })
      if (mine === turn.current) setAsked({ line: request.line, question: words, answer })
    } catch (problem) {
      if (mine === turn.current) setError(reasonOr(problem, txt('askFailed')))
    } finally {
      if (mine === turn.current) setBusy(false)
    }
  }

  /** A doubt gets a hint first, when there is one that does not give the answer away. */
  const hintFirst = async (): Promise<void> => {
    const mine = ++turn.current
    const found = await lineHint(`${request.question} ${request.line}`.trim()).catch(() => null)
    if (mine !== turn.current) return
    if (!found?.text) return ask(request.question)
    setHint(found.text)
    setBusy(false)
  }

  useEffect(() => {
    const turns = turn
    // The press that opened this panel is the question; an answer brought along is not asked again.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!kept) void (request.line && request.question ? hintFirst() : ask(request.question))
    return () => void turns.current++
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per opened panel
  }, [])

  const answer = asked?.answer
  const source = (id: number, title: string, page: number, words: string): React.JSX.Element => (
    <button
      type="button"
      className="text-accent underline underline-offset-2"
      onClick={() => asked && onOpen(id, page, words, asked)}
    >
      {txt('source', { title, page })}
    </button>
  )

  return (
    <section
      aria-label={txt('answerTitle')}
      className="max-h-72 shrink-0 overflow-auto rounded-lg border border-line bg-surface p-3 text-sm"
    >
      <header className="flex items-start gap-2">
        <div className="mr-auto min-w-0">
          <h2 className="font-semibold">{txt(request.line ? 'answerLine' : 'answerTitle')}</h2>
          {request.line && (
            <blockquote className="line-clamp-2 border-l-4 border-accent pl-2 break-words">
              {request.line}
            </blockquote>
          )}
        </div>
        <Button variant="ghost" onClick={onClose}>
          {txt('close')}
        </Button>
      </header>
      <form
        className="my-2 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          void ask(question)
        }}
      >
        <input
          aria-label={txt('question')}
          placeholder={txt('question')}
          maxLength={1000}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          className="min-h-10 min-w-0 flex-1 rounded-lg border border-line bg-app-bg px-3"
        />
        <Button type="submit" disabled={busy}>
          {txt('askAgain')}
        </Button>
      </form>
      {busy && <p role="status">{txt('asking')}</p>}
      {hint && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="min-w-0 flex-1 break-words">{txt('hint', { hint })}</p>
          <Button variant="primary" onClick={() => void ask(question)}>
            {txt('showAnswer')}
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      {answer && (
        <div aria-live="polite" className="flex flex-col gap-2">
          {answer.points.length > 0 && (
            <ul className="flex list-disc flex-col gap-1 pl-5">
              {answer.points.map((point, n) => (
                <li key={n} className="break-words">
                  {point.text} {source(point.document_id, point.title, point.page, point.quote)}
                </li>
              ))}
            </ul>
          )}
          {answer.notice && <p className="text-muted">{answer.notice}</p>}
          {!answer.points.length && answer.passages.length > 0 && (
            <>
              <p>{txt('passages')}</p>
              <ul className="flex flex-col gap-2">
                {answer.passages.map((passage, n) => (
                  <li key={n} className="break-words">
                    {source(passage.document_id, passage.title, passage.page, passage.text)}
                    <p className="line-clamp-3 text-muted">{passage.text}</p>
                  </li>
                ))}
              </ul>
            </>
          )}
          {answer.missing.length > 0 && (
            <p className="text-muted">{txt('missing', { titles: answer.missing.join(', ') })}</p>
          )}
          {answer.dropped > 0 && answer.points.length > 0 && (
            <p className="text-muted">{txt('dropped', { n: answer.dropped })}</p>
          )}
          {onKeepDoubt && (
            <Button className="self-start" onClick={() => onKeepDoubt(asked)}>
              {txt('keepDoubt')}
            </Button>
          )}
        </div>
      )}
    </section>
  )
}
