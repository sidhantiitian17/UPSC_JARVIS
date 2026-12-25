import { ReportWrong } from '../screens/platform-status'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useGate } from '../gate/gate-host'
import type { CheckedPassage } from '../reader/checked-source'
import { TextOrigin } from '../reader/text-origin'
import { useTimer } from '../timer/timer-context'

type Schemas = components['schemas']
type Turn = Schemas['AskTurn']
type Passage = Schemas['AskPassage']
type Chats = Schemas['AskChats']
type Open = (passage: CheckedPassage, selectedQuote: string | null) => void

const pdfSourceUnavailable =
  'Exact PDF source is unavailable for this passage. Ask again for a current native-text source.'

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

function problem(error: unknown): string {
  const detail = error instanceof ApiError ? (error.body as { detail?: unknown } | null)?.detail : 0
  return typeof detail === 'string'
    ? detail
    : 'That did not work. Check that the local service is running, then try again.'
}

const place = (p: Passage): string => `${p.title}, page ${p.page}, paragraph ${p.paragraph}`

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

function Answer({
  turn,
  open,
  relatedOnly = false
}: {
  turn: Turn
  open: Open
  relatedOnly?: boolean
}): React.JSX.Element {
  const cited = new Set(turn.sentences.map((s) => s.source))
  const candidates = new Map(
    turn.passages.map((p) => [
      p.id,
      turn.passages.filter((other) => other.id === p.id).length === 1 ? openingCandidate(p) : null
    ])
  )
  const shown =
    turn.status === 'answered' ? turn.passages.filter((p) => cited.has(p.id)) : turn.passages
  const heading = relatedOnly
    ? 'Related passages in your books'
    : {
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
                const candidate = candidates.get(s.source)
                return (
                  <span key={i}>
                    {s.text}{' '}
                    {passage && candidate && (
                      <button
                        type="button"
                        className="rounded px-1 text-sm text-accent underline"
                        aria-label={`Open ${place(passage)}`}
                        onClick={() => open(candidate, sentenceQuote(s.quote, candidate.quote))}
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
              {shown.map((p) => {
                const candidate = candidates.get(p.id)
                return (
                  <li key={p.id} className="rounded-lg border border-line p-3">
                    {candidate ? (
                      <button
                        type="button"
                        className="text-left text-sm text-accent underline wrap-anywhere"
                        onClick={() => open(candidate, relatedOnly ? null : candidate.quote)}
                      >
                        {place(p)}
                      </button>
                    ) : (
                      <>
                        <span className="text-sm wrap-anywhere">{place(p)}</span>
                        <p className="text-sm text-muted">{pdfSourceUnavailable}</p>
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
  const { annotationsLocked, privacyRevision, privacyPending, privacyUncertain } = useGate()
  const { state: timer } = useTimer()
  if (privacyPending || privacyUncertain)
    return (
      <p role="status" className="text-sm text-muted">
        Book questions are hidden while the privacy state is unresolved.
      </p>
    )
  if (annotationsLocked || (timer.status === 'expired' && timer.kind === 'focus'))
    return (
      <p role="status" className="text-sm text-muted">
        Questions to your books open again after the recall gate.
      </p>
    )
  return <Ask key={privacyRevision} />
}

function Ask(): React.JSX.Element {
  const { requestReader, privacyRevision } = useGate()
  const input = useId()
  const [folded, setFolded] = useState(false)
  const [question, setQuestion] = useState('')
  const [turns, setTurns] = useState<Turn[]>([])
  const [relatedTurn, setRelatedTurn] = useState<Turn | null>(null)
  const [scopeOpen, setScopeOpen] = useState(false)
  const [index, setIndex] = useState<Schemas['IndexStatus'] | null>(null)
  const [preparingAll, setPreparingAll] = useState(false)
  const [stopRequested, setStopRequested] = useState(false)
  const [indexNeedsCheck, setIndexNeedsCheck] = useState(false)
  const stopPreparation = useRef(false)
  const [books, setBooks] = useState<Schemas['RelatedBooks'] | null>(null)
  const [bookId, setBookId] = useState(0)
  const [firstPage, setFirstPage] = useState('1')
  const [lastPage, setLastPage] = useState('1')
  const [chats, setChats] = useState<Chats['chats']>([])
  const [busy, setBusy] = useState(false)
  const [sure, setSure] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const alive = useRef(true)
  const chatId = turns.at(-1)?.chat_id ?? null
  const selectedBook = books?.books.find((book) => book.document_id === bookId)
  const first = Number(firstPage)
  const last = Number(lastPage)
  const validScope =
    selectedBook &&
    /^[a-f0-9]{64}$/.test(selectedBook.book_sha256) &&
    /^[1-9][0-9]{0,6}$/.test(firstPage) &&
    /^[1-9][0-9]{0,6}$/.test(lastPage) &&
    last >= first &&
    last <= selectedBook.page_count &&
    last - first < 64
      ? {
          document_id: selectedBook.document_id,
          book_sha256: selectedBook.book_sha256,
          first_page: first,
          last_page: last
        }
      : null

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
    if (scopeOpen) return // Enter may never upgrade a PDF-scoped offline query to normal Ask.
    const text = question.trim()
    if (text.length < 2) return setError('Type a question first.')
    void run(async () => {
      setRelatedTurn(null)
      const turn = await api<Turn>('POST', '/ask', { question: text, chat_id: chatId })
      if (!alive.current) return
      setTurns((old) => [...old, turn])
      setQuestion('')
      await loadChats()
    })
  }
  const checkIndex = (): void => {
    void run(async () => {
      setIndex(null)
      const snapshot = await api<Schemas['IndexStatus']>('GET', '/ask/related-index')
      if (alive.current) {
        setIndex(snapshot)
        setIndexNeedsCheck(false)
      }
    })
  }
  const prepareIndex = (all = false): void => {
    if (
      busy ||
      !index ||
      index.ready ||
      index.over_budget ||
      !index.model_fingerprint ||
      indexNeedsCheck
    )
      return
    const first = index
    stopPreparation.current = false
    setStopRequested(false)
    setPreparingAll(all)
    void run(async () => {
      let current = first
      try {
        do {
          if (!alive.current || stopPreparation.current) return
          const snapshot = await api<Schemas['IndexStatus']>('POST', '/ask/related-index/prepare', {
            confirmed: true,
            expected_revision: current.revision
          })
          if (!alive.current) return
          setIndex(snapshot)
          if (
            !snapshot.ready &&
            (snapshot.computed_this_batch <= 0 || snapshot.revision === current.revision)
          ) {
            throw new Error('Local index did not advance. Check the index before preparing again.')
          }
          current = snapshot
        } while (all && !current.ready && !current.over_budget && current.model_fingerprint)
      } catch (e) {
        if (alive.current) setIndexNeedsCheck(true)
        throw e
      } finally {
        if (alive.current) {
          setPreparingAll(false)
          setStopRequested(false)
        }
      }
    })
  }
  const loadScope = (): void => {
    void run(async () => {
      setScopeOpen(true)
      setBooks(null)
      setBookId(0)
      setFirstPage('1')
      setLastPage('1')
      setRelatedTurn(null)
      const found = await api<Schemas['RelatedBooks']>('GET', '/ask/related-books')
      if (alive.current) setBooks(found)
    })
  }
  const findRelated = (): void => {
    if (scopeOpen && !validScope) return setError('Select a PDF and a valid page range.')
    const text = question.trim()
    if (text.length < 2) return setError('Type a question first.')
    void run(async () => {
      setRelatedTurn(null)
      const turn = await api<Turn>('POST', '/ask', {
        question: text,
        related_only: true,
        ...(scopeOpen && validScope ? { related_scope: validScope } : {})
      })
      if (!alive.current) return
      setRelatedTurn(turn)
      setQuestion((current) => (current.trim() === text ? '' : current))
    })
  }
  const openChat = (id: string): Promise<void> =>
    run(async () => {
      setRelatedTurn(null)
      const found = await api<Schemas['AskTurns']>('GET', `/ask/chats/${id}`)
      if (alive.current) setTurns(found.turns)
    })
  const remove = (id?: string): Promise<void> =>
    run(async () => {
      setRelatedTurn(null)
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
          {turns.length > 0
            ? 'Back to your answer'
            : relatedTurn
              ? 'Back to related passages'
              : 'Ask your books'}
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
      {relatedTurn && (
        <ul>
          <Answer turn={relatedTurn} open={open} relatedOnly />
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
        <Button type="submit" variant="primary" disabled={busy || scopeOpen}>
          Ask
        </Button>
        <Button type="button" disabled={busy || (scopeOpen && !validScope)} onClick={findRelated}>
          Find related passages offline
        </Button>
        {!scopeOpen && (
          <Button type="button" variant="ghost" disabled={busy} onClick={loadScope}>
            Choose PDF pages
          </Button>
        )}
        {scopeOpen && (
          <fieldset disabled={busy} className="basis-full rounded-lg border border-line p-3">
            <legend className="px-1 text-sm font-semibold">Offline search scope</legend>
            <div className="flex flex-wrap gap-3">
              <label className="min-w-56 flex-1 text-sm">
                PDF for offline related search
                <select
                  className="mt-1 block w-full rounded border border-line bg-app-bg p-2"
                  value={bookId}
                  onChange={(event) => {
                    const id = Number(event.target.value)
                    setBookId(id)
                    setFirstPage('1')
                    const book = books?.books.find((item) => item.document_id === id)
                    setLastPage(String(Math.min(book?.page_count ?? 1, 64)))
                    setRelatedTurn(null)
                  }}
                >
                  <option value={0}>Select an indexed PDF</option>
                  {books?.books.map((book) => (
                    <option key={book.document_id} value={book.document_id}>
                      {book.title} · {book.page_count} pages · {book.book_sha256.slice(0, 8)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="w-24 text-sm">
                First page
                <input
                  className="mt-1 block w-full rounded border border-line bg-app-bg p-2"
                  value={firstPage}
                  inputMode="numeric"
                  maxLength={7}
                  disabled={!selectedBook}
                  onChange={(event) => {
                    setFirstPage(event.target.value)
                    setRelatedTurn(null)
                  }}
                />
              </label>
              <label className="w-24 text-sm">
                Last page
                <input
                  className="mt-1 block w-full rounded border border-line bg-app-bg p-2"
                  value={lastPage}
                  inputMode="numeric"
                  maxLength={7}
                  disabled={!selectedBook}
                  onChange={(event) => {
                    setLastPage(event.target.value)
                    setRelatedTurn(null)
                  }}
                />
              </label>
            </div>
            <p className="mt-2 text-sm text-muted">
              Choose up to 64 pages. Only the selected edition and range will be searched. Normal
              Ask is disabled while this scope is open.
            </p>
            {books?.truncated && (
              <p className="text-sm text-muted">Showing the 100 most recently indexed PDFs.</p>
            )}
            {books && !books.books.length && (
              <p className="text-sm text-muted">No searchable, text-native PDFs are indexed.</p>
            )}
            <Button type="button" variant="ghost" onClick={loadScope}>
              Reload PDF list
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setScopeOpen(false)
                setBooks(null)
                setRelatedTurn(null)
                setError(null)
              }}
            >
              Clear PDF scope
            </Button>
          </fieldset>
        )}
        {chatId && (
          <Button
            disabled={busy}
            onClick={() => {
              setTurns([])
              setRelatedTurn(null)
            }}
          >
            New question
          </Button>
        )}
      </form>
      <p className="text-sm text-muted">
        Searches the text of every book in your library. If you turned on study AI in Settings, the
        question and the passages found are sent to that AI to word an answer. Offline related
        search does not send or save your question.
      </p>
      <section
        aria-label="Whole-library local vector index"
        className="rounded-lg border border-line p-3"
      >
        <h3 className="text-sm font-semibold">Whole-library offline vector index</h3>
        <p className="text-sm text-muted">
          Optional: explicitly prepare native PDF paragraphs on this computer (up to 256 per
          table-model batch or 8 per ONNX batch). Derived vectors stay local and can be erased in
          Privacy. No model download or online AI is used.
        </p>
        <p className="text-sm text-muted">
          Recommended optional model: E5-small (configured locally by the owner). MiniLM is a
          smaller-memory alternative. Without explicit model setup, keyword and concept search
          remain active; nothing is downloaded or activated automatically.
        </p>
        <Button type="button" disabled={busy} onClick={checkIndex}>
          Check local vector index
        </Button>
        {index && (
          <>
            <p className="text-sm">
              At last check: {index.processed_chunks}/{index.total_chunks} native paragraphs
              processed, {index.vector_chunks} with vectors;{' '}
              {Math.max(0, index.total_chunks - index.processed_chunks)} remaining.
            </p>
            <p className="text-sm text-muted">
              {!index.model_fingerprint
                ? 'No usable local embedding model is configured.'
                : index.over_budget
                  ? 'Library exceeds the whole-library index cap. Keyword and concept search remain available.'
                  : index.ready
                    ? 'Complete at last check. Source or model changes invalidate these vectors.'
                    : 'Index incomplete or stale. Cached vectors are disabled until preparation completes.'}
            </p>
            <Button
              type="button"
              disabled={
                busy ||
                index.ready ||
                index.over_budget ||
                !index.model_fingerprint ||
                indexNeedsCheck
              }
              onClick={() => prepareIndex()}
            >
              Prepare next local batch
            </Button>
            <Button
              type="button"
              disabled={
                busy ||
                index.ready ||
                index.over_budget ||
                !index.model_fingerprint ||
                indexNeedsCheck
              }
              onClick={() => prepareIndex(true)}
            >
              Prepare all local batches
            </Button>
            {preparingAll && (
              <Button
                type="button"
                disabled={stopRequested}
                onClick={() => {
                  stopPreparation.current = true
                  setStopRequested(true)
                }}
              >
                {stopRequested ? 'Stopping after this batch…' : 'Stop after this batch'}
              </Button>
            )}
            {indexNeedsCheck && (
              <p className="text-sm text-muted">
                Preparation paused. Check the index before resuming.
              </p>
            )}
          </>
        )}
      </section>
      {busy && (
        <p role="status" className="text-sm">
          {preparingAll
            ? 'Preparing local index batches. Stay here to continue or stop after the current batch.'
            : 'Looking in your books. With AI on this can take a minute.'}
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
