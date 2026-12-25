import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { CopyRow } from './copy-row'
import {
  base,
  count,
  field,
  link,
  type Status,
  type Topper,
  type TopperDetail,
  type TopperPage
} from './shared'

const PAPERS: Record<string, string> = {
  Optional: 'Any optional',
  Other: 'GS (paper not stated)'
}
const EMPTY = { name: '', year: '', paper: '', source: '', rank_to: '', open_only: '' }
type Filters = typeof EMPTY

function fetchPage(filters: Filters, offset: number): Promise<TopperPage> {
  const query = Object.entries(filters)
    .filter(([, value]) => value.trim())
    .map(([key, value]) =>
      key === 'paper' && value.startsWith('optional:')
        ? `subject=${encodeURIComponent(value.slice(9))}`
        : `${key}=${encodeURIComponent(value.trim())}`
    )
    .concat(`offset=${offset}`)
    .join('&')
  return api<TopperPage>('GET', `${base}/toppers?${query}`)
}

function Details({ id, linksChecked }: { id: string; linksChecked: string }): React.JSX.Element {
  const [detail, setDetail] = useState<TopperDetail>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let alive = true
    api<TopperDetail>('GET', `${base}/toppers/${id}`).then(
      (found) => alive && setDetail(found),
      () => alive && setFailed(true)
    )
    return () => {
      alive = false
    }
  }, [id])
  if (failed) return <p role="alert">Could not load these copies. Try again.</p>
  if (!detail) return <p role="status">Loading copies…</p>
  const { check } = detail
  return (
    <div className="mt-3 space-y-2">
      {check.source_url && (
        <p className="text-xs text-muted">
          {check.official_name && `UPSC's list: ${check.official_name}`}
          {check.total != null &&
            ` · written ${check.written} · interview ${check.interview} · total ${check.total}`}{' '}
          <a className={link} href={check.source_url} target="_blank" rel="noreferrer">
            Official list
          </a>
        </p>
      )}
      <ul>
        {detail.items.map((copy) => (
          <CopyRow
            key={copy.key}
            copy={copy}
            linksChecked={linksChecked}
            onSaved={() => undefined}
          />
        ))}
      </ul>
    </div>
  )
}

function Row({ topper, status }: { topper: Topper; status: Status }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const rank = topper.rank ? `AIR ${topper.rank}` : 'rank not given'
  const year = topper.year ? `${topper.exam} ${topper.year}` : 'year not given'
  const dead = topper.not_served
  return (
    <li aria-label={`${topper.name}, ${rank}, ${year}`} className="border-t border-line py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold [overflow-wrap:anywhere]">{topper.name}</p>
          <p className="text-sm">
            {rank} · {year}
          </p>
          <p className="text-xs text-muted">{topper.check.note}</p>
          <p className="text-xs text-muted">
            {topper.copies} {topper.copies === 1 ? 'copy' : 'copies'}
            {dead > 0 && ` (${dead} no longer at the publisher)`} ·{' '}
            {topper.papers.map((p) => PAPERS[p] ?? p).join(', ')}
          </p>
        </div>
        <Button
          aria-expanded={open}
          aria-label={`${open ? 'Hide' : 'Show'} copies of ${topper.name}`}
          onClick={() => setOpen(!open)}
        >
          {open ? 'Hide copies' : 'Show copies'}
        </Button>
      </div>
      {open && <Details id={topper.id} linksChecked={status.links_checked} />}
    </li>
  )
}

export function Browse({ status }: { status: Status }): React.JSX.Element {
  const [filters, setFilters] = useState<Filters>(EMPTY)
  const [asked, setAsked] = useState<Filters>(EMPTY)
  const [page, setPage] = useState<TopperPage>()
  const [busy, setBusy] = useState(true)
  const [failed, setFailed] = useState(false)
  const latest = useRef(0)

  async function load(next: Filters, offset: number): Promise<void> {
    const mine = ++latest.current
    setBusy(true)
    setFailed(false)
    try {
      const found = await fetchPage(next, offset)
      if (mine !== latest.current) return
      setAsked(next)
      setPage((before) =>
        offset && before ? { ...found, items: [...before.items, ...found.items] } : found
      )
    } catch {
      if (mine === latest.current) setFailed(true)
    } finally {
      if (mine === latest.current) setBusy(false)
    }
  }

  useEffect(() => {
    let alive = true
    fetchPage(EMPTY, 0)
      .then(
        (found) => alive && latest.current === 0 && setPage(found),
        () => alive && latest.current === 0 && setFailed(true)
      )
      .finally(() => alive && latest.current === 0 && setBusy(false))
    return () => {
      alive = false
    }
  }, [])

  const set = (key: keyof Filters, value: string): void => setFilters({ ...filters, [key]: value })
  return (
    <div className="space-y-3">
      <form
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
        onSubmit={(event) => {
          event.preventDefault()
          void load(filters, 0)
        }}
      >
        <label className="text-sm">
          Topper name
          <input
            className={field}
            maxLength={100}
            value={filters.name}
            onChange={(e) => set('name', e.target.value)}
          />
        </label>
        <label className="text-sm">
          Year
          <select
            className={field}
            value={filters.year}
            onChange={(e) => set('year', e.target.value)}
          >
            <option value="">All years</option>
            {status.years.map((y) => (
              <option key={y.value} value={y.value}>
                {y.value} ({count(y.count)} toppers)
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          Paper
          <select
            className={field}
            value={filters.paper}
            onChange={(e) => set('paper', e.target.value)}
          >
            <option value="">All papers</option>
            {status.papers.map((p) => (
              <option key={p.value} value={p.value}>
                {PAPERS[p.value] ?? p.value} ({count(p.count)})
              </option>
            ))}
            <optgroup label="Optional subjects">
              {status.subjects.map((s) => (
                <option key={s.value} value={`optional:${s.value}`}>
                  {s.value} ({count(s.count)})
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        <label className="text-sm">
          Rank
          <select
            className={field}
            value={filters.rank_to}
            onChange={(e) => set('rank_to', e.target.value)}
          >
            <option value="">Any rank</option>
            {[10, 50, 100, 300].map((n) => (
              <option key={n} value={n}>
                Top {n}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          Institute
          <select
            className={field}
            value={filters.source}
            onChange={(e) => set('source', e.target.value)}
          >
            <option value="">All institutes</option>
            {status.sources.map((s) => (
              <option key={s.value} value={s.value}>
                {s.value} ({count(s.count)})
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-col justify-end gap-2">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={filters.open_only === 'true'}
              onChange={(e) => set('open_only', e.target.checked ? 'true' : '')}
            />
            Leave out dead links
          </label>
          <Button type="submit" variant="primary" disabled={busy}>
            Search
          </Button>
        </div>
      </form>
      {failed && <p role="alert">Could not load the list. Try again.</p>}
      {busy && !page && <p role="status">Loading toppers…</p>}
      {page && (
        <>
          <p role="status" className="text-sm text-muted">
            {page.total
              ? `${count(page.total)} toppers · ${count(page.copies)} copies · newest year first`
              : 'No topper matches. Try a shorter name or fewer filters.'}
          </p>
          <ul>
            {page.items.map((topper) => (
              <Row key={topper.id} topper={topper} status={status} />
            ))}
          </ul>
          {page.items.length < page.total && (
            <Button disabled={busy} onClick={() => void load(asked, page.items.length)}>
              Show more toppers
            </Button>
          )}
        </>
      )}
    </div>
  )
}
