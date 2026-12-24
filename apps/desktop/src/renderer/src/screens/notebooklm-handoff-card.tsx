import { useId, useState } from 'react'
import { Card } from '../components/ui/card'

const NOTEBOOK_URL = 'https://notebook.google.com/'

export function NotebookLmHandoffCard(): React.JSX.Element {
  const [acknowledged, setAcknowledged] = useState(false)
  const titleId = useId()
  const privacyId = useId()

  return (
    <Card role="region" aria-labelledby={titleId} className="flex flex-col gap-4">
      <div>
        <h2 id={titleId} className="text-xl font-semibold">
          NotebookLM
        </h2>
        <p className="mt-1 text-sm text-muted">
          Continue in your browser with Gemini Notebook (formerly NotebookLM).
        </p>
      </div>

      <p id={privacyId} className="text-sm">
        JARVIS does not send your files, notes, or paths. Adding a source in the browser shares it
        with Google’s cloud. Choose only material you have permission to upload, not files saved
        from Telegram.
      </p>

      <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">
        <li>Open NotebookLM in your default browser and sign in there if asked.</li>
        <li>Open or create a notebook you own.</li>
        <li>Use Add sources to pick your authorized document yourself.</li>
      </ol>

      <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-line bg-surface-2 p-3 text-sm">
        <input
          type="checkbox"
          className="size-4 shrink-0 accent-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          aria-describedby={privacyId}
          checked={acknowledged}
          onChange={(event) => setAcknowledged(event.currentTarget.checked)}
        />
        <span>I’ll only upload documents I’m allowed to share with Google.</span>
      </label>

      {acknowledged && (
        <a
          href={NOTEBOOK_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 w-fit items-center rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-accent-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Open NotebookLM in my browser
        </a>
      )}
    </Card>
  )
}
