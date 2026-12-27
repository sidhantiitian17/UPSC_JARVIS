import { fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { api, ApiError } from '../api/client'
import { LocaleProvider } from '../i18n/locale-context'
import type { CurrentAffairsRegistry } from '../api/current-affairs'
import { BillSuggestions } from './bill-observation'
import { LiveSources } from './live-sources'

vi.mock('../api/client', async (original) => ({
  ...(await original<typeof import('../api/client')>()),
  api: vi.fn()
}))

type Source = CurrentAffairsRegistry['sources'][number]
const off: Source['live'] = {
  approved: true,
  enabled: false,
  last_attempt: null,
  last_success: null,
  next_check: null,
  error: null,
  new_items: 0,
  skipped: 0
}
const feed: Source = {
  id: 'fictional-feed',
  name: 'Fictional Bureau',
  kind: 'feed',
  role: 'news',
  link_only: false,
  headline_only: false,
  check_every_days: 1,
  feed_url: 'https://bureau.example/rss',
  catalogue_url: 'https://bureau.example/',
  copyright_url: 'https://bureau.example/terms',
  licence_note: 'Read the terms first.',
  live: off
}
const second: Source = { ...feed, id: 'second', name: 'Second Desk' }
const manual: Source = {
  ...feed,
  id: 'manual',
  name: 'Fictional Ministry',
  kind: 'manual',
  feed_url: null,
  copyright_url: null,
  licence_note: 'No feed address could be confirmed.'
}
const registry = (...sources: Source[]): CurrentAffairsRegistry => ({
  live_fetch_enabled: sources.some((source) => source.live.enabled),
  sources
})

function Host({ start, onChecked }: { start: Source[]; onChecked: () => void }): React.JSX.Element {
  const [sources, setSources] = useState(start)
  return (
    <LiveSources
      sources={sources}
      onRegistry={(next) => setSources(next.sources)}
      onChecked={onChecked}
    />
  )
}

beforeEach(() => vi.mocked(api).mockReset())

it('starts off, needs the terms to be confirmed and never offers a switch for a manual link', async () => {
  vi.mocked(api).mockResolvedValueOnce(registry({ ...feed, live: { ...off, enabled: true } }))
  render(<Host start={[feed, manual]} onChecked={() => undefined} />)
  expect(api).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: 'Check now' })).toBeDisabled()
  expect(screen.queryByRole('button', { name: /Fictional Ministry/ })).not.toBeInTheDocument()
  expect(screen.getByText('No feed address could be confirmed.')).toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: /Turn on Fictional Bureau/ }))
  expect(screen.getByRole('link', { name: 'Open publisher terms' })).toHaveAttribute(
    'href',
    feed.copyright_url
  )
  const confirm = screen.getByRole('button', { name: 'Turn on' })
  expect(confirm).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox', { name: /I read the publisher/ }))
  fireEvent.click(confirm)
  expect(await screen.findByRole('button', { name: 'Turn off Fictional Bureau' })).toBeVisible()
  expect(api).toHaveBeenCalledExactlyOnceWith(
    'PUT',
    '/current-affairs/sources/fictional-feed/live',
    {
      enabled: true,
      terms_read: true
    }
  )
})

it('checks on request and shows each source its own success and problem', async () => {
  const live = { ...off, enabled: true }
  const attempt = '2026-12-24T10:00:00Z'
  vi.mocked(api).mockResolvedValueOnce(
    registry(
      { ...feed, live: { ...live, last_attempt: attempt, last_success: attempt, new_items: 3 } },
      { ...second, live: { ...live, last_attempt: attempt, error: 'HTTP 503.' } }
    )
  )
  const onChecked = vi.fn()
  render(
    <Host
      start={[
        { ...feed, live },
        { ...second, live }
      ]}
      onChecked={onChecked}
    />
  )
  fireEvent.click(screen.getByRole('button', { name: 'Check now' }))
  expect(await screen.findByText(/3 new from 2 checked. 1 had a problem/)).toBeVisible()
  expect(onChecked).toHaveBeenCalledOnce()
  const good = screen.getByRole('listitem', { name: 'Fictional Bureau' })
  const bad = screen.getByRole('listitem', { name: 'Second Desk' })
  expect(within(good).getByText(/Last success: 24 Dec 2026/)).toBeVisible()
  expect(within(good).queryByText(/Last problem/)).not.toBeInTheDocument()
  expect(within(bad).getByText('Last problem: HTTP 503.')).toBeVisible()
  expect(within(bad).getByText(/Last success: never/)).toBeVisible()
})

it('says plainly when a check is already running', async () => {
  vi.mocked(api).mockRejectedValueOnce(new ApiError(409, { detail: 'A check is already running.' }))
  render(
    <Host start={[{ ...feed, live: { ...off, enabled: true } }]} onChecked={() => undefined} />
  )
  fireEvent.click(screen.getByRole('button', { name: 'Check now' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('A check is already running.')
})

it('adds a suggested bill only when the owner chooses to', async () => {
  const item = {
    id: 'a'.repeat(64),
    source_id: 'prs-bills',
    source_name: 'PRS',
    title: 'The Fictional Rivers Bill, 2026',
    url: 'https://prsindia.org/billtrack/the-fictional-rivers-bill-2026',
    published_at: null,
    first_seen: '2026-12-24T10:00:00+00:00'
  }
  const other = { ...item, id: 'b'.repeat(64), title: 'The Fictional Roads Bill, 2026' }
  vi.mocked(api).mockResolvedValueOnce({ items: [item, other] })
  vi.mocked(api).mockResolvedValueOnce({ items: [item] })
  vi.mocked(api).mockResolvedValueOnce({ items: [] })
  const onAdded = vi.fn()
  render(<BillSuggestions onAdded={onAdded} />)
  fireEvent.click(await screen.findByRole('button', { name: `Dismiss: ${other.title}` }))
  await vi.waitFor(() => expect(screen.queryByText(other.title)).not.toBeInTheDocument())
  expect(onAdded).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: `Add to bill tracker: ${item.title}` }))
  await vi.waitFor(() => expect(onAdded).toHaveBeenCalledOnce())
  expect(api).toHaveBeenLastCalledWith(
    'POST',
    `/current-affairs/tracker/bill/suggestions/${item.id}`,
    { action: 'add', confirm: true }
  )
  expect(screen.queryByRole('region', { name: 'Bill suggestions' })).not.toBeInTheDocument()
})

