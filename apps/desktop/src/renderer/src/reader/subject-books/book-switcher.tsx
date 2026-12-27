import { ChevronDown } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { listDocuments, type LibraryDocument } from '../../api/client'
import type { BookPlaces, Shelf } from '../../api/subject-books'
import { Button } from '../../components/ui/button'
import { useSubjectText } from '../../i18n/screens/subject-books'
import { ShelfForm } from './shelf-form'
import type { LeftPlace } from './topic-trail'

const row = 'flex w-full min-h-10 flex-col items-start rounded-lg px-3 py-2 text-left text-sm'

/** The other main books of the subject. One press opens one at the topic that is on screen. */
export function BookSwitcher({
  documentId,
  shelves,
  known,
  left,
  disabled,
  onChoose,
  onOpenLast,
  onAsk,
  onShelves
}: {
  documentId: number
  shelves: Shelf[]
  known: ReadonlyMap<number, BookPlaces | 'failed'>
  left: (documentId: number) => LeftPlace | undefined
  disabled: boolean
  onChoose: (documentId: number) => void
  onOpenLast: (documentId: number) => void
  onAsk: () => void
  onShelves: (shelves: Shelf[]) => void
}): React.JSX.Element {
  const txt = useSubjectText()
  const [opened, setOpened] = useState(false)
  const [editing, setEditing] = useState<{ shelf: Shelf | null; docs: LibraryDocument[] } | null>(
    null
  )
  const box = useRef<HTMLDivElement>(null)
  const listId = useId()
  const open = opened && !disabled
  const mine = shelves.filter((s) => s.books.some((b) => b.document_id === documentId))

  const close = (): void => {
    setOpened(false)
    setEditing(null)
    box.current?.querySelector('button')?.focus()
  }
  const edit = async (shelf: Shelf | null): Promise<void> => {
    setEditing({ shelf, docs: await listDocuments().catch(() => []) })
  }

  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent): void => {
      if (!box.current?.contains(event.target as Node)) {
        setOpened(false)
        setEditing(null)
      }
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])

  const status = (id: number, hasText: boolean): string => {
    const back = left(id)
    if (back) return txt('back', { page: back.page })
    if (!hasText) return txt('noText')
    const found = known.get(id)
    if (!found) return txt('looking')
    if (found === 'failed') return txt('failed')
    const first = found.places[0]
    if (found.status === 'no_text') return txt('noText')
    if (found.status === 'not_found' || !first) return txt('notFound')
    return txt(found.status === 'guess' ? 'guess' : 'found', {
      page: first.page,
      words: first.words
    })
  }
  const absent = (id: number, hasText: boolean): boolean => {
    const found = known.get(id)
    if (left(id)) return false
    if (!hasText) return true
    return !!found && found !== 'failed' && (found.status === 'not_found' || !found.places.length)
  }
  const nearest = (id: number): number | undefined => {
    const found = known.get(id)
    return found && found !== 'failed' ? found.places[0]?.page : undefined
  }

  return (
    <div
      ref={box}
      className="button-menu-scope"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation()
          close()
        }
      }}
    >
      <Button
        className="button-menu-button"
        aria-expanded={open}
        aria-controls={listId}
        disabled={disabled}
        onClick={() => {
          setOpened(!open)
          if (!open && !mine.length) void edit(null)
        }}
      >
        {txt('otherBooks')}
        <ChevronDown aria-hidden="true" size={16} />
      </Button>
      {open && (
        <div
          id={listId}
          role="group"
          aria-label={editing ? txt('chooseBooks') : txt('listLabel')}
          className="button-menu z-20 w-[min(26rem,90vw)] overflow-auto rounded-card border border-line bg-surface p-2 shadow-lg"
        >
          {editing ? (
            <ShelfForm
              shelf={editing.shelf}
              docs={editing.docs}
              startWith={documentId}
              onCancel={() => (mine.length ? setEditing(null) : close())}
              onSaved={(next) => {
                onShelves(next)
                setEditing(null)
              }}
            />
          ) : (
            <>
              {mine.map((shelf) => (
                <section key={shelf.id} aria-label={shelf.name}>
                  <header className="flex items-center justify-between gap-2 px-3">
                    <h2 className="text-xs font-semibold text-muted">{shelf.name}</h2>
                    <Button
                      variant="ghost"
                      className="px-2 text-xs"
                      onClick={() => void edit(shelf)}
                    >
                      {txt('changeBooks')}
                    </Button>
                  </header>
                  <ul>
                    {shelf.books.map((book) =>
                      book.document_id === documentId ? (
                        <li
                          key={book.document_id}
                          aria-current="true"
                          className={`${row} bg-surface-2`}
                        >
                          <span className="font-semibold wrap-anywhere">{book.title}</span>
                          <span className="text-xs text-muted">{txt('openNow')}</span>
                        </li>
                      ) : absent(book.document_id, book.has_text) ? (
                        <li key={book.document_id} className={row}>
                          <span className="font-semibold text-muted wrap-anywhere">
                            {book.title}
                          </span>
                          <span className="text-xs text-muted">
                            {status(book.document_id, book.has_text)}{' '}
                            {nearest(book.document_id) !== undefined && (
                              <>
                                <button
                                  type="button"
                                  className="underline underline-offset-2"
                                  aria-label={txt('nearestAria', {
                                    title: book.title,
                                    page: nearest(book.document_id)!
                                  })}
                                  onClick={() => onChoose(book.document_id)}
                                >
                                  {txt('nearest', { page: nearest(book.document_id)! })}
                                </button>
                                {' · '}
                              </>
                            )}
                            <button
                              type="button"
                              className="underline underline-offset-2"
                              aria-label={txt('openLastAria', { title: book.title })}
                              onClick={() => onOpenLast(book.document_id)}
                            >
                              {txt('openLast')}
                            </button>
                          </span>
                        </li>
                      ) : (
                        <li key={book.document_id}>
                          <button
                            type="button"
                            className={`${row} hover:bg-surface-2`}
                            onClick={() => onChoose(book.document_id)}
                          >
                            <span className="font-semibold wrap-anywhere">{book.title}</span>
                            <span className="text-xs text-muted wrap-anywhere">
                              {status(book.document_id, book.has_text)}
                            </span>
                          </button>
                        </li>
                      )
                    )}
                  </ul>
                </section>
              ))}
              <Button
                variant="ghost"
                className="mt-1 w-full border-t border-line"
                onClick={() => {
                  setOpened(false)
                  onAsk()
                }}
              >
                {txt('askAll')}
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  )
}
