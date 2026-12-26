import {
  useInterviewProfileText,
  type InterviewProfileKey
} from '../../i18n/screens/interview-profile'
import { useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../../api/client'
import { Button } from '../../components/ui/button'
import { Card } from '../../components/ui/card'
import { field } from './styles'
import { useRun } from './use-run'

type Schemas = components['schemas']
type Facts = Schemas['HomeFacts']
type Fact = Schemas['HomeFact']
type Form = Pick<Fact, 'statement' | 'source_title' | 'source_place'>
const PATH = '/interview/home-facts'
const EMPTY: Form = { statement: '', source_title: '', source_place: '' }
const STATUS: Record<Fact['status'], InterviewProfileKey> = {
  needs_source: 'needsSource',
  not_checked: 'notChecked',
  checked_by_you: 'checkedByYou'
}

export function HomeFactsPanel(): React.JSX.Element {
  const txt = useInterviewProfileText()
  const [data, setData] = useState<Facts | null>(null)
  const [form, setForm] = useState<Form>(EMPTY)
  const [editing, setEditing] = useState<number | null>(null)
  const { busy, localizedError: error, run } = useRun()

  useEffect(() => {
    void run(async (alive) => {
      const found = await api<Facts>('GET', PATH)
      if (alive()) setData(found)
    })
  }, [run])
  const change = (work: () => Promise<unknown>, reset = false): void =>
    void run(async (alive) => {
      await work()
      if (alive() && reset) {
        setForm(EMPTY)
        setEditing(null)
      }
      const found = await api<Facts>('GET', PATH)
      if (alive()) setData(found)
    })
  const input = (key: keyof Form, label: string, max: number): React.JSX.Element => (
    <label className="text-sm font-semibold">
      {label}
      <input
        className={field}
        maxLength={max}
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
      />
    </label>
  )
  return (
    <Card
      role="region"
      aria-label={txt('homeFacts')}
      className="flex max-w-4xl min-w-0 flex-col gap-4 [overflow-wrap:anywhere]"
    >
      <div>
        <h2 className="text-xl font-semibold">{txt('homeFactsHeading')}</h2>
        <p className="mt-1 text-sm text-muted">{txt('homeFactsNote')}</p>
      </div>
      {data && (
        <details>
          <summary className="cursor-pointer text-sm font-semibold">{txt('whatLookUp')}</summary>
          <ul className="mt-2 list-disc pl-5 text-sm">
            {data.look_up.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </details>
      )}
      <form
        className="grid gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          if (!form.statement.trim()) return
          change(
            () =>
              editing === null ? api('POST', PATH, form) : api('PUT', `${PATH}/${editing}`, form),
            true
          )
        }}
      >
        {input('statement', txt('fact'), 400)}
        {input('source_title', txt('sourceTitle'), 200)}
        {input('source_place', txt('sourcePlace'), 500)}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" disabled={busy || !form.statement.trim()}>
            {editing === null ? txt('addFact') : txt('saveFact')}
          </Button>
          {editing !== null && (
            <Button
              onClick={() => {
                setForm(EMPTY)
                setEditing(null)
              }}
            >
              {txt('cancelChange')}
            </Button>
          )}
        </div>
      </form>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {'raw' in error ? error.raw : txt(error.key)}
        </p>
      )}
      {data && data.facts.length > 0 && (
        <ul aria-label={txt('savedFacts')} className="flex flex-col gap-3 text-sm">
          {data.facts.map((fact) => (
            <li key={fact.id} className="border-t border-line pt-3">
              <p className="font-semibold wrap-anywhere">{fact.statement}</p>
              {(fact.source_title || fact.source_place) && (
                <p className="text-muted wrap-anywhere">
                  {txt('sourcePrefix')}{' '}
                  {[fact.source_title, fact.source_place].filter(Boolean).join(', ')}
                </p>
              )}
              <p>{txt(STATUS[fact.status])}</p>
              <div className="mt-1 flex flex-wrap items-center gap-3">
                <label className="flex min-h-10 items-center gap-2">
                  <input
                    type="checkbox"
                    aria-label={txt('readSourceAria', { statement: fact.statement })}
                    disabled={busy || fact.status === 'needs_source'}
                    checked={fact.status === 'checked_by_you'}
                    onChange={(e) =>
                      change(() =>
                        api('PUT', `${PATH}/${fact.id}/tick`, { checked: e.target.checked })
                      )
                    }
                  />
                  {txt('readSource')}
                </label>
                <Button
                  variant="ghost"
                  aria-label={txt('changeFact', { statement: fact.statement })}
                  onClick={() => {
                    setEditing(fact.id)
                    setForm({
                      statement: fact.statement,
                      source_title: fact.source_title,
                      source_place: fact.source_place
                    })
                  }}
                >
                  {txt('change')}
                </Button>
                <Button
                  variant="ghost"
                  aria-label={txt('deleteFact', { statement: fact.statement })}
                  disabled={busy}
                  onClick={() =>
                    change(() => api('DELETE', `${PATH}/${fact.id}`), editing === fact.id)
                  }
                >
                  {txt('delete')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
