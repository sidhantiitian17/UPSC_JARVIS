import { useState, useRef } from 'react'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

type Fields = {
  title: string
  kind: 'mock' | 'test'
  local_date: string
  local_time: string
  utc_offset: string
  duration_minutes: number
}
type Event = Fields & { id: string; starts_utc: string }
type Snapshot = { revision: string; items: Event[] }
const blank: Fields = {
  title: '',
  kind: 'mock',
  local_date: '',
  local_time: '',
  utc_offset: '',
  duration_minutes: 90
}
const path = '/mock-calendar'
const control = 'mt-1 block w-full rounded-md border border-line bg-surface p-2'

export function MockCalendar(): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [data, setData] = useState<Snapshot | null>(null)
  const [fields, setFields] = useState<Fields>(blank)
  const [editing, setEditing] = useState<string | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)
  function reset(): void {
    setFields(blank)
    setEditing(null)
    setRemoving(null)
  }
  async function perform(work: () => Promise<Snapshot>): Promise<void> {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      setData(await work())
      reset()
    } catch (failure) {
      const detail =
        failure instanceof ApiError ? (failure.body as { detail?: unknown })?.detail : null
      const message =
        typeof detail === 'string'
          ? detail
          : 'Calendar could not be updated. Reload to confirm the latest saved state.'
      if (!(failure instanceof ApiError && failure.status === 422)) setData(null)
      setError(message)
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  function reload(): void {
    void perform(() => api<Snapshot>('GET', path))
  }
  function save(): void {
    if (!data) return
    void perform(() =>
      api<Snapshot>(editing ? 'PUT' : 'POST', editing ? `${path}/${editing}` : path, {
        ...fields,
        expected_revision: data.revision
      })
    )
  }
  return (
    <Card className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Mock and test calendar</h2>
          <p className="text-sm text-muted">
            Owner-entered dates, not attendance records or official scores.
          </p>
        </div>
        <Button
          disabled={busy}
          aria-expanded={open}
          onClick={() => {
            setOpen(!open)
            if (!open) reload()
          }}
        >
          {open ? 'Close calendar' : 'Open mock calendar'}
        </Button>
      </div>
      {open && (
        <>
          <p className="text-sm text-muted">
            Times use the fixed UTC offset you enter, not a device timezone or automatic
            daylight-saving rules. Saving here never commits your planner, starts a test, or sends
            reminders.
          </p>
          {error && <p role="alert">{error}</p>}
          {busy && <p role="status">Updating local calendar…</p>}
          {!data && !busy && <Button onClick={reload}>Reload calendar</Button>}
          {data && (
            <>
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault()
                  save()
                }}
              >
                <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <legend className="font-semibold">
                    {editing ? 'Edit planned event' : 'Add planned event'}
                  </legend>
                  <label>
                    Event title
                    <input
                      className={control}
                      required
                      maxLength={120}
                      value={fields.title}
                      onChange={(e) => setFields({ ...fields, title: e.target.value })}
                    />
                  </label>
                  <label>
                    Event kind
                    <select
                      className={control}
                      value={fields.kind}
                      onChange={(e) =>
                        setFields({ ...fields, kind: e.target.value === 'test' ? 'test' : 'mock' })
                      }
                    >
                      <option value="mock">Mock</option>
                      <option value="test">Test</option>
                    </select>
                  </label>
                  <label>
                    Local date
                    <input
                      type="date"
                      className={control}
                      min="1900-01-01"
                      max="2200-12-31"
                      required
                      value={fields.local_date}
                      onChange={(e) => setFields({ ...fields, local_date: e.target.value })}
                    />
                  </label>
                  <label>
                    Local time
                    <input
                      type="time"
                      className={control}
                      required
                      value={fields.local_time}
                      onChange={(e) => setFields({ ...fields, local_time: e.target.value })}
                    />
                  </label>
                  <label>
                    Fixed UTC offset
                    <input
                      className={control}
                      required
                      placeholder="+05:30"
                      maxLength={6}
                      pattern="(?:\+|-)[0-9]{2}:[0-9]{2}"
                      value={fields.utc_offset}
                      onChange={(e) => setFields({ ...fields, utc_offset: e.target.value })}
                    />
                  </label>
                  <label>
                    Duration (minutes)
                    <input
                      type="number"
                      className={control}
                      min={15}
                      max={360}
                      required
                      value={fields.duration_minutes}
                      onChange={(e) =>
                        setFields({ ...fields, duration_minutes: Number(e.target.value) })
                      }
                    />
                  </label>
                </fieldset>
                <div className="flex gap-2">
                  <Button type="submit" disabled={busy}>
                    {editing ? 'Save event changes' : 'Save planned event'}
                  </Button>
                  {editing && (
                    <Button disabled={busy} onClick={reset}>
                      Cancel editing
                    </Button>
                  )}
                </div>
              </form>
              <h3 className="font-semibold">Planned events ({data.items.length})</h3>
              {!data.items.length && <p className="text-muted">No planned events.</p>}
              <ol className="space-y-2">
                {data.items.map((event) => (
                  <li key={event.id} className="rounded-lg border border-line p-3">
                    <p className="font-medium">{event.title}</p>
                    <p className="text-sm text-muted">
                      {event.kind} · {event.local_date} {event.local_time} (UTC{event.utc_offset}) ·{' '}
                      {event.duration_minutes} min · Planned only
                    </p>
                    <div className="mt-2 flex gap-2">
                      <Button
                        disabled={busy}
                        onClick={() => {
                          const {
                            title,
                            kind,
                            local_date,
                            local_time,
                            utc_offset,
                            duration_minutes
                          } = event
                          setFields({
                            title,
                            kind,
                            local_date,
                            local_time,
                            utc_offset,
                            duration_minutes
                          })
                          setEditing(event.id)
                          setRemoving(null)
                        }}
                      >
                        Edit {event.title}
                      </Button>
                      {removing === event.id ? (
                        <>
                          <Button
                            variant="danger"
                            disabled={busy}
                            onClick={() =>
                              void perform(() =>
                                api<Snapshot>('DELETE', `${path}/${event.id}`, {
                                  expected_revision: data.revision,
                                  confirmed: true
                                })
                              )
                            }
                          >
                            Confirm remove {event.title}
                          </Button>
                          <Button disabled={busy} onClick={() => setRemoving(null)}>
                            Cancel removal
                          </Button>
                        </>
                      ) : (
                        <Button disabled={busy} onClick={() => setRemoving(event.id)}>
                          Remove {event.title}
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
            </>
          )}
        </>
      )}
    </Card>
  )
}
