import { useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

type Schemas = components['schemas']
type Headline = Schemas['CurrentAffairsEntryOut']
type Tracked = Schemas['TrackedHeadline']
type TrackEdit = Schemas['TrackerEdit']
type Category = TrackEdit['category']
const PATH = '/current-affairs/tracker'
const categories = ['scheme', 'index', 'report', 'bill', 'other'] as const
const field = 'mt-1 w-full rounded-lg border border-line bg-app-bg p-2 text-sm'
const itemKey = (item: Pick<Headline, 'source_id' | 'url'>): string =>
  `${item.source_id}:${item.url}`
const inIndia = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' })

function TrackerForm({
  entry,
  previous,
  busy,
  save
}: {
  entry: Headline
  previous: Tracked | undefined
  busy: boolean
  save: (body: TrackEdit) => void
}): React.JSX.Element {
  const [category, setCategory] = useState<Category | ''>(previous?.category ?? '')
  const [note, setNote] = useState(previous?.note ?? '')
  const [reviewOn, setReviewOn] = useState(previous?.review_on ?? '')
  return (
    <form
      className="mt-3 space-y-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (category && !busy)
          save({
            source_id: entry.source_id,
            url: entry.url,
            category,
            note,
            review_on: reviewOn || null,
            record_id: previous?.record_id ?? null,
            revision: previous?.revision ?? null,
            confirm: true
          })
      }}
    >
      <label className="block text-sm">
        My category
        <select
          className={field}
          required
          value={category}
          onChange={(event) => {
            const value = categories.find((option) => option === event.currentTarget.value)
            setCategory(value ?? '')
          }}
        >
          <option value="">Choose a category</option>
          {categories.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-sm">
        Revisit date (IST, optional)
        <input
          className={field}
          type="date"
          value={reviewOn}
          onChange={(event) => setReviewOn(event.currentTarget.value)}
        />
      </label>
      <label className="block text-sm">
        Tracker note (optional)
        <textarea
          className={field}
          rows={2}
          value={note}
          maxLength={1000}
          onChange={(event) => setNote(event.currentTarget.value)}
        />
      </label>
      <Button type="submit" disabled={busy || !category}>
        Save tracker entry
      </Button>
    </form>
  )
}

export function TrackerPanel({ entries }: { entries: readonly Headline[] }): React.JSX.Element {
  const [items, setItems] = useState<Tracked[]>([])
  const [selected, setSelected] = useState('')
  const [filter, setFilter] = useState('')
  const [confirm, setConfirm] = useState('')
  const [reload, setReload] = useState(0)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const options = new Map([...entries, ...items].map((item) => [itemKey(item), item]))
  const entry = options.get(selected)
  const previous = items.find((item) => itemKey(item) === selected)
  const shown = items.filter((item) => !filter || item.category === filter)

  useEffect(() => {
    let current = true
    void api<Schemas['TrackerOut']>('GET', PATH)
      .then((response) => {
        if (current) {
          setItems(response.items)
          setLoaded(true)
          setError('')
        }
      })
      .catch(() => {
        if (current) setError('Your local tracker could not load.')
      })
    return () => {
      current = false
    }
  }, [reload])

  async function action(request: () => Promise<void>): Promise<void> {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await request()
    } catch (failure) {
      const detail =
        failure instanceof ApiError ? (failure.body as { detail?: unknown } | null)?.detail : null
      setError(typeof detail === 'string' ? detail : 'Your tracker could not be changed.')
    } finally {
      setBusy(false)
    }
  }

  const save = (body: TrackEdit): void => {
    void action(async () => {
      const next = await api<Tracked>('PUT', PATH, body)
      setItems((old) => [...old.filter((value) => itemKey(value) !== itemKey(next)), next])
      setFilter('')
      setConfirm('')
    })
  }

  const remove = (item: Tracked): void => {
    void action(async () => {
      await api<null>('DELETE', PATH, {
        source_id: item.source_id,
        url: item.url,
        record_id: item.record_id,
        revision: item.revision,
        confirm: true
      })
      const key = itemKey(item)
      setItems((old) => old.filter((value) => itemKey(value) !== key))
      setSelected((old) => (old === key ? '' : old))
      setConfirm('')
    })
  }

  return (
    <Card role="region" aria-label="Manual tracker">
      <h2 className="text-lg font-semibold">Manual tracker</h2>
      <p className="mt-1 text-sm text-muted">
        Organize saved headlines with your own categories. The app does not infer article facts or
        legal status. Revisit dates are in-app cues, not notifications.
      </p>
      {error && (
        <div className="mt-3">
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
          <Button
            variant="ghost"
            type="button"
            disabled={busy}
            onClick={() => setReload((value) => value + 1)}
          >
            Reload saved tracker
          </Button>
        </div>
      )}
      {loaded && (
        <div className="mt-3 grid items-start gap-4 lg:grid-cols-2">
          <div>
            <label className="block text-sm">
              Track a saved headline
              <select
                className={field}
                value={selected}
                onChange={(event) => setSelected(event.currentTarget.value)}
              >
                <option value="">Choose a saved headline</option>
                {[...options].map(([key, option]) => (
                  <option value={key} key={key}>
                    {option.title} · {option.source_name}
                  </option>
                ))}
              </select>
            </label>
            {entry && (
              <TrackerForm
                key={`${selected}-${previous?.record_id ?? 'new'}-${previous?.revision ?? 0}`}
                entry={entry}
                previous={previous}
                busy={busy}
                save={save}
              />
            )}
          </div>
          <div>
            <label className="block text-sm">
              Filter tracker category
              <select
                className={field}
                value={filter}
                onChange={(event) => setFilter(event.currentTarget.value)}
              >
                <option value="">All owner categories</option>
                {categories.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            {shown.length === 0 && (
              <p className="mt-3 text-sm text-muted">No tracked headlines in this view.</p>
            )}
            <ul className="mt-3 space-y-2">
              {shown.map((item) => {
                const key = itemKey(item)
                return (
                  <li className="rounded-lg border border-line p-3" key={key}>
                    <a
                      className="break-words font-medium underline underline-offset-4"
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {item.title}
                    </a>
                    <p className="mt-1 text-xs text-muted">
                      Owner category: {item.category} · {item.source_name} ·{' '}
                      {inIndia.format(new Date(item.published_at))}
                    </p>
                    {item.review_on && (
                      <p className="mt-1 text-xs text-muted">
                        {item.due ? 'Revisit due: ' : 'Revisit on: '}
                        {item.review_on} IST
                      </p>
                    )}
                    {item.note && (
                      <p className="my-2 whitespace-pre-wrap break-words text-sm">{item.note}</p>
                    )}
                    <div className="mt-2 flex flex-wrap gap-2">
                      {confirm === key ? (
                        <>
                          <Button
                            type="button"
                            variant="danger"
                            disabled={busy}
                            onClick={() => remove(item)}
                          >
                            Remove tracker and note
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            disabled={busy}
                            onClick={() => setConfirm('')}
                          >
                            Keep tracker
                          </Button>
                        </>
                      ) : (
                        <>
                          <Button
                            type="button"
                            variant="secondary"
                            disabled={busy}
                            onClick={() => setSelected(key)}
                          >
                            Edit tracker
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            disabled={busy}
                            onClick={() => setConfirm(key)}
                          >
                            Remove from tracker
                          </Button>
                        </>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          </div>
        </div>
      )}
    </Card>
  )
}
