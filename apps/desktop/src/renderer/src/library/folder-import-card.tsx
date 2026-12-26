import { useCallback, useEffect, useRef, useState } from 'react'
import { putSettings } from '../api/client'
import {
  checkFolder,
  getFolderImport,
  reason,
  setFolderImport,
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
    const timer = window.setInterval(() => void refresh(), POLL_MS)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [accept])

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
  const failed = data.counts.failed ?? 0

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
