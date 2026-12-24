import { useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'

type Windows = components['schemas']['Windows']
type StudyWindow = Windows['windows'][number]
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7]
const FIELD = 'min-h-10 rounded-lg border border-line bg-app-bg px-3'
const MAX_WINDOWS = 21

/** The owner's study hours. The day planner puts clock times inside them. */
export function StudyWindows({
  disabled,
  onSaved
}: {
  disabled: boolean
  onSaved: () => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<StudyWindow[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const lock = useRef(false)

  const run = async (work: () => Promise<void>, failed: string): Promise<void> => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await work()
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 422
          ? 'Not saved. Each window needs a day, must end after it starts, and must not overlap another one that day.'
          : failed
      )
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  const load = (): Promise<void> =>
    run(
      async () => setRows((await api<Windows>('GET', '/planner/windows')).windows),
      'Could not load your study hours. Close and open this again to retry.'
    )
  const save = (): Promise<void> =>
    run(async () => {
      const saved = await api<Windows>('PUT', '/planner/windows', { windows: rows ?? [] })
      setRows(saved.windows)
      setNotice(
        saved.windows.length
          ? 'Study hours saved. Make a plan to see clock times.'
          : 'Study hours removed. Plans show durations only.'
      )
      onSaved()
    }, 'Could not save your study hours. Try again.')
  const change = (index: number, patch: Partial<StudyWindow>): void => {
    setNotice('')
    setRows((all) => (all ?? []).map((row, i) => (i === index ? { ...row, ...patch } : row)))
  }

  return (
    <section aria-label="Study hours" className="flex flex-col gap-2">
      <Button
        variant="ghost"
        className="self-start"
        aria-expanded={open}
        disabled={busy}
        onClick={() => {
          setOpen(!open)
          if (!open) {
            setRows(null)
            void load()
          }
        }}
      >
        My study hours
      </Button>
      {open && rows && (
        <>
          <p className="text-sm text-muted">
            Blocks and breaks get clock times inside these hours. An end of 00:00 means midnight.
          </p>
          {rows.map((row, index) => (
            <fieldset
              key={index}
              disabled={busy || disabled}
              className="flex flex-wrap items-end gap-3 rounded-lg border border-line p-2"
            >
              <legend className="text-sm">Window {index + 1}</legend>
              <label className="flex flex-col gap-1 text-sm">
                From
                <input
                  type="time"
                  className={FIELD}
                  value={row.start}
                  onChange={(e) => change(index, { start: e.target.value })}
                />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                To
                <input
                  type="time"
                  className={FIELD}
                  value={row.end}
                  onChange={(e) => change(index, { end: e.target.value })}
                />
              </label>
              <div className="flex flex-wrap gap-2">
                {DAYS.map((day, i) => (
                  <label key={day} className="flex items-center gap-1 text-sm">
                    <input
                      type="checkbox"
                      checked={row.weekdays.includes(i + 1)}
                      onChange={(e) =>
                        change(index, {
                          weekdays: e.target.checked
                            ? [...row.weekdays, i + 1].sort()
                            : row.weekdays.filter((d) => d !== i + 1)
                        })
                      }
                    />
                    {day}
                  </label>
                ))}
              </div>
              <Button
                variant="ghost"
                onClick={() => {
                  setNotice('')
                  setRows(rows.filter((_, i) => i !== index))
                }}
              >
                Remove window {index + 1}
              </Button>
            </fieldset>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={busy || disabled || rows.length >= MAX_WINDOWS}
              onClick={() => {
                setNotice('')
                setRows([...rows, { weekdays: EVERY_DAY, start: '', end: '' }])
              }}
            >
              Add study window
            </Button>
            <Button
              disabled={busy || disabled || rows.some((row) => !row.start || !row.end)}
              onClick={() => void save()}
            >
              Save study hours
            </Button>
          </div>
        </>
      )}
      {open && notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}
      {open && error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </section>
  )
}
