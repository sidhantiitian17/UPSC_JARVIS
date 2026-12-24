import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppRoutes } from '../routes'

const criteria = [
  ['relevance', 'Question focus', 25],
  ['analysis', 'Reasoning and balance', 25],
  ['evidence', 'Evidence and accuracy', 20],
  ['structure', 'Structure', 15],
  ['expression', 'Clarity and presentation', 10],
  ['conclusion', 'Conclusion', 5]
] as const

function setup(): ReturnType<typeof vi.fn> {
  let rubric = {
    revision: 0,
    schema_version: 1,
    label: 'Practice rubric',
    criteria: criteria.map(([id, title, weight]) => ({
      id,
      title,
      weight,
      guide: 'Try an example.'
    }))
  }
  const api = vi.fn(async (req: { method: string; path: string; body?: unknown }) => {
    if (req.path !== '/mains/rubric') return { status: 404, body: null }
    if (req.method === 'PUT') {
      const { revision, weights } = req.body as {
        revision: number
        weights: Record<string, number>
      }
      rubric = {
        ...rubric,
        revision: revision + 1,
        criteria: rubric.criteria.map((criterion) => ({
          ...criterion,
          weight: weights[criterion.id] as (typeof criteria)[number][2]
        }))
      }
    }
    return { status: 200, body: rubric }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = {
    platform: 'test',
    api,
    status: async () => ({ ready: true })
  }
  render(
    <MemoryRouter initialEntries={['/mains']}>
      <AppRoutes />
    </MemoryRouter>
  )
  return api
}

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

describe('Mains practice rubric', () => {
  it('opens the authenticated rubric editor on the Mains route and saves a valid revision', async () => {
    const api = setup()
    expect(await screen.findByRole('heading', { name: 'Practice rubric' })).toBeInTheDocument()
    expect(screen.getByText(/not official UPSC marking/i)).toBeInTheDocument()
    const owner = userEvent.setup()
    const first = screen.getByRole('spinbutton', { name: 'Question focus' })
    const second = screen.getByRole('spinbutton', { name: 'Reasoning and balance' })
    await owner.clear(first)
    await owner.type(first, '26')
    expect(screen.getByRole('button', { name: 'Save rubric' })).toBeDisabled()
    await owner.clear(second)
    await owner.type(second, '24')
    await owner.click(screen.getByRole('button', { name: 'Save rubric' }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith({
        method: 'PUT',
        path: '/mains/rubric',
        body: {
          revision: 0,
          weights: {
            relevance: 26,
            analysis: 24,
            evidence: 20,
            structure: 15,
            expression: 10,
            conclusion: 5
          }
        }
      })
    )
    expect(await screen.findByText(/rubric saved/i)).toBeInTheDocument()
  })
})
