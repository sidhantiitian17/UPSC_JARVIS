import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { saveMarksToVault } from './use-page-marks'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

type Item = components['schemas']['AnnotationInventoryItem']

export function AnnotationManager({
  documentId,
  title,
  onBack
}: {
  documentId: number
  title: string
  onBack: () => void
}): React.JSX.Element {
  const [items, setItems] = useState<Item[] | null>(null)
  const [vaultWarning, setVaultWarning] = useState('')
  const [after, setAfter] = useState('')
  const [reload, setReload] = useState(0)
  const [selected, setSelected] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const live = useRef(false)
  const base = `/library/documents/${documentId}`
  useEffect(() => {
    let alive = true
    live.current = true
    api<Item[]>('GET', `${base}/annotations?limit=100&after=${encodeURIComponent(after)}`)
      .then((rows) => {
        if (!alive) return
        if (
          rows.length > 100 ||
          rows.some(
            (r, i) =>
              r.document_id !== documentId ||
              !/^[a-f0-9]{32}$/.test(r.id) ||
              r.id <= (i === 0 ? after : rows[i - 1].id) ||
              !Number.isInteger(r.version) ||
              r.version < 1 ||
              !Number.isInteger(r.chunk_id) ||
              r.chunk_id < 1 ||
              !Number.isInteger(r.page) ||
              r.page < 1 ||
              !Number.isInteger(r.ordinal) ||
              r.ordinal < 0
          )
        ) {
          setError('The annotation inventory did not match this document. Refresh to try again.')
          return
        }
        setItems(rows)
      })
      .catch(() => {
        if (alive) setError('Could not load saved highlights. Refresh to try again.')
      })
    return () => {
      alive = false
      live.current = false
    }
  }, [base, documentId, after, reload])

  function refresh(cursor = ''): void {
    setItems(null)
    setSelected('')
    setError('')
    setAfter(cursor)
    setReload((n) => n + 1)
  }
  async function remove(item: Item): Promise<void> {
    if (
      inFlight.current ||
      selected !== item.id ||
      !items?.some((r) => r.id === item.id && r.version === item.version)
    )
      return
    inFlight.current = true
    setBusy(true)
    setError('')
    try {
      const result = await api<{ deleted: boolean }>(
        'DELETE',
        `${base}/chunks/${item.chunk_id}/annotation`,
        { id: item.id, version: item.version, confirmed: true }
      )
      if (!result.deleted) throw new Error('Invalid receipt')
      if (live.current) refresh()
      saveMarksToVault(documentId)
        .then(({ warning }) => live.current && setVaultWarning(warning ?? ''))
        .catch(() => live.current && setVaultWarning('Your vault note was not updated.'))
    } catch {
      if (live.current) {
        setItems(null)
        setSelected('')
        setError('Could not confirm deletion. Refresh before trying again.')
      }
    } finally {
      inFlight.current = false
      if (live.current) setBusy(false)
    }
  }

  return (
    <section aria-label="Manage saved highlights" className="flex max-w-3xl flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <Button onClick={onBack} disabled={busy}>
          Back to library
        </Button>
        <h1 className="text-xl font-semibold">Manage highlights · {title}</h1>
      </header>
      {vaultWarning && <p role="status">{vaultWarning}</p>}
      <p className="text-muted text-sm">
        Indexed locations only, not reverified against the original annotation. The PDF is not
        opened; private notes and quotes are not shown. Delete only the selected annotation, not the
        book or study history.
      </p>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => refresh()} disabled={busy}>
          Refresh highlights
        </Button>
        {(items?.length ?? 0) === 100 && (
          <Button onClick={() => refresh(items![99].id)} disabled={busy}>
            Next 100
          </Button>
        )}
      </div>
      {!items && !error && <p role="status">Loading saved locations…</p>}
      {items?.length === 0 && <p role="status">No saved highlights in this list.</p>}
      <ul aria-label="Saved annotation locations" className="flex flex-col gap-2">
        {items?.map((item) => (
          <li key={item.id}>
            <Card className="flex flex-col gap-2">
              <p className="font-semibold">
                Page {item.page} · paragraph {item.ordinal + 1}
              </p>
              <label className="flex items-center gap-2 min-h-10">
                <input
                  type="checkbox"
                  checked={selected === item.id}
                  onChange={(e) => setSelected(e.target.checked ? item.id : '')}
                  disabled={busy}
                />
                Confirm deletion of this annotation.
              </label>
              <Button disabled={busy || selected !== item.id} onClick={() => void remove(item)}>
                Delete selected annotation
              </Button>
            </Card>
          </li>
        ))}
      </ul>
    </section>
  )
}
