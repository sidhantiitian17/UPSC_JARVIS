import { useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api, listChunks, listDocuments, type ChunkInfo, type LibraryDocument } from '../api/client'
import { Card } from '../components/ui/card'
import { Button } from '../components/ui/button'

type Snapshot = components['schemas']['StartDelayOut']
type Schedule = components['schemas']['ScheduleRequest']

function timezoneOffset(): string {
  const value = -new Date().getTimezoneOffset()
  return (
    (value < 0 ? '-' : '+') +
    String(Math.floor(Math.abs(value) / 60)).padStart(2, '0') +
    ':' +
    String(Math.abs(value) % 60).padStart(2, '0')
  )
}

export function StartDelayCard(): React.JSX.Element {
  const [data, setData] = useState<Snapshot | null>(null)
  const [documents, setDocuments] = useState<LibraryDocument[]>([])
  const [chunks, setChunks] = useState<ChunkInfo[]>([])
  const [doc, setDoc] = useState('')
  const [page, setPage] = useState('1')
  const [chunk, setChunk] = useState('')
  const [clock, setClock] = useState('')
  const [offset, setOffset] = useState(timezoneOffset)
  const [session, setSession] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const lock = useRef(false)

  async function run<T>(op: () => Promise<T>, apply: (result: T) => void): Promise<void> {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError(false)
    try {
      apply(await op())
    } catch {
      setError(true)
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  const refresh = (): Promise<void> =>
    run(
      async () => {
        const snapshot = await api<Snapshot>('GET', '/planner/start-delay')
        const library =
          snapshot.plan_revision && snapshot.status !== 'linked' ? await listDocuments() : []
        return { snapshot, library }
      },
      ({ snapshot, library }) => {
        setData(snapshot)
        setDocuments(library)
        setDoc('')
        setChunks([])
        setChunk('')
        setSession('')
      }
    )
  const loadChunks = (): Promise<void> =>
    run(
      () => listChunks(Number(doc), Number(page)),
      (result) => {
        setChunks(result)
        setChunk('')
      }
    )
  const confirm = (): Promise<void> => {
    if (!data?.plan_revision || !chunk || !clock || !offset) return Promise.resolve()
    const body: Schedule = {
      plan_revision: data.plan_revision,
      expected_revision: data.revision ?? null,
      planned_start: data.local_date + 'T' + clock + ':00' + offset,
      document_id: Number(doc),
      chunk_id: Number(chunk)
    }
    return run(() => api<Snapshot>('PUT', '/planner/start-delay', body), setData)
  }
  const link = (): Promise<void> => {
    if (!data?.revision || !session) return Promise.resolve()
    return run(
      () =>
        api<Snapshot>('POST', '/planner/start-delay/link', {
          expected_revision: data.revision,
          session_id: Number(session)
        }),
      setData
    )
  }
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-xl font-semibold">Planned start tracking</h2>
      <p className="text-sm text-muted">
        Optional: choose a real planned time and bookmark, then select the recorded session. No
        learning credit or automatic linking.
      </p>
      <Button disabled={busy} onClick={refresh}>
        {data ? 'Refresh start tracking' : 'Open start tracking'}
      </Button>
      {data && (
        <>
          <p>Local day: {data.local_date}</p>
          {data.status === 'unplanned' && <p>Commit today&apos;s study plan first.</p>}
          {data.status === 'unavailable' && <p>No valid scheduled start has been confirmed.</p>}
          {data.planned_start && <p>Planned: {data.planned_start}</p>}
          {data.status === 'unconfirmed' && (
            <p>Unconfirmed start, not a verified missed session.</p>
          )}
          {data.status === 'linked' && (
            <p>
              Actual: {data.actual_start} · {(data.delay_seconds ?? 0) / 60} min delay (negative
              means early)
            </p>
          )}
          {data.plan_revision && data.status !== 'linked' && (
            <fieldset disabled={busy} className="flex flex-col gap-2">
              <legend>Confirm an optional start</legend>
              <label>
                Study document
                <select
                  aria-label="Study document"
                  value={doc}
                  onChange={(e) => {
                    setDoc(e.target.value)
                    setChunks([])
                    setChunk('')
                  }}
                  className="block rounded border border-line bg-app-bg p-2"
                >
                  <option value="">Choose document</option>
                  {documents.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Page number
                <input
                  value={page}
                  onChange={(e) => {
                    setPage(e.target.value)
                    setChunks([])
                    setChunk('')
                  }}
                  type="number"
                  min={1}
                  className="block rounded border border-line bg-app-bg p-2"
                />
              </label>
              <Button
                onClick={loadChunks}
                disabled={!doc || !Number.isInteger(Number(page)) || Number(page) < 1}
              >
                Find page bookmarks
              </Button>
              <label>
                Start bookmark
                <select
                  value={chunk}
                  onChange={(e) => setChunk(e.target.value)}
                  className="block rounded border border-line bg-app-bg p-2"
                >
                  <option value="">Choose exact bookmark</option>
                  {chunks.map((c) => (
                    <option key={c.id} value={c.id}>
                      Page {c.page}, paragraph {c.ordinal + 1}: {c.text.slice(0, 80)}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex flex-wrap gap-2">
                <label>
                  Local start time
                  <input
                    type="time"
                    value={clock}
                    onChange={(e) => setClock(e.target.value)}
                    className="block rounded border border-line bg-app-bg p-2"
                  />
                </label>
                <label>
                  UTC offset
                  <input
                    value={offset}
                    onChange={(e) => setOffset(e.target.value)}
                    placeholder="+05:30"
                    className="block rounded border border-line bg-app-bg p-2"
                  />
                </label>
              </div>
              <p className="text-xs text-muted">
                The service rejects stale plans, invalid dates, offsets and missing bookmarks.
              </p>
              <Button
                onClick={confirm}
                disabled={!chunk || !/^\d\d:\d\d$/.test(clock) || !/^[+-]\d\d:\d\d$/.test(offset)}
              >
                Confirm planned start
              </Button>
            </fieldset>
          )}
          {!!data.candidates?.length && data.status !== 'linked' && (
            <fieldset disabled={busy}>
              <legend>Select a saved session (up to 20)</legend>
              <select
                aria-label="Recorded session"
                value={session}
                onChange={(e) => setSession(e.target.value)}
                className="block rounded border border-line bg-app-bg p-2"
              >
                <option value="">Choose actual session</option>
                {data.candidates.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.started_at} · #{s.id}
                  </option>
                ))}
              </select>
              <Button onClick={link} disabled={!session}>
                Confirm session link
              </Button>
            </fieldset>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          Could not complete start tracking. Refresh and review the plan, source and local time.
        </p>
      )}
    </Card>
  )
}
