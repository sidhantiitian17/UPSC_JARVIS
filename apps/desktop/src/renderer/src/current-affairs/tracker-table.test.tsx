import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TrackerPanel } from './tracker-panel'

// Cold jsdom/transform on loaded CI can exceed the 5s default before first render.
vi.setConfig({ testTimeout: 30_000 })

const PATH = '/current-affairs/tracker'
function item(over: Record<string, unknown>): Record<string, unknown> {
  return {
    source_id: 'fixture',
    source_name: 'Fixture feed',
    title: 'Headline',
    url: 'https://example.invalid/a',
    published_at: '2026-12-24T10:00:00+00:00',
    provenance: 'owner_supplied_snapshot',
    record_id: 'a'.repeat(32),
    revision: 0,
    category: 'index',
    note: '',
    review_on: null,
    classification: 'owner-labelled',
    due: false,
    structured: null,
    passage_ref: null,
    ...over
  }
}
const items = [
  item({
    title: 'Beta index headline',
    url: 'https://example.invalid/beta',
    record_id: 'b'.repeat(32),
    published_at: '2026-12-20T10:00:00+00:00',
    structured: {
      name: 'Beta Index',
      edition: '5th',
      year: 2025,
      reporting_body: 'Zeta Body',
      rank: 40,
      value: '2.5',
      units: 'points'
    }
  }),
  item({
    title: 'Alpha report headline',
    url: 'https://example.invalid/alpha',
    record_id: 'c'.repeat(32),
    category: 'report',
    published_at: '2026-12-22T10:00:00+00:00',
    structured: {
      name: 'Alpha Report',
      edition: null,
      year: 2026,
      reporting_body: 'Alpha Body',
      rank: null,
      value: null,
      units: null
    }
  }),
  item({
    title: 'Gamma scheme headline',
    url: 'https://example.invalid/gamma',
    record_id: 'd'.repeat(32),
    category: 'scheme',
    published_at: '2026-12-21T10:00:00+00:00',
    structured: null
  })
]
function setup(): HTMLElement {
  const api = vi.fn(async (req: { method: string; path: string }) => {
    if (req.path === PATH && req.method === 'GET') return { status: 200, body: { items } }
    throw Error('unexpected path')
  })
  vi.stubGlobal('jarvis', { api })
  return render(<TrackerPanel entries={[]} />).container
}
afterEach(() => vi.unstubAllGlobals())

function rowTitles(container: HTMLElement): string[] {
  return [...container.querySelectorAll('tbody tr')]
    .map((row) => row.textContent ?? '')
    .filter((text) => text.includes('headline'))
    .map((text) => ['Alpha', 'Beta', 'Gamma'].find((name) => text.includes(`${name} `)) ?? text)
}

it('shows owner-entered scheme/index/report fields as table columns', async () => {
  const container = setup()
  expect(await screen.findByText('Beta Index')).toBeVisible()
  const table = container.querySelector('table')
  expect(table?.getAttribute('aria-label')).toBe('Scheme, index and report tracker table')
  expect([...container.querySelectorAll('th')].map((cell) => cell.textContent)).toEqual([
    'Headline',
    'Category',
    'Name',
    'Edition',
    'Reporting body',
    'Year',
    'Rank (owner-entered)',
    'Value / units',
    'Revisit',
    'Actions'
  ])
  const text = table?.textContent ?? ''
  for (const value of ['Zeta Body', '2025', '40', '2.5 points', 'Unknown'])
    expect(text).toContain(value)
})

it('searches tracker rows client-side across headline and structured fields', async () => {
  const container = setup()
  await screen.findByRole('table', { name: 'Scheme, index and report tracker table' })
  const search = screen.getByLabelText('Search tracker')
  fireEvent.change(search, { target: { value: 'zeta body' } })
  expect(rowTitles(container)).toEqual(['Beta'])
  fireEvent.change(search, { target: { value: '2026' } })
  expect(rowTitles(container)).toEqual(['Alpha'])
  fireEvent.change(search, { target: { value: 'no-match-xyz' } })
  expect(screen.getByText('No tracked headlines in this view.')).toBeVisible()
})

it('sorts tracker rows client-side with unknown year/rank last', async () => {
  const container = setup()
  await screen.findByRole('table', { name: 'Scheme, index and report tracker table' })
  const sort = screen.getByLabelText('Sort tracker')
  fireEvent.change(sort, { target: { value: 'title' } })
  expect(rowTitles(container)).toEqual(['Alpha', 'Beta', 'Gamma'])
  fireEvent.change(sort, { target: { value: 'year_desc' } })
  expect(rowTitles(container)).toEqual(['Alpha', 'Beta', 'Gamma'])
  fireEvent.change(sort, { target: { value: 'rank_asc' } })
  expect(rowTitles(container)).toEqual(['Beta', 'Alpha', 'Gamma'])
  fireEvent.change(sort, { target: { value: 'reporting_body' } })
  expect(rowTitles(container)).toEqual(['Alpha', 'Beta', 'Gamma'])
  fireEvent.change(sort, { target: { value: 'published_asc' } })
  expect(rowTitles(container)).toEqual(['Beta', 'Gamma', 'Alpha'])
})

it('keeps category filter combined with search and sort', async () => {
  const container = setup()
  await screen.findByRole('table', { name: 'Scheme, index and report tracker table' })
  fireEvent.change(screen.getByLabelText('Filter tracker category'), {
    target: { value: 'index' }
  })
  expect(rowTitles(container)).toEqual(['Beta'])
  fireEvent.change(screen.getByLabelText('Search tracker'), { target: { value: 'alpha' } })
  expect(screen.getByText('No tracked headlines in this view.')).toBeVisible()
})
