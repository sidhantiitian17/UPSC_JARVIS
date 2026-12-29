import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { LocaleProvider } from '../i18n/locale-context'
import { ReadingPanel } from './reading-panel'

vi.mock('../api/client', async (original) => ({
  ...(await original<typeof import('../api/client')>()),
  api: vi.fn()
}))

const item = (title: string, relevance: number, more = {}): object => ({
  source_id: 'bureau',
  source_name: 'Fictional Bureau',
  title,
  url: `https://bureau.example/${title}`,
  published_at: '2026-12-24T06:00:00+00:00',
  provenance: 'owner_supplied_snapshot',
  reviewed: false,
  note: '',
  relevance,
  reason: 'Named by the rules.',
  snapshot: { topic: 'Polity and governance', lines: [], lines_by: 'text', keywords: [] },
  ...more
})
const window_ = (...items: object[]): object => ({
  id: 'a'.repeat(32),
  revision: 0,
  status: 'active',
  day: null,
  reading_day: '2026-12-24',
  started_ms: Date.now(),
  deadline_ms: Date.now() + 2_100_000,
  ended_ms: null,
  item_count: items.length,
  reviewed_count: 0,
  items
})

it('shows relevant items first and the others on request', async () => {
  vi.mocked(api).mockResolvedValue(
    window_(item('court', 3), item('noted', 1, { note: 'mine' }), item('building', 1))
  )
  render(<ReadingPanel day="" hasItems />)
  expect(await screen.findByRole('link', { name: 'court' })).toBeVisible()
  expect(screen.getByText(/Relevance 3 of 4 · Named by the rules/)).toBeVisible()
  expect(screen.getByRole('link', { name: 'noted' })).toBeVisible()
  expect(screen.queryByRole('link', { name: 'building' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Show all (1 less relevant)' }))
  expect(screen.getByRole('link', { name: 'building' })).toBeVisible()
})

it('shows every item when none is relevant', async () => {
  vi.mocked(api).mockResolvedValue(window_(item('building', 1), item('fair', 0)))
  render(<ReadingPanel day="" hasItems />)
  expect(await screen.findByRole('link', { name: 'building' })).toBeVisible()
  expect(screen.getByRole('link', { name: 'fair' })).toBeVisible()
  expect(screen.queryByRole('button', { name: /Show all/ })).not.toBeInTheDocument()
})

it('explicitly chooses the focused newspaper window rather than the legacy all-headline window', async () => {
  vi.mocked(api)
    .mockClear()
    .mockImplementation(async (method) => (method === 'GET' ? null : window_(item('court', 3))))
  render(<ReadingPanel day="2026-12-24" hasItems />)
  fireEvent.click(await screen.findByRole('button', { name: 'Start 35-minute reading' }))
  expect(api).toHaveBeenCalledWith('POST', '/current-affairs/reading', {
    day: '2026-12-24',
    newspaper_mode: true
  })
  expect(await screen.findByRole('link', { name: 'court' })).toBeVisible()
})

it('preserves an unsubmitted private review and exact receipt while switching language', async () => {
  const original = item('Fictional water bulletin', 3)
  const selected = window_(original)
  const exact = window_(
    item('Fictional water bulletin', 3, { reviewed: true, note: 'My private note.' })
  )
  vi.mocked(api)
    .mockReset()
    .mockResolvedValueOnce(selected)
    .mockResolvedValueOnce({
      ...exact,
      reviewed_count: 1,
      revision: 1
    })
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <ReadingPanel day="2026-12-24" hasItems />
    </LocaleProvider>
  )
  const rendered = render(view('en'))
  const headline = await screen.findByRole('link', { name: 'Fictional water bulletin' })
  expect(headline).toHaveAttribute('href', 'https://bureau.example/Fictional water bulletin')
  fireEvent.click(screen.getByText('Review this item'))
  fireEvent.click(screen.getByLabelText('Mark reviewed by me'))
  fireEvent.change(screen.getByLabelText('Private note (optional)'), {
    target: { value: 'My private note.' }
  })
  rendered.rerender(view('hi'))
  expect(screen.getByRole('region', { name: 'स्थानीय पठन सत्र' })).toBeVisible()
  expect(screen.getByLabelText('निजी नोट (वैकल्पिक)')).toHaveValue('My private note.')
  expect(screen.getByLabelText('मेरे द्वारा समीक्षित चिह्नित करें')).toBeChecked()
  expect(screen.getByText(/Named by the rules/)).toBeVisible()
  expect(api).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'निजी समीक्षा सहेजें' }))
  expect(await screen.findByText('1 में से 1 स्पष्ट रूप से समीक्षित')).toBeVisible()
  expect(api).toHaveBeenLastCalledWith('PUT', '/current-affairs/reading/review', {
    session_id: 'a'.repeat(32),
    revision: 0,
    source_id: 'bureau',
    url: 'https://bureau.example/Fictional water bulletin',
    reviewed: true,
    note: 'My private note.'
  })
  rendered.rerender(view('en'))
  expect(screen.getByLabelText('Private note (optional)')).toHaveValue('My private note.')
  expect(screen.getByText('1 of 1 explicitly reviewed')).toBeVisible()
  expect(api).toHaveBeenCalledTimes(2)
})
