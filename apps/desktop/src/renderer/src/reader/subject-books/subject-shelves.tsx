import { useEffect, useState } from 'react'
import type { LibraryDocument } from '../../api/client'
import { deleteShelf, getShelves, reasonOr, type Shelf } from '../../api/subject-books'
import { Button } from '../../components/ui/button'
import { Card } from '../../components/ui/card'
import { useSubjectText } from '../../i18n/screens/subject-books'
import { ShelfForm } from './shelf-form'

/** The subjects and their main books, on the Library screen. */
export function SubjectShelves({ docs }: { docs: LibraryDocument[] }): React.JSX.Element | null {
  const txt = useSubjectText()
  const [shelves, setShelves] = useState<Shelf[] | null>(null)
  const [editing, setEditing] = useState<Shelf | 'new' | null>(null)
  const [removing, setRemoving] = useState<number | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    getShelves()
      .then((found) => alive && setShelves(found))
      .catch(() => undefined) // The books can be read without their subjects.
    return () => {
      alive = false
    }
  }, [docs])

  const remove = async (id: number): Promise<void> => {
    setError('')
    try {
      setShelves(await deleteShelf(id))
      setRemoving(null)
    } catch (problem) {
      setError(reasonOr(problem, txt('saveFailed')))
    }
  }

  if (!shelves) return null
  return (
    <Card>
      <h2 className="text-xl font-semibold">{txt('shelvesTitle')}</h2>
      <p className="mb-3 text-sm text-muted">{txt('shelvesIntro')}</p>
      {editing ? (
        <ShelfForm
          shelf={editing === 'new' ? null : editing}
          docs={docs}
          onCancel={() => setEditing(null)}
          onSaved={(next) => {
            setShelves(next)
            setEditing(null)
          }}
        />
      ) : (
        <>
          <ul className="flex flex-col">
            {shelves.map((shelf) => (
              <li
                key={shelf.id}
                className="flex flex-wrap items-center gap-2 border-b border-line py-2 last:border-0"
              >
                <div className="mr-auto min-w-0">
                  <p className="font-semibold wrap-anywhere">{shelf.name}</p>
                  <p className="text-sm text-muted wrap-anywhere">
                    {shelf.books.map((b) => b.title).join(' · ') || txt('noBooks')}
                  </p>
                </div>
                {removing === shelf.id ? (
                  <>
                    <span className="text-sm">{txt('removeSure')}</span>
                    <Button variant="danger" onClick={() => void remove(shelf.id)}>
                      {txt('remove')}
                    </Button>
                    <Button variant="ghost" onClick={() => setRemoving(null)}>
                      {txt('cancel')}
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      variant="ghost"
                      aria-label={txt('editAria', { name: shelf.name })}
                      onClick={() => setEditing(shelf)}
                    >
                      {txt('edit')}
                    </Button>
                    <Button
                      variant="ghost"
                      aria-label={txt('removeAria', { name: shelf.name })}
                      onClick={() => setRemoving(shelf.id)}
                    >
                      {txt('remove')}
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <Button onClick={() => setEditing('new')}>{txt('addSubject')}</Button>
        </>
      )}
    </Card>
  )
}
