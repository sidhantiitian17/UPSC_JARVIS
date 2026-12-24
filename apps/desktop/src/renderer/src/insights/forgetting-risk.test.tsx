import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ForgettingRisk } from './forgetting-risk'

afterEach(() => {
  Reflect.deleteProperty(window, 'jarvis')
})

it('distinguishes modeled estimates, unknown, due, and no-card nodes', async () => {
  const api = vi.fn(async () => ({
    status: 200,
    body: {
      as_of: '2027-01-01T00:00:00+00:00',
      target_retention: 0.9,
      total_cards: 3,
      nodes_without_cards: 12,
      groups: [
        {
          node_id: 'topic',
          title: 'Fixture topic',
          node_reviewed: false,
          cards: 2,
          modeled: 1,
          unknown: 1,
          due_now: 2,
          below_target: 1,
          mean_retrievability: 0.75
        },
        {
          node_id: null,
          title: 'Unassigned',
          node_reviewed: null,
          cards: 1,
          modeled: 0,
          unknown: 1,
          due_now: 0,
          below_target: 0,
          mean_retrievability: null
        }
      ]
    }
  }))
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  render(<ForgettingRisk />)
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Load retention estimates' }))
  expect(await screen.findByText('Fixture topic')).toBeInTheDocument()
  expect(screen.getByText(/75% modeled mean/)).toBeInTheDocument()
  expect(screen.getByText(/No modeled estimate/)).toBeInTheDocument()
  expect(screen.getByText(/12 syllabus nodes have no eligible cards/)).toBeInTheDocument()
  expect(screen.getByText(/not syllabus mastery/i)).toBeInTheDocument()
})
