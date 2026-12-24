import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../api/client'
import {
  clearIntention,
  readIntention,
  saveIntention,
  type IntentionSnapshot
} from '../api/intention'
import { Button } from '../components/ui/button'

export function TomorrowIntention(): React.JSX.Element {
  const [snapshot, setSnapshot] = useState<IntentionSnapshot | null>(null)
  const [minutes, setMinutes] = useState('')
  const [subject, setSubject] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const [settled, setSettled] = useState('')
  const [error, setError] = useState('')
  const lock = useRef(false)

  const show = (next: IntentionSnapshot): void => {
    setSnapshot(next)
    setMinutes(String(next.tomorrow?.available_minutes ?? ''))
    setSubject(next.tomorrow?.subject_id ?? '')
  }

  useEffect(() => {
    let active = true
    void readIntention()
      .then((next) => {
        if (active) show(next)
      })
      .catch(() => {
        if (active) setError('Could not load tomorrow’s intention from the local service.')
      })
    return () => {
      active = false
    }
  }, [refresh])

  const submit = async (action: 'save' | 'clear'): Promise<void> => {
    if (!snapshot || lock.current) return
    const existing = snapshot.tomorrow
    const count = Number(minutes)
    if (action === 'clear' && !existing) return
    if (
      action === 'save' &&
      (!Number.isInteger(count) ||
        count < 60 ||
        count > 960 ||
        count % 15 !== 0 ||
        !snapshot.subjects.some((item) => item.id === subject))
    ) {
      setError('Choose a syllabus subject and 60–960 minutes in 15-minute steps.')
      return
    }
    lock.current = true
    setBusy(true)
    setSettled('')
    setError('')
    try {
      if (action === 'clear' && existing) {
        show(
          await clearIntention({
            local_date: snapshot.local_date,
            target_date: snapshot.tomorrow_date,
            expected_revision: existing.revision
          })
        )
        setSettled('Saved intention cleared.')
      } else {
        const next = await saveIntention({
          target_date: snapshot.tomorrow_date,
          expected_revision: existing?.revision ?? null,
          available_minutes: count,
          subject_id: subject
        })
        show(next)
        setSettled(`Intention saved for ${snapshot.tomorrow_date}.`)
      }
    } catch (err) {
      setSnapshot(null)
      setError(
        err instanceof ApiError && err.status === 409
          ? 'The saved intention or date changed. Reload before trying again.'
          : 'The change could not be confirmed. Reload before trying again.'
      )
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  return (
    <section aria-label="Tomorrow’s intention" className="space-y-3 border-t border-line pt-3">
      <h3 className="font-semibold">Tomorrow’s intention</h3>
      <p className="text-sm text-muted">
        Set aside time and pick a first subject. Saving creates a private note for tomorrow, not a
        commitment or reminder. It stays in the local study database and can be included in a
        backup.
      </p>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {!snapshot && !error && <p className="text-sm text-muted">Loading tomorrow’s intention…</p>}
      {!snapshot && error && (
        <Button
          onClick={() => {
            setError('')
            setRefresh((value) => value + 1)
          }}
        >
          Reload intention
        </Button>
      )}
      {snapshot && (
        <>
          <p className="text-sm text-muted">For {snapshot.tomorrow_date}</p>
          <div className="grid gap-2 min-[900px]:grid-cols-2">
            <label className="grid gap-1 text-sm">
              Available minutes tomorrow
              <input
                type="number"
                min={60}
                max={960}
                step={15}
                value={minutes}
                disabled={busy}
                onChange={(event) => {
                  setMinutes(event.target.value)
                  setSettled('')
                }}
                className="min-h-10 w-full rounded-lg border border-line bg-surface-2 px-3"
              />
            </label>
            <label className="grid gap-1 text-sm">
              First subject tomorrow
              <select
                value={snapshot.subjects.some((item) => item.id === subject) ? subject : ''}
                disabled={busy}
                onChange={(event) => {
                  setSubject(event.target.value)
                  setSettled('')
                }}
                className="min-h-10 w-full rounded-lg border border-line bg-surface-2 px-3"
              >
                <option value="">Choose a subject</option>
                {snapshot.subjects.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {snapshot.tomorrow && !snapshot.tomorrow.subject_title && (
            <p className="text-sm text-muted">
              The saved subject is no longer in the syllabus. Pick a new one or clear the intention.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={busy || !snapshot.subjects.length}
              onClick={() => void submit('save')}
            >
              Save tomorrow’s intention
            </Button>
            {snapshot.tomorrow && (
              <Button variant="ghost" disabled={busy} onClick={() => void submit('clear')}>
                Clear saved intention
              </Button>
            )}
          </div>
        </>
      )}
      {settled && (
        <p role="status" className="text-sm">
          {settled}
        </p>
      )}
    </section>
  )
}

export function TodayIntention({
  disabled,
  prepareApply
}: {
  disabled: boolean
  prepareApply: () => (availableMinutes: number) => boolean
}): React.JSX.Element | null {
  const [snapshot, setSnapshot] = useState<IntentionSnapshot | null>(null)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const generation = useRef(0)
  const lock = useRef(false)
  useEffect(() => {
    const load = (): void => {
      if (lock.current) return
      const request = ++generation.current
      void readIntention()
        .then((view) => {
          if (request === generation.current) setSnapshot(view)
        })
        .catch(() => {
          if (request === generation.current) setSnapshot(null)
        })
    }
    load()
    window.addEventListener('focus', load)
    return () => {
      window.removeEventListener('focus', load)
      // Invalidate any earlier request, not just the initial fetch.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      generation.current++
    }
  }, [])
  const item = snapshot?.today
  const actOn = async (clear: boolean): Promise<void> => {
    if (!snapshot || !item || disabled || lock.current) return
    const apply = prepareApply()
    const request = ++generation.current
    lock.current = true
    setBusy(true)
    setStatus('')
    try {
      const next = clear
        ? await clearIntention({
            local_date: snapshot.local_date,
            target_date: item.target_date,
            expected_revision: item.revision
          })
        : await readIntention()
      if (request !== generation.current) return
      setSnapshot(next)
      if (clear) {
        setStatus('Saved intention cleared.')
      } else if (
        next.local_date !== item.target_date ||
        next.today?.target_date !== item.target_date ||
        next.today.revision !== item.revision
      ) {
        setStatus('This intention changed or expired. The planner was not changed.')
      } else {
        setStatus(
          apply(item.available_minutes)
            ? 'Availability copied. Make a fresh plan to review it.'
            : 'The planner input changed. Your edit was kept.'
        )
      }
    } catch {
      if (request === generation.current) {
        setStatus('Could not confirm the saved intention. Nothing was applied to the planner.')
        if (clear) setSnapshot(null)
      }
    } finally {
      lock.current = false
      if (request === generation.current) setBusy(false)
    }
  }
  if (!item && !status) return null
  return (
    <section aria-label="Saved intention" className="space-y-2 border-l-2 border-accent pl-3">
      {item && (
        <>
          <p className="text-sm font-semibold">Your saved intention for {item.target_date}</p>
          <p className="text-sm text-muted">
            {item.available_minutes} min available. First subject:{' '}
            {item.subject_title ?? 'no longer in your syllabus'}. The subject is a reminder, not a
            change to planner priorities.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" onClick={() => void actOn(false)} disabled={disabled || busy}>
              Use saved availability
            </Button>
            <Button variant="ghost" onClick={() => void actOn(true)} disabled={disabled || busy}>
              Clear today’s intention
            </Button>
          </div>
        </>
      )}
      {status && (
        <p role="status" className="text-sm">
          {status}
        </p>
      )}
    </section>
  )
}
