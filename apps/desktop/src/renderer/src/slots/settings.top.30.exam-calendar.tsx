import { useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { EXAM_CALENDAR_EN as T } from '../i18n/screens/exam-calendar'

type Calendar = components['schemas']['ExamCalendarOut']
type Form = {
  year: number
  form_opens: string
  form_closes: string
  prelims: string
  mains: string
  reminders: boolean
  use_as_exam_date: boolean
}
const DATES = [
  ['form_opens', T.opens],
  ['form_closes', T.closes],
  ['prelims', T.prelims],
  ['mains', T.mains]
] as const
const field = 'mt-1 block min-h-10 rounded-lg border border-line bg-app-bg px-3'

function formOf({ saved, official }: Calendar): Form {
  const from = saved ?? official
  return {
    year: from?.year ?? new Date().getFullYear() + 1,
    form_opens: from?.form_opens ?? '',
    form_closes: from?.form_closes ?? '',
    prelims: from?.prelims ?? '',
    mains: from?.mains ?? '',
    reminders: saved?.reminders ?? true,
    use_as_exam_date: false
  }
}
const shown = (iso: string): string =>
  new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })

/** UPSC's dates are only a suggestion until the owner confirms or corrects them here. */
export default function ExamCalendarCard(): React.JSX.Element {
  const [calendar, setCalendar] = useState<Calendar | null>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  const show = (next: Calendar): void => {
    setCalendar(next)
    setForm(formOf(next))
  }
  useEffect(() => {
    let alive = true
    api<Calendar>('GET', '/exam-calendar')
      .then((next) => alive && show(next))
      .catch(() => alive && setNote(T.unavailable))
    return () => {
      alive = false
    }
  }, [])

  const change = async (method: 'PUT' | 'DELETE', path: string, body?: object): Promise<void> => {
    setBusy(true)
    setNote(null)
    try {
      show(await api<Calendar>(method, path, body))
      setNote(T.saved)
    } catch {
      setNote(T.failed)
    } finally {
      setBusy(false)
    }
  }

  const saved = calendar?.saved ?? null
  const official = calendar?.official ?? null
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-xl font-semibold">{T.title}</h2>
      <p className="text-sm text-muted">{T.intro}</p>
      {calendar && form && (
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            void change('PUT', '/exam-calendar', { ...form, confirmed: true })
          }}
        >
          <div className="flex flex-wrap gap-4">
            <label className="text-sm">
              {T.year}
              <input
                type="number"
                required
                min={2026}
                max={2100}
                className={field}
                value={form.year || ''}
                onChange={(e) => setForm({ ...form, year: Number(e.target.value) })}
              />
            </label>
            {DATES.map(([key, label]) => (
              <label key={key} className="text-sm">
                {label}
                <input
                  type="date"
                  required
                  className={field}
                  value={form[key]}
                  onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                />
              </label>
            ))}
          </div>
          <p className="text-xs text-muted">
            {official
              ? T.source
                  .replace('{year}', String(official.year))
                  .replace('{date}', shown(official.as_on))
              : T.noOfficial}
            {official && (
              <span className="mt-1 block break-all select-text">{official.source}</span>
            )}
          </p>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={form.reminders}
              onChange={(e) => setForm({ ...form, reminders: e.target.checked })}
            />
            {T.remind}
          </label>
          {calendar.exam_date !== form.prelims && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.use_as_exam_date}
                onChange={(e) => setForm({ ...form, use_as_exam_date: e.target.checked })}
              />
              {T.usePrelims}
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy}>
              {saved ? T.save : T.confirm}
            </Button>
            {saved && (
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => void change('DELETE', '/exam-calendar')}
              >
                {T.forget}
              </Button>
            )}
          </div>
        </form>
      )}
      {saved && (
        <div className="flex flex-col gap-2 text-sm">
          <p>{T.confirmed.replace('{date}', shown(saved.confirmed_at))}</p>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={saved.form_done ?? false}
              disabled={busy}
              onChange={(e) =>
                void change('PUT', '/exam-calendar/form', { done: e.target.checked })
              }
            />
            {T.filled}
          </label>
        </div>
      )}
      {note && (
        <p role="status" className="text-sm">
          {note}
        </p>
      )}
    </Card>
  )
}
