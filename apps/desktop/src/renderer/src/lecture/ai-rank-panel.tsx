import { useLayoutEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { promptFor, parseOrdering, type RankedLecture } from './ai-rank'

type Setup = { base_url: string; model: string; revision: string; key_set: boolean }
export function AiRankPanel({
  rows,
  onOrdering
}: {
  rows: RankedLecture[]
  onOrdering: (ids: string[] | null) => void
}): React.JSX.Element {
  const preview = promptFor(rows)
  const [setup, setSetup] = useState<Setup | null>(null)
  const [ready, setReady] = useState(false)
  const [approved, setApproved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const alive = useRef(false)
  const pending = useRef(false)
  useLayoutEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  async function prepare(): Promise<void> {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setApproved(false)
    setStatus('')
    onOrdering(null)
    try {
      const route = await api<Setup | null>('GET', '/coach/setup')
      if (alive.current) {
        setSetup(route)
        setReady(true)
      }
    } catch {
      if (alive.current) {
        setSetup(null)
        setReady(true)
      }
    } finally {
      pending.current = false
      if (alive.current) setBusy(false)
    }
  }
  async function send(): Promise<void> {
    if (pending.current || !setup?.key_set || !approved || preview.ids.length < 2) return
    pending.current = true
    setBusy(true)
    setApproved(false)
    setStatus('')
    onOrdering(null)
    try {
      const reply = await api<{ answer: unknown }>('POST', '/coach/ask', {
        revision: setup.revision,
        approved: true,
        question: preview.prompt
      })
      const ids = parseOrdering(reply.answer, preview.ids)
      if (alive.current) {
        onOrdering(ids)
        setStatus(
          ids
            ? 'AI ordered the previewed subset; remaining saved candidates stay in local order.'
            : 'AI ordering unavailable or invalid; local ranking kept.'
        )
      }
    } catch {
      if (alive.current) {
        onOrdering(null)
        setSetup(null)
        setReady(false)
        setStatus('AI ordering unavailable or invalid; local ranking kept.')
      }
    } finally {
      pending.current = false
      if (alive.current) setBusy(false)
    }
  }
  return (
    <section
      className="space-y-2 rounded-lg border border-line p-3"
      aria-label="Optional AI lecture ordering"
    >
      <Button disabled={busy || preview.ids.length < 2} onClick={() => void prepare()}>
        Preview optional AI ordering
      </Button>
      {preview.ids.length < 2 && (
        <p className="text-xs text-muted">
          Save at least two lectures whose metadata fits the bounded preview.
        </p>
      )}
      {ready && (
        <>
          <p className="text-sm text-muted">
            Only the previewed subset can change order. The coach also sends live aggregate verified
            minutes, available due-review count and recall-gate status at request time. A gateway
            may forward remotely; provider quotas and charges apply.
          </p>
          <pre
            aria-label="Exact candidate prompt"
            className="whitespace-pre-wrap break-all rounded border border-line p-2 text-xs"
          >
            {preview.prompt}
          </pre>
          {setup?.key_set ? (
            <>
              <p className="text-xs">
                Destination: {setup.base_url} · Model: {setup.model}
              </p>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={approved}
                  disabled={busy}
                  onChange={(e) => setApproved(e.target.checked)}
                />
                I approve this one prompt and aggregate context to the saved coach route.
              </label>
              <Button disabled={!approved || busy} onClick={() => void send()}>
                Send preview to coach
              </Button>
            </>
          ) : (
            <p role="status">
              No configured coach key; local ordering kept. Use Daily study coach setup first.
            </p>
          )}
        </>
      )}
      {status && <p role="status">{status}</p>}
    </section>
  )
}
