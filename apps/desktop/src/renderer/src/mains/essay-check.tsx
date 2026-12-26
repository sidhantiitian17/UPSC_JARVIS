import { useEffect, useId, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { EvaluationRunner, EvaluationView, type Evaluation } from './evaluation-view'
import { problem } from './problem'

type Schemas = components['schemas']
type Saved = Schemas['EvaluationItem']
type Paper = Schemas['NonGsListItem']
type Written = { key: string; label: string; prompt: string; answer: string }
const PATH = '/mains/evaluations'
const MAX_TEXT = 16_000

/** Pastes or picks a whole essay, saves it with its checks, and offers the same feedback as an answer. */
export function EssayCheck(): React.JSX.Element {
  const ids = useId()
  const [prompt, setPrompt] = useState('')
  const [answer, setAnswer] = useState('')
  const [saved, setSaved] = useState<Saved[]>([])
  const [written, setWritten] = useState<Written[] | null>(null)
  const [open, setOpen] = useState<Evaluation | null>(null)
  const [sure, setSure] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const alive = useRef(true)

  const loadSaved = async (): Promise<void> => {
    const found = await api<Schemas['EvaluationList']>('GET', `${PATH}/essays`)
    if (alive.current) setSaved(found.essays)
  }
  useEffect(() => {
    alive.current = true
    loadSaved().catch(() => undefined) // a new essay can still be checked without the list
    return () => {
      alive.current = false
    }
  }, [])

  const run = async (work: () => Promise<void>): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError('')
    setSure(false)
    try {
      await work()
    } catch (e) {
      if (alive.current) setError(problem(e))
    } finally {
      if (alive.current) setBusy(false)
    }
  }
  const check = (event: React.FormEvent): void => {
    event.preventDefault()
    if (!prompt.trim() || !answer.trim()) return setError('Enter the topic and the essay first.')
    void run(async () => {
      const next = await api<Evaluation>('POST', `${PATH}/essays`, { prompt, answer })
      if (alive.current) setOpen(next)
      await loadSaved()
    })
  }
  const loadWritten = (): Promise<void> =>
    run(async () => {
      const papers = (await api<Paper[]>('GET', '/mains/non-gs-papers')).filter(
        (paper) => paper.paper === 'essay' && paper.status === 'finished'
      )
      const found: Written[] = []
      for (const paper of papers.slice(0, 5)) {
        const { slots } = await api<Schemas['NonGsPaperOut']>(
          'GET',
          `/mains/non-gs-papers/${paper.id}`
        )
        for (const slot of slots.filter((s) => s.answer.trim()))
          found.push({
            key: `${paper.id}:${slot.slot_index}`,
            label: `${new Date(paper.started_ms).toLocaleDateString()}: ${slot.prompt.slice(0, 80)}`,
            prompt: slot.prompt,
            answer: slot.answer
          })
      }
      if (alive.current) setWritten(found)
    })
  const show = (id: number): Promise<void> =>
    run(async () => {
      const next = await api<Evaluation>('GET', `${PATH}/${id}`)
      if (!alive.current) return
      setOpen(next)
      setPrompt(next.prompt)
      setAnswer(next.answer)
    })
  const remove = (id: number): Promise<void> =>
    run(async () => {
      await api('DELETE', `${PATH}/${id}`)
      if (alive.current) setOpen(null)
      await loadSaved()
    })

  const changed = open !== null && (prompt.trim() !== open.prompt || answer.trim() !== open.answer)
  const words = answer.split(/\s+/).filter(Boolean).length
  return (
    <Card className="flex max-w-3xl flex-col gap-4">
      <div>
        <h2 className="text-xl font-semibold">Check a written essay</h2>
        <p className="mt-1 text-sm text-muted">
          This saves the essay on this PC until you delete it. The checks need no AI.
        </p>
      </div>
      <form className="flex flex-col gap-3" onSubmit={check}>
        <label htmlFor={`${ids}-topic`} className="text-sm font-semibold">
          Essay topic
        </label>
        <input
          id={`${ids}-topic`}
          className="min-h-10 rounded-lg border border-line bg-app-bg px-3"
          maxLength={4000}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
        />
        <label htmlFor={`${ids}-text`} className="text-sm font-semibold">
          Your essay
        </label>
        <textarea
          id={`${ids}-text`}
          aria-describedby={`${ids}-count`}
          className="rounded-lg border border-line bg-app-bg p-3"
          rows={10}
          maxLength={MAX_TEXT}
          value={answer}
          onChange={(e) => setAnswer(e.target.value)}
        />
        <p id={`${ids}-count`} className="text-sm text-muted">
          {words.toLocaleString()} words. An essay usually has 1,000 to 1,200.
          {answer.length >= MAX_TEXT && ' The text reached the size limit; anything more is cut.'}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" disabled={busy}>
            Save and check essay
          </Button>
          <Button type="button" disabled={busy} onClick={() => void loadWritten()}>
            Use an essay from a finished paper
          </Button>
        </div>
      </form>
      {written && written.length === 0 && (
        <p className="text-sm">No finished essay paper with written text was found.</p>
      )}
      {written && written.length > 0 && (
        <ul aria-label="Essays from finished papers" className="flex flex-col gap-1">
          {written.map((item) => (
            <li key={item.key}>
              <button
                type="button"
                className="min-h-10 text-left text-sm text-accent underline wrap-anywhere"
                onClick={() => {
                  setPrompt(item.prompt)
                  setAnswer(item.answer)
                  setWritten(null)
                }}
              >
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {open && (
        <section aria-label="Essay feedback" className="flex flex-col gap-4">
          <h3 className="text-lg font-semibold wrap-anywhere">{open.prompt}</h3>
          {changed && (
            <p role="status" className="text-sm">
              You changed the text above. Press “Save and check essay” to save and check the new
              version.
            </p>
          )}
          <EvaluationRunner
            key={open.id}
            value={open}
            startPath={`${PATH}/${open.id}/feedback`}
            disabled={busy || changed}
            onChange={(next) => {
              setOpen((now) => (now?.id === next.id ? next : now))
              if (next.state === 'done') void loadSaved().catch(() => undefined)
            }}
          />
          <EvaluationView value={open} />
          {sure ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span>Delete this essay and its feedback?</span>
              <Button
                type="button"
                variant="danger"
                disabled={busy}
                onClick={() => open.id !== null && void remove(open.id)}
              >
                Yes, delete
              </Button>
              <Button type="button" onClick={() => setSure(false)}>
                Keep
              </Button>
            </div>
          ) : (
            <div>
              <Button type="button" variant="ghost" disabled={busy} onClick={() => setSure(true)}>
                Delete this essay
              </Button>
            </div>
          )}
        </section>
      )}
      {saved.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-semibold">
            Checked essays ({saved.length})
          </summary>
          <ul className="mt-2 flex flex-col gap-1">
            {saved.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  disabled={busy}
                  className="min-h-10 text-left text-sm text-accent underline wrap-anywhere"
                  onClick={() => void show(item.id)}
                >
                  {item.prompt}
                </button>{' '}
                <span className="text-sm text-muted">
                  {item.words.toLocaleString()} words
                  {item.median !== null && ` · practice score ${item.median}`}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  )
}
