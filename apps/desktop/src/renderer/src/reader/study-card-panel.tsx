import { useEffect, useState } from 'react'
import { api, type ChunkInfo } from '../api/client'
import { Button } from '../components/ui/button'

type Card = { before: string; answer: string; after: string }
type Preview = {
  document_id: number
  chunk_id: number
  page: number
  ordinal: number
  cards: Card[]
}

export function StudyCardPanel({
  documentId,
  chunk,
  onClose
}: {
  documentId: number
  chunk: ChunkInfo
  onClose: () => void
}): React.JSX.Element {
  const [cards, setCards] = useState<Card[] | null>(null)
  const [error, setError] = useState(false)
  const [index, setIndex] = useState(0)
  const [revealed, setRevealed] = useState(false)
  const route = `/library/documents/${documentId}/chunks/${chunk.id}/study-cards`

  useEffect(() => {
    let alive = true
    api<Preview>('GET', route)
      .then((preview) => {
        if (!alive) return
        if (
          preview.document_id !== documentId ||
          preview.chunk_id !== chunk.id ||
          preview.page !== chunk.page ||
          preview.ordinal !== chunk.ordinal ||
          !Array.isArray(preview.cards) ||
          preview.cards.length > 3 ||
          preview.cards.some(
            (card) =>
              !card ||
              typeof card.before !== 'string' ||
              typeof card.answer !== 'string' ||
              !card.answer ||
              typeof card.after !== 'string' ||
              card.before + card.answer + card.after !== chunk.text
          )
        ) {
          setError(true)
          return
        }
        setCards(preview.cards)
      })
      .catch(() => {
        if (alive) setError(true)
      })
    return () => {
      alive = false
    }
  }, [route, documentId, chunk.id, chunk.page, chunk.ordinal, chunk.text])

  const card = cards?.[index]
  return (
    <section
      aria-label="Passage recall practice"
      className="mt-2 flex flex-col gap-3 rounded-lg border border-line bg-surface p-3"
    >
      <header className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">Passage recall</h3>
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
      </header>
      <p className="text-muted">
        Page {chunk.page}, paragraph {chunk.ordinal + 1}. Local self-check; no cards or scores are
        saved.
      </p>
      {error ? (
        <p role="alert">
          Could not verify this passage. Close practice and reopen the current edition.
        </p>
      ) : cards === null ? (
        <p role="status">Verifying the selected passage…</p>
      ) : card ? (
        <>
          <p className="text-muted">
            Card {index + 1} of {cards.length}
          </p>
          <p className="whitespace-pre-wrap break-words" aria-live="polite">
            {card.before}
            {revealed ? (
              <strong>{card.answer}</strong>
            ) : (
              <span aria-label="Missing word">_____</span>
            )}
            {card.after}
          </p>
          {!revealed ? (
            <Button onClick={() => setRevealed(true)}>Reveal answer</Button>
          ) : (
            <Button
              onClick={() => {
                if (index + 1 === cards.length) onClose()
                else {
                  setIndex(index + 1)
                  setRevealed(false)
                }
              }}
            >
              {index + 1 === cards.length ? 'Finish practice' : 'Next card'}
            </Button>
          )}
        </>
      ) : (
        <p>No distinct terms in this passage. Try a different paragraph.</p>
      )}
    </section>
  )
}
