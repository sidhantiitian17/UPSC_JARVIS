import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ApiError, api } from '../api/client'
import { EssayCheck } from './essay-check'
import { AnswerEvaluation, type Evaluation } from './evaluation-view'

vi.mock('../api/client', async (original) => ({
  ...(await original<typeof import('../api/client')>()),
  api: vi.fn()
}))

const checked: Evaluation = {
  id: null,
  kind: 'answer',
  attempt_id: 1,
  prompt: 'Discuss ponds.',
  answer: 'Ponds store rain. Councils repaired 40% of them.',
  state: 'checks',
  steps_done: 0,
  steps_total: 0,
  checks: {
    word_count: 8,
    words_min: 120,
    words_max: 165,
    directives: ['discuss'],
    items: [
      {
        dimension: 'introduction',
        status: 'look',
        text: 'It starts here.',
        quote: 'Ponds store rain.'
      },
      {
        dimension: 'word_limit',
        status: 'look',
        text: '8 words; aim for 120 to 165 words.',
        quote: null
      }
    ]
  },
  feedback: null
}
const done: Evaluation = {
  ...checked,
  id: 7,
  state: 'done',
  feedback: {
    score: {
      label: 'practice score',
      low: 42.5,
      median: 55,
      high: 70,
      passes: 3,
      deduction_pct: 0,
      wide: true,
      criteria: [
        { id: 'relevance', title: 'Question focus', weight: 25, low: 2, median: 2, high: 3 }
      ]
    },
    remarks: [
      {
        dimension: 'body',
        kind: 'improve',
        quote: 'Councils repaired',
        comment: 'Name the scheme.'
      }
    ],
    facts: [
      {
        kind: 'figure',
        quote: 'repaired 40% of them',
        text: 'Check this figure against a reliable source.'
      }
    ],
    parts: 1,
    notes: [],
    models: ['ollama: small']
  }
}

beforeEach(() => vi.mocked(api).mockReset())
afterEach(() => vi.useRealTimers())

it('shows the code checks with quotes and sends nothing before a click', async () => {
  vi.mocked(api).mockResolvedValue(checked)
  render(<AnswerEvaluation attemptId={1} disabled={false} />)
  const intro = await screen.findByRole('region', { name: 'Introduction' })
  expect(within(intro).getByText('Ponds store rain.')).toBeVisible()
  expect(screen.queryByRole('region', { name: 'Practice score' })).not.toBeInTheDocument()
  expect(vi.mocked(api).mock.calls).toEqual([['GET', '/mains/evaluations/attempts/1']])
})

it('follows a running evaluation and shows the range, remarks and doubted facts', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  let reads = 0
  vi.mocked(api).mockImplementation(async (method, path) => {
    if (method === 'POST') return { ...checked, id: 7, state: 'running', steps_total: 4 }
    if (path === '/mains/evaluations/attempts/1') return checked
    reads += 1
    if (reads === 1) throw new ApiError(500, null) // one failed read must not end the wait
    return done
  })
  const owner = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
  render(<AnswerEvaluation attemptId={1} disabled={false} />)
  await owner.click(await screen.findByRole('button', { name: 'Get AI feedback' }))
  expect(await screen.findByText(/step 1 of 4/)).toBeVisible()
  expect(screen.getByRole('button', { name: 'Get AI feedback' })).toBeDisabled()
  await act(() => vi.advanceTimersByTimeAsync(2100))
  await act(() => vi.advanceTimersByTimeAsync(2100))

  const score = await screen.findByRole('region', { name: 'Practice score' })
  expect(score).toHaveTextContent('42.5 to 70 out of 100 · practice score')
  expect(score).toHaveTextContent('Middle value 55, from 3 separate readings')
  expect(score).toHaveTextContent('not a UPSC mark')
  expect(score).toHaveTextContent('readings differ a lot')
  expect(screen.getByRole('region', { name: 'Body' })).toHaveTextContent('Name the scheme.')
  expect(screen.getByRole('region', { name: 'Facts to verify' })).toHaveTextContent(
    'AI is not sure. Check this figure against a reliable source.repaired 40% of them'
  )
  expect(reads).toBe(2)
})

