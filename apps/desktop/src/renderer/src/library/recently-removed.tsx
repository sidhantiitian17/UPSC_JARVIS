import { useEffect, useState } from 'react'
import {
  forgetRecentlyRemoved,
  getRecentlyRemoved,
  reason,
  restoreRecentlyRemoved,
  type RecentlyRemovedBook
} from '../api/library-folder'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

/** Books removed from the library. Adding one back re-adds the same unchanged PDF
 * only; its old sessions, cards and notes stay gone. */
export function RecentlyRemoved({
  onChanged
}: {
  onChanged: () => void
}): React.JSX.Element | null {
  const [books, setBooks] = useState<RecentlyRemovedBook[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [forgetting, setForgetting] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    getRecentlyRemoved()
      .then((rows) => alive && setBooks(rows))
      .catch((e) => alive && setError(reason(e, 'Could not read Recently removed.')))
    return () => {
      alive = false
    }
  }, [])

  if (books === null && !error) return null
  if (books !== null && books.length === 0 && !error) return null

  const act = async (book: RecentlyRemovedBook, run: () => Promise<unknown>): Promise<void> => {
    setBusy(book.sha256)
    setError(null)
    try {
      await run()
      setBooks((rows) => (rows ?? []).filter((row) => row.sha256 !== book.sha256))
      setForgetting(null)
      onChanged()
    } catch (e) {
      setError(reason(e, 'That did not work. The entry is still here.'))
    } finally {
      setBusy(null)
    }
  }

  return (
    <Card role="group" aria-label="Recently removed" className="flex w-full flex-col gap-3">
      <h3 className="font-semibold">Recently removed</h3>
      <p className="text-sm text-muted">
        Adding a book back re-adds the same unchanged PDF. Its old sessions, cards and notes do not
        come back.
      </p>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <ul className="flex flex-col gap-3">
        {(books ?? []).map((book) => (
          <li key={book.sha256} className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">{book.title}</span>
            <span className="text-muted">
              {book.page_count} pages · removed {new Date(book.removed_at).toLocaleDateString()} ·{' '}
              {book.path}
            </span>
            {!book.file_present && (
              <span className="text-warning">
                The PDF is no longer at that place, so it cannot be added back from here.
              </span>
            )}
            {forgetting === book.sha256 ? (
              <span className="flex flex-wrap items-center gap-2">
                <span>Forget this entry for good? The PDF file itself is not deleted.</span>
                <Button
                  variant="danger"
                  disabled={busy !== null}
                  onClick={() => void act(book, () => forgetRecentlyRemoved(book.sha256))}
                >
                  Forget entry
                </Button>
                <Button disabled={busy !== null} onClick={() => setForgetting(null)}>
                  Keep entry
                </Button>
              </span>
            ) : (
              <span className="flex gap-2">
                <Button
                  disabled={busy !== null || !book.file_present}
                  onClick={() => void act(book, () => restoreRecentlyRemoved(book.sha256))}
                >
                  Add back
                </Button>
                <Button disabled={busy !== null} onClick={() => setForgetting(book.sha256)}>
                  Forget
                </Button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </Card>
  )
}
