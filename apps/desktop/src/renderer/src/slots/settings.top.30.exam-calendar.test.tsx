import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import ExamCalendarCard from './settings.top.30.exam-calendar'

const official = {
  year: 2027,
  form_opens: '2027-01-13',
  form_closes: '2027-02-02',
  prelims: '2027-05-23',
  mains: '2027-08-20',
  source: 'https://upsc.gov.in/calendar.pdf',
  as_on: '2026-05-20'
}
const dates = {
  year: 2027,
  form_opens: '2027-01-13',
  form_closes: '2027-02-02',
  prelims: '2027-05-23',
  mains: '2027-08-20'
}
type Request = { method: string; path: string; body?: Record<string, unknown> }
let calendar: Record<string, unknown>
let failing = false
const api = vi.fn(async ({ method, body, path }: Request) => {
  if (method !== 'GET' && failing) return { status: 422, body: { detail: 'order' } }
  if (method === 'DELETE') calendar = { ...calendar, saved: null }
  if (method === 'PUT' && path === '/exam-calendar')
    calendar = {
      ...calendar,
      saved: {
        ...dates,
        reminders: body?.reminders,
        form_done: false,
        confirmed_at: '2026-12-27T10:00:00Z'
      }
    }
  if (path === '/exam-calendar/form')
    calendar = { ...calendar, saved: { ...(calendar.saved as object), form_done: body?.done } }
  return { status: 200, body: calendar }
})
const puts = (): Request[] => api.mock.calls.map(([r]) => r).filter((r) => r.method !== 'GET')

beforeEach(() => {
  calendar = { official, saved: null, exam_date: null }
  failing = false
  api.mockClear()
  vi.stubGlobal('jarvis', { api })
})
afterEach(() => vi.unstubAllGlobals())

it('shows the official dates with their source and saves nothing by itself', async () => {
  render(<ExamCalendarCard />)
  expect(await screen.findByLabelText('Form opens')).toHaveValue('2027-01-13')
  expect(screen.getByText(official.source)).toBeInTheDocument()
  expect(screen.getByLabelText(/exam date in the planner/)).not.toBeChecked()
  expect(puts()).toEqual([])
})

it('confirms corrected dates, then notes that the form is filled', async () => {
  const user = userEvent.setup()
  render(<ExamCalendarCard />)
  fireEvent.change(await screen.findByLabelText('Last day for the form'), {
    target: { value: '2027-02-05' }
  })
  await user.click(screen.getByRole('button', { name: 'Confirm these dates' }))
  await user.click(await screen.findByLabelText('I have filled the form'))
  expect(puts().map((r) => r.body)).toEqual([
    {
      ...dates,
      form_closes: '2027-02-05',
      reminders: true,
      use_as_exam_date: false,
      confirmed: true
    },
    { done: true }
  ])
  await user.click(screen.getByRole('button', { name: 'Remove these dates' }))
  await waitFor(() => expect(screen.queryByLabelText('I have filled the form')).toBeNull())
})

it('says so when the dates are refused, and keeps what was typed', async () => {
  const user = userEvent.setup()
  failing = true
  render(<ExamCalendarCard />)
  fireEvent.change(await screen.findByLabelText('Mains begins'), {
    target: { value: '2027-01-01' }
  })
  await user.click(screen.getByRole('button', { name: 'Confirm these dates' }))
  expect(await screen.findByRole('status')).toHaveTextContent('Could not save')
  expect(screen.getByLabelText('Mains begins')).toHaveValue('2027-01-01')
})