it('says why there is no AI feedback and keeps the checks', async () => {
  const reason = 'Study AI is switched off in Settings.'
  const off = {
    ...done,
    feedback: {
      ...done.feedback!,
      score: null,
      remarks: [],
      facts: [],
      models: [],
      notes: [reason]
    }
  }
  vi.mocked(api).mockImplementation(async (method) => (method === 'POST' ? off : checked))
  render(<AnswerEvaluation attemptId={1} disabled={false} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Get AI feedback' }))
  expect(await screen.findByText(reason)).toBeVisible()
  expect(screen.getByText('It starts here.')).toBeVisible()
  expect(screen.queryByRole('region', { name: 'Practice score' })).not.toBeInTheDocument()
})

it('shows a refusal and a cut-short run in plain words', async () => {
  vi.mocked(api).mockImplementation(async (method) => {
    if (method === 'POST') throw new ApiError(409, { detail: 'Another answer is being checked.' })
    return { ...checked, id: 7, state: 'stopped' }
  })
  render(<AnswerEvaluation attemptId={1} disabled={false} />)
  expect(await screen.findByText(/did not finish/)).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Get AI feedback again' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Another answer is being checked.')
})

it('checks an essay from a finished paper, then deletes it after a second press', async () => {
  const essay: Evaluation = { ...checked, id: 3, kind: 'essay', attempt_id: null, prompt: 'Rivers' }
  let list = [
    { id: 3, prompt: 'Rivers', words: 8, created_at: '2026-12-25T00:00:00+00:00', median: null }
  ]
  vi.mocked(api).mockImplementation(async (method, path) => {
    if (path === '/mains/non-gs-papers')
      return [
        { id: 'p1', paper: 'essay', status: 'finished', started_ms: 0 },
        { id: 'p2', paper: 'sociology-i', status: 'finished', started_ms: 0 },
        { id: 'p3', paper: 'essay', status: 'timed', started_ms: 0 }
      ]
    if (path === '/mains/non-gs-papers/p1')
      return {
        slots: [
          { slot_index: 0, prompt: 'Rivers', answer: essay.answer },
          { slot_index: 1, prompt: 'Skipped', answer: '' }
        ]
      }
    if (method === 'DELETE') list = []
    if (method === 'POST') return essay
    return { essays: list }
  })
  const owner = userEvent.setup()
  render(<EssayCheck />)
  await owner.click(screen.getByRole('button', { name: 'Use an essay from a finished paper' }))
  const found = await screen.findByRole('list', { name: 'Essays from finished papers' })
  await owner.click(within(found).getByRole('button', { name: /Rivers/ }))
  expect(screen.getByLabelText('Your essay')).toHaveValue(essay.answer)
  await owner.click(screen.getByRole('button', { name: 'Save and check essay' }))
  expect(api).toHaveBeenCalledWith('POST', '/mains/evaluations/essays', {
    prompt: 'Rivers',
    answer: essay.answer
  })
  const feedback = await screen.findByRole('region', { name: 'Essay feedback' })
  expect(within(feedback).getByText('It starts here.')).toBeVisible()

  await owner.type(screen.getByLabelText('Your essay'), ' More.')
  expect(screen.getByRole('button', { name: 'Get AI feedback' })).toBeDisabled()

  await owner.click(screen.getByRole('button', { name: 'Delete this essay' }))
  expect(vi.mocked(api).mock.calls.some(([method]) => method === 'DELETE')).toBe(false)
  await owner.click(screen.getByRole('button', { name: 'Yes, delete' }))
  expect(api).toHaveBeenCalledWith('DELETE', '/mains/evaluations/3')
  expect(screen.queryByRole('region', { name: 'Essay feedback' })).not.toBeInTheDocument()
  expect(screen.getByLabelText('Your essay')).toHaveValue(`${essay.answer} More.`)
})
