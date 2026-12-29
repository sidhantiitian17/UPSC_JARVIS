import { useLayoutEffect, useId, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { useAskBooksText } from '../i18n/screens/ask-books'
import { useOfflineSearchText } from '../i18n/screens/offline-search'
import type { CheckedPassage } from '../reader/checked-source'
import { TextOrigin } from '../reader/text-origin'

type Turn = components['schemas']['AskTurn']
type Passage = Turn['passages'][number]
type Scope = components['schemas']['RelatedScope']
type Books = components['schemas']['RelatedBooks']
type Index = components['schemas']['IndexStatus']
type Props = {
  openingCandidate: (passage: Passage) => CheckedPassage | null
  open: (passage: CheckedPassage, selectedQuote: string | null) => void
}

function validBatch(before: Index, after: Index): boolean {
  const count = after.computed_this_batch
  return (
    Number.isSafeInteger(count) &&
    count >= 0 &&
    count <= 256 &&
    (count > 0 || after.ready) &&
    Number.isSafeInteger(after.total_chunks) &&
    after.total_chunks === before.total_chunks &&
    after.total_chunks <= 25000 &&
    Number.isSafeInteger(after.processed_chunks) &&
    after.processed_chunks >= 0 &&
    after.processed_chunks === before.processed_chunks + count &&
    after.processed_chunks <= after.total_chunks &&
    after.ready === (after.processed_chunks === after.total_chunks) &&
    after.over_budget === false &&
    after.model_fingerprint === before.model_fingerprint &&
    typeof after.revision === 'string' &&
    /^[a-f0-9]{64}$/.test(after.revision) &&
    after.revision !== before.revision
  )
}

export function OfflineRelated(props: Props): React.JSX.Element {
  const t = useOfflineSearchText()
  const [visible, setVisible] = useState(false)
  return (
    <section className="flex flex-col gap-3 border-t border-line pt-3">
      <Button
        type="button"
        variant="ghost"
        aria-expanded={visible}
        onClick={() => setVisible(!visible)}
      >
        {t(visible ? 'hide' : 'title')}
      </Button>
      {visible && <Workspace {...props} />}
    </section>
  )
}

function Workspace({ openingCandidate, open }: Props): React.JSX.Element {
  const t = useOfflineSearchText()
  const text = useAskBooksText()
  const id = useId()
  const [question, setQuestion] = useState('')
  const [scopeOpen, setScopeOpen] = useState(false)
  const [books, setBooks] = useState<Books | null>(null)
  const [selectedId, setSelectedId] = useState('')
  const [first, setFirst] = useState('1')
  const [last, setLast] = useState('1')
  const [result, setResult] = useState<Turn | null>(null)
  const [index, setIndex] = useState<Index | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [sequence, setSequence] = useState<'idle' | 'running' | 'stopping'>('idle')
  const stop = useRef(false)
  const pending = useRef(false)
  const alive = useRef(true)
  useLayoutEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      stop.current = true
    }
  }, [])
  const book = books?.books.find((value) => String(value.document_id) === selectedId)
  const scope: Scope | null =
    book &&
    Number.isSafeInteger(book.document_id) &&
    book.document_id > 0 &&
    /^[a-f0-9]{64}$/.test(book.book_sha256) &&
    /^[1-9][0-9]{0,6}$/.test(first) &&
    /^[1-9][0-9]{0,6}$/.test(last) &&
    Number(last) >= Number(first) &&
    Number(last) <= book.page_count &&
    Number(last) - Number(first) < 64
      ? {
          document_id: book.document_id,
          book_sha256: book.book_sha256,
          first_page: Number(first),
          last_page: Number(last)
        }
      : null

  const run = <T,>(work: () => Promise<T>, accept?: (value: T) => void): void => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setFailed(false)
    void work()
      .then((value) => {
        if (alive.current) accept?.(value)
      })
      .catch(() => {
        if (alive.current) setFailed(true)
      })
      .finally(() => {
        pending.current = false
        if (alive.current) setBusy(false)
      })
  }
  const choose = (): void => {
    if (pending.current) return
    setScopeOpen(true)
    setBooks(null)
    setResult(null)
    setSelectedId('')
    setFirst('1')
    setLast('1')
    run(() => api<Books>('GET', '/ask/related-books'), setBooks)
  }
  const ask = (event: React.FormEvent): void => {
    event.preventDefault()
    const asked = question.trim()
    if (pending.current || asked.length < 2 || (scopeOpen && !scope)) return
    const selected = scopeOpen ? scope : null
    setResult(null)
    run(
      () =>
        api<Turn>('POST', '/ask', {
          question: asked,
          related_only: true,
          ...(selected ? { related_scope: selected } : {})
        }),
      (turn) => {
        if (
          turn.id !== 0 ||
          turn.question !== asked.replace(/\s+/g, ' ') ||
          turn.status !== 'passages' ||
          turn.sentences.length ||
          turn.model !== null ||
          new Set(turn.passages.map((p) => p.id)).size !== turn.passages.length ||
          (selected &&
            turn.passages.some((p) => {
              const proof = openingCandidate(p)
              return (
                !proof ||
                proof.document_id !== selected.document_id ||
                proof.book_sha256 !== selected.book_sha256 ||
                proof.page < selected.first_page ||
                proof.page > selected.last_page
              )
            }))
        ) {
          setFailed(true)
          return
        }
        setResult(turn)
      }
    )
  }
  const checkIndex = (): void => {
    if (pending.current) return
    setIndex(null)
    run(() => api<Index>('GET', '/ask/related-index'), setIndex)
  }
  const prepare = (all: boolean): void => {
    if (pending.current || !index || index.ready || index.over_budget || !index.model_fingerprint)
      return
    const initial = index
    stop.current = false
    if (all) setSequence('running')
    run(async () => {
      let current = initial
      try {
        while (alive.current && !stop.current) {
          // A startup retry could otherwise write after Stop or a privacy remount.
          const next = await api<Index>(
            'POST',
            '/ask/related-index/prepare',
            { confirmed: true, expected_revision: current.revision },
            false
          )
          if (!alive.current) return
          if (!validBatch(current, next)) throw new Error('Invalid local index progress')
          setIndex(next)
          if (next.ready || !all) return
          current = next
        }
      } catch (error) {
        if (alive.current) setIndex(null)
        throw error
      } finally {
        if (alive.current) setSequence('idle')
      }
    })
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted">
        {t('localOnly')} {t('fallback')} {t('caveat')}
      </p>
      <form className="flex flex-col gap-2" onSubmit={ask}>
        <label htmlFor={id}>{t('question')}</label>
        <input
          id={id}
          value={question}
          maxLength={500}
          disabled={busy}
          onChange={(e) => {
            setQuestion(e.target.value)
            setResult(null)
          }}
          className="rounded border border-line bg-app-bg p-2"
        />
        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            disabled={busy || question.trim().length < 2 || (scopeOpen && !scope)}
          >
            {t('search')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              if (scopeOpen) {
                setScopeOpen(false)
                setBooks(null)
                setResult(null)
              } else choose()
            }}
          >
            {t(scopeOpen ? 'clearScope' : 'choose')}
          </Button>
        </div>
        {scopeOpen && (
          <fieldset disabled={busy} className="flex flex-col gap-2 rounded border border-line p-3">
            <label>
              {t('book')}{' '}
              <select
                value={selectedId}
                onChange={(e) => {
                  setSelectedId(e.target.value)
                  setResult(null)
                }}
                className="rounded border border-line bg-app-bg"
              >
                <option value="">{t('selectBook')}</option>
                {books?.books.map((row) => (
                  <option key={row.document_id} value={String(row.document_id)}>
                    {row.title}
                  </option>
                ))}
              </select>
            </label>
            {books?.truncated && <p>{t('truncated')}</p>}
            <div className="flex gap-2 flex-wrap">
              <label>
                {t('first')}{' '}
                <input
                  inputMode="numeric"
                  maxLength={7}
                  value={first}
                  className="w-20 border border-line bg-app-bg"
                  onChange={(e) => {
                    setFirst(e.target.value)
                    setResult(null)
                  }}
                />
              </label>
              <label>
                {t('last')}{' '}
                <input
                  inputMode="numeric"
                  maxLength={7}
                  value={last}
                  className="w-20 border border-line bg-app-bg"
                  onChange={(e) => {
                    setLast(e.target.value)
                    setResult(null)
                  }}
                />
              </label>
            </div>
            <p>{t('range')}</p>
          </fieldset>
        )}
      </form>
      {busy && <p role="status">{t('busy')}</p>}
      {failed && <p role="alert">{t('failed')}</p>}
      {result && (
        <div className="flex flex-col gap-2">
          {result.notice && <p className="text-sm text-muted">{result.notice}</p>}
          {!result.passages.length && <p>{t('noPassages')}</p>}
          <ul className="flex flex-col gap-2">
            {result.passages.map((p) => {
              const proof = openingCandidate(p)
              const place = text('place', { title: p.title, page: p.page, paragraph: p.paragraph })
              return (
                <li key={p.id} className="rounded border border-line p-3">
                  {proof ? (
                    <button
                      type="button"
                      className="text-accent underline"
                      onClick={() => open(proof, null)}
                    >
                      {place}
                    </button>
                  ) : (
                    <>
                      <span>{place}</span>
                      <p>{text('sourceUnavailable')}</p>
                    </>
                  )}
                  <TextOrigin chunk={p} />
                  <blockquote className="whitespace-pre-line wrap-anywhere">{p.text}</blockquote>
                </li>
              )
            })}
          </ul>
        </div>
      )}
      <div className="flex flex-col gap-2 border-t border-line pt-2">
        <p className="text-sm">{t('prepareHint')}</p>
        <Button type="button" disabled={busy} onClick={checkIndex}>
          {t('check')}
        </Button>
        {index && (
          <>
            <p>
              {t(
                !index.model_fingerprint
                  ? 'noModel'
                  : index.over_budget
                    ? 'tooLarge'
                    : index.ready
                      ? 'ready'
                      : 'incomplete'
              )}
            </p>
            <p>{t('progress', { n: index.processed_chunks, total: index.total_chunks })}</p>
            {index.model_fingerprint && !index.ready && !index.over_budget && (
              <div className="flex flex-wrap gap-2">
                <Button type="button" disabled={busy} onClick={() => prepare(false)}>
                  {t('prepare')}
                </Button>
                {sequence === 'idle' ? (
                  <Button type="button" disabled={busy} onClick={() => prepare(true)}>
                    {t('prepareAll')}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    disabled={sequence === 'stopping'}
                    onClick={() => {
                      stop.current = true
                      setSequence('stopping')
                    }}
                  >
                    {t(sequence === 'running' ? 'stop' : 'stopping')}
                  </Button>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
