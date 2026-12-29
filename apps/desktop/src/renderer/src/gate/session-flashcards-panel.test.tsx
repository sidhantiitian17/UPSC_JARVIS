import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { SessionFlashcardsPanel } from './session-flashcards-panel'

const example = {
  session_id: 3,
  document_id: 7,
  range_digest: 'a'.repeat(64),
  first_page: 1,
  last_page: 2,
  cards: [1, 2, 3].map((n) => ({
    preview_id: String(n).repeat(64),
    stem: `Read source sentence ${n} with _____ blank`,
    options: ['12', '23', '34', '45'],
    answer_index: 1,
    source_quote: `Owner fictional source ${n} had 23 units in its chosen passage.`,
    chunk_id: n,
    page: n === 3 ? 2 : 1,
    ordinal: n - 1,
    already_enrolled: n === 2
  }))
}

function setup(saveStatus = 200, initial: unknown = example): ReturnType<typeof vi.fn> {
  const bridge = vi.fn(async ({ method }: { method: string }) =>
    method === 'GET'
      ? { status: 200, body: initial }
      : {
          status: saveStatus,
          body:
            saveStatus === 200
              ? { card_id: 99, question_id: 42 }
              : { detail: 'The original reading range receipt no longer matches.' }
        }
  )
  ;(window as unknown as { jarvis: unknown }).jarvis = { api: bridge }
  render(<SessionFlashcardsPanel sessionId={3} />)
  return bridge
}

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

it('loads only on explicit request and saves exactly one individually reviewed card', async () => {
  const bridge = setup()
  expect(bridge).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: /preview session flashcards/i }))
  const cards = await screen.findByRole('list', { name: /source-proven flashcard proposals/i })
  const items = within(cards).getAllByRole('listitem')
  expect(items).toHaveLength(3)
  expect(within(items[0]).getByText(/recorded answer: 23/i)).toBeInTheDocument()
  expect(within(items[1]).getByText(/already in review/i)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Save flashcard 1' })).toBeDisabled()
  await userEvent.click(screen.getByRole('checkbox', { name: 'Confirm flashcard 1' }))
  await userEvent.click(screen.getByRole('button', { name: 'Save flashcard 1' }))
  expect(await within(items[0]).findByText(/in review · card 99/i)).toBeInTheDocument()
  expect(bridge).toHaveBeenCalledTimes(2)
  expect(bridge).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/sessions/3/flashcards/save',
    body: { range_digest: 'a'.repeat(64), preview_id: '1'.repeat(64), confirmed: true }
  })
  expect(screen.getByRole('button', { name: 'Save flashcard 1' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Save flashcard 2' })).toBeDisabled()
})

it('invalidates all previews and consents after a stale save', async () => {
  const bridge = setup(409)
  await userEvent.click(screen.getByRole('button', { name: /preview session flashcards/i }))
  await screen.findByRole('list', { name: /source-proven flashcard proposals/i })
  await userEvent.click(screen.getByRole('checkbox', { name: 'Confirm flashcard 2' }))
  await userEvent.click(screen.getByRole('button', { name: 'Save flashcard 2' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/receipt no longer matches/i)
  expect(
    screen.queryByRole('list', { name: /source-proven flashcard proposals/i })
  ).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: /preview session flashcards/i }))
  await screen.findByRole('list', { name: /source-proven flashcard proposals/i })
  expect(screen.getByRole('checkbox', { name: 'Confirm flashcard 2' })).not.toBeChecked()
  expect(bridge).toHaveBeenCalledTimes(3)
})

it('refuses a malformed or foreign preview with no enrollment controls', async () => {
  const bridge = setup(200, { ...example, session_id: 4 })
  await userEvent.click(screen.getByRole('button', { name: /preview session flashcards/i }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/invalid session flashcard preview/i)
  expect(screen.queryByRole('button', { name: 'Save flashcard 1' })).not.toBeInTheDocument()
  expect(bridge).toHaveBeenCalledTimes(1)
})

it('accepts a one-card batch', async () => {
  setup(200, { ...example, cards: example.cards.slice(0, 1) })
  await userEvent.click(screen.getByRole('button', { name: /preview session flashcards/i }))
  const cards = await screen.findByRole('list', { name: /source-proven flashcard proposals/i })
  expect(within(cards).getAllByRole('listitem')).toHaveLength(1)
  expect(screen.getByRole('button', { name: 'Save flashcard 1' })).toBeInTheDocument()
})

it('requests only on explicit local AI selection and still requires individual confirmation', async () => {
  const bridge = vi.fn(async ({ method, path }: { method: string; path: string }) =>
    method === 'GET'
      ? { status: 200, body: example }
      : path.endsWith('/suggest')
        ? { status: 200, body: { ...example, selection: 'local_ai', cards: [example.cards[1]] } }
        : { status: 200, body: { card_id: 99, question_id: 42 } }
  )
  ;(window as unknown as { jarvis: unknown }).jarvis = { api: bridge }
  render(<SessionFlashcardsPanel sessionId={3} />)
  expect(screen.queryByRole('button', { name: /use local AI/i })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: /preview session flashcards/i }))
  await screen.findByRole('list', { name: /source-proven flashcard proposals/i })
  expect(bridge).toHaveBeenCalledTimes(1)
  expect(screen.getByText(/only the checked source clozes/i)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: /use local AI/i }))
  expect(await screen.findByText(/selected by local AI/i)).toBeInTheDocument()
  expect(screen.getByText(example.cards[1].source_quote)).toBeInTheDocument()
  expect(screen.queryByText(example.cards[0].source_quote)).not.toBeInTheDocument()
  expect(bridge).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/sessions/3/flashcards/suggest',
    body: {
      range_digest: example.range_digest,
      preview_ids: example.cards.map((card) => card.preview_id),
      confirmed: true
    }
  })
  expect(screen.getByRole('button', { name: 'Save flashcard 1' })).toBeDisabled()
  await userEvent.click(screen.getByRole('checkbox', { name: 'Confirm flashcard 1' }))
  await userEvent.click(screen.getByRole('button', { name: 'Save flashcard 1' }))
  expect(await screen.findByText(/in review · card 99/i)).toBeInTheDocument()
  expect(bridge).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/sessions/3/flashcards/save',
    body: {
      range_digest: example.range_digest,
      preview_id: example.cards[1].preview_id,
      confirmed: true
    }
  })
})

it('rejects a suggestion that changes a checked source field', async () => {
  const bridge = vi.fn(async ({ method }: { method: string }) => ({
    status: 200,
    body:
      method === 'GET'
        ? example
        : {
            ...example,
            selection: 'local_ai',
            cards: [{ ...example.cards[0], source_quote: 'Invented text' }]
          }
  }))
  ;(window as unknown as { jarvis: unknown }).jarvis = { api: bridge }
  render(<SessionFlashcardsPanel sessionId={3} />)
  await userEvent.click(screen.getByRole('button', { name: /preview session flashcards/i }))
  await userEvent.click(await screen.findByRole('button', { name: /use local AI/i }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/invalid.*suggestion/i)
  expect(screen.queryByText('Invented text')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Save flashcard 1' })).not.toBeInTheDocument()
})
