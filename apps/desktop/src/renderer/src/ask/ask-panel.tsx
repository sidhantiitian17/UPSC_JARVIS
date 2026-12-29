import { ReportWrong } from '../screens/platform-status'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useGate } from '../gate/gate-host'
import { useAskBooksText } from '../i18n/screens/ask-books'
import type { CheckedPassage } from '../reader/checked-source'
import { TextOrigin } from '../reader/text-origin'
import { useTimer } from '../timer/timer-context'
import { OfflineRelated } from './offline-related'

type Schemas = components['schemas']
type Turn = Schemas['AskTurn']
type Passage = Schemas['AskPassage']
type Chats = Schemas['AskChats']
type Open = (passage: CheckedPassage, selectedQuote: string | null) => void

function openingCandidate(passage: Passage): CheckedPassage | null {
  const source = passage.citation
  if (
    !source ||
    passage.text_source != null ||
    source.document_id !== passage.document_id ||
    source.page !== passage.page ||
    source.ordinal + 1 !== passage.paragraph ||
    source.quote !== passage.text ||
    typeof source.quote !== 'string' ||
    !source.quote.trim() ||
    source.quote.length > 1800 ||
    ![source.document_id, source.chunk_id, source.page].every(
      (n) => Number.isSafeInteger(n) && n > 0
    ) ||
    ![source.ordinal, source.char_start, source.char_end].every(
      (n) => Number.isSafeInteger(n) && n >= 0
    ) ||
    source.char_end - source.char_start !== Array.from(source.quote).length ||
    ![source.source_digest, source.book_sha256].every(
      (digest) => typeof digest === 'string' && digest.length === 64 && /^[a-f0-9]+$/.test(digest)
    )
  )
    return null
  // Only transfer the known local index identity, not other metadata in the answer.
  const {
    document_id,
    chunk_id,
    source_digest,
    book_sha256,
    page,
    ordinal,
    char_start,
    char_end,
    quote
  } = source
  return {
    document_id,
    chunk_id,
    source_digest,
    book_sha256,
    page,
    ordinal,
    char_start,
    char_end,
    quote
  }
}

function sentenceQuote(raw: string, source: string): string | null {
  return typeof raw === 'string' && raw.length <= 1800 && raw.trim() && source.includes(raw)
    ? raw
    : null
}

type PanelError = { message: 'failed' | 'typeQuestion' } | { detail: string }

function problem(error: unknown): PanelError | null {
  const detail = error instanceof ApiError ? (error.body as { detail?: unknown } | null)?.detail : 0
  return typeof detail === 'string' ? (detail ? { detail } : null) : { message: 'failed' }
}

