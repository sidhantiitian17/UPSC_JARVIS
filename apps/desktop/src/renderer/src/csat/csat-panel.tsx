import { useEffect, useState } from 'react'
import {
  ApiError,
  answerCsat,
  getCsatReceipt,
  getCurrentCsat,
  startCsat,
  type CsatChoice,
  type CsatReceipt,
  type CsatSession,
  type CsatStart
} from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

const topics: Record<CsatStart['topic'], string> = {
  mixed: 'Mixed numeracy',
  percentages: 'Percentages',
  ratios: 'Ratios',
  work: 'Time and work',
  averages: 'Averages',
  ordering: 'Logical ordering',
  reading: 'Reading comprehension (fictional passages)'
}
const letters = ['a', 'b', 'c', 'd'] as const

function reason(error: unknown): string {
  if (error instanceof ApiError) {
    const message = (error.body as { detail?: unknown } | null)?.detail
    if (typeof message === 'string') return message
  }
  return 'Could not update this local practice set. Try again.'
}

export function CsatPanel({ onBack }: { onBack: () => void }): React.JSX.Element {
  const [session, setSession] = useState<CsatSession | null>(null)
  const [position, setPosition] = useState(1)
  const [selected, setSelected] = useState<CsatChoice | null>(null)
  const [receipts, setReceipts] = useState<Record<number, CsatReceipt>>({})
  const [topic, setTopic] = useState<CsatStart['topic']>('mixed')
  const [size, setSize] = useState<CsatStart['size']>(5)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    getCurrentCsat()
      .then((current) => {
        if (!alive || !current) return
        setSession(current)
        setTopic(current.topic)
        setSize(current.size)
        setPosition(current.items.find((item) => !item.answered)?.position ?? 1)
      })
      .catch((e) => alive && setError(reason(e)))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [])

  async function act(action: () => Promise<void>): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (e) {
      if (session && e instanceof ApiError && e.status === 404) {
        setSession(null)
        setReceipts({})
        setSelected(null)
        setError('This practice set is no longer available. Start a fresh set.')
      } else {
        setError(reason(e))
      }
    } finally {
      setBusy(false)
    }
  }

  async function begin(): Promise<void> {
    await act(async () => {
      const set = await startCsat({ topic, size })
      setSession(set)
      setPosition(set.items.find((item) => !item.answered)?.position ?? 1)
      setSelected(null)
      setReceipts({})
    })
  }

  async function check(): Promise<void> {
    if (!session || !selected) return
    await act(async () => {
      const receipt = await answerCsat(session.session_id, position, selected)
      setReceipts((previous) => ({ ...previous, [receipt.position]: receipt }))
      setSession((previous) =>
        previous?.session_id === receipt.session_id
          ? {
              ...previous,
              items: previous.items.map((item) =>
                item.position === receipt.position ? { ...item, answered: true } : item
              )
            }
          : previous
      )
    })
  }

  async function viewReceipt(): Promise<void> {
    if (!session) return
    await act(async () => {
      const receipt = await getCsatReceipt(session.session_id, position)
      setReceipts((previous) => ({ ...previous, [receipt.position]: receipt }))
    })
  }

  function turn(next: number): void {
    if (!session || next < 1 || next > session.size) return
    setPosition(next)
    setSelected(null)
    setError(null)
  }

  const question = session?.items.find((item) => item.position === position)
  const receipt = receipts[position]
  const answered = session?.items.filter((item) => item.answered).length ?? 0
  return (
    <section aria-label="Original CSAT practice" className="flex max-w-3xl flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <Button disabled={busy} onClick={onBack}>
          Back to PYQ Lab
        </Button>
        <h1 className="text-xl font-semibold">CSAT numeracy, reasoning and reading</h1>
      </header>
      <p className="text-sm text-muted">
        Original exercises, not official UPSC questions or marks. This set is kept in memory for up
        to 45 minutes and is lost when the app restarts.
      </p>
      {loading && <p role="status">Loading local practice…</p>}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {!loading && !session && (
        <Card className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm">
            Practice topic
            <select
              className="min-h-10 rounded-lg border border-line bg-app-bg px-2"
              value={topic}
              onChange={(e) => setTopic(e.target.value as CsatStart['topic'])}
            >
              {Object.entries(topics).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {topic === 'reading' && (
            <p className="text-sm text-muted">
              Ten authored fictional passages; later sets may repeat passages.
            </p>
          )}
          <label className="flex flex-col gap-1 text-sm">
            Questions
            <select
              className="min-h-10 rounded-lg border border-line bg-app-bg px-2"
              value={size}
              onChange={(e) => setSize(Number(e.target.value) as CsatStart['size'])}
            >
              <option value="5">5 questions</option>
              <option value="10">10 questions</option>
            </select>
          </label>
          <p className="text-sm text-muted">An unfinished set with the same choices resumes.</p>
          <div>
            <Button variant="primary" disabled={busy} onClick={() => void begin()}>
              Start CSAT practice
            </Button>
          </div>
        </Card>
      )}
      {session && question && (
        <>
          <p className="text-sm text-muted">
            Question {position} of {session.size} · {topics[question.topic]} · {answered} answered
          </p>
          <Card>
            <fieldset disabled={busy || question.answered} className="flex flex-col gap-2">
              <legend className="mb-2 whitespace-pre-wrap font-semibold">{question.prompt}</legend>
              {question.options.map((option, i) => (
                <label
                  key={letters[i]}
                  className="flex items-center gap-2 rounded-lg border border-line p-2"
                >
                  <input
                    name="csat-choice"
                    type="radio"
                    checked={(receipt?.choice ?? selected) === letters[i]}
                    onChange={() => setSelected(letters[i])}
                  />
                  {option}
                </label>
              ))}
            </fieldset>
          </Card>
          {!question.answered && (
            <div>
              <Button variant="primary" disabled={busy || !selected} onClick={() => void check()}>
                Check my answer
              </Button>
            </div>
          )}
          {question.answered && !receipt && (
            <div>
              <Button disabled={busy} onClick={() => void viewReceipt()}>
                Show my worked answer
              </Button>
            </div>
          )}
          {receipt && (
            <Card className="flex flex-col gap-2">
              <p role="status" className="font-semibold">
                {receipt.outcome === 'correct' ? 'Correct.' : 'Not quite.'} Your recorded choice:{' '}
                {receipt.choice.toUpperCase()}.
              </p>
              <ol
                aria-label="Worked steps"
                className="flex list-decimal flex-col gap-1 pl-5 text-sm"
              >
                {receipt.worked_steps.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
            </Card>
          )}
          {answered === session.size && <p role="status">All questions answered.</p>}
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy || position === 1} onClick={() => turn(position - 1)}>
              Previous question
            </Button>
            <Button disabled={busy || position === session.size} onClick={() => turn(position + 1)}>
              Next question
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                setSession(null)
                setError(null)
                setSelected(null)
              }}
            >
              Back to CSAT setup
            </Button>
          </div>
        </>
      )}
    </section>
  )
}
