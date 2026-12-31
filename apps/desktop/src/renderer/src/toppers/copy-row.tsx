import { useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { base, date, link, reason, type LinkAnswer, type TopperCopy } from './shared'
import { CopyViewer } from './viewer'

const ANSWERS: Record<LinkAnswer, string> = {
  opens: 'Checked now: the link works.',
  not_served: 'Checked now: the publisher no longer serves this file.',
  needs_permission: 'Checked now: the site asks for a sign-in or permission.',
  not_a_pdf: 'Checked now: the site shows a web page here, not the PDF.',
  no_answer: 'Checked now: the site did not answer. It may be down, or you may be offline.'
}

type Props = {
  copy: TopperCopy
  linksChecked: string
  onSaved?: (copy: TopperCopy) => void
  children?: React.ReactNode
  /** Shown under the row, for example the comparison. */
  below?: React.ReactNode
}

export function CopyRow({
  copy,
  linksChecked,
  onSaved,
  children,
  below
}: Props): React.JSX.Element {
  const [answer, setAnswer] = useState<LinkAnswer | null>(copy.checked ?? null)
  const [saved, setSaved] = useState(copy.saved)
  const [busy, setBusy] = useState(false)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState('')
  const dead = answer ? answer === 'not_served' : copy.link === 'not_served'

  async function run(action: () => Promise<void>, problem: string): Promise<void> {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (e) {
      setError(reason(e, problem))
    } finally {
      setBusy(false)
    }
  }

  return (
    <li aria-label={copy.label} className="space-y-1 border-t border-line py-3 text-sm">
      <p className="font-medium [overflow-wrap:anywhere]">{copy.label}</p>
      <p className="text-xs text-muted">
        {copy.source}
        {copy.questions > 0 && ` · ${copy.questions} questions read`}
      </p>
      {answer ? (
        <p role="status" className="text-xs">
          {ANSWERS[answer]}
        </p>
      ) : (
        copy.link === 'not_served' && (
          <p className="text-xs">
            The publisher no longer serves this file (index check of {date(linksChecked)}).
          </p>
        )
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <Button
          variant="primary"
          aria-label={`Read in Jarvis: ${copy.label}`}
          onClick={() => setReading(true)}
        >
          Read in Jarvis
        </Button>
        <a className={link} href={copy.url} target="_blank" rel="noreferrer">
          {dead ? 'Try the link anyway' : `Open at ${copy.host || 'the publisher'}`}
        </a>
        {copy.host && (
          <Button
            variant="ghost"
            className="px-0"
            disabled={busy}
            aria-label={`Check link: ${copy.label}`}
            onClick={() =>
              void run(async () => {
                const result = await api<{ answer: LinkAnswer }>(
                  'POST',
                  `${base}/copies/${copy.key}/check`
                )
                setAnswer(result.answer)
              }, 'Could not check this link. Try again.')
            }
          >
            Check link
          </Button>
        )}
        {onSaved && (
          <Button
            variant="ghost"
            className="px-0"
            disabled={busy || saved}
            aria-label={`${saved ? 'Saved' : 'Save to my copies'}: ${copy.label}`}
            onClick={() =>
              void run(async () => {
                onSaved(await api<TopperCopy>('PUT', `${base}/saved/${copy.key}`))
                setSaved(true)
              }, 'Could not save this copy. Try again.')
            }
          >
            {saved ? 'Saved' : 'Save to my copies'}
          </Button>
        )}
        {children}
      </div>
      {error && <p role="alert">{error}</p>}
      {reading && <CopyViewer copy={copy} onClose={() => setReading(false)} />}
      {below}
    </li>
  )
}