it('shows row candidates and status changes as unconfirmed, never verified', async () => {
  const item = {
    id: 'a'.repeat(64),
    source_id: 'prs-bills',
    source_name: 'PRS',
    title: 'The Fictional Rivers Bill, 2026',
    url: 'https://prsindia.org/billtrack/the-fictional-rivers-bill-2026',
    published_at: null,
    first_seen: '2026-12-24T10:00:00+00:00',
    row_context: 'Lok Sabha | 01 Dec 2026 | Introduced',
    house_candidate: 'Lok Sabha',
    status_candidate: 'Introduced',
    confirmation: 'unconfirmed'
  }
  const notice = {
    id: 'b'.repeat(64),
    source_id: 'prs-bills',
    source_name: 'PRS',
    title: 'The Fictional Roads Bill, 2026',
    url: 'https://prsindia.org/billtrack/the-fictional-roads-bill-2026',
    previous_status: 'Introduced',
    new_status: 'Passed by Lok Sabha',
    seen_at: '2026-12-25T10:00:00+00:00',
    confirmation: 'unconfirmed'
  }
  vi.mocked(api).mockResolvedValueOnce({ items: [item], notices: [notice] })
  vi.mocked(api).mockResolvedValueOnce({ items: [item], notices: [] })
  render(<BillSuggestions onAdded={vi.fn()} />)
  expect(
    await screen.findByText(/Row words \(unconfirmed\): Lok Sabha \| 01 Dec 2026 \| Introduced/)
  ).toBeVisible()
  expect(screen.getByText(/Unconfirmed status change/)).toBeVisible()
  expect(screen.getByText(/Introduced.*Passed by Lok Sabha/)).toBeVisible()
  expect(screen.queryByText(/verified/i)).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: `Dismiss status notice: ${notice.title}` }))
  await vi.waitFor(() =>
    expect(screen.queryByText(/Unconfirmed status change/)).not.toBeInTheDocument()
  )
  expect(api).toHaveBeenLastCalledWith(
    'POST',
    `/current-affairs/tracker/bill/suggestions/${notice.id}`,
    { action: 'dismiss-notice', confirm: true }
  )
})

it('does not offer activation for an unapproved source', () => {
  render(
    <Host start={[{ ...feed, live: { ...off, approved: false } }]} onChecked={() => undefined} />
  )
  expect(screen.queryByRole('button', { name: /Turn on Fictional Bureau/ })).toBeNull()
})

it('labels a yearly headline-only official source', () => {
  render(
    <Host
      start={[{ ...feed, headline_only: true, check_every_days: 365 }]}
      onChecked={() => undefined}
    />
  )
  expect(screen.getByText(/headline, date and official link only · yearly/)).toBeVisible()
})

it('preserves live source consent across English, Hindi and back without extra calls', async () => {
  const onChecked = vi.fn()
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <Host start={[feed, manual]} onChecked={onChecked} />
    </LocaleProvider>
  )
  vi.mocked(api).mockResolvedValueOnce(registry({ ...feed, live: { ...off, enabled: true } }))
  const rendered = render(view('en'))
  fireEvent.click(screen.getByRole('button', { name: /Turn on Fictional Bureau/ }))
  fireEvent.click(screen.getByRole('checkbox', { name: /I read the publisher/ }))
  rendered.rerender(view('hi'))
  expect(screen.getByRole('region', { name: 'लाइव स्रोत' })).toBeVisible()
  expect(screen.getByRole('checkbox', { name: /Fictional Bureau/ })).toBeChecked()
  expect(screen.getByText(feed.licence_note)).toBeVisible()
  expect(screen.getByRole('link', { name: 'प्रकाशक की शर्तें खोलें' })).toHaveAttribute(
    'href',
    feed.copyright_url
  )
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'चालू करें' }))
  expect(await screen.findByRole('button', { name: 'Fictional Bureau बंद करें' })).toBeVisible()
  expect(
    await screen.findByText(
      'Fictional Bureau चालू है। एक बार रीफ़्रेश करने के लिए अभी जाँचें चुनें।'
    )
  ).toBeVisible()
  expect(api).toHaveBeenCalledExactlyOnceWith(
    'PUT',
    '/current-affairs/sources/fictional-feed/live',
    {
      enabled: true,
      terms_read: true
    }
  )
  rendered.rerender(view('en'))
  expect(screen.getByRole('region', { name: 'Live sources' })).toBeVisible()
  expect(
    screen.getByText('Fictional Bureau is on. Choose Check now for a single refresh.')
  ).toBeVisible()
  expect(api).toHaveBeenCalledTimes(1)
})
