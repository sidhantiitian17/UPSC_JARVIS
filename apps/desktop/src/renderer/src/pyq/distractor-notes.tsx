import { useState } from 'react'
import { api, ApiError } from '../api/client'
import { Button } from '../components/ui/button'

type Notes = {
  revision: string
  version: number
  options: { choice: string; text: string; note: string }[]
}

export function DistractorNotes({ attemptId }: { attemptId: string }): React.JSX.Element {
  const [snapshot, setSnapshot] = useState<Notes | null>(null)
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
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
        setStatus('The receipt or notes changed. Reopen before editing.')
      } else {
        setStatus('Private reasons could not be loaded or saved. Try again.')
      }
    } finally {
      setBusy(false)
    }
  }
  return (
    <section aria-label="Private distractor notes" className="space-y-2">
      {!snapshot ? (
        <Button disabled={busy} onClick={() => void request(false)}>
          Open private distractor notes
        </Button>
      ) : (
        <fieldset className="space-y-2" disabled={busy}>
          <p className="text-sm text-muted">
            Write your own reasons. These notes do not affect your score or Review queue.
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
          <Button disabled={!confirmed} onClick={() => void request(true)}>
            Save my reasons
          </Button>
        </fieldset>
      )}
      <p role="status">{status}</p>
    </section>
  )
}
