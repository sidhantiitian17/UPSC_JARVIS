import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { UpscNoticeCard } from './upsc-notice-card'

vi.mock('../api/client', () => ({ api: vi.fn(), ApiError: class extends Error {} }))
const PATH = '/current-affairs/upsc-notices'
const base = {
  revision: 'a'.repeat(32),
  items: [],
  as_of_ist: '2026-12-24T15:30:00+05:30',
  live_fetch_enabled: false,
  official_links: [
    'https://www.upsc.gov.in/exam-notification/',
    'https://www.upsc.gov.in/active-examinations/',
    'https://www.upsc.gov.in/examination-calendar/',
    'https://cms.upsc.gov.in/exam-notification/archives/'
  ]
}
const metadata = {
  title: 'Owner fixture notice',
  kind: 'notification',
  source_url: base.official_links[0],
  checked_on: '2026-12-24',
  notice_date: null,
  exam_date: null,
  deadline_date: '2026-12-27',
  deadline_time_ist: null
}
const item = {
  ...metadata,
  id: 'b'.repeat(64),
  provenance: 'owner_supplied_official_locator',
  cue: 'due-soon',
  freshness: 'recent-owner-check',
  days_until_deadline: 3
}
it('reads local snapshot on mount but saves only explicit owner confirmation and refuses nonofficial locator', async () => {
  vi.mocked(api).mockReset()
  vi.mocked(api).mockResolvedValueOnce(base)
  vi.mocked(api).mockResolvedValueOnce({
    inserted: 1,
    duplicates: 0,
    rechecked: 0,
    snapshot: { ...base, revision: 'c'.repeat(32), items: [item] }
  })
  render(<UpscNoticeCard />)
  await screen.findByText(/0 saved · 0 saved deadline cue/)
  expect(api).toHaveBeenCalledExactlyOnceWith('GET', PATH)
  fireEvent.click(screen.getByRole('button', { name: 'Manage notice snapshots' }))
  fireEvent.change(screen.getByLabelText('Notice title'), { target: { value: metadata.title } })
  fireEvent.change(screen.getByLabelText('Deadline date (optional)'), {
    target: { value: metadata.deadline_date }
  })
  fireEvent.change(screen.getByLabelText('Official HTTPS locator'), {
    target: { value: 'https://evil.example/' }
  })
  fireEvent.click(screen.getByRole('checkbox', { name: /I reviewed this public official locator/ }))
  const save = screen.getByRole('button', { name: 'Save notice snapshot' })
  expect(save).toBeDisabled()
  fireEvent.change(screen.getByLabelText('Official HTTPS locator'), {
    target: { value: metadata.source_url }
  })
  expect(save).toBeDisabled() // edit revokes previous confirmation
  fireEvent.click(screen.getByRole('checkbox', { name: /I reviewed this public official locator/ }))
  fireEvent.click(save)
  expect(await screen.findByText('Saved owner-reviewed snapshot.')).toBeVisible()
  expect(api).toHaveBeenLastCalledWith('POST', PATH, {
    expected_revision: base.revision,
    confirmed: true,
    items: [metadata]
  })
  expect(screen.getByText(/Saved deadline is approaching/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Close notice tracker' }))
  expect(screen.getByText(/Owner fixture notice · 2026-12-27/)).toBeVisible()
  expect(api).toHaveBeenCalledTimes(2)
})
it('conflicting saved metadata never becomes deadline cue; only explicit confirmed deletion changes data', async () => {
  const conflicting = { ...item, cue: 'conflicting-snapshot', days_until_deadline: null }
  vi.mocked(api).mockReset()
  vi.mocked(api).mockResolvedValueOnce({
    ...base,
    items: [
      conflicting,
      {
        ...conflicting,
        id: 'd'.repeat(64),
        source_url: base.official_links[1],
        deadline_date: '2026-12-30'
      }
    ]
  })
  vi.mocked(api).mockResolvedValueOnce({ ...base, revision: 'c'.repeat(32), items: [item] })
  render(<UpscNoticeCard />)
  expect(await screen.findByText(/2 saved · 0 saved deadline cue/)).toBeVisible()
  expect(screen.queryByText(/Saved deadline is approaching/)).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Manage notice snapshots' }))
  const buttons = screen.getAllByRole('button', { name: 'Remove saved notice' })
  fireEvent.click(buttons[1])
  expect(api).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Confirm removal' }))
  await waitFor(() => expect(api).toHaveBeenCalledTimes(2))
  expect(api).toHaveBeenLastCalledWith('DELETE', PATH + '/' + 'd'.repeat(64), {
    expected_revision: base.revision,
    confirmed: true
  })
  expect(await screen.findByText('Saved metadata removed.')).toBeVisible()
})

it('lists online notices as unconfirmed until the owner opens one and refuses a foreign link', async () => {
  const found = {
    id: 'e'.repeat(64),
    title: 'Fictional Services Examination, 2027 - Exam Notification',
    kind: 'notification',
    url: 'https://www.upsc.gov.in/whats-new/Fictional%20Services/Exam%20Notification',
    first_seen: '2026-12-24T10:00:00+00:00',
    status: 'unconfirmed'
  }
  vi.mocked(api).mockReset()
  vi.mocked(api).mockResolvedValueOnce({ ...base, live_fetch_enabled: true, inbox: [found] })
  vi.mocked(api).mockResolvedValueOnce({
    ...base,
    live_fetch_enabled: true,
    inbox: [{ ...found, status: 'opened' }]
  })
  const { unmount } = render(<UpscNoticeCard />)
  expect(await screen.findByText(/1 found online, unconfirmed/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Manage notice snapshots' }))
  const link = screen.getByRole('link', { name: found.title })
  expect(link).toHaveAttribute('href', found.url)
  fireEvent.click(link)
  expect(await screen.findByText(/Opened by you, not verified/)).toBeVisible()
  expect(api).toHaveBeenLastCalledWith('POST', `${PATH}/inbox/${found.id}/opened`)
  unmount()
  vi.mocked(api).mockResolvedValueOnce({
    ...base,
    inbox: [{ ...found, url: 'https://evil.example/whats-new/x' }]
  })
  render(<UpscNoticeCard />)
  expect(await screen.findByText(/Local notice tracker unavailable/)).toBeVisible()
})
