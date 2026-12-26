import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api, type ChunkInfo } from '../api/client'
import { useLocale } from '../i18n/locale-context'
import {
  READER_PRIVATE_MESSAGES,
  type ReaderPrivateMessageKey
} from '../i18n/screens/reader-private'
import { screenText } from '../i18n/screens/types'
import { Button } from '../components/ui/button'
import { paragraphNotesChanged } from './use-page-marks'

type State = components['schemas']['AnnotationState']
type Source = components['schemas']['AnnotationSource']
type Saved = NonNullable<State['annotation']>

export function AnnotationPanel({
  documentId,
  chunk,
  onClose
}: {
  documentId: number
  chunk: ChunkInfo
  onClose: () => void
}): React.JSX.Element {
  const { locale } = useLocale()
  const copy = (key: ReaderPrivateMessageKey, vars?: Record<string, string | number>): string =>
    screenText(READER_PRIVATE_MESSAGES, locale, key, vars)
  const [state, setState] = useState<State | null>(null)
  const [note, setNote] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [deleteConfirmed, setDeleteConfirmed] = useState(false)
  const [error, setError] = useState<ReaderPrivateMessageKey | ''>('')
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
          setError('annChanged')
          return
        }
        setState(data)
        setNote(data.annotation?.note ?? '')
      })
      .catch(() => {
        if (alive) setError('annLoadFailed')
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
        setError('annSaveFailed')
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
        setError('annDeleteFailed')
      }
    } finally {
      pending.current = false
      if (live.current) setBusy(false)
    }
  }

  return (
    <section
      aria-label={copy('annRegion')}
      className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-3 text-sm"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{copy('annTitle')}</h3>
        <Button onClick={onClose} disabled={busy}>
          {copy('annClose')}
        </Button>
      </header>
      <p className="text-muted">{copy('annPrivacy')}</p>
      {error && (
        <>
          <p role="alert" className="text-danger">
            {copy(error)}
          </p>
          <Button onClick={refresh} disabled={busy}>
            {copy('annRefresh')}
          </Button>
        </>
      )}
      {!state && !error && <p role="status">{copy('annChecking')}</p>}
      {state?.source && (
        <>
          {state.annotation && <p role="status">{copy('annSaved')}</p>}
          <p className="text-xs text-muted">
            {copy('annLocator', { page: chunk.page, ordinal: chunk.ordinal + 1 })}
          </p>
          <blockquote className="whitespace-pre-wrap break-words rounded-lg border border-warning bg-surface-2 p-2">
            {state.source.quote}
          </blockquote>
          <label className="flex flex-col gap-1">
            {copy('annNote')}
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
            {copy('annConfirm')}
          </label>
          <Button disabled={busy || !confirmed} onClick={() => void save()}>
            {copy(state.annotation ? 'annSaveChanges' : 'annSave')}
          </Button>
        </>
      )}
      {state?.reference && (
        <>
          {!state.source && <p role="status">{copy('annHidden')}</p>}
          <label className="flex items-center gap-2 min-h-10">
            <input
              type="checkbox"
              disabled={busy}
              checked={deleteConfirmed}
              onChange={(e) => setDeleteConfirmed(e.target.checked)}
            />
            {copy('annDeleteConfirm')}
          </label>
          <Button disabled={busy || !deleteConfirmed} onClick={() => void remove()}>
            {copy('annDelete')}
          </Button>
        </>
      )}
    </section>
  )
}
