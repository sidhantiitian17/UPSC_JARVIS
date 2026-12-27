import { useEffect, useState } from 'react'
import { api, ApiError } from '../api/client'
import {
  PYQ_PROGRESSION_MESSAGES,
  usePyqProgressionText,
  type ProgressionMessage
} from '../i18n/screens/pyq-progression'
import { Button } from '../components/ui/button'

type Notes = {
  revision: string
  version: number
  options: { choice: string; text: string; note: string }[]
}

type Draft = {
  revision: string
  verified: false
  saved: false
  label: string
  model: string | null
  notice: string | null
  options: { choice: string; text: string; draft: string }[]
}

type Enrolled = { card_id: number; due: string; already_enrolled: boolean }

type BrowseEntry = {
  question_id: string
  revision: string
  version: number
  year: number
  phase: string
  paper: string
  number: number
  stem: string
  options: { choice: string; text: string; note: string }[]
}

export function DistractorNotes({ attemptId }: { attemptId: string }): React.JSX.Element {
  const text = usePyqProgressionText()
  const [snapshot, setSnapshot] = useState<Notes | null>(null)
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<ProgressionMessage | ''>('')
  const [draft, setDraft] = useState<Draft | null>(null)
  const path = `/pyq/practice/${encodeURIComponent(attemptId)}/distractors`
  async function request(save: boolean): Promise<void> {
    if (busy || (save && (!snapshot || !confirmed))) return
    setBusy(true)
    setStatus('')
    try {
      const result = await api<Notes>(
        save ? 'PUT' : 'GET',
        path,
        save && snapshot
          ? {
              revision: snapshot.revision,
              version: snapshot.version,
              notes: edits,
              confirmed: true
            }
          : undefined
      )
      setSnapshot(result)
      setEdits(
        Object.fromEntries(result.options.filter((o) => o.note).map((o) => [o.choice, o.note]))
      )
      setConfirmed(false)
      if (save) setStatus('notesSaved')
    } catch (error) {
      if (error instanceof ApiError && [409, 422].includes(error.status)) {
        setSnapshot(null)
        setEdits({})
        setConfirmed(false)
        setDraft(null)
        setStatus('notesChanged')
      } else {
        setStatus('notesFailed')
      }
    } finally {
      setBusy(false)
    }
  }
  async function askDraft(): Promise<void> {
    if (busy || !snapshot) return
    setBusy(true)
    setStatus('')
    try {
      // Ephemeral and unverified: shown read-only, never copied into my reasons.
      setDraft(await api<Draft>('POST', `${path}/draft`, { confirmed: true }))
    } catch {
      setStatus('draftFailed')
    } finally {
      setBusy(false)
    }
  }
  async function enroll(): Promise<void> {
    if (busy || !snapshot) return
    setBusy(true)
    setStatus('')
    try {
      const result = await api<Enrolled>('POST', `${path}/enroll`, {
        revision: snapshot.revision,
        version: snapshot.version,
        confirmed: true
      })
      setStatus(result.already_enrolled ? 'alreadyReview' : 'addedReview')
    } catch (error) {
      setStatus(
        error instanceof ApiError && error.status === 409 ? 'reviewChanged' : 'reviewFailed'
      )
    } finally {
      setBusy(false)
    }
  }
  const hasSaved = snapshot?.options.some((option) => option.note) ?? false
  return (
    <section aria-label={text('privateNotes')} className="space-y-2">
      {!snapshot ? (
        <Button disabled={busy} onClick={() => void request(false)}>
          {text('openNotes')}
        </Button>
      ) : (
        <fieldset className="space-y-2" disabled={busy}>
          <p className="text-sm text-muted">{text('notesIntro')}</p>
          {snapshot.options.map((option) => (
            <label key={option.choice} className="block text-sm">
              {option.choice.toUpperCase()}. {option.text}
              <textarea
                className="block w-full rounded border border-line bg-surface-2 p-2"
                maxLength={1000}
                value={edits[option.choice] ?? ''}
                onChange={(event) => setEdits({ ...edits, [option.choice]: event.target.value })}
              />
            </label>
          ))}
          <label className="block text-sm">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
            />{' '}
            {text('notesConsent')}
          </label>
          <div className="flex flex-wrap gap-2">
            <Button disabled={!confirmed} onClick={() => void request(true)}>
              {text('saveNotes')}
            </Button>
            <Button onClick={() => void askDraft()}>{text('getDraft')}</Button>
            {hasSaved && <Button onClick={() => void enroll()}>{text('addReview')}</Button>}
          </div>
          {draft && (
            <div className="space-y-1 rounded border border-line p-2 text-sm">
              <p className="font-semibold">
                {draft.label === PYQ_PROGRESSION_MESSAGES.en.draftLabel
                  ? text('draftLabel')
                  : draft.label}
              </p>
              {draft.notice && <p>{draft.notice}</p>}
              {draft.options
                .filter((option) => option.draft)
                .map((option) => (
                  <p key={option.choice}>
                    {option.choice.toUpperCase()}. {option.draft}
                  </p>
                ))}
            </div>
          )}
        </fieldset>
      )}
      <p role="status">{status && text(status)}</p>
    </section>
  )
}

export function DistractorNotesBrowser({ onBack }: { onBack: () => void }): React.JSX.Element {
  const text = usePyqProgressionText()
  const [entries, setEntries] = useState<BrowseEntry[] | null>(null)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<ProgressionMessage | ''>('')
  async function load(search: string): Promise<void> {
    setBusy(true)
    setStatus('')
    try {
      const suffix = search.trim() ? `?q=${encodeURIComponent(search.trim())}` : ''
      const result = await api<{ entries: BrowseEntry[] }>('GET', `/pyq/distractor-notes${suffix}`)
      setEntries(result.entries)
    } catch {
      setEntries([])
      setStatus('browseFailed')
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    let live = true
    void api<{ entries: BrowseEntry[] }>('GET', '/pyq/distractor-notes')
      .then((result) => {
        if (live) setEntries(result.entries)
      })
      .catch(() => {
        if (live) {
          setEntries([])
          setStatus('browseFailed')
        }
      })
    return () => {
      live = false
    }
  }, [])
  return (
    <section aria-label={text('browseNotes')} className="flex max-w-3xl flex-col gap-4">
      <div className="flex items-center gap-3">
        <Button onClick={onBack}>{text('back')}</Button>
        <h1 className="text-2xl font-semibold">{text('browseNotes')}</h1>
      </div>
      <p className="text-sm text-muted">{text('browseIntro')}</p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="block text-sm">
          {text('searchNotes')}
          <input
            className="block rounded border border-line bg-surface-2 p-2"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <Button disabled={busy} onClick={() => void load(query)}>
          {text('search')}
        </Button>
      </div>
      {entries === null ? (
        <p role="status">{text('loading')}</p>
      ) : entries.length === 0 ? (
        <p>{text('noNotes')}</p>
      ) : (
        <ul className="space-y-3">
          {entries.map((entry) => (
            <li
              key={`${entry.question_id}-${entry.revision}`}
              className="rounded border border-line p-3"
            >
              <p className="text-sm text-muted">
                {entry.phase} {entry.year} {entry.paper} · Q{entry.number}
              </p>
              <p className="font-medium">{entry.stem}</p>
              {entry.options.map((option) => (
                <p key={option.choice} className="text-sm">
                  {option.choice.toUpperCase()}. {option.text} — {option.note}
                </p>
              ))}
            </li>
          ))}
        </ul>
      )}
      <p role="status">{status && text(status)}</p>
    </section>
  )
}
