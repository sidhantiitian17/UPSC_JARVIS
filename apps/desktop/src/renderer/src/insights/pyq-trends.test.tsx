import { LocaleProvider } from '../i18n/locale-context'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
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

const region = (): Promise<HTMLElement> => screen.findByRole('region', { name: 'PYQ tags by year' })

const row = (
  id: string,
  title: string,
  counts: Record<string, number>,
  total: number,
  share: number,
  level: 'topic' | 'subject' = 'topic'
): object => ({
  id,
  title,
  level,
  subject_title: level === 'topic' ? 'Polity & Constitution' : null,
  counts_by_year: counts,
  total,
  share_pct: share
})

const report = {
  level: 'topic',
  years: [2022, 2023],
  rows: [
    row('t1', 'Federalism', { '2022': 3, '2023': 0.5 }, 3.5, 78),
    row('s1', 'Indian Economy', { '2023': 1 }, 1, 22, 'subject')
  ],
  tagged_questions: 5,
  questions_with_text: 10,
  tagged_pct: 50
}

it('charts accepted-tag counts per topic and year with the sample size and a table view', async () => {
  const api = mockApi(200, report)
  render(<PyqTrendsCard />)
  const card = await region()
  expect(
    await within(card).findByText(/5 of 10 readable questions have accepted tags \(50%\)/i)
  ).toBeInTheDocument()
  expect(within(card).getByText(/not official weightage/i)).toBeInTheDocument()
  const chart = within(card).getByRole('figure', { name: 'Topic by year chart' })
  expect(within(chart).getByLabelText('Federalism, 2022: 3')).toBeInTheDocument()
  expect(within(chart).getByLabelText('Indian Economy, 2022: 0')).toBeInTheDocument()
  expect(within(card).queryByRole('table')).not.toBeInTheDocument()
  await userEvent.click(within(card).getByRole('button', { name: 'Show table' }))
  const rows = within(
    within(card).getByRole('table', { name: 'Questions per topic and year' })
  ).getAllByRole('row')
  expect(rows).toHaveLength(3)
  expect(
    within(rows[2])
      .getAllByRole('cell')
      .map((c) => c.textContent)
  ).toEqual(['Indian Economy', '0', '1', '1', '22%'])
  expect(api).toHaveBeenCalledWith({ method: 'GET', path: '/pyq/topic-trends', body: undefined })
})

it('says when only subject-level tags exist', async () => {
  mockApi(200, { ...report, level: 'subject', rows: [report.rows[1]] })
  render(<PyqTrendsCard />)
  expect(await screen.findByText(/no topic-level tags yet/i)).toBeInTheDocument()
})

it('says there are no accepted tags yet instead of showing an empty chart', async () => {
  mockApi(200, {
    level: 'subject',
    years: [],
    rows: [],
    tagged_questions: 0,
    questions_with_text: 0,
    tagged_pct: null
  })
  render(<PyqTrendsCard />)
  expect(await screen.findByText(/no accepted tags yet/i)).toBeInTheDocument()
  expect(screen.queryByRole('table')).not.toBeInTheDocument()
  expect(screen.queryByRole('figure')).not.toBeInTheDocument()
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

it('keeps accepted source labels and count cells while changing chart controls between languages', async () => {
  const api = mockApi(200, report)
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <PyqTrendsCard />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  await screen.findByLabelText('Federalism, 2022: 3')
  rerender(view('hi'))
  fireEvent.click(screen.getByRole('button', { name: 'तालिका दिखाएँ' }))
  const table = screen.getByRole('table', { name: 'टॉपिक और वर्ष के अनुसार प्रश्न' })
  expect(within(table).getByText('Federalism')).toBeVisible()
  expect(within(table).getByRole('cell', { name: '0.5' })).toBeVisible()
  rerender(view('en'))
  expect(screen.getByRole('table', { name: 'Questions per topic and year' })).toBeVisible()
  expect(api).toHaveBeenCalledTimes(1)
})