/** The passage as stored, with the exact words an answer rests on marked. */
function Text({ text, quotes }: { text: string; quotes: string[] }): React.JSX.Element {
  const quote = quotes.find((q) => sentenceQuote(q, text) !== null)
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
  const text = useAskBooksText()
  const place = (p: Passage): string =>
    text('place', { title: p.title, page: p.page, paragraph: p.paragraph })
  const cited = new Set(turn.sentences.map((s) => s.source))
  const candidates = new Map(
    turn.passages.map((p) => [
      p.id,
      turn.passages.filter((other) => other.id === p.id).length === 1 ? openingCandidate(p) : null
    ])
  )
  const shown =
    turn.status === 'answered' ? turn.passages.filter((p) => cited.has(p.id)) : turn.passages
  const heading = text(turn.status)
  return (
    <li>
      <article aria-label={turn.question} className="flex flex-col gap-3 border-t border-line pt-4">
        <h3 className="font-semibold wrap-anywhere">{turn.question}</h3>
        {turn.status === 'not_in_books' && <p>{text('notFound')}</p>}
        {turn.sentences.length > 0 && (
          <>
            <p className="leading-relaxed wrap-anywhere">
              {turn.sentences.map((s, i) => {
                const passage = turn.passages.find((p) => p.id === s.source)
                const candidate = candidates.get(s.source)
                return (
                  <span key={i}>
                    {s.text}{' '}
                    {passage && candidate && (
                      <button
                        type="button"
                        className="rounded px-1 text-sm text-accent underline"
                        aria-label={text('openPlace', { place: place(passage) })}
                        onClick={() => open(candidate, sentenceQuote(s.quote, candidate.quote))}
                      >
                        {text('shortPage', { page: passage.page })}
                      </button>
                    )}{' '}
                  </span>
                )
              })}
            </p>
            <p className="text-sm text-muted">{text('aiCaveat', { model: turn.model ?? '' })}</p>
          </>
        )}
        {turn.id > 0 && turn.status === 'answered' && (
          <ReportWrong kind="answer" target={String(turn.id)} />
        )}
        {turn.dropped > 0 && turn.status === 'answered' && (
          <p className="text-sm text-muted">
            {turn.dropped === 1 ? text('droppedOne') : text('droppedMany', { n: turn.dropped })}
          </p>
        )}
        {turn.notice && <p className="text-sm text-muted">{turn.notice}</p>}
        {turn.gone > 0 && <p className="text-sm text-muted">{text('gone')}</p>}
        {shown.length > 0 && (
          <section aria-label={heading} className="flex flex-col gap-2">
            <h4 className="text-sm font-semibold">{heading}</h4>
            <ul className="flex flex-col gap-2">
              {shown.map((p) => {
                const candidate = candidates.get(p.id)
                return (
                  <li key={p.id} className="rounded-lg border border-line p-3">
                    {candidate ? (
                      <button
                        type="button"
                        className="text-left text-sm text-accent underline wrap-anywhere"
                        onClick={() => open(candidate, candidate.quote)}
                      >
                        {place(p)}
                      </button>
                    ) : (
                      <>
                        <span className="text-sm wrap-anywhere">{place(p)}</span>
                        <p className="text-sm text-muted">{text('sourceUnavailable')}</p>
                      </>
                    )}
                    <TextOrigin chunk={p} />
                    <blockquote className="mt-1 text-sm whitespace-pre-line wrap-anywhere">
                      <Text
                        text={p.text}
                        quotes={turn.sentences.filter((s) => s.source === p.id).map((s) => s.quote)}
                      />
                    </blockquote>
                  </li>
                )
              })}
            </ul>
          </section>
        )}
        {turn.related.length > 0 && (
          <section aria-label={text('related')} className="text-sm">
            <h4 className="font-semibold">{text('relatedTitle')}</h4>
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
                    {r.kind === 'headline' && ` · ${text('notChecked')}`}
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
  const text = useAskBooksText()
  const { annotationsLocked, privacyRevision, privacyPending, privacyUncertain } = useGate()
  const { state: timer } = useTimer()
  if (privacyPending || privacyUncertain)
    return (
      <p role="status" className="text-sm text-muted">
        {text('privacy')}
      </p>
    )
  if (annotationsLocked || (timer.status === 'expired' && timer.kind === 'focus'))
    return (
      <p role="status" className="text-sm text-muted">
        {text('recall')}
      </p>
    )
  return <Ask key={privacyRevision} />
}

function Ask(): React.JSX.Element {
  const text = useAskBooksText()
  const { requestReader, privacyRevision } = useGate()
  const input = useId()
  const [folded, setFolded] = useState(false)
  const [question, setQuestion] = useState('')
  const [turns, setTurns] = useState<Turn[]>([])
  const [chats, setChats] = useState<Chats['chats']>([])
  const [busy, setBusy] = useState(false)
  const [sure, setSure] = useState(false)
  const [error, setError] = useState<PanelError | null>(null)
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
    const asked = question.trim()
    if (asked.length < 2) return setError({ message: 'typeQuestion' })
    void run(async () => {
      const turn = await api<Turn>('POST', '/ask', { question: asked, chat_id: chatId })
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
  const open: Open = (passage, selectedQuote) => {
    setFolded(true)
    requestReader({
      documentId: passage.document_id,
      page: passage.page,
      citation: {
        ...passage,
        ask_reference: { selected_quote: selectedQuote, privacy_revision: privacyRevision }
      }
    })
  }

  if (folded)
    return (
      <div>
        <Button onClick={() => setFolded(false)}>
          {text(turns.length > 0 ? 'back' : 'title')}
        </Button>
      </div>
    )
  return (
    <Card className="flex max-w-3xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{text('title')}</h2>
        <Button variant="ghost" onClick={() => setFolded(true)}>
          {text('closer')}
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
            {text(chatId ? 'followUp' : 'question')}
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
          {text('ask')}
        </Button>
        {chatId && (
          <Button disabled={busy} onClick={() => setTurns([])}>
            {text('newQuestion')}
          </Button>
        )}
      </form>
      <p className="text-sm text-muted">{text('intro')}</p>
      <OfflineRelated openingCandidate={openingCandidate} open={open} />
      {busy && (
        <p role="status" className="text-sm">
          {text('busy')}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {'detail' in error ? error.detail : text(error.message)}
        </p>
      )}
      {chats.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-semibold">
            {text('earlier', { n: chats.length })}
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
                  aria-label={text('deleteTitle', { title: chat.title })}
                  onClick={() => void remove(chat.chat_id)}
                >
                  {text('delete')}
                </Button>
              </li>
            ))}
          </ul>
          {sure ? (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="text-sm">{text('deleteConfirm')}</span>
              <Button variant="danger" disabled={busy} onClick={() => void remove()}>
                {text('yesDeleteAll')}
              </Button>
              <Button onClick={() => setSure(false)}>{text('keep')}</Button>
            </div>
          ) : (
            <Button className="mt-2" variant="ghost" disabled={busy} onClick={() => setSure(true)}>
              {text('deleteAll')}
            </Button>
          )}
        </details>
      )}
    </Card>
  )
}
