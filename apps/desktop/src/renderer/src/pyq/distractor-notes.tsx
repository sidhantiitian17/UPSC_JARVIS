import { useEffect, useState } from 'react'
import { api, ApiError } from '../api/client'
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
  const [snapshot, setSnapshot] = useState<Notes | null>(null)
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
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
      if (save) setStatus('Private reasons saved.')
    } catch (error) {
      if (error instanceof ApiError && [409, 422].includes(error.status)) {
        setSnapshot(null)
        setEdits({})
        setConfirmed(false)
        setDraft(null)
        setStatus('The receipt or notes changed. Reopen before editing.')
      } else {
        setStatus('Private reasons could not be loaded or saved. Try again.')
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
      setStatus('The AI draft could not be loaded. Your saved reasons are unchanged.')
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
      setStatus(
        result.already_enrolled
          ? 'Already in Review — the same card will come back.'
          : 'Added to Review. This question will come back for revision.'
      )
    } catch (error) {
      setStatus(
        error instanceof ApiError && error.status === 409
          ? 'Notes changed. Reopen before adding them to Review.'
          : 'Could not add these notes to Review. Try again.'
      )
    } finally {
      setBusy(false)
    }
  }
  const hasSaved = snapshot?.options.some((option) => option.note) ?? false
  return (
    <section aria-label="Private distractor notes" className="space-y-2">
      {!snapshot ? (
        <Button disabled={busy} onClick={() => void request(false)}>
          Open private distractor notes
        </Button>
      ) : (
        <fieldset className="space-y-2" disabled={busy}>
          <p className="text-sm text-muted">
            Write your own reasons. These notes do not affect your score, and they enter Review only
            if you add them below.
          </p>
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
            These are my own reasons
          </label>
          <div className="flex flex-wrap gap-2">
            <Button disabled={!confirmed} onClick={() => void request(true)}>
              Save my reasons
            </Button>
            <Button onClick={() => void askDraft()}>Get unverified AI draft</Button>
            {hasSaved && (
              <Button onClick={() => void enroll()}>Add my saved notes to Review</Button>
            )}
          </div>
          {draft && (
            <div className="space-y-1 rounded border border-line p-2 text-sm">
              <p className="font-semibold">{draft.label}</p>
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
      <p role="status">{status}</p>
    </section>
  )
}

export function DistractorNotesBrowser({ onBack }: { onBack: () => void }): React.JSX.Element {
  const [entries, setEntries] = useState<BrowseEntry[] | null>(null)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  async function load(search: string): Promise<void> {
    setBusy(true)
    setStatus('')
    try {
      const suffix = search.trim() ? `?q=${encodeURIComponent(search.trim())}` : ''
      const result = await api<{ entries: BrowseEntry[] }>('GET', `/pyq/distractor-notes${suffix}`)
      setEntries(result.entries)
    } catch {
      setEntries([])
      setStatus('Saved distractor notes could not be loaded. Try again.')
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
          setStatus('Saved distractor notes could not be loaded. Try again.')
        }
      })
    return () => {
      live = false
    }
  }, [])
  return (
    <section aria-label="My distractor notes" className="flex max-w-3xl flex-col gap-4">
      <div className="flex items-center gap-3">
        <Button onClick={onBack}>Back</Button>
        <h1 className="text-2xl font-semibold">My distractor notes</h1>
      </div>
      <p className="text-sm text-muted">
        Only reasons you wrote and saved, on the current version of each question. AI drafts are
        never saved, so they never appear here.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="block text-sm">
          Search my distractor notes
          <input
            className="block rounded border border-line bg-surface-2 p-2"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <Button disabled={busy} onClick={() => void load(query)}>
          Search
        </Button>
      </div>
      {entries === null ? (
        <p role="status">Loading…</p>
      ) : entries.length === 0 ? (
        <p>No saved distractor notes match.</p>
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
      <p role="status">{status}</p>
    </section>
  )
}
