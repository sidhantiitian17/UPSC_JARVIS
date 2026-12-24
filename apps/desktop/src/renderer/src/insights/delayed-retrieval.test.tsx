import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { DelayedRetrieval } from './delayed-retrieval'

vi.mock('../api/client', () => ({ api: vi.fn() }))

it('loads objective counts only on request, distinguishes missing observations from correctness', async () => {
  const call = vi.mocked(api).mockResolvedValue({
    observed_first_responses: 4,
    unmeasured_interval: 1,
    cohorts: [
      { min_delay_days: 1, total: 3, correct: 2 },
      { min_delay_days: 7, total: 0, correct: 0 }
    ],
    interpretation: 'Cohorts overlap. This is not exam accuracy.'
  })
  render(<DelayedRetrieval />)
  expect(call).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Load delayed retrieval' }))
  expect(await screen.findByText('2 of 3 objectively correct')).toBeVisible()
  expect(screen.getByText('0 of 0 objectively correct')).toBeVisible()
  expect(screen.getByText('No qualifying observations yet.')).toBeVisible()
  expect(screen.getByText('Cohorts overlap. This is not exam accuracy.')).toBeVisible()
  expect(call).toHaveBeenCalledExactlyOnceWith('GET', '/review/delayed-retrieval')
})
