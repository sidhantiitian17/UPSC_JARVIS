import { useRef, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

const BASE = '/study-agent/actions'
type Subject = { id: string; title: string }
type Previous = { target_date: string; subject_title: string | null; available_minutes: number }
type Pending = {
  kind: 'tomorrow-intention'
  nonce: string
  digest: string
  action: { target_date: string; available_minutes: number }
  subject_title: string
  previous: Previous | null
  expires_at: string
}

/** Owner-visible preview and single narrow action. No external token or automatic confirm. */
export function AgentActionCard(): React.JSX.Element {
  const [proposal, setProposal] = useState<Pending | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [subjects, setSubjects] = useState<Subject[]>([])
  const [subject, setSubject] = useState('')
  const [minutes, setMinutes] = useState('90')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const running = useRef(false)

  const operate = async (fn: () => Promise<void>): Promise<void> => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setStatus('')
    try {
      await fn()
    } catch {
      setProposal(null)
      setLoaded(false)
      setStatus('Action not confirmed. Refresh current state before trying again.')
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  const refresh = async (): Promise<void> =>
    operate(async () => {
      const [next, planner] = await Promise.all([
        api<Pending | null>('GET', BASE + '/pending'),
        api<{ subjects: Subject[] }>('GET', '/planner/intention')
      ])
      setProposal(next)
      setSubjects(planner.subjects)
      setSubject((previous) =>
        planner.subjects.some((item) => item.id === previous) ? previous : ''
      )
      setLoaded(true)
    })

  const valid =
    !!subject &&
    Number.isInteger(Number(minutes)) &&
    Number(minutes) >= 60 &&
    Number(minutes) <= 960 &&
    Number(minutes) % 15 === 0

  const decide = (confirm: boolean): Promise<void> =>
    operate(async () => {
      if (!proposal) return
      const ref = { nonce: proposal.nonce, digest: proposal.digest }
      if (confirm) {
        await api('POST', BASE + '/confirm', { ...ref, confirmed: true })
        setStatus("Saved tomorrow's intention. No plan, score, or XP was changed.")
      } else {
        await api('POST', BASE + '/cancel', ref)
        setStatus('Proposal cancelled.')
      }
      setProposal(null)
      setLoaded(false)
    })

  return (
    <Card>
      <h3 className="text-xl font-semibold">Study agent action review</h3>
      <p className="mt-2 text-sm text-muted">
        First supported action: set tomorrow’s study intention. No shell, file access or automatic
        execution. External agent connection to this proposal action is not enabled yet.
      </p>
      <div className="mt-3 flex flex-col gap-3">
        <Button disabled={busy} onClick={() => void refresh()}>
          Refresh pending action
        </Button>
        {loaded && proposal && (
          <section
            aria-label="Pending intention proposal"
            className="rounded-lg border border-line p-3"
          >
            <p className="font-semibold">
              {proposal.subject_title} · {proposal.action.available_minutes} minutes
            </p>
            <p className="text-sm">Tomorrow: {proposal.action.target_date}</p>
            <p className="text-sm text-muted">
              {proposal.previous
                ? `Current intention: ${proposal.previous.subject_title ?? 'Unavailable subject'} · ${proposal.previous.available_minutes} minutes`
                : 'No current intention.'}
            </p>
            <p className="text-sm text-muted">
              Expires: {new Date(proposal.expires_at).toLocaleString()}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button disabled={busy} variant="primary" onClick={() => void decide(true)}>
                Confirm this exact intention
              </Button>
              <Button disabled={busy} onClick={() => void decide(false)}>
                Cancel proposal
              </Button>
            </div>
          </section>
        )}
        {loaded && !proposal && (
          <>
            <p className="text-sm text-muted">
              No action pending. Prepare a local practice proposal below.
            </p>
            <label className="text-sm">
              Syllabus subject
              <select
                className="block w-full rounded-lg border border-line bg-surface p-2"
                disabled={busy}
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
              >
                <option value="">Select subject</option>
                {subjects.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              Tomorrow’s available minutes
              <input
                type="number"
                min={60}
                max={960}
                step={15}
                value={minutes}
                disabled={busy}
                onChange={(event) => setMinutes(event.target.value)}
                className="block rounded-lg border border-line bg-surface p-2"
              />
            </label>
            <Button
              disabled={!valid || busy}
              onClick={() =>
                void operate(async () => {
                  setProposal(
                    await api<Pending>('POST', BASE + '/propose/intention', {
                      subject_id: subject,
                      available_minutes: Number(minutes)
                    })
                  )
                })
              }
            >
              Prepare intention proposal
            </Button>
          </>
        )}
        {status && (
          <p role="status" className="text-sm">
            {status}
          </p>
        )}
      </div>
    </Card>
  )
}
