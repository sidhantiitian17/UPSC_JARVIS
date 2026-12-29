import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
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

it('switches optional due review locale without reloading, answering or changing the receipt', async () => {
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
    .mockResolvedValueOnce({ status: 200, body: { card_id: 7 } })
  vi.stubGlobal('jarvis', { api })
  const show = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <DueSupplementsPanel sessionId={9} slot={1} slots={2} />
    </LocaleProvider>
  )
  const view = render(show('en'))
  await screen.findByRole('button', { name: 'Related due card · source page 1' })
  view.rerender(show('hi'))
  expect(screen.getByRole('heading', { name: 'बीच में दोहराव · स्लॉट 1 / 2' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'संबंधित दोहराव कार्ड · स्रोत पृष्ठ 1' }))
  expect(screen.getByText('Earlier source question')).toBeInTheDocument()
  expect(screen.queryByText('Synthetic quote')).not.toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Alpha' }))
  expect(await screen.findByText('Synthetic quote')).toBeInTheDocument()
  expect(screen.getByText('From earlier source')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'दोहराव में अच्छा रेट करें' })).toBeInTheDocument()
  view.rerender(show('en'))
  expect(screen.getByText('Synthetic quote')).toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByRole('button', { name: 'Rate Good in review' }))
  expect(
    await screen.findByText('Ordinary FSRS review saved. Gate result and XP remain unchanged.')
  ).toBeInTheDocument()
  view.rerender(show('hi'))
  expect(
    screen.getByText('सामान्य FSRS दोहराव सहेजा गया। जाँच परिणाम और XP नहीं बदले।')
  ).toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(3)
  expect(api.mock.calls[1][0]).toEqual(
    expect.objectContaining({
      path: '/sessions/9/gate/supplements/answer',
      body: {
        card_id: card.card_id,
        revision: card.revision,
        selection_digest: card.selection_digest,
        chosen_index: 0,
        resume: false
      }
    })
  )
  expect(api.mock.calls[2][0]).toEqual(
    expect.objectContaining({
      path: '/sessions/9/gate/supplements/rate',
      body: {
        card_id: card.card_id,
        revision: card.revision,
        selection_digest: card.selection_digest,
        rating: 3,
        answer_receipt: 'c'.repeat(64),
        confirmed: true
      }
    })
  )
})
