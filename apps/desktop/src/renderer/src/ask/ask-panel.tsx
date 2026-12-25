import { ReportWrong } from '../screens/platform-status'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useGate } from '../gate/gate-host'
import { TextOrigin } from '../reader/text-origin'

type Schemas = components['schemas']
type Turn = Schemas['AskTurn']
type Passage = Schemas['AskPassage']
type Chats = Schemas['AskChats']
type Open = (passage: Passage) => void

function problem(error: unknown): string {
  const detail = error instanceof ApiError ? (error.body as { detail?: unknown } | null)?.detail : 0
  return typeof detail === 'string'
    ? detail
    : 'That did not work. Check that the local service is running, then try again.'
}

const place = (p: Passage): string => `${p.title}, page ${p.page}, paragraph ${p.paragraph}`

/** The passage as stored, with the exact words an answer rests on marked. */
function Text({ text, quotes }: { text: string; quotes: string[] }): React.JSX.Element {
  const quote = quotes.find((q) => text.includes(q))
  if (!quote) return <>{text}</>
  const at = text.indexOf(quote)
  return (
    <>
      {text.slice(0, at)}
      <mark className="rounded bg-accent/25 text-fg">{quote}</mark>
      <Text
        text={text.slice(at + quote.length)}
        quotes={quotes.filter((other) => other !== quote)}
      />
    </>
  )
}

