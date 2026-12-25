import { useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import outlines from './india-outlines.json'

type Headline = components['schemas']['CurrentAffairsEntryOut']
type Ref = Pick<Headline, 'source_id' | 'url' | 'title' | 'published_at'>
type Pin = Ref & {
  id: string
  name: string
  latitude: number
  longitude: number
  source_current: boolean
  classification: 'owner-entered'
  provenance: 'owner_supplied_snapshot'
}
const PATH = '/current-affairs/places'
const field = 'mt-1 w-full rounded-lg border border-line bg-app-bg p-2 text-sm'
const dates = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' })
const dated = (value: string): string => {
  const day = new Date(value)
  return Number.isFinite(day.getTime()) ? dates.format(day) : 'Unrecognised saved date'
}
const ref = ({ source_id, url, title, published_at }: Headline): Ref => ({
  source_id,
  url,
  title,
  published_at
})
const identity = (entry: Headline): string => JSON.stringify(ref(entry))

function inFrame(pin: Pin): boolean {
  return pin.longitude >= 66 && pin.longitude <= 100 && pin.latitude >= 5 && pin.latitude <= 39
}

function IndiaMap({ pins }: { pins: Pin[] }): React.JSX.Element {
  return (
    <figure className="rounded-lg border border-line p-3">
      <svg
        role="img"
        aria-label="India state outlines and numbered saved places"
        viewBox="-8 -8 356 356"
        className="mx-auto w-full max-w-md"
      >
        {Object.entries(outlines).map(([name, d]) => (
          <path
            key={name}
            d={d}
            fill="currentColor"
            fillOpacity=".055"
            fillRule="evenodd"
            stroke="currentColor"
            strokeOpacity=".6"
            strokeWidth=".55"
          >
            <title>{name}</title>
          </path>
        ))}
        {pins.map((pin, i) => {
          if (!inFrame(pin)) return null
          const x = (pin.longitude - 66) * 10
          const y = (39 - pin.latitude) * 10
          return (
            <g key={pin.id}>
              <title>
                {i + 1}. {pin.name} · {pin.title}
              </title>
              <circle cx={x} cy={y} r="7" fill="#115e59" stroke="white" />
              <text x={x} y={y + 2} fill="white" textAnchor="middle" fontSize="6">
                {i + 1}
              </text>
            </g>
          )
        })}
      </svg>
      <figcaption className="text-xs text-muted">
        India · DataMeet India community, Admin2 b3fbbde · CC BY 4.0. Simplified state and territory
        outlines only, not official boundaries. Numbers match the list below; points may overlap.
      </figcaption>
    </figure>
  )
}

export function PlacesPanel({ entries }: { entries: Headline[] }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<Pin[] | null>(null)
  const [selected, setSelected] = useState('')
  const [name, setName] = useState('')
  const [lat, setLat] = useState('')
  const [lon, setLon] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [removing, setRemoving] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const entry = entries.find((value) => identity(value) === selected)
  const latitude = Number(lat)
  const longitude = Number(lon)
  const coordinatesValid =
    lat.trim() !== '' &&
    lon.trim() !== '' &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180

  useEffect(() => {
    if (!open) return
    let active = true
    void api<{ items: Pin[] }>('GET', PATH)
      .then((data) => {
        if (active) setItems(data.items)
      })
      .catch(() => {
        if (active) setError('Could not load local place pins.')
      })
    return () => {
      active = false
    }
  }, [open, revision])

  async function save(): Promise<void> {
    if (!entry || !confirmed || !coordinatesValid || !name.trim() || busy || items === null) return
    setBusy(true)
    setError('')
    setConfirmed(false)
    try {
      const result = await api<Pin>('POST', PATH, {
        ...ref(entry),
        name: name.trim(),
        latitude,
        longitude,
        confirm: true
      })
      setItems((old) => [...(old ?? []), result])
      setName('')
      setLat('')
      setLon('')
    } catch {
      setError('Pin was not confirmed. Reopen the saved headline or check for a duplicate.')
    } finally {
      setBusy(false)
    }
  }

  async function remove(id: string): Promise<void> {
    if (busy || removing !== id) return
    setBusy(true)
    setRemoving(null)
    setError('')
    try {
      await api('DELETE', `${PATH}/${encodeURIComponent(id)}`, { confirm: true })
      setItems((old) => old?.filter((item) => item.id !== id) ?? null)
    } catch {
      setError('Removal was not confirmed. Refresh the saved pins before retrying.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-xl font-semibold">Places in news</h2>
          <p className="text-sm text-muted">
            Build your own local place list from dated headlines.
          </p>
        </div>
        <Button
          aria-expanded={open}
          disabled={busy}
          onClick={() => {
            setOpen(!open)
            setConfirmed(false)
            setRemoving(null)
            setError('')
            if (!open) setItems(null)
          }}
        >
          {open ? 'Close places in news' : 'Open places in news'}
        </Button>
      </header>
      {open && (
        <>
          <p className="text-sm text-muted">
            Owner-entered coordinates, not verified geography. No map service, geocoding or location
            inference is used.
          </p>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <Button
            disabled={busy}
            onClick={() => {
              setItems(null)
              setError('')
              setConfirmed(false)
              setRemoving(null)
              setRevision((current) => current + 1)
            }}
          >
            Refresh saved pins
          </Button>
          <form
            className="space-y-3 rounded-lg border border-line p-3"
            onSubmit={(event) => {
              event.preventDefault()
              void save()
            }}
          >
            <label className="block text-sm">
              Saved headline
              <select
                className={field}
                value={entry ? selected : ''}
                disabled={busy}
                onChange={(event) => {
                  setSelected(event.currentTarget.value)
                  setConfirmed(false)
                }}
              >
                <option value="">Choose a dated headline from the digest</option>
                {entries.map((headline) => (
                  <option key={identity(headline)} value={identity(headline)}>
                    {dated(headline.published_at)} · {headline.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm">
              Place name
              <input
                className={field}
                value={name}
                maxLength={120}
                disabled={busy}
                onChange={(event) => {
                  setName(event.currentTarget.value)
                  setConfirmed(false)
                }}
              />
            </label>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="block text-sm">
                Latitude
                <input
                  className={field}
                  type="number"
                  step="any"
                  min={-90}
                  max={90}
                  value={lat}
                  disabled={busy}
                  onChange={(event) => {
                    setLat(event.currentTarget.value)
                    setConfirmed(false)
                  }}
                />
                <span className="text-xs text-muted">−90 to 90</span>
              </label>
              <label className="block text-sm">
                Longitude
                <input
                  className={field}
                  type="number"
                  step="any"
                  min={-180}
                  max={180}
                  value={lon}
                  disabled={busy}
                  onChange={(event) => {
                    setLon(event.currentTarget.value)
                    setConfirmed(false)
                  }}
                />
                <span className="text-xs text-muted">−180 to 180</span>
              </label>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={confirmed}
                disabled={busy || !entry}
                onChange={(event) => setConfirmed(event.currentTarget.checked)}
              />
              These are my chosen coordinates, not a verified location.
            </label>
            <Button
              type="submit"
              disabled={
                busy || items === null || !entry || !name.trim() || !confirmed || !coordinatesValid
              }
            >
              Save owner pin
            </Button>
          </form>
          {items && <IndiaMap pins={items} />}
          {items === null ? (
            !error && (
              <p role="status" className="text-sm text-muted">
                Loading saved pins…
              </p>
            )
          ) : items.length === 0 ? (
            <p className="text-sm text-muted">No saved place pins.</p>
          ) : (
            <ul aria-label="Saved place pins" className="divide-y divide-line">
              {items.map((item, index) => (
                <li key={item.id} className="space-y-2 py-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs text-muted">
                        #{index + 1}
                        {!inFrame(item) && ' · Outside map'}
                      </p>
                      <h3 className="font-semibold break-words">{item.name}</h3>
                      <p className="text-sm tabular-nums">
                        {item.latitude}° latitude · {item.longitude}° longitude
                      </p>
                    </div>
                    <Button
                      disabled={busy}
                      aria-label={`Remove ${item.name}`}
                      onClick={() => setRemoving(item.id)}
                    >
                      Remove pin
                    </Button>
                  </div>
                  <p className="text-sm text-muted">
                    {dated(item.published_at)} · {item.source_id} ·{' '}
                    {item.source_current ? (
                      <a
                        className="underline"
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {item.title}
                      </a>
                    ) : (
                      <span>{item.title} (Saved source changed or missing)</span>
                    )}
                  </p>
                  {removing === item.id && (
                    <div className="flex flex-wrap gap-2">
                      <Button disabled={busy} onClick={() => void remove(item.id)}>
                        Confirm remove pin
                      </Button>
                      <Button disabled={busy} onClick={() => setRemoving(null)}>
                        Cancel removal
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Card>
  )
}
