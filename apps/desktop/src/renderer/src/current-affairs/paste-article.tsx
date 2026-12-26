import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { components } from '@jarvis/shared'
import { api, ApiError } from '../api/client'
import { Button } from '../components/ui/button'
import { SnapshotCard } from './snapshot-card'

type Digest = components['schemas']['DailyDigestOut']
type Pasted = components['schemas']['PastedStory']

const MAX_TEXT = 40_000
const field = 'min-h-10 w-full rounded-lg border border-line bg-app-bg px-3 text-fg'
const todayInIndia = (): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())

export function PastedRow({
  story,
  busy,
  onRemove
}: {
  story: Pasted
  busy: boolean
  onRemove: () => void
}): React.JSX.Element {
  const { lines, lines_by, keywords } = story.snapshot
  return (
    <li className="min-w-0 space-y-2 py-3">
      <SnapshotCard
        title={story.title}
        url={story.url}
        meta={`${story.source_name} · Pasted by you`}
        lines={lines}
        byAi={lines_by === 'ai'}
        keywords={keywords}
        evidence={{ kind: 'pasted', name: story.source_name, url: story.url }}
      />
      <details className="text-xs text-muted">
        <summary className="cursor-pointer">Details</summary>
        <div className="mt-2 space-y-2">
          <Button disabled={busy} aria-label={`Remove snapshot ${story.title}`} onClick={onRemove}>
            Remove snapshot
          </Button>
        </div>
      </details>
    </li>
  )
}

/** The owner copies an article they are reading. The app never opens the link itself. */
export function PasteArticle({
  day,
  onSaved
}: {
  day: string
  onSaved: (digest: Digest) => void
}): React.JSX.Element {
  const [url, setUrl] = useState('')
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [chosen, setChosen] = useState('')
  const [useAi, setUseAi] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const mounted = useRef(true)
  const date = chosen || day || todayInIndia()

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const result = await api<Digest>('POST', '/current-affairs/daily/pasted', {
        day: date,
        url,
        title,
        text,
        use_ai: useAi
      })
      if (!mounted.current) return
      setUrl('')
      setTitle('')
      setText('')
      onSaved(result)
    } catch (failure) {
      if (!mounted.current) return
      const why =
        failure instanceof ApiError ? (failure.body as { detail?: unknown })?.detail : null
      setError(typeof why === 'string' ? why : 'The snapshot could not be made. Try again.')
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  return (
    <details className="rounded-lg border border-line p-3 text-sm">
      <summary className="cursor-pointer font-medium">Paste an article you are reading</summary>
      <p className="mt-2 text-xs text-muted">
        For The Hindu, The Economic Times or any other paper. Only the snapshot and the link are
        saved on this device, not the article.
      </p>
      <form className="mt-3 flex flex-col gap-3" onSubmit={(event) => void save(event)}>
        <label className="flex flex-col gap-1">
          Article link
          <input
            className={field}
            type="url"
            required
            maxLength={2048}
            placeholder="https://"
            value={url}
            onChange={(event) => setUrl(event.currentTarget.value)}
          />
        </label>
        <label className="flex flex-col gap-1">
          Headline (if empty, the first line of the text)
          <input
            className={field}
            maxLength={300}
            value={title}
            onChange={(event) => setTitle(event.currentTarget.value)}
          />
        </label>
        <label className="flex flex-col gap-1">
          Article text
          <textarea
            className={`${field} min-h-32 py-2`}
            required
            value={text}
            onChange={(event) => setText(event.currentTarget.value)}
          />
        </label>
        {text.length > MAX_TEXT && (
          <p role="alert" className="text-danger">
            This text is too long. Paste at most 40,000 characters.
          </p>
        )}
        <label className="flex flex-col gap-1">
          Article date
          <input
            className={field}
            type="date"
            required
            value={date}
            onChange={(event) => setChosen(event.currentTarget.value)}
          />
        </label>
        <label className="flex items-start gap-2">
          <input
            className="mt-1"
            type="checkbox"
            checked={useAi}
            onChange={(event) => setUseAi(event.currentTarget.checked)}
          />
          <span>
            Let study AI write the lines
            <span className="block text-xs text-muted">
              Sends the headline and text to the AI allowed in Settings. Without it, exact sentences
              are used and nothing is sent.
            </span>
          </span>
        </label>
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        <Button
          variant="primary"
          type="submit"
          className="self-start"
          disabled={busy || text.length > MAX_TEXT}
        >
          {busy ? 'Making the snapshot…' : 'Make snapshot'}
        </Button>
      </form>
    </details>
  )
}
