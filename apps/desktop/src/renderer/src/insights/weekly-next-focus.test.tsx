import { LocaleProvider } from '../i18n/locale-context'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { components } from '@jarvis/shared'
import { WeeklyNextFocus } from './weekly-next-focus'

const snapshot: components['schemas']['NextFocusOut'] = {
  as_of: '2027-01-07T08:00:00Z',
  first_date: '2027-01-01',
  last_date: '2027-01-07',
  roster_available: true,
  active_pyq_cards: 6,
  observed_cards: 3,
  unknown_cards: 2,
  stale_cards: 1,
  unassigned_cards: 1,
  remaining_today: 0,
  omitted_groups: 0,
  groups: [
    {
      node_id: 'micro-a',
      title: 'Polity',
      observed_cards: 2,
      incorrect_cards: 1,
      due_incorrect_cards: 1,
      eligible_incorrect_cards: 1
    },
    {
      node_id: 'micro-b',
      title: 'Economy',
      observed_cards: 1,
      incorrect_cards: 1,
      due_incorrect_cards: 1,
      eligible_incorrect_cards: 0
    }
  ]
}

function setup(reply: () => { status: number; body: unknown }): ReturnType<typeof vi.fn> {
  const bridge = vi.fn(async () => reply())
  ;(window as unknown as { jarvis: unknown }).jarvis = { api: bridge }
  render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<WeeklyNextFocus />} />
        <Route path="/today" element={<p>Today route owns review</p>} />
      </Routes>
    </MemoryRouter>
  )
  return bridge
}

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

describe('Weekly next-focus', () => {
  it('shows actual distinct denominators, stale subset and cap-exempt queue cards; navigation only', async () => {
    const bridge = setup(() => ({ status: 200, body: snapshot }))
    expect(bridge).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: /load weekly focus/i }))
    const group = await screen.findByRole('region', { name: /weekly next-focus/i })
    expect(within(group).getByText(/3 of 6 active PYQ cards/i)).toBeInTheDocument()
    expect(
      within(group).getByText(/2 unknown.*1 stale or unbound.*1 without current assignment/i)
    ).toBeInTheDocument()
    expect(within(group).getByText(/not freshly semantically verified/i)).toBeInTheDocument()
    expect(within(group).getByText(/no new distinct-card allowance/i)).toBeInTheDocument()
    const list = within(group).getByRole('list', { name: /observed microthemes/i })
    expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    expect(within(list).getByText(/1 of 2 latest observations incorrect/i)).toBeInTheDocument()
    expect(within(list).getByText(/1 due.*1 admitted today/i)).toBeInTheDocument()
    expect(within(list).getByText(/1 due.*0 admitted today/i)).toBeInTheDocument()
    await userEvent.click(within(group).getByRole('button', { name: /open today/i }))
    expect(await screen.findByText('Today route owns review')).toBeInTheDocument()
    expect(bridge).toHaveBeenCalledTimes(1)
    expect(bridge).toHaveBeenCalledWith({
      method: 'GET',
      path: '/review/next-focus',
      body: undefined
    })
  })

  it('does not retain recommendations after failed refresh or absent roster', async () => {
    let call = 0
    setup(() => {
      call += 1
      if (call === 1) return { status: 200, body: snapshot }
      if (call === 2) return { status: 500, body: null }
      return {
        status: 200,
        body: {
          ...snapshot,
          roster_available: false,
          observed_cards: 0,
          unknown_cards: 0,
          stale_cards: 0,
          unassigned_cards: 6,
          groups: []
        }
      }
    })
    await userEvent.click(screen.getByRole('button', { name: /load weekly focus/i }))
    expect(await screen.findByText('Polity')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /refresh weekly focus/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not load/i)
    expect(screen.queryByText('Polity')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /retry weekly focus/i }))
    expect(await screen.findByText(/loaded ontology unavailable/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /open today/i })).not.toBeInTheDocument()
  })
})

it('switches locale with stable measured evidence and navigation-only action', async () => {
  const bridge = vi.fn(async () => ({ status: 200, body: snapshot }))
  ;(window as unknown as { jarvis: unknown }).jarvis = { api: bridge }
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <MemoryRouter>
      <LocaleProvider locale={locale}>
        <Routes>
          <Route path="/" element={<WeeklyNextFocus />} />
          <Route path="/today" element={<p>Today route owns review</p>} />
        </Routes>
      </LocaleProvider>
    </MemoryRouter>
  )
  const { rerender } = render(view('en'))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Load weekly focus' }))
  })
  expect(screen.getByText(/3 of 6 active PYQ cards/)).toBeVisible()
  rerender(view('hi'))
  expect(screen.getByText(/6 सक्रिय PYQ कार्डों में 3 मापे गए/)).toBeVisible()
  expect(screen.getByText('Polity')).toBeVisible()
  expect(bridge).toHaveBeenCalledTimes(1)
  rerender(view('en'))
  expect(screen.getByText(/3 of 6 active PYQ cards/)).toBeVisible()
  rerender(view('hi'))
  fireEvent.click(screen.getByRole('button', { name: 'पुनरावृत्ति के लिए आज खोलें' }))
  expect(await screen.findByText('Today route owns review')).toBeVisible()
  expect(bridge).toHaveBeenCalledTimes(1)
  expect(bridge).toHaveBeenCalledWith({
    method: 'GET',
    path: '/review/next-focus',
    body: undefined
  })
})
