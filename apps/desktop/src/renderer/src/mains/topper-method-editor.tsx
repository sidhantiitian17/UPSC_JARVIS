import { useEffect, useId, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { problem } from './problem'
import { PATH, StepOrigin, field, type Method, type Origin } from './topper-method-shared'
import { handOver, waitingTalk } from './transcript-handoff'

type Row = {
  key: number
  id: number | null
  text: string
  quote: string
  at: number | null
  origin: Origin
  kept: boolean
}
const MAX_TEXT = 60_000
const MAX_KEPT = 20

let lastKey = 0
const row = (step: Omit<Row, 'key'>): Row => ({ ...step, key: (lastKey += 1) })

/** Makes or changes a method. Suggested steps are saved only after the owner keeps them. */
export function MethodEditor({
  method,
  onClose
}: {
  method: Method | null
  onClose: () => void
}): React.JSX.Element {
  const ids = useId()
  const [talk] = useState(() => (method ? null : waitingTalk()))
  const [text, setText] = useState(talk?.text ?? '')
  const [title, setTitle] = useState(method?.title ?? talk?.title ?? '')
  const [source, setSource] = useState(method?.source ?? talk?.source ?? '')
  const [link, setLink] = useState(method?.link ?? talk?.link ?? '')
  const [rows, setRows] = useState<Row[]>(() =>
    (method?.steps ?? []).map((step) => row({ ...step, kept: true }))
  )
  const [notes, setNotes] = useState<string[]>([])
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const alive = useRef(true)
  const paste = useRef<HTMLTextAreaElement>(null)
  const fromBrowser = talk !== null
  useEffect(() => {
    alive.current = true
    handOver(null)
    if (fromBrowser) paste.current?.focus()
    return () => {
      alive.current = false
    }
  }, [fromBrowser])

  const kept = rows.filter((r) => r.kept)
  const run = async (what: string, work: () => Promise<void>): Promise<void> => {
    if (busy) return
    setBusy(what)
    setError('')
    try {
      await work()
    } catch (e) {
      if (alive.current) setError(problem(e))
    } finally {
      if (alive.current) setBusy('')
    }
  }
  const find = (useAi: boolean): void => {
    if (!text.trim()) return setError('Paste the transcript or your notes first.')
    void run(
      useAi ? 'AI is reading the text. This can take a few minutes.' : 'Looking for steps…',
      async () => {
        const found = await api<components['schemas']['MethodDraft']>('POST', `${PATH}/draft`, {
          text,
          use_ai: useAi
        })
        if (!alive.current) return
        setRows((now) => [
          ...now.filter((r) => r.kept),
          ...found.steps.map((step) => row({ ...step, id: null, kept: false }))
        ])
        setNotes([
          ...found.notices,
          found.steps.length === 0
            ? 'No lines that sound like steps were found. Write your own below.'
            : found.method === 'words'
              ? 'These lines have numbers or words like “pehle” or “phir”. Some may not be steps.'
              : 'The app checked that the quoted words are in your text, not that the advice is right.'
        ])
      }
    )
  }
  const save = (event: React.FormEvent): void => {
    event.preventDefault()
    if (!title.trim()) return setError('Give the method a title.')
    if (kept.length === 0) return setError('Keep at least one step.')
    if (kept.length > MAX_KEPT) return setError(`Keep at most ${MAX_KEPT} steps.`)
    if (kept.some((r) => r.text.trim().length < 3)) return setError('Write every kept step.')
    if (link.trim() && !/^https:\/\/\S+$/.test(link.trim()))
      return setError('Use a link that starts with https://')
    void run('Saving…', async () => {
      const steps = kept.map(({ id, text: words, quote, at, origin }) => ({
        id,
        text: words,
        quote,
        at,
        origin
      }))
      const body = { title, source, link, steps }
      if (method) await api('PUT', `${PATH}/${method.id}`, body)
      else await api('POST', PATH, body)
      if (alive.current) onClose()
    })
  }
  const change = (key: number, part: Partial<Row>): void =>
    setRows((now) => now.map((r) => (r.key === key ? { ...r, ...part } : r)))
  const move = (index: number, by: 1 | -1): void =>
    setRows((now) => {
      const next = [...now]
      ;[next[index], next[index + by]] = [next[index + by], next[index]]
      return next
    })

  return (
    <form className="flex flex-col gap-4" onSubmit={save} aria-label="Edit method">
      <details open={!method} className="flex flex-col gap-2">
        <summary className="cursor-pointer font-semibold">Find steps in a text</summary>
        <div className="mt-2 flex flex-col gap-2">
          <label htmlFor={`${ids}-text`} className="text-sm font-semibold">
            Transcript or notes
          </label>
          <p id={`${ids}-help`} className="text-sm text-muted">
            On YouTube, open “Show transcript”, copy it and paste it here. If the video is open in
            the Focus Browser, press “Make an answer method” under it instead. The app downloads
            nothing from YouTube. The pasted text is not saved: only the steps you keep, each with
            at most one short quote.
          </p>
          <textarea
            id={`${ids}-text`}
            ref={paste}
            aria-describedby={`${ids}-help`}
            className="rounded-lg border border-line bg-app-bg p-3"
            rows={8}
            maxLength={MAX_TEXT}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          {text.length >= MAX_TEXT && (
            <p className="text-sm">
              The text reached the size limit of {MAX_TEXT.toLocaleString()} characters; anything
              more is cut.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button disabled={!!busy} onClick={() => find(false)}>
              Find steps
            </Button>
            <Button disabled={!!busy} onClick={() => find(true)}>
              Ask AI to find steps
            </Button>
          </div>
          <p className="text-sm text-muted">
            Only “Ask AI” sends the text, to the AI you allowed in Settings. With study AI set to
            local, it stays on this PC.
          </p>
        </div>
      </details>
      {notes.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm" aria-label="About these suggestions">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}

      <fieldset className="flex flex-col gap-3">
        <legend className="font-semibold">Steps</legend>
        {rows.length === 0 && <p className="mt-1 text-sm text-muted">No steps yet.</p>}
        <ol className="mt-1 flex flex-col gap-3">
          {rows.map((r, index) => (
            <li key={r.key} className="flex flex-col gap-1 rounded-lg border border-line p-3">
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex min-h-10 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={r.kept}
                    onChange={(e) => change(r.key, { kept: e.target.checked })}
                  />
                  Keep step {index + 1}
                </label>
                <span className="ml-auto flex">
                  <Button
                    variant="ghost"
                    aria-label={`Move step ${index + 1} up`}
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  >
                    Up
                  </Button>
                  <Button
                    variant="ghost"
                    aria-label={`Move step ${index + 1} down`}
                    disabled={index === rows.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    Down
                  </Button>
                </span>
              </div>
              <input
                aria-label={`Step ${index + 1}`}
                className={field}
                maxLength={300}
                value={r.text}
                onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} // must not save and close
                onChange={(e) => change(r.key, { text: e.target.value })}
              />
              <StepOrigin step={r} />
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap gap-2">
          <Button
            onClick={() =>
              setRows((now) => [
                ...now,
                row({ id: null, text: '', quote: '', at: null, origin: 'own', kept: true })
              ])
            }
          >
            Add my own step
          </Button>
          {rows.some((r) => !r.kept) && (
            <Button onClick={() => setRows((now) => now.map((r) => ({ ...r, kept: true })))}>
              Keep all
            </Button>
          )}
        </div>
      </fieldset>

      <label htmlFor={`${ids}-title`} className="text-sm font-semibold">
        Title
        <input
          id={`${ids}-title`}
          className={`${field} mt-1 font-normal`}
          maxLength={200}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <label htmlFor={`${ids}-source`} className="text-sm font-semibold">
        Person or channel (optional)
        <input
          id={`${ids}-source`}
          className={`${field} mt-1 font-normal`}
          maxLength={200}
          value={source}
          onChange={(e) => setSource(e.target.value)}
        />
      </label>
      <label htmlFor={`${ids}-link`} className="text-sm font-semibold">
        Link (optional)
        <input
          id={`${ids}-link`}
          className={`${field} mt-1 font-normal`}
          maxLength={500}
          placeholder="https://"
          value={link}
          onChange={(e) => setLink(e.target.value)}
        />
      </label>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <p role="status" className="text-sm">
        {busy}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="primary" disabled={!!busy}>
          Save method
        </Button>
        <Button onClick={onClose}>Cancel</Button>
        <span className="text-sm text-muted">
          {kept.length} of {rows.length} steps kept. Others are not saved.
        </span>
      </div>
    </form>
  )
}
