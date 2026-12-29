import { LocaleProvider } from '../i18n/locale-context'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { api, getSyllabusTree } from '../api/client'
import { TopicCalendar } from './topic-calendar'
vi.mock('../api/client', () => ({
  api: vi.fn(),
  ApiError: class extends Error {},
  getSyllabusTree: vi.fn(async () => [
    {
      id: 'gs.s',
      title: 'Polity',
      kind: 'subject',
      children: [{ id: 'gs.m', title: 'Federalism', kind: 'microtheme', children: [] }]
    }
  ])
}))
afterEach(() => vi.clearAllMocks())

const draft = {
  day: '2027-01-05',
  available_minutes: 180,
  mock_booked_minutes: 30,
  mock_reserved_minutes: 30,
  mock_over_budget_minutes: 0,
  review_eligible_now: null,
  review_minutes: 0,
  study_minutes: 150,
  unallocated_minutes: 0,
  status: 'ready',
  topics: [
    {
      node_id: 'gs.m',
      title: 'Federalism',
      kind: 'microtheme',
      subject_title: 'Polity',
      minutes: 150,
      coverage_percent: null,
      target_pages: null,
      verified_pages: 0,
      source: 'draft',
      reviewed: false,
      subject_due_today: null
    }
  ],
  subjects: [{ subject_id: 'gs.s', title: 'Polity', minutes: 150 }],
  notes: ['Future review eligibility is unknown.'],
  preview_digest: 'a'.repeat(64),
  schedule_revision: 'b'.repeat(32),
  existing_topic_plan: false
}

it('confirms and displays an exact dated microtheme budget only on explicit action', async () => {
  const call = vi.mocked(api).mockImplementation(async (method, path) => {
    if (method === 'GET')
      return { revision: 'b'.repeat(32), day: '2027-01-05', confirmed_dates: [], saved: null }
    if (path.endsWith('/topic-day')) return draft
    return {
      revision: 'c'.repeat(32),
      day: draft.day,
      confirmed_dates: [draft.day],
      saved: { confirmed_at: '2027-01-04T12:00:00Z', draft }
    }
  })
  const view = render(
    <MemoryRouter>
      <LocaleProvider locale="en">
        <TopicCalendar />
      </LocaleProvider>
    </MemoryRouter>
  )
  expect(getSyllabusTree).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Open topic calendar' }))
  const node = await screen.findByRole('checkbox', { name: /Federalism/ })
  await waitFor(() => expect(screen.getByLabelText('Local calendar day')).toBeEnabled())
  fireEvent.change(screen.getByLabelText('Local calendar day'), { target: { value: draft.day } })
  await waitFor(() => expect(node).toBeEnabled())
  fireEvent.click(node)
  fireEvent.click(await screen.findByRole('button', { name: 'Preview topical budget' }))
  const confirm = await screen.findByRole('button', { name: 'Confirm topic schedule' })
  expect(call.mock.calls.some(([, path]) => path.endsWith('/confirm'))).toBe(false)
  const count = call.mock.calls.length
  view.rerender(
    <MemoryRouter>
      <LocaleProvider locale="hi">
        <TopicCalendar />
      </LocaleProvider>
    </MemoryRouter>
  )
  expect(screen.getByRole('button', { name: 'विषय अनुसूची की पुष्टि करें' })).toBeEnabled()
  expect(screen.getByText('Future review eligibility is unknown.')).toBeInTheDocument()
  expect(
    within(screen.getByRole('region', { name: 'टॉपिक बजट का मसौदा' })).getByText(
      /Polity \/ Federalism · 150 मिनट/
    )
  ).toBeInTheDocument()
  expect(screen.getByText(/लक्ष्य अज्ञात/)).toBeInTheDocument()
  expect(call).toHaveBeenCalledTimes(count)
  view.rerender(
    <MemoryRouter>
      <LocaleProvider locale="en">
        <TopicCalendar />
      </LocaleProvider>
    </MemoryRouter>
  )
  expect(screen.getByRole('button', { name: 'Confirm topic schedule' })).toBeEnabled()

  fireEvent.click(confirm)
  expect(call).toHaveBeenLastCalledWith('POST', '/planner/topic-schedule/confirm', {
    day: draft.day,
    available_minutes: 180,
    node_ids: ['gs.m'],
    preview_digest: draft.preview_digest,
    expected_revision: draft.schedule_revision,
    confirmed: true,
    replace_existing: false
  })
  expect(await screen.findByRole('region', { name: 'Confirmed topic schedule' })).toBeVisible()
})