function Answer({ turn, open }: { turn: Turn; open: Open }): React.JSX.Element {
  const cited = new Set(turn.sentences.map((s) => s.source))
  const shown =
    turn.status === 'answered' ? turn.passages.filter((p) => cited.has(p.id)) : turn.passages
  const heading = {
    answered: 'Where this comes from',
    passages: 'Best passages in your books',
    not_in_books: 'Closest passages, which may not answer this'
  }[turn.status]
  return (
    <li>
      <article aria-label={turn.question} className="flex flex-col gap-3 border-t border-line pt-4">
        <h3 className="font-semibold wrap-anywhere">{turn.question}</h3>
        {turn.status === 'not_in_books' && <p>This is not in your books.</p>}
        {turn.sentences.length > 0 && (
          <>
            <p className="leading-relaxed wrap-anywhere">
              {turn.sentences.map((s, i) => {
                const passage = turn.passages.find((p) => p.id === s.source)
                return (
                  <span key={i}>
                    {s.text}{' '}
                    {passage && (
                      <button
                        type="button"
                        className="rounded px-1 text-sm text-accent underline"
                        aria-label={`Open ${place(passage)}`}
                        onClick={() => open(passage)}
                      >
                        p. {passage.page}
                      </button>
                    )}{' '}
                  </span>
                )
              })}
            </p>
            <p className="text-sm text-muted">
              Written by AI ({turn.model}). The app checked that the quoted words are in your book,
              not that the meaning is right. Read the passage before you rely on it.
            </p>
          </>
        )}
        {turn.id > 0 && turn.status === 'answered' && (
          <ReportWrong kind="answer" target={String(turn.id)} />
        )}
        {turn.dropped > 0 && turn.status === 'answered' && (
          <p className="text-sm text-muted">
            {turn.dropped === 1 ? '1 sentence was' : `${turn.dropped} sentences were`} left out
            because your books did not back {turn.dropped === 1 ? 'it' : 'them'}.
          </p>
        )}
        {turn.notice && <p className="text-sm text-muted">{turn.notice}</p>}
        {turn.gone > 0 && (
          <p className="text-sm text-muted">
            Some text this used has changed or was removed from your library, so it is not shown.
          </p>
        )}
        {shown.length > 0 && (
          <section aria-label={heading} className="flex flex-col gap-2">
            <h4 className="text-sm font-semibold">{heading}</h4>
            <ul className="flex flex-col gap-2">
              {shown.map((p) => (
                <li key={p.id} className="rounded-lg border border-line p-3">
                  <button
                    type="button"
                    className="text-left text-sm text-accent underline wrap-anywhere"
                    onClick={() => open(p)}
                  >
                    {place(p)}
                  </button>
                  <TextOrigin chunk={p} />
                  <blockquote className="mt-1 text-sm whitespace-pre-line wrap-anywhere">
                    <Text
                      text={p.text}
                      quotes={turn.sentences.filter((s) => s.source === p.id).map((s) => s.quote)}
                    />
                  </blockquote>
                </li>
              ))}
            </ul>
          </section>
        )}
        {turn.related.length > 0 && (
          <section aria-label="Related" className="text-sm">
            <h4 className="font-semibold">Related, not used for the answer</h4>
            <ul className="mt-1 flex flex-col gap-1">
              {turn.related.map((r) => (
                <li key={`${r.kind}:${r.title}`} className="wrap-anywhere">
                  <Link
                    className="text-accent underline"
                    to={r.kind === 'syllabus' ? '/syllabus' : '/ca'}
                  >
                    {r.title}
                  </Link>{' '}
                  <span className="text-muted">
                    {r.detail}
                    {r.kind === 'headline' && ' · not checked'}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </article>
    </li>
  )
}

/** Locked during recall, so that answers cannot be looked up; a fresh mount clears them from view. */
export function AskPanel(): React.JSX.Element {
  const { annotationsLocked, privacyRevision } = useGate()
  if (annotationsLocked)
    return (
      <p role="status" className="text-sm text-muted">
        Questions to your books open again after the recall gate.
      </p>
    )
  return <Ask key={privacyRevision} />
}

function Ask(): React.JSX.Element {
  const { requestReader } = useGate()
  const input = useId()
  const [folded, setFolded] = useState(false)
  const [question, setQuestion] = useState('')
  const [turns, setTurns] = useState<Turn[]>([])
  const [chats, setChats] = useState<Chats['chats']>([])
  const [busy, setBusy] = useState(false)
  const [sure, setSure] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const alive = useRef(true)
  const chatId = turns.at(-1)?.chat_id ?? null

  const loadChats = useCallback(async (): Promise<void> => {
    try {
      const found = await api<Chats>('GET', '/ask/chats')
      if (alive.current) setChats(found.chats)
    } catch {
      // Asking still works without the list of earlier chats.
    }
  }, [])
  useEffect(() => {
    alive.current = true
    // eslint-disable-next-line react-hooks/set-state-in-effect -- set after the request answers
    void loadChats()
    return () => {
      alive.current = false
    }
  }, [loadChats])

  const run = async (work: () => Promise<void>): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError(null)
    setSure(false)
    try {
      await work()
    } catch (e) {
      if (alive.current) setError(problem(e))
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  const ask = (event: React.FormEvent): void => {
    event.preventDefault()
    const text = question.trim()
    if (text.length < 2) return setError('Type a question first.')
    void run(async () => {
      const turn = await api<Turn>('POST', '/ask', { question: text, chat_id: chatId })
      if (!alive.current) return
      setTurns((old) => [...old, turn])
      setQuestion('')
      await loadChats()
    })
  }
  const openChat = (id: string): Promise<void> =>
    run(async () => {
      const found = await api<Schemas['AskTurns']>('GET', `/ask/chats/${id}`)
      if (alive.current) setTurns(found.turns)
    })
  const remove = (id?: string): Promise<void> =>
    run(async () => {
      const left = await api<Chats>('DELETE', id ? `/ask/chats/${id}` : '/ask/chats')
      if (!alive.current) return
      setChats(left.chats)
      if (!id || id === chatId) setTurns([])
    })
  const open: Open = (passage) => {
    setFolded(true)
    requestReader({ documentId: passage.document_id, page: passage.page })
  }

  if (folded)
    return (
      <div>
        <Button onClick={() => setFolded(false)}>
          {turns.length > 0 ? 'Back to your answer' : 'Ask your books'}
        </Button>
      </div>
    )
  return (
    <Card className="flex max-w-3xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Ask your books</h2>
        <Button variant="ghost" onClick={() => setFolded(true)}>
          Hide
        </Button>
      </div>
      {turns.length > 0 && (
        <ul className="flex flex-col gap-4">
          {turns.map((turn) => (
            <Answer key={turn.id} turn={turn} open={open} />
          ))}
        </ul>
      )}
      <form onSubmit={ask} className="flex flex-wrap items-end gap-2">
        <div className="min-w-60 flex-1">
          <label htmlFor={input} className="text-sm font-semibold">
            {chatId ? 'Ask a follow-up' : 'Your question'}
          </label>
          <input
            id={input}
            value={question}
            maxLength={500}
            onChange={(e) => setQuestion(e.target.value)}
            className="mt-1 block min-h-10 w-full rounded-lg border border-line bg-app-bg px-3"
          />
        </div>
        <Button type="submit" variant="primary" disabled={busy}>
          Ask
        </Button>
        {chatId && (
          <Button disabled={busy} onClick={() => setTurns([])}>
            New question
          </Button>
        )}
      </form>
      <p className="text-sm text-muted">
        Searches the text of every book in your library. If you turned on study AI in Settings, the
        question and the passages found are sent to that AI to word an answer.
      </p>
      {busy && (
        <p role="status" className="text-sm">
          Looking in your books. With AI on this can take a minute.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {chats.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-semibold">
            Earlier questions ({chats.length})
          </summary>
          <ul className="mt-2 flex flex-col gap-1">
            {chats.map((chat) => (
              <li key={chat.chat_id} className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={busy}
                  className="min-h-10 text-left text-sm text-accent underline wrap-anywhere"
                  onClick={() => void openChat(chat.chat_id)}
                >
                  {chat.title}
                </button>
                <Button
                  variant="ghost"
                  disabled={busy}
                  aria-label={`Delete “${chat.title}”`}
                  onClick={() => void remove(chat.chat_id)}
                >
                  Delete
                </Button>
              </li>
            ))}
          </ul>
          {sure ? (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="text-sm">Delete every question and answer?</span>
              <Button variant="danger" disabled={busy} onClick={() => void remove()}>
                Yes, delete all
              </Button>
              <Button onClick={() => setSure(false)}>Keep</Button>
            </div>
          ) : (
            <Button className="mt-2" variant="ghost" disabled={busy} onClick={() => setSure(true)}>
              Delete all
            </Button>
          )}
        </details>
      )}
    </Card>
  )
}
