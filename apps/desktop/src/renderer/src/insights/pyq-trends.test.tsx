import { render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PyqTrendsCard } from './pyq-trends'

afterEach(() => {
  Reflect.deleteProperty(window, 'jarvis')
})

function mockApi(status: number, body: unknown): ReturnType<typeof vi.fn> {
  const api = vi.fn(async () => ({ status, body }))
  Object.assign(window, { jarvis: { api } })
  return api
}

const region = (): Promise<HTMLElement> =>
  screen.findByRole('region', { name: 'PYQ tags by year' })

it('shows accepted-tag counts per subject and year with the tagged coverage', async () => {
  const api = mockApi(200, {
    years: [2022, 2023],
    subjects: [
      {
        id: 'gs2.polity',
        title: 'Constitution and Polity',
        counts_by_year: { '2022': 3, '2023': 0.5 },
        total: 3.5,
        share_pct: 78
      },
      {
        id: 'gs3.economy',
        title: 'Indian Economy',
        counts_by_year: { '2023': 1 },
        total: 1,
        share_pct: 22
      }
    ],
    tagged_questions: 5,
    questions_with_text: 10,
    tagged_pct: 50
  })
  render(<PyqTrendsCard />)
  const card = await region()
  expect(
    await within(card).findByText(/5 of 10 readable questions have accepted tags \(50%\)/i)
  ).toBeInTheDocument()
  expect(within(card).getByText(/not official weightage/i)).toBeInTheDocument()
  const rows = within(
    within(card).getByRole('table', { name: 'Questions per subject and year' })
  ).getAllByRole('row')
  expect(rows).toHaveLength(3)
  expect(within(rows[0]).getByText('2022')).toBeInTheDocument()
  const cells = within(rows[2])
    .getAllByRole('cell')
    .map((c) => c.textContent)
  expect(cells).toEqual(['Indian Economy', '0', '1', '1', '22%'])
  expect(api).toHaveBeenCalledWith({ method: 'GET', path: '/pyq/trends', body: undefined })
})

it('says there are no accepted tags yet instead of showing an empty table', async () => {
  mockApi(200, {
    years: [],
    subjects: [],
    tagged_questions: 0,
    questions_with_text: 0,
    tagged_pct: null
  })
  render(<PyqTrendsCard />)
  expect(await screen.findByText(/no accepted tags yet/i)).toBeInTheDocument()
  expect(screen.queryByRole('table')).not.toBeInTheDocument()
})

it.each([
  [500, null],
  [200, { unexpected: true }]
])('reports status %s with an unreadable body as unavailable', async (status, body) => {
  mockApi(status, body)
  render(<PyqTrendsCard />)
  expect(await screen.findByText(/tag inventory unavailable/i)).toBeInTheDocument()
  expect(screen.queryByRole('table')).not.toBeInTheDocument()
})
