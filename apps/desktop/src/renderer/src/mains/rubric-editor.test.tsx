import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RubricEditor } from './rubric-editor'

const criteria = [
  ['relevance', 'Question focus', 25],
  ['analysis', 'Reasoning and balance', 25],
  ['evidence', 'Evidence and accuracy', 20],
  ['structure', 'Structure', 15],
  ['expression', 'Clarity and presentation', 10],
  ['conclusion', 'Conclusion', 5]
] as const

function setup(load: Promise<void>): ReturnType<typeof vi.fn> {
  let rubric = {
    revision: 0,
    late_penalty_pct: 0,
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
    if (req.method === 'GET') await load
    if (!['/mains/rubric', '/mains/rubric/preview'].includes(req.path))
      return { status: 404, body: null }
    if (req.method === 'PUT' || req.method === 'POST') {
      const { revision, weights, late_penalty_pct } = req.body as {
        revision: number
        weights: Record<string, number>
        late_penalty_pct: number
      }
      const proposed = {
        ...rubric,
        revision: req.method === 'PUT' ? revision + 1 : revision,
        late_penalty_pct,
        criteria: rubric.criteria.map((criterion) => ({
          ...criterion,
          weight: weights[criterion.id] as (typeof criteria)[number][2]
        }))
      }
      if (req.method === 'POST') return { status: 200, body: proposed }
      rubric = proposed
    }
    return { status: 200, body: rubric }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = {
    platform: 'test',
    api,
    status: async () => ({ ready: true })
  }
  render(<RubricEditor />)
  return api
}

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

describe('Mains practice rubric', () => {
  it('previews the explicit local rubric and saves a valid revision', async () => {
    let finishLoad!: () => void
    const load = new Promise<void>((resolve) => {
      finishLoad = resolve
    })
    const api = setup(load)
    expect(await screen.findByRole('heading', { name: 'Practice rubric' })).toBeInTheDocument()
    expect(screen.getByText(/not official UPSC marking/i)).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Loading practice rubric')
    finishLoad()
    const owner = userEvent.setup()
    const first = await screen.findByRole('spinbutton', { name: 'Question focus' })
    const second = screen.getByRole('spinbutton', { name: 'Reasoning and balance' })
    await owner.clear(first)
    await owner.type(first, '26')
    expect(screen.getByRole('button', { name: 'Save rubric' })).toBeDisabled()
    await owner.clear(second)
    await owner.type(second, '24')
    const penalty = screen.getByRole('spinbutton', { name: 'Late submission deduction (%)' })
    await owner.clear(penalty)
    await owner.type(penalty, '10')
    await owner.click(screen.getByRole('button', { name: 'Preview rubric' }))
    expect(await screen.findByText(/late deduction: 10 percentage points/i)).toBeInTheDocument()
    expect(api.mock.calls.some(([req]) => req.method === 'PUT')).toBe(false)
    await owner.click(screen.getByRole('button', { name: 'Save rubric' }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith({
        method: 'PUT',
        path: '/mains/rubric',
        body: {
          revision: 0,
          late_penalty_pct: 10,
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
