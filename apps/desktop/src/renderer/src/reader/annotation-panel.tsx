import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api, type ChunkInfo } from '../api/client'
import { Button } from '../components/ui/button'
import { paragraphNotesChanged } from './use-page-marks'

type State = components['schemas']['AnnotationState']
type Source = components['schemas']['AnnotationSource']
type Saved = components['schemas']['AnnotationOut']

export function AnnotationPanel({
  documentId,
  chunk,
  onClose
}: {
  documentId: number
  chunk: ChunkInfo
  onClose: () => void
}): React.JSX.Element {
  const [state, setState] = useState<State | null>(null)
  const [note, setNote] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [deleteConfirmed, setDeleteConfirmed] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)
  const pending = useRef(false)
  const live = useRef(false)
  const route = `/library/documents/${documentId}/chunks/${chunk.id}/annotation`
  const matches = (s: Source): boolean =>
    s.document_id === documentId &&
    s.chunk_id === chunk.id &&
    s.page === chunk.page &&
    s.ordinal === chunk.ordinal &&
    s.char_start === chunk.char_start &&
    s.char_end === chunk.char_end &&
    s.quote === chunk.text

  useEffect(() => {
    let alive = true
    live.current = true
    api<State>('GET', route)
      .then((data) => {
        if (!alive) return
        if (
          (data.source && !matches(data.source)) ||
          (data.annotation &&
            (!data.source ||
              !matches(data.annotation) ||
              data.annotation.source_digest !== data.source.source_digest ||
              data.annotation.id !== data.reference?.id ||
              data.annotation.version !== data.reference?.version)) ||
          (data.source && data.reference && !data.annotation)
        ) {
          setError('Selected paragraph changed. Close and reopen the correct source.')
          return
        }
        setState(data)
        setNote(data.annotation?.note ?? '')
      })
      .catch(() => {
        if (alive) setError('The exact source could not be loaded. Refresh or reopen the PDF.')
      })
    return () => {
      alive = false
      live.current = false
    }
    // Exact chunk identity/text is part of the keyed caller lifecycle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route, reload])

  function refresh(): void {
    setState(null)
    setNote('')
    setConfirmed(false)
    setDeleteConfirmed(false)
    setError('')
    setReload((n) => n + 1)
  }

  async function save(): Promise<void> {
    if (pending.current || !state?.source || !confirmed) return
    const source = state.source
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const result = state.annotation
        ? await api<Saved>('PUT', route, {
            id: state.annotation.id,
            version: state.annotation.version,
            note,
            confirmed: true
          })
        : await api<Saved>('POST', route, {
            source_digest: source.source_digest,
            note,
            confirmed: true
          })
      paragraphNotesChanged(documentId)
      if (!live.current) return
      if (
        !matches(result) ||
        source.source_digest !== result.source_digest ||
        (state.annotation &&
          (result.id !== state.annotation.id || result.version !== state.annotation.version + 1))
      )
        throw new Error('Invalid receipt')
      setState({
        source: result,
        annotation: result,
        reference: { id: result.id, version: result.version }
      })
      setNote(result.note)
      setConfirmed(false)
      setDeleteConfirmed(false)
    } catch {
      if (live.current) {
        setState(null)
        setNote('')
        setConfirmed(false)
        setDeleteConfirmed(false)
        setError('Could not confirm the saved annotation. Refresh to check its current state.')
      }
    } finally {
      pending.current = false
      if (live.current) setBusy(false)
    }
  }

  async function remove(): Promise<void> {
    if (pending.current || !state?.reference || !deleteConfirmed) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const result = await api<{ deleted: boolean }>('DELETE', route, {
        ...state.reference,
        confirmed: true
      })
      if (!result.deleted) throw new Error('Invalid deletion receipt')
      paragraphNotesChanged(documentId)
      if (live.current) onClose()
    } catch {
      if (live.current) {
        setState(null)
        setNote('')
        setConfirmed(false)
        setDeleteConfirmed(false)
        setError('Could not confirm deletion. Refresh to check the current state.')
      }
    } finally {
      pending.current = false
      if (live.current) setBusy(false)
    }
  }

  return (
    <section
      aria-label="Paragraph annotation"
      className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-3 text-sm"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Indexed paragraph highlight</h3>
        <Button onClick={onClose} disabled={busy}>
          Close annotation
        </Button>
      </header>
      <p className="text-muted">
        Private local note, tied to this exact PDF paragraph. The paragraph is underlined on the
        page.
      </p>
      {error && (
        <>
          <p role="alert" className="text-danger">
            {error}
          </p>
          <Button onClick={refresh} disabled={busy}>
            Refresh annotation
          </Button>
        </>
      )}
      {!state && !error && <p role="status">Checking exact local PDF…</p>}
      {state?.source && (
        <>
          {state.annotation && <p role="status">Saved indexed paragraph highlight</p>}
          <p className="text-xs text-muted">
            Page {chunk.page}, paragraph {chunk.ordinal + 1} · verified at preview
          </p>
          <blockquote className="whitespace-pre-wrap break-words rounded-lg border border-warning bg-surface-2 p-2">
            {state.source.quote}
          </blockquote>
          <label className="flex flex-col gap-1">
            Private margin note
            <textarea
              className="rounded-lg border border-line bg-app-bg p-2"
              rows={4}
              maxLength={1000}
              value={note}
              disabled={busy}
              onChange={(e) => {
                setNote(e.target.value)
                setConfirmed(false)
              }}
            />
          </label>
          <label className="flex gap-2 min-h-10 items-center">
            <input
              type="checkbox"
              checked={confirmed}
              disabled={busy}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            I confirm this exact paragraph and note.
          </label>
          <Button disabled={busy || !confirmed} onClick={() => void save()}>
            {state.annotation ? 'Save note changes' : 'Save highlight'}
          </Button>
        </>
      )}
      {state?.reference && (
        <>
          {!state.source && (
            <p role="status">
              Source unavailable; the stored note is not shown. You may delete this annotation.
            </p>
          )}
          <label className="flex items-center gap-2 min-h-10">
            <input
              type="checkbox"
              disabled={busy}
              checked={deleteConfirmed}
              onChange={(e) => setDeleteConfirmed(e.target.checked)}
            />
            I want to delete this saved annotation.
          </label>
          <Button disabled={busy || !deleteConfirmed} onClick={() => void remove()}>
            Delete annotation
          </Button>
        </>
      )}
    </section>
  )
}
