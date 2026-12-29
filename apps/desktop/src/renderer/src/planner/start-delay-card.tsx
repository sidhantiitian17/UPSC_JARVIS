import { usePlannerExtraText } from '../i18n/screens/planner-extra'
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
  const txt = usePlannerExtraText()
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
    <Card className="flex min-w-0 flex-col gap-3 [overflow-wrap:anywhere]">
      <h2 className="text-xl font-semibold">{txt('startTitle')}</h2>
      <p className="text-sm text-muted">{txt('startNote')}</p>
      <Button disabled={busy} onClick={refresh}>
        {data ? txt('startRefresh') : txt('startOpen')}
      </Button>
      {data && (
        <>
          <p>
            {txt('localDay')} {data.local_date}
          </p>
          {data.status === 'unplanned' && <p>{txt('startCommit')}</p>}
          {data.status === 'unavailable' && <p>{txt('startUnavailable')}</p>}
          {data.planned_start && (
            <p>
              {txt('planned')} {data.planned_start}
            </p>
          )}
          {data.status === 'unconfirmed' && <p>{txt('startUnconfirmed')}</p>}
          {data.status === 'linked' && (
            <p>
              {txt('actual')} {data.actual_start ?? txt('unknown')} ·{' '}
              {typeof data.delay_seconds === 'number'
                ? txt('delay', { value: data.delay_seconds / 60 })
                : txt('delayUnknown')}
            </p>
          )}
          {data.plan_revision && data.status !== 'linked' && (
            <fieldset disabled={busy} className="flex flex-col gap-2">
              <legend>{txt('confirmOptional')}</legend>
              <label>
                {txt('studyDoc')}
                <select
                  aria-label={txt('studyDoc')}
                  value={doc}
                  onChange={(e) => {
                    setDoc(e.target.value)
                    setChunks([])
                    setChunk('')
                  }}
                  className="block w-full min-w-0 max-w-full rounded border border-line bg-app-bg p-2"
                >
                  <option value="">{txt('chooseDoc')}</option>
                  {documents.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {txt('pageNumber')}
                <input
                  value={page}
                  onChange={(e) => {
                    setPage(e.target.value)
                    setChunks([])
                    setChunk('')
                  }}
                  type="number"
                  min={1}
                  className="block w-full min-w-0 max-w-full rounded border border-line bg-app-bg p-2"
                />
              </label>
              <Button
                onClick={loadChunks}
                disabled={!doc || !Number.isInteger(Number(page)) || Number(page) < 1}
              >
                {txt('findBookmarks')}
              </Button>
              <label>
                {txt('startBookmark')}
                <select
                  value={chunk}
                  onChange={(e) => setChunk(e.target.value)}
                  className="block w-full min-w-0 max-w-full rounded border border-line bg-app-bg p-2"
                >
                  <option value="">{txt('chooseBookmark')}</option>
                  {chunks.map((c) => (
                    <option key={c.id} value={c.id}>
                      {txt('bookmarkOption', {
                        page: c.page,
                        paragraph: c.ordinal + 1,
                        text: c.text.slice(0, 80)
                      })}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex flex-wrap gap-2">
                <label>
                  {txt('localStart')}
                  <input
                    type="time"
                    value={clock}
                    onChange={(e) => setClock(e.target.value)}
                    className="block w-full min-w-0 max-w-full rounded border border-line bg-app-bg p-2"
                  />
                </label>
                <label>
                  {txt('utcOffset')}
                  <input
                    value={offset}
                    onChange={(e) => setOffset(e.target.value)}
                    placeholder="+05:30"
                    className="block w-full min-w-0 max-w-full rounded border border-line bg-app-bg p-2"
                  />
                </label>
              </div>
              <p className="text-xs text-muted">{txt('startReject')}</p>
              <Button
                onClick={confirm}
                disabled={!chunk || !/^\d\d:\d\d$/.test(clock) || !/^[+-]\d\d:\d\d$/.test(offset)}
              >
                {txt('confirmStart')}
              </Button>
            </fieldset>
          )}
          {!!data.candidates?.length && data.status !== 'linked' && (
            <fieldset disabled={busy}>
              <legend>{txt('savedSessions')}</legend>
              <select
                aria-label={txt('recordedSession')}
                value={session}
                onChange={(e) => setSession(e.target.value)}
                className="block w-full min-w-0 max-w-full rounded border border-line bg-app-bg p-2"
              >
                <option value="">{txt('chooseSession')}</option>
                {data.candidates.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.started_at} · #{s.id}
                  </option>
                ))}
              </select>
              <Button onClick={link} disabled={!session}>
                {txt('confirmLink')}
              </Button>
            </fieldset>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {txt('startError')}
        </p>
      )}
    </Card>
  )
}
