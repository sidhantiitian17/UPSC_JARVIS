import { render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ReviewQueueCard } from './review-queue'

afterEach(() => {
  Reflect.deleteProperty(window, 'jarvis')
})

function mockApi(status: number, body: unknown): ReturnType<typeof vi.fn> {
  const api = vi.fn(async () => ({ status, body }))
  Object.assign(window, { jarvis: { api } })
  return api
}

it('shows due, reviewed today against the limit, remaining and total cards', async () => {
  const api = mockApi(200, {
    due_now: 7,
    daily_limit: 40,
    reviewed_today: 3,
    remaining_today: 37,
    total_cards: 120
  })
  render(<ReviewQueueCard />)
  expect(await screen.findByText('7 due now')).toBeInTheDocument()
  expect(screen.getByText('3 of 40 reviewed today')).toBeInTheDocument()
  expect(screen.getByText('37 left in today’s limit')).toBeInTheDocument()
  expect(screen.getByText('120 cards in total')).toBeInTheDocument()
  expect(api).toHaveBeenCalledWith({ method: 'GET', path: '/review/stats', body: undefined })
})

it('says there are no revision cards yet', async () => {
  mockApi(200, {
    due_now: 0,
    daily_limit: 40,
    reviewed_today: 0,
    remaining_today: 40,
    total_cards: 0
  })
  render(<ReviewQueueCard />)
  expect(await screen.findByText(/no revision cards yet/i)).toBeInTheDocument()
  expect(screen.queryByText(/due now/i)).not.toBeInTheDocument()
})

it.each([
  [500, null],
  [200, { unexpected: true }]
])('reports status %s with an unreadable body as unavailable', async (status, body) => {
  mockApi(status, body)
  render(<ReviewQueueCard />)
  expect(await screen.findByText(/revision queue counts unavailable/i)).toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})
