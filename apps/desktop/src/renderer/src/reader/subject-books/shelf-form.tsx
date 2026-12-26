import { useState } from 'react'
import type { LibraryDocument } from '../../api/client'
import { reasonOr, saveShelf, type Shelf } from '../../api/subject-books'
import { Button } from '../../components/ui/button'
import { useSubjectText } from '../../i18n/screens/subject-books'

const MAX_BOOKS = 12

/** Names a subject and picks its main books. */
export function ShelfForm({
  shelf,
  docs,
  startWith,
  onSaved,
  onCancel
}: {
  shelf: Shelf | null
  docs: LibraryDocument[]
  startWith?: number
  onSaved: (shelves: Shelf[]) => void
  onCancel: () => void
}): React.JSX.Element {
  const txt = useSubjectText()
  const [name, setName] = useState(shelf?.name ?? '')
  const [chosen, setChosen] = useState<number[]>(
    shelf?.books.map((b) => b.document_id) ?? (startWith === undefined ? [] : [startWith])
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const tooMany = chosen.length > MAX_BOOKS

  const save = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      onSaved(await saveShelf(shelf?.id ?? null, { name, document_ids: chosen }))
    } catch (problem) {
      setError(reasonOr(problem, txt('saveFailed')))
      setBusy(false)
    }
  }

  return (
    <form onSubmit={(e) => void save(e)} className="flex flex-col gap-3 text-sm">
      <label className="flex flex-col gap-1">
        {txt('subjectName')}
        <input
          required
          maxLength={60}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="min-h-10 rounded-lg border border-line bg-app-bg px-3"
        />
      </label>
      <fieldset>
        <legend className="mb-1">{txt('chooseBooks')}</legend>
        <ul className="max-h-56 overflow-auto">
          {docs.map((doc) => (
            <li key={doc.id}>
              <label className="flex min-h-10 items-center gap-2">
                <input
                  type="checkbox"
                  checked={chosen.includes(doc.id)}
                  onChange={(e) =>
                    setChosen(
                      e.target.checked ? [...chosen, doc.id] : chosen.filter((id) => id !== doc.id)
                    )
                  }
                />
                <span className="wrap-anywhere">{doc.title}</span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      {(error || tooMany) && (
        <p role="alert" className="text-danger">
          {error || txt('tooMany')}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={busy || tooMany || !name.trim()}>
          {txt('saveBooks')}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={onCancel}>
          {txt('cancel')}
        </Button>
      </div>
    </form>
  )
}
