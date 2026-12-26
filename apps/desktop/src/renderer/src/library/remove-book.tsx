import { useEffect, useState } from 'react'
import type { LibraryDocument } from '../api/client'
import { getRemoval, reason, removeBook, type RemovalPreview } from '../api/library-folder'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

export function RemoveBook({
  book,
  onDone,
  onCancel
}: {
  book: LibraryDocument
  onDone: () => void
  onCancel: () => void
}): React.JSX.Element {
  const [preview, setPreview] = useState<RemovalPreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sure, setSure] = useState(false)
  const [busy, setBusy] = useState(false)
  const [reads, setReads] = useState(0)

  useEffect(() => {
    let alive = true
    getRemoval(book.id)
      .then((p) => alive && setPreview(p))
      .catch((e) => alive && setError(reason(e, 'Could not read what belongs to this book.')))
    return () => {
      alive = false
    }
  }, [book.id, reads])

  const remove = async (): Promise<void> => {
    if (!preview) return
    setBusy(true)
    setError(null)
    try {
      await removeBook(book.id, preview.revision)
      onDone()
    } catch (e) {
      setError(reason(e, 'The book was not removed.'))
      setPreview(null)
      setSure(false)
      setReads((n) => n + 1)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card role="group" aria-label={`Remove ${book.title}`} className="flex w-full flex-col gap-3">
      <h3 className="font-semibold">Remove “{book.title}” from Jarvis?</h3>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {preview && (
        <>
          <div className="text-sm">
            <p className="font-semibold">These go with the book for good:</p>
            {preview.goes.length === 0 ? (
              <p className="text-muted">Only its entry in the library.</p>
            ) : (
              <ul aria-label="Goes with the book" className="list-disc pl-5">
                {preview.goes.map((item) => (
                  <li key={item.label}>
                    {item.label}: {item.count.toLocaleString()}
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-2 font-semibold">These stay:</p>
            <ul aria-label="Stays" className="list-disc pl-5 text-muted">
              {preview.stays.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          </div>
          {preview.blocked ? (
            <p className="text-sm text-warning">{preview.blocked}</p>
          ) : (
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />
              <span>I read the list. Remove this book and these records.</span>
            </label>
          )}
        </>
      )}
      <div className="flex gap-2">
        <Button
          variant="danger"
          disabled={!sure || busy || !preview || preview.blocked !== null}
          onClick={remove}
        >
          Remove book
        </Button>
        <Button onClick={onCancel}>Keep book</Button>
      </div>
    </Card>
  )
}
