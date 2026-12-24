import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { StudyCardPanel } from './study-card-panel'
import { api } from '../api/client'

vi.mock('../api/client', () => ({ api: vi.fn() }))

const chunk = {
  id: 17,
  page: 1,
  ordinal: 0,
  text: 'The plot used 12 units today.',
  char_start: 0,
  char_end: 29
}
const preview = {
  document_id: 1,
  chunk_id: 17,
  page: 1,
  ordinal: 0,
  cards: [],
  source_digest: 'a'.repeat(64),
  schedulable: [
    {
      preview_id: 'b'.repeat(64),
      stem: 'Fill in the blank: The plot used _____ units today.',
      options: ['12', '23', '34', '45'],
      answer_index: 0,
      source_quote: chunk.text
    }
  ]
}

afterEach(() => vi.resetAllMocks())

it('review preview is separate and only explicit save submits the exact selection', async () => {
  vi.mocked(api).mockImplementation(
    async (method) => (method === 'GET' ? preview : { card_id: 3, question_id: 4 }) as never
  )
  const user = userEvent.setup()
  const view = render(<StudyCardPanel documentId={1} chunk={chunk} onClose={() => undefined} />)
  await user.click(await screen.findByRole('button', { name: 'Review schedulable clozes' }))
  const save = screen.getByRole('button', { name: 'Save to review queue' })
  expect(save).toBeDisabled()
  expect(vi.mocked(api).mock.calls.filter((c) => c[0] === 'POST')).toHaveLength(0)
  await user.click(screen.getByRole('checkbox'))
  await user.click(save)
  await waitFor(() =>
    expect(screen.getByText(/Saved to the existing review queue/)).toBeInTheDocument()
  )
  expect(api).toHaveBeenCalledWith('POST', '/library/documents/1/chunks/17/study-cards/save', {
    source_digest: preview.source_digest,
    preview_id: preview.schedulable[0].preview_id,
    confirmed: true
  })
  expect(save).toBeDisabled()
  view.unmount()
  expect(vi.mocked(api).mock.calls.filter((c) => c[0] === 'POST')).toHaveLength(1)
})
