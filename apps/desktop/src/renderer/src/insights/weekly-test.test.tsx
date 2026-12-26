import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TimerProvider } from '../timer/timer-context'
import { WeeklyTest } from './weekly-test'

const OPEN = {
  id: 1,
  iso_year: 2026,
  iso_week: 52,
  week_key: '2026-W52',
  week_start: '2026-12-21',
  target: 30,
  total: 2,
  shortfall: 28,
  complete: false,
  message:
    'Only 2 of 30 questions are available from your recorded pools; no filler questions were generated.',
  pools: { due: 1, verified: 1 },
  draft_answers: [{ question_id: 11, chosen_index: 0 }],
  status: 'open',
  created_at: '2026-12-25T12:00:00+00:00',
  submitted_at: null,
  result: null,
  items: [
    {
      position: 0,
      question_id: 11,
      pool: 'due',
      source: 'generated',
      subject: 'gs2.polity',
      stem: 'Due question?',
      options: ['Alpha', 'Beta'],
      chosen_index: null,
      correct: null,
      answer_index: null,
      excluded: false,
      explanation: null,
      source_quote: null
    },
    {
      position: 1,
      question_id: 12,
      pool: 'verified',
      source: 'pyq',
      subject: 'unknown',
      stem: 'Source-checked stem?',
      options: ['Gamma', 'Delta'],
      chosen_index: null,
      correct: null,
      answer_index: null,
      excluded: false,
      explanation: null,
      source_quote: null
    }
  ]
}

const SUBMITTED = {
  ...OPEN,
  status: 'submitted',
  submitted_at: '2026-12-25T12:05:00+00:00',
  result: { correct: 1, total: 2, answered: 1, skipped: 1, excluded: 0 },
  items: OPEN.items.map((item, index) => ({
    ...item,
    chosen_index: index === 0 ? 1 : null,
    correct: index === 0 ? true : null,
    answer_index: 1,
    explanation: `Explanation ${index + 1}`,
    source_quote: ''
  }))
}

function setup(): ReturnType<typeof vi.fn> {
  const api = vi.fn(async ({ method, path, body }: { method: string; path: string; body?: { answers: unknown } }) => {
    if (method === 'GET' && path === '/review/weekly-test') return { status: 200, body: OPEN }
    if (method === 'PUT' && path === '/review/weekly-test/draft')
      return { status: 200, body: { ...OPEN, draft_answers: body?.answers ?? [] } }
    if (method === 'POST' && path === '/review/weekly-test/submit')
      return { status: 200, body: SUBMITTED }
    return { status: 404, body: null }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = { platform: 'test', api }
  render(
    <MemoryRouter>
      <TimerProvider>
        <WeeklyTest />
      </TimerProvider>
    </MemoryRouter>
  )
  return api
}

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

describe('Weekly consolidation test', () => {
  it('opens lazily, states the shortfall honestly, submits once and shows the stored result', async () => {
    const api = setup()
    const user = userEvent.setup()
    // Nothing is created just by viewing Insights: the test opens on request.
    expect(api.mock.calls.filter(([req]) => req.path.includes('weekly-test'))).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: /open this week/i }))
    const panel = screen.getByRole('region', { name: /weekly consolidation test/i })
    expect(await within(panel).findByText(/only 2 of 30/i)).toBeVisible()
    expect(within(panel).getByText(/no filler questions were generated/i)).toBeVisible()
    expect(within(panel).getByText(/2026-W52/)).toBeVisible()
    // Honest pool label: source-checked, never "verified question".
    expect(within(panel).getByText(/1 source-checked/)).toBeVisible()
    expect(within(panel).queryByText(/verified question/i)).not.toBeInTheDocument()
    // Legend carries the stem so each radio group is named by its question.
    expect(within(panel).getByRole('group', { name: /due question/i })).toBeVisible()
    expect(
      within(panel).getByRole('group', { name: /source-checked question.*source-checked stem/i })
    ).toBeVisible()
    // Focus moves to the heading on open; draft answer is restored.
    expect(within(panel).getByRole('heading', { name: /weekly consolidation test/i })).toHaveFocus()
    expect(within(panel).getByRole('radio', { name: 'Alpha' })).toBeChecked()
    expect(within(panel).queryByText(/explanation 1/i)).not.toBeInTheDocument()
    await user.click(within(panel).getByRole('radio', { name: 'Beta' }))
    // Changing an answer persists the draft on the sidecar.
    expect(api).toHaveBeenCalledWith({
      method: 'PUT',
      path: '/review/weekly-test/draft',
      body: { answers: [{ question_id: 11, chosen_index: 1 }] }
    })
    await user.click(within(panel).getByRole('button', { name: /submit weekly test/i }))
    expect(await within(panel).findByText(/1 of 2 correct/i)).toBeVisible()
    expect(within(panel).getByText(/1 answered · 1 skipped/i)).toBeVisible()
    expect(within(panel).getByText(/saved explanation \(unreviewed\): explanation 1/i)).toBeVisible()
    expect(within(panel).getByText(/1 of 2 correct/i)).toHaveFocus()
    expect(
      within(panel).queryByRole('button', { name: /submit weekly test/i })
    ).not.toBeInTheDocument()
    const posts = api.mock.calls.filter(([req]) => req.method === 'POST')
    expect(posts).toHaveLength(1)
    expect(posts[0][0].body).toEqual({ answers: [{ question_id: 11, chosen_index: 1 }] })
  })
})
