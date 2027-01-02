import { useCallback, useEffect, useRef, useState } from 'react'
import { putSettings } from '../api/client'
import {
  checkFolder,
  connectDriveFolder,
  getDriveConnect,
  getFolderImport,
  reason,
  setFolderImport,
  type DriveConnect,
  type FolderImport
} from '../api/library-folder'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { WatchedFolderOcr } from './watched-ocr'

const POLL_MS = 4000
const LABELS: Record<FolderImport['files'][number]['status'], string> = {
  added: 'Added',
  duplicate: 'Already in library',
  moved: 'Moved file found',
  failed: 'Failed',
  removed: 'Removed by you'
}

function headline(data: FolderImport): string {
  switch (data.state) {
    case 'no_folder':
      return 'Choose a folder. PDFs you put in it are added to your library by themselves.'
    case 'paused':
      return 'Automatic import is paused. Nothing is read from the folder.'
    case 'folder_missing':
      return 'The folder cannot be found now. Connect the drive or choose the folder again.'
    case 'working':
      return `Reading ${data.current}. ${data.waiting} ${data.waiting === 1 ? 'file' : 'files'} left.`
    default:
      return 'Watching the folder. New PDFs are added in about half a minute.'
  }
}

export function FolderImportCard({
  onChanged
}: {
  onChanged: () => void
}): React.JSX.Element | null {
  const [data, setData] = useState<FolderImport | null>(null)
  const [drive, setDrive] = useState<DriveConnect | null>(null)
  const [pyqCounts, setPyqCounts] = useState<Record<string, number>>({})
  const [error, setError] = useState<string | null>(null)
  const seen = useRef<string | null>(null)

  const accept = useCallback(
    (next: FolderImport): void => {
      setData(next)
      const changes = `${next.counts.added ?? 0}:${next.counts.moved ?? 0}`
      if (seen.current !== null && seen.current !== changes) onChanged()
      seen.current = changes
    },
    [onChanged]
  )

  useEffect(() => {
    let alive = true
    let pending = false
    const refresh = async (): Promise<void> => {
      if (pending || document.hidden) return
      pending = true
      try {
        const next = await getFolderImport()
        if (alive) accept(next)
      } catch {
        // The library screen already says when the service is not reachable.
      } finally {
        pending = false
      }
    }
    void refresh()
    // Detection summary for the connected folder, once per visit (names only).
    getDriveConnect()
      .then((next) => alive && setDrive(next))
      .catch(() => undefined)
    const timer = window.setInterval(() => void refresh(), POLL_MS)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [accept])

  // Page-wise PYQ counts per detected book code. The tag bundle is large, so
  // it loads only when a connected folder actually has detected NCERT books.
  // Keyed by detected code, but counted by chapter file too: the scan
  // derives a plain code (lehs1) while tag bundles may carry an edition
  // code (lehs1dd), and the reader panel counts by chapter file.
  const driveBooks = (drive?.scan?.books ?? [])
    .filter((book) => book.ncert_code !== null)
    .map((book) => `${book.ncert_code}:${book.chapter_files.join('+')}`)
    .join(',')
  useEffect(() => {
    if (!driveBooks) return
    let alive = true
    import('../pyq/lab/ncert-page-tags')
      .then(({ tagsForNcertBook, tagsForNcertChapter }) => {
        if (!alive) return
        setPyqCounts(
          Object.fromEntries(
            driveBooks.split(',').map((entry) => {
              const [code, files] = entry.split(':')
              const ids = new Set(tagsForNcertBook(code).map(({ questionId }) => questionId))
              for (const file of files ? files.split('+') : [])
                for (const { questionId } of tagsForNcertChapter(file)) ids.add(questionId)
              return [code, ids.size]
            })
          )
        )
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [driveBooks])

  if (!data) return null

  const run = async (work: () => Promise<FolderImport | null>): Promise<void> => {
    setError(null)
    try {
      const next = await work()
      if (next) accept(next)
    } catch (e) {
      setError(reason(e, 'Could not do that. Nothing was changed.'))
    }
  }
  const choose = (): Promise<void> =>
    run(async () => {
      const picked = await window.jarvis.pickFolder()
      if (!picked) return null
      await putSettings({ library_path: picked })
      return setFolderImport(true)
    })
  const connectDrive = async (): Promise<void> => {
    setError(null)
    try {
      const picked = await window.jarvis.pickFolder()
      if (!picked) return
      const next = await connectDriveFolder(picked)
      setDrive(next)
      accept(next.ingest)
    } catch (e) {
      setError(reason(e, 'Could not connect that folder. Nothing was changed.'))
    }
  }
  const failed = data.counts.failed ?? 0
  const scan = drive?.connected ? drive.scan : null

  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-xl font-semibold">Library folder</h2>
      {data.folder && <code className="text-sm break-all">{data.folder}</code>}
      <p className="text-sm text-muted">{headline(data)}</p>
      {data.limited && (
        <p className="text-sm text-warning">
          This folder has more PDFs than Jarvis checks. Choose a smaller folder.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <section
        aria-label="Connect with Drive"
        className="flex flex-col gap-2 rounded-lg border border-line p-3"
      >
        <h3 className="font-semibold">Connect with Drive — NCERT books</h3>
        <p className="text-sm text-muted">
          Pick the Google Drive folder already synced on this computer (for example My Drive →
          NCERT). One pick connects it: PDFs in its sub-folders too are added by themselves and
          duplicates are skipped. Jarvis does not sign in to Google, so a cloud-only file must be
          synced or downloaded first.
        </p>
        <div>
          <Button onClick={() => void connectDrive()}>Connect Drive folder</Button>
        </div>
        {scan && (
          <>
            <p className="text-sm">
              {scan.pdfs} {scan.pdfs === 1 ? 'PDF' : 'PDFs'} found · {scan.ncert_pdfs} detected as
              NCERT · {scan.other_pdfs} other
              {scan.limited && ' · more PDFs than Jarvis checks, choose a smaller folder'}
            </p>
            {scan.books.length > 0 && (
              <ul aria-label="Detected NCERT books" className="flex flex-col gap-1 text-sm">
                {scan.books.map((book) => (
                  <li key={`${book.ncert_class}:${book.ncert_code ?? 'named'}`}>
                    Class {book.ncert_class}
                    {book.ncert_code ? (
                      <>
                        {' · '}
                        <code>{book.ncert_code}</code>
                        {' · '}
                        {book.files} {book.files === 1 ? 'file' : 'files'}
                        {book.chapter_files.length > 0 &&
                          ` (${book.chapter_files.length} chapter ${
                            book.chapter_files.length === 1 ? 'file' : 'files'
                          })`}
                        {pyqCounts[book.ncert_code] !== undefined &&
                          ` · ${pyqCounts[book.ncert_code]} PYQs tagged to this book (machine draft, not owner-verified)`}
                      </>
                    ) : (
                      <>
                        {' · NCERT book named in the file name (no book code) · '}
                        {book.files} {book.files === 1 ? 'file' : 'files'}
                        {' · page-wise PYQ markers need a chapter or book-code file name'}
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>
      <div className="flex flex-wrap gap-2">
        <Button onClick={choose}>{data.folder ? 'Change folder' : 'Choose library folder'}</Button>
        {data.folder && (
          <Button onClick={() => run(() => setFolderImport(!data.enabled))}>
            {data.enabled ? 'Pause import' : 'Turn import on'}
          </Button>
        )}
        {(data.state === 'watching' || data.state === 'folder_missing') && (
          <Button variant="ghost" onClick={() => run(() => checkFolder(failed > 0))}>
            {failed > 0 ? 'Check now and retry failed' : 'Check now'}
          </Button>
        )}
      </div>
      {data.files.length > 0 && (
        <details open={failed > 0 || undefined}>
          <summary className="cursor-pointer text-sm font-semibold">
            {(Object.keys(LABELS) as (keyof typeof LABELS)[])
              .filter((status) => data.counts[status])
              .map((status) => `${LABELS[status]}: ${data.counts[status]}`)
              .join(' · ')}
          </summary>
          <ul aria-label="Files in the library folder" className="mt-2 max-h-80 overflow-y-auto">
            {data.files.map((f) => (
              <li key={f.path} className="border-b border-line py-2 text-sm last:border-0">
                <div className="flex items-baseline justify-between gap-4">
                  <span className="min-w-0 break-all" title={f.path}>
                    {f.name}
                  </span>
                  <span className={f.status === 'failed' ? 'shrink-0 text-danger' : 'shrink-0'}>
                    {LABELS[f.status]}
                  </span>
                </div>
                {f.message && <p className="text-muted">{f.message}</p>}
              </li>
            ))}
          </ul>
        </details>
      )}
      {data.folder && <WatchedFolderOcr key={String(data.enabled)} folder={data.folder} />}
    </Card>
  )
}
