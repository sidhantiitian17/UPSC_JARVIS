import { useState } from 'react'
import type { LibraryDocument } from '../api/client'
import { decideTopic, reason, suggestTopics, type BookTopic } from '../api/library-folder'
import { Button } from '../components/ui/button'

const FROM = { words: 'from words in the book', local_model: 'from your local AI' } as const

/** Suggestions wait here until the owner accepts them. They never count as studied. */
export function BookTopics({
  book,
  topics,
  onChange
}: {
  book: LibraryDocument
  topics: BookTopic[]
  onChange: (documentId: number, topics: BookTopic[]) => void
}): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const run = async (work: () => Promise<BookTopic[]>, none?: string): Promise<void> => {
    setBusy(true)
    setNote(null)
    try {
      const next = await work()
      onChange(book.id, next)
      if (none && !next.some((t) => t.state === 'suggested')) setNote(none)
    } catch (e) {
      setNote(reason(e, 'Could not change the topics. Nothing was changed.'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex w-full flex-col gap-1 text-sm">
      {topics.length > 0 && (
        <ul aria-label={`Topics of ${book.title}`} className="flex flex-col gap-1">
          {topics.map((t) => (
            <li key={t.node_id} className="flex flex-wrap items-center gap-2">
              <span>{t.title}</span>
              {t.state === 'accepted' ? (
                <Button
                  variant="ghost"
                  disabled={busy}
                  aria-label={`Remove topic ${t.title}`}
                  onClick={() => run(() => decideTopic(book.id, t.node_id, 'remove'))}
                >
                  Remove topic
                </Button>
              ) : (
                <>
                  <span className="text-muted">Suggested{t.source && ` ${FROM[t.source]}`}</span>
                  <Button
                    disabled={busy}
                    aria-label={`Accept topic ${t.title}`}
                    onClick={() => run(() => decideTopic(book.id, t.node_id, 'accept'))}
                  >
                    Accept
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={busy}
                    aria-label={`Dismiss topic ${t.title}`}
                    onClick={() => run(() => decideTopic(book.id, t.node_id, 'dismiss'))}
                  >
                    Dismiss
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {topics.length === 0 && book.chunks > 0 && (
        <div>
          <Button
            variant="ghost"
            disabled={busy}
            aria-label={`Suggest topics for ${book.title}`}
            onClick={() => run(() => suggestTopics(book.id), 'No topic fits this book clearly.')}
          >
            {busy ? 'Looking…' : 'Suggest topics'}
          </Button>
        </div>
      )}
      {note && (
        <p role="status" className="text-muted">
          {note}
        </p>
      )}
    </div>
  )
}
