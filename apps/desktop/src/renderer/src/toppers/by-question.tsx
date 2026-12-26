import { useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { atPage, base, field, link, reason, type Matches, type Status } from './shared'

type Attempt = components['schemas']['MainsAttemptSummary']

export function ByQuestion({
  status,
  updating,
  onGet
}: {
  status: Status
  updating: boolean
  onGet: () => void
}): React.JSX.Element {
  const [attempts, setAttempts] = useState<Attempt[]>([])
  const [question, setQuestion] = useState('')
  const [found, setFound] = useState<Matches['items']>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    if (status.question_search)
      api<Attempt[]>('GET', '/mains/attempts').then(
        (all) => alive && setAttempts(all.slice(0, 50)),
        () => undefined // Typing a question still works.
      )
    return () => {
      alive = false
    }
  }, [status.question_search])

  if (!status.question_search)
    return (
      <div className="space-y-2 text-sm">
        <p>
          To search by question, the app needs the index&apos;s list of questions. It is a one-time
          download from topperscopy.hashin.me and stays on this computer.
        </p>
        <Button variant="primary" disabled={updating} onClick={onGet}>
          Get question search (about 70 MB)
        </Button>
      </div>
    )

  async function find(): Promise<void> {
    setBusy(true)
    setError('')
    setFound(undefined)
    try {
      const result = await api<Matches>('POST', `${base}/questions/find`, {
        question: question.trim().slice(0, 6000)
      })
      setFound(result.items)
    } catch (e) {
      setError(reason(e, 'Could not search. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3 text-sm">
      {attempts.length > 0 && (
        <label className="block">
          A question you practised
          <select
            className={field}
            defaultValue=""
            onChange={(e) => {
              const picked = attempts.find((a) => String(a.id) === e.target.value)
              if (picked) setQuestion(picked.prompt)
              setFound(undefined)
            }}
          >
            <option value="">Pick one, or type below</option>
            {attempts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.prompt.length > 110 ? `${a.prompt.slice(0, 110)}…` : a.prompt}
              </option>
            ))}
          </select>
        </label>
      )}
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault()
          void find()
        }}
      >
        <label className="block">
          Question
          <textarea
            rows={3}
            maxLength={6000}
            className={field}
            value={question}
            onChange={(e) => {
              setQuestion(e.target.value)
              setFound(undefined)
            }}
          />
        </label>
        <Button type="submit" variant="primary" disabled={busy || question.trim().length < 3}>
          Find topper answers
        </Button>
      </form>
      {busy && <p role="status">Searching…</p>}
      {error && <p role="alert">{error}</p>}
      {found && (
        <>
          <p role="status" className="text-xs text-muted">
            {found.length
              ? 'Question text was read by software from scans, so it can hold mistakes. The page is the source.'
              : 'No topper copy in the index has a question close to this one.'}
          </p>
          {found.map((hit, i) => (
            <article
              key={i}
              aria-label={hit.text.slice(0, 160)}
              className="border-t border-line pt-3"
            >
              <p className="text-xs font-semibold">
                {hit.match === 'same' ? 'Same question' : 'Similar question'}
              </p>
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                {hit.text.length > 700 ? `${hit.text.slice(0, 700)}…` : hit.text}
              </p>
              <ul className="mt-2 space-y-1">
                {hit.answers.map(({ copy, page }, n) => (
                  <li key={`${copy.key}-${page}-${n}`}>
                    <a className={link} href={atPage(copy, page)} target="_blank" rel="noreferrer">
                      {copy.label}
                      {page ? `, page ${page}` : ''}
                    </a>
                    <span className="text-xs text-muted">
                      {' '}
                      {copy.source}
                      {copy.link === 'not_served' && ' · no longer at the publisher'}
                    </span>
                  </li>
                ))}
              </ul>
              {hit.total > hit.answers.length && (
                <p className="text-xs text-muted">
                  The first {hit.answers.length} of {hit.total} are shown.
                </p>
              )}
            </article>
          ))}
        </>
      )}
    </div>
  )
}
