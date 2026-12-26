import { useState } from 'react'
import { api, ApiError } from '../api/client'
import { Button } from '../components/ui/button'

type Report = { written: number; unchanged: number; left: number; reasons: string[] }

/** Writes every note again: past sessions, days, cards, topics, papers and books. */
export function VaultNotes({ configured }: { configured: boolean }): React.JSX.Element {
  const [pending, setPending] = useState(false)
  const [report, setReport] = useState<Report | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function update(): Promise<void> {
    setPending(true)
    setError(null)
    setReport(null)
    try {
      setReport(await api<Report>('POST', '/vault/notes'))
    } catch (cause) {
      const detail =
        cause instanceof ApiError && cause.status === 409
          ? (cause.body as { detail?: unknown } | null)?.detail
          : null
      setError(typeof detail === 'string' ? detail : 'The vault notes could not be updated.')
    } finally {
      setPending(false)
    }
  }

  return (
    <section aria-label="Vault notes" className="border-t border-line pt-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-lg">
          <h3 className="font-semibold">Vault notes</h3>
          <p className="mt-1 text-sm text-muted">
            One note for each topic, paper, book, session, day and wrong answer, in the JARVIS
            folder of your vault. Write above or below the JARVIS part of a note: your text and tags
            stay.
          </p>
        </div>
        <Button disabled={!configured || pending} onClick={update}>
          {pending ? 'Updating…' : 'Update vault notes'}
        </Button>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {error}
        </p>
      )}
      {report && (
        <div role="status" className="mt-3 text-sm">
          <p>
            {report.written} written · {report.unchanged} unchanged · {report.left} left as they
            were
          </p>
          {report.reasons.length > 0 && (
            <ul className="mt-2 max-h-56 list-disc space-y-1 overflow-y-auto pl-5 [overflow-wrap:anywhere]">
              {report.reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}
