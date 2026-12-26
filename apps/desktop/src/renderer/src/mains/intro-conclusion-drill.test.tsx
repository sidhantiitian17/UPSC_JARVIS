import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { IntroConclusionDrill } from './intro-conclusion-drill'

vi.mock('../api/client', async (original) => ({
  ...(await original<typeof import('../api/client')>()),
  api: vi.fn()
}))

const saved = {
  id: 5,
  question_id: 2,
  question_revision: 3,
  prompt: 'Discuss ponds.',
  introduction: 'Ponds store rain for villages.',
  conclusion: 'Councils should protect every pond.',
  rubric: [{ id: 'orientation', title: 'Opening orientation', weight: 25, guide: 'Direct.' }],
  feedback: null,
  created_at: '2026-12-25T00:00:00Z'
}
const withFeedback = {
  ...saved,
  feedback: {
    score: {
      label: 'practice score',
      low: 50,
      high: 75,
      passes: 2,
      criteria: [{ id: 'orientation', title: 'Opening orientation', weight: 25, low: 2, high: 3 }]
    },
    remarks: [
      {
        slot: 'introduction',
        kind: 'strength',
        quote: 'Ponds store rain',
        comment: 'Opens directly on the topic.'
      }
    ],
    notes: [],
    models: ['ollama: test']
  }
}

beforeEach(() => {
  vi.mocked(api).mockReset()
})

it('saves and asks for feedback only on explicit clicks, showing a range', async () => {
  vi.mocked(api).mockImplementation(async (method, path) => {
    if (method === 'POST' && path === '/mains/questions/2/intro-conclusion-drills') return saved
    if (method === 'POST' && path === '/mains/intro-conclusion-drills/5/feedback')
      return withFeedback
    throw new Error(`unexpected ${method} ${path}`)
  })
  const owner = userEvent.setup()
  render(<IntroConclusionDrill questionId={2} revision={3} disabled={false} />)
  await owner.click(screen.getByRole('button', { name: 'Try intro and conclusion drill' }))
  await owner.type(screen.getByLabelText('Two-line introduction'), saved.introduction)
  await owner.type(screen.getByLabelText('Two-line conclusion'), saved.conclusion)
  expect(api).not.toHaveBeenCalled()

  await owner.click(screen.getByRole('button', { name: 'Save this drill' }))
  expect(api).toHaveBeenCalledWith('POST', '/mains/questions/2/intro-conclusion-drills', {
    revision: 3,
    introduction: saved.introduction,
    conclusion: saved.conclusion
  })
  expect(await screen.findByText(/saved on this pc/i)).toBeVisible()
  expect(screen.queryByText(/practice score/i)).not.toBeInTheDocument()

  await owner.click(screen.getByRole('button', { name: 'Get AI feedback' }))
  expect(api).toHaveBeenCalledWith('POST', '/mains/intro-conclusion-drills/5/feedback')
  expect(await screen.findByText(/50 to 75/)).toBeVisible()
  expect(screen.getByText(/practice score/i)).toBeVisible()
  expect(screen.getByText(/opens directly on the topic/i)).toBeVisible()
  expect(document.body.textContent).not.toMatch(/verified/i)
})

it('keeps unsaved scratch work local and discards it on close', async () => {
  const owner = userEvent.setup()
  render(<IntroConclusionDrill questionId={2} revision={3} disabled={false} />)
  await owner.click(screen.getByRole('button', { name: 'Try intro and conclusion drill' }))
  await owner.type(screen.getByLabelText('Two-line introduction'), 'Scratch opening.')
  expect(screen.getByRole('button', { name: 'Save this drill' })).toBeDisabled()
  await owner.click(screen.getByRole('button', { name: 'Close and discard drill' }))
  await owner.click(screen.getByRole('button', { name: 'Try intro and conclusion drill' }))
  expect(screen.getByLabelText('Two-line introduction')).toHaveValue('')
  expect(api).not.toHaveBeenCalled()
})
