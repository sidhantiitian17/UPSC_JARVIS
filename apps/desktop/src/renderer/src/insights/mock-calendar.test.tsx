import { LocaleProvider } from '../i18n/locale-context'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { MockCalendar } from './mock-calendar'
vi.mock('../api/client', () => ({ api: vi.fn(), ApiError: class extends Error {} }))

describe('mock calendar explicit actions', () => {
  it('uses owner-entered date/time, revision-bound changes and confirmed deletion', async () => {
    const event = {
      id: 'a'.repeat(32),
      title: 'Polity mock',
      kind: 'mock',
      local_date: '2027-01-02',
      local_time: '09:15',
      utc_offset: '+05:30',
      duration_minutes: 90,
      starts_utc: '2027-01-02T03:45:00+00:00'
    }
    const call = vi
      .mocked(api)
      .mockImplementation(async (method) =>
        method === 'GET' || method === 'DELETE'
          ? { revision: 'r1', items: [] }
          : { revision: 'r2', items: [event] }
      )
    render(<MockCalendar />)
    expect(call).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Open mock calendar' }))
    await screen.findByText('No planned events.')
    for (const [name, value] of [
      ['Event title', 'Polity mock'],
      ['Local date', '2027-01-02'],
      ['Local time', '09:15'],
      ['Fixed UTC offset', '+05:30']
    ])
      fireEvent.change(screen.getByLabelText(name), { target: { value } })
    fireEvent.click(screen.getByRole('button', { name: 'Save planned event' }))
    expect(call).toHaveBeenLastCalledWith('POST', '/mock-calendar', {
      title: 'Polity mock',
      kind: 'mock',
      local_date: '2027-01-02',
      local_time: '09:15',
      utc_offset: '+05:30',
      duration_minutes: 90,
      expected_revision: 'r1'
    })
    const edit = await screen.findByRole('button', { name: 'Edit Polity mock' })
    fireEvent.click(edit)
    expect(screen.getByLabelText('Local date')).toHaveValue('2027-01-02')
    fireEvent.change(screen.getByLabelText('Duration (minutes)'), { target: { value: '120' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save event changes' }))
    expect(call).toHaveBeenLastCalledWith(
      'PUT',
      `/mock-calendar/${event.id}`,
      expect.objectContaining({ duration_minutes: 120, expected_revision: 'r2' })
    )
    await screen.findByRole('button', { name: 'Remove Polity mock' })
    fireEvent.click(screen.getByRole('button', { name: 'Remove Polity mock' }))
    expect(call.mock.calls.some(([method]) => method === 'DELETE')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Confirm remove Polity mock' }))
    expect(call).toHaveBeenLastCalledWith('DELETE', `/mock-calendar/${event.id}`, {
      expected_revision: 'r2',
      confirmed: true
    })
    expect(await screen.findByText('No planned events.')).toBeVisible()
  })
})

it('keeps dates, zone, kind and delete confirmation exact across changes of language', async () => {
  const event = {
    id: 'a'.repeat(32),
    title: 'Synthetic mock',
    kind: 'mock',
    local_date: '2027-01-02',
    local_time: '09:15',
    utc_offset: '+05:30',
    duration_minutes: 90,
    starts_utc: '2027-01-02T03:45:00+00:00'
  }
  const call = vi.mocked(api)
  call.mockReset()
  call.mockImplementation(async (method) =>
    method === 'DELETE' ? { revision: 'r2', items: [] } : { revision: 'r1', items: [event] }
  )
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <MockCalendar />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Open mock calendar' }))
  })
  fireEvent.click(screen.getByRole('button', { name: 'Edit Synthetic mock' }))
  rerender(view('hi'))
  expect(screen.getByLabelText('स्थानीय तारीख')).toHaveValue(event.local_date)
  expect(screen.getByLabelText('स्थानीय समय')).toHaveValue(event.local_time)
  expect(screen.getByLabelText('निश्चित UTC ऑफ़सेट')).toHaveValue(event.utc_offset)
  expect(screen.getByLabelText('इवेंट की श्रेणी')).toHaveValue('mock')
  expect(call).toHaveBeenCalledTimes(1)
  rerender(view('en'))
  expect(screen.getByLabelText('Event title')).toHaveValue(event.title)
  fireEvent.click(screen.getByRole('button', { name: 'Remove Synthetic mock' }))
  rerender(view('hi'))
  expect(call).toHaveBeenCalledTimes(1)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Synthetic mock हटाने की पुष्टि करें' }))
  })
  expect(call).toHaveBeenLastCalledWith('DELETE', '/mock-calendar/' + event.id, {
    expected_revision: 'r1',
    confirmed: true
  })
  expect(screen.getByText('कोई नियोजित इवेंट नहीं है।')).toBeVisible()
})
