import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { HorizonCard } from './horizon-card'
import { api } from '../api/client'

vi.mock('../api/client', () => ({ api: vi.fn() }))

it('requires an explicit preview, shows actual metrics and never commits', async () => {
  vi.mocked(api).mockResolvedValue({
    as_of: '2026-12-24',
    exam_date: '2027-01-31',
    calendar_days: 38,
    last_60_starts: '2026-12-02',
    in_last_60: true,
    earlier_available_days: 0,
    final_60_available_days: 6,
    capacity_minutes: 1440,
    due_cards: 11,
    review_remaining_today: 7,
    coverage: [{ id: 'gs', title: 'Polity', percent: null, target_pages: null, verified_pages: 0 }],
    today_preview: null
  })
  const user = userEvent.setup()
  render(<HorizonCard />)
  await user.click(screen.getByRole('button', { name: 'Exam horizon preview' }))
  fireEvent.change(screen.getByLabelText('Exam date'), { target: { value: '2027-01-31' } })
  await user.click(screen.getByRole('checkbox', { name: 'Monday' }))
  expect(api).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Preview horizon' }))
  expect(api).toHaveBeenCalledWith('POST', '/planner/horizon', {
    exam_date: '2027-01-31',
    weekdays: [1],
    free_hours: 4
  })
  expect(await screen.findByText(/1440 min of available capacity/)).toBeVisible()
  expect(screen.getByText(/11 cards currently due/)).toBeVisible()
  expect(screen.getByText(/No configured target/)).toBeVisible()
  expect(screen.getByText(/Final 60 days: prioritize revision and weaker areas/)).toBeVisible()
  expect(screen.getByText(/Final 60 days: 6 available days/)).toBeVisible()
  expect(api).toHaveBeenCalledTimes(1)
})