it.each<[boolean | null | undefined, RegExp]>([
  [true, /matches the current loaded ontology/i],
  [false, /saved ontology is stale/i],
  [null, /current ontology binding is unverified/i],
  [undefined, /current ontology binding is unverified/i]
])('labels saved authority %s as a reservation, not current coverage', async (authority, label) => {
  const saved = {
    revision: 'c'.repeat(32),
    day: draft.day,
    confirmed_dates: [draft.day],
    saved_authority_matches: authority,
    saved: {
      confirmed_at: '2027-01-04T12:00:00Z',
      draft: {
        ...draft,
        topics: draft.topics.map((t) => ({
          ...t,
          coverage_percent: 90,
          verified_pages: 9,
          target_pages: 10
        }))
      }
    }
  }
  vi.mocked(api).mockImplementation(async (method) => {
    if (method === 'GET') return saved
    throw Error('unexpected mutation')
  })
  render(
    <MemoryRouter>
      <TopicCalendar />
    </MemoryRouter>
  )
  fireEvent.click(screen.getByRole('button', { name: 'Open topic calendar' }))
  const section = within(await screen.findByRole('region', { name: 'Confirmed topic schedule' }))
  expect(section.getByText(label)).toBeVisible()
  expect(section.getByText(/historical time reservation/i)).toBeVisible()
  expect(section.getByText(/fresh preview/i)).toBeVisible()
  expect(section.queryByText(/Coverage: 90%/)).not.toBeInTheDocument()
  expect(section.getByText(/Federalism · 150m/)).toBeVisible()
  fireEvent.click(section.getByRole('button', { name: 'Use saved topics and minutes' }))
  expect(screen.getByRole('checkbox', { name: /Federalism/ })).toBeChecked()
  expect(screen.getByRole('button', { name: 'Preview topical budget' })).toBeEnabled()
  fireEvent.change(screen.getByLabelText(/Available minutes/), { target: { value: '200' } })
  expect(screen.getByRole('region', { name: 'Confirmed topic schedule' })).toBeVisible()
  expect(vi.mocked(api).mock.calls.some(([method]) => method === 'POST')).toBe(false)
  fireEvent.click(section.getByRole('button', { name: 'Remove confirmed schedule' }))
  fireEvent.click(section.getByRole('button', { name: 'Cancel removal' }))
  expect(section.getByText(/historical time reservation/i)).toBeVisible()
  expect(vi.mocked(api).mock.calls.some(([method]) => method === 'POST')).toBe(false)
})

it('lets the owner remove unavailable topics from a draft without removing the saved reservation', async () => {
  const saved = {
    revision: 'c'.repeat(32),
    day: draft.day,
    confirmed_dates: [draft.day],
    saved_authority_matches: false,
    saved: {
      confirmed_at: '2027-01-04T12:00:00Z',
      draft: { ...draft, topics: [...draft.topics, { ...draft.topics[0], node_id: 'gs.retired' }] }
    }
  }
  vi.mocked(api).mockImplementation(async (method, path) => {
    if (method === 'GET') return saved
    if (method === 'POST' && path.endsWith('/clear'))
      return { ...saved, saved: null, saved_authority_matches: null, confirmed_dates: [] }
    throw Error('unexpected mutation')
  })
  render(
    <MemoryRouter>
      <TopicCalendar />
    </MemoryRouter>
  )
  fireEvent.click(screen.getByRole('button', { name: 'Open topic calendar' }))
  await screen.findByRole('region', { name: 'Confirmed topic schedule' })
  fireEvent.change(screen.getByLabelText('Local calendar day'), { target: { value: draft.day } })
  await screen.findByRole('region', { name: 'Confirmed topic schedule' })
  fireEvent.click(screen.getByRole('button', { name: 'Use saved topics and minutes' }))
  expect(screen.getByRole('button', { name: 'Preview topical budget' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'Remove unavailable topic gs.retired' }))
  expect(screen.getByRole('button', { name: 'Preview topical budget' })).toBeEnabled()
  fireEvent.click(screen.getByRole('button', { name: 'Clear selected topics' }))
  expect(screen.getByRole('region', { name: 'Confirmed topic schedule' })).toBeVisible()
  expect(vi.mocked(api).mock.calls.some(([method]) => method === 'POST')).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'Remove confirmed schedule' }))
  expect(vi.mocked(api).mock.calls.some(([method]) => method === 'POST')).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'Confirm remove schedule' }))
  await waitFor(() =>
    expect(
      screen.queryByRole('region', { name: 'Confirmed topic schedule' })
    ).not.toBeInTheDocument()
  )
  expect(api).toHaveBeenLastCalledWith('POST', '/planner/topic-schedule/clear', {
    day: draft.day,
    expected_revision: saved.revision,
    confirmed: true
  })
})
