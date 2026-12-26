import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { DueSupplementsPanel } from './due-supplements-panel'

const card = {
  card_id: 7,
  question_id: 1,
  revision: 'a'.repeat(64),
  selection_digest: 'b'.repeat(64),
  stem: 'Earlier source question',
  options: ['Alpha', 'Beta', 'Gamma', 'Delta'],
  due: '2026-12-24T00:00:00Z',
  page: 1,
  answered_index: null,
  tier: 1
}
afterEach(() => vi.unstubAllGlobals())

it('separate opt-in due review, no answer leak until answer, explicit rating only', async () => {
  const api = vi
    .fn()
    .mockResolvedValueOnce({ status: 200, body: { scored_count: 10, requested: 2, cards: [card] } })
    .mockResolvedValueOnce({
      status: 200,
      body: {
        answer_receipt: 'c'.repeat(64),
        chosen_index: 0,
        answer_index: 0,
        correct: true,
        explanation: 'From earlier source',
        source_quote: 'Synthetic quote'
      }
    })
    .mockResolvedValueOnce({
      status: 200,
      body: { card_id: 7, due: '2026-12-25T00:00:00Z', interval_days: 1 }
    })
  vi.stubGlobal('jarvis', { api })
  render(<DueSupplementsPanel sessionId={9} />)
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Check related due reviews' }))
  expect(
    await screen.findByText(/10 current-source gate questions · 1 of up to 2/)
  ).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Related due card · source page 1' }))
  expect(screen.queryByText('Synthetic quote')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Alpha' }))
  expect(await screen.findByText('Synthetic quote')).toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByRole('button', { name: 'Rate Good in review' }))
  expect(
    await screen.findByText('Ordinary FSRS review saved. Gate result and XP remain unchanged.')
  ).toBeInTheDocument()
  expect(api.mock.calls.map(([r]) => r.path)).toEqual([
    '/sessions/9/gate/supplements',
    '/sessions/9/gate/supplements/answer',
    '/sessions/9/gate/supplements/rate'
  ])
})

it('interleaved slot loads itself, labels same-subject fill, and stays optional', async () => {
  const api = vi.fn().mockResolvedValueOnce({
    status: 200,
    body: { scored_count: 10, requested: 2, cards: [{ ...card, tier: 2 }] }
  })
  vi.stubGlobal('jarvis', { api })
  render(<DueSupplementsPanel sessionId={9} slot={1} slots={2} />)
  expect(await screen.findByText(/interleaved due review · slot 1 of 2/i)).toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(1)
  expect(
    screen.getByRole('button', { name: /same-subject due card.*source page 1/i })
  ).toBeInTheDocument()
  expect(screen.getByText(/not scored/i)).toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Check related due reviews' })
  ).not.toBeInTheDocument()
})
