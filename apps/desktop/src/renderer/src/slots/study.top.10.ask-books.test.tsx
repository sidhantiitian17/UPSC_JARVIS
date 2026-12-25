import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { components } from '@jarvis/shared'
import AskBooks from './study.top.10.ask-books'

type Turn = components['schemas']['AskTurn']
type Request = { method: string; path: string; body?: Record<string, unknown> }

const gate = vi.hoisted(() => ({
  annotationsLocked: false,
  privacyRevision: 0,
  privacyPending: false,
  privacyUncertain: false,
  requestReader: vi.fn()
}))
vi.mock('../gate/gate-host', () => ({ useGate: () => gate }))

const CHAT = 'a'.repeat(32)
const turn = (more: Partial<Turn> = {}): Turn => ({
  id: 1,
  chat_id: CHAT,
  question: 'What is a money bill?',
  asked_at: '2026-12-25T00:00:00Z',
  status: 'answered',
  sentences: [{ text: 'The Speaker certifies it.', source: 'S2', quote: 'The Speaker certifies' }],
  passages: [
    passage('S1', 3, 'Another passage.'),
    passage('S2', 12, 'Rule. The Speaker certifies a money bill.')
  ],
  related: [],
  notice: null,
  dropped: 0,
  gone: 0,
  model: 'small-model',
  ...more
})
function passage(id: string, page: number, text: string): Turn['passages'][number] {
  return {
    id,
    document_id: 7,
    title: 'Polity Reader',
    page,
    paragraph: 2,
    text,
    citation: {
      document_id: 7,
      chunk_id: page,
      source_digest: 'a'.repeat(64),
      book_sha256: 'b'.repeat(64),
      page,
      ordinal: 1,
      char_start: 0,
      char_end: text.length,
      quote: text
    }
  }
}

let answer: Turn
let nextId = 1
let chats: { chat_id: string; title: string; turns: number; last_at: string }[]
const api = vi.fn(async (request: Request): Promise<{ status: number; body: unknown }> => {
  if (request.method === 'POST') {
    chats = [{ chat_id: CHAT, title: answer.question, turns: 1, last_at: '' }]
    return { status: 200, body: { ...answer, id: nextId++ } }
  }
  if (request.method === 'DELETE') chats = []
  if (request.path === `/ask/chats/${CHAT}` && request.method === 'GET')
    return { status: 200, body: { chat_id: CHAT, turns: [answer] } }
  return { status: 200, body: { chats } }
})
const posts = (): Request[] => api.mock.calls.map(([r]) => r).filter((r) => r.method === 'POST')

beforeEach(() => {
  answer = turn()
  chats = []
  gate.annotationsLocked = false
  gate.privacyRevision = 0
  gate.privacyPending = false
  gate.privacyUncertain = false
  api.mockClear()
  gate.requestReader.mockClear()
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
})
afterEach(() => vi.restoreAllMocks())

const show = (): ReturnType<typeof render> =>
  render(
    <MemoryRouter>
      <AskBooks />
    </MemoryRouter>
  )
async function ask(text = 'What is a money bill?'): Promise<void> {
  await userEvent.type(screen.getByRole('textbox'), text)
  await userEvent.click(screen.getByRole('button', { name: 'Ask' }))
}

it('shows a checked answer with only the cited passage and its words marked', async () => {
  show()
  await ask()
  const article = await screen.findByRole('article', { name: 'What is a money bill?' })
  expect(within(article).getByText(/The Speaker certifies it\./)).toBeInTheDocument()
  expect(within(article).getByText('The Speaker certifies').tagName).toBe('MARK')
  expect(within(article).queryByText('Another passage.')).toBeNull()
  expect(within(article).getByText(/not that the meaning is right/)).toBeInTheDocument()
})

it('opens the cited page and folds the answers away', async () => {
  show()
  await ask()
  await userEvent.click(
    (await screen.findAllByRole('button', { name: /Polity Reader, page 12, paragraph 2/ }))[0]
  )
  expect(gate.requestReader).toHaveBeenCalledWith({
    documentId: 7,
    page: 12,
    citation: {
      ...answer.passages[1].citation,
      ask_reference: { selected_quote: 'The Speaker certifies', privacy_revision: 0 }
    }
  })
  expect(screen.queryByRole('article')).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Back to your answer' }))
  expect(screen.getByRole('article')).toBeInTheDocument()
})

it('sends a follow-up in the same chat and a new question in a new one', async () => {
  show()
  await ask()
  await screen.findByRole('article')
  await ask('Who certifies it?')
  await waitFor(() => expect(posts()).toHaveLength(2))
  expect(posts().map((r) => r.body?.chat_id)).toEqual([null, CHAT])
  await waitFor(() => expect(screen.getByRole('button', { name: 'New question' })).toBeEnabled())
  await userEvent.click(screen.getByRole('button', { name: 'New question' }))
  expect(screen.queryByRole('article')).toBeNull()
  await ask()
  await waitFor(() => expect(posts()[2]?.body?.chat_id).toBeNull())
})

it('says plainly when the books do not cover it', async () => {
  answer = turn({ status: 'not_in_books', sentences: [], model: null })
  show()
  await ask()
  expect(await screen.findByText('This is not in your books.')).toBeInTheDocument()
  expect(screen.getByRole('region', { name: /may not answer this/ })).toBeInTheDocument()
})

it('gives the reason and all passages when there is no AI answer', async () => {
  answer = turn({ status: 'passages', sentences: [], notice: 'Study AI is switched off.' })
  show()
  await ask()
  expect(await screen.findByText('Study AI is switched off.')).toBeInTheDocument()
  expect(screen.getByText('Another passage.')).toBeInTheDocument()
  expect(screen.queryByText(/Written by AI/)).toBeNull()
})

it('reopens a saved chat, and deletes all only after a second tap', async () => {
  chats = [{ chat_id: CHAT, title: 'Old question', turns: 1, last_at: '' }]
  show()
  await userEvent.click(await screen.findByText('Earlier questions (1)'))
  await userEvent.click(screen.getByRole('button', { name: 'Old question' }))
  expect(await screen.findByRole('article')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Delete all' }))
  expect(api.mock.calls.some(([r]) => r.method === 'DELETE')).toBe(false)
  await userEvent.click(screen.getByRole('button', { name: 'Yes, delete all' }))
  await waitFor(() => expect(screen.queryByRole('article')).toBeNull())
  expect(screen.queryByText(/Earlier questions/)).toBeNull()
})

it('shows a refusal and keeps the typed question', async () => {
  api.mockImplementation(async (r) =>
    r.method === 'POST'
      ? { status: 409, body: { detail: 'This chat is full. Start a new one.' } }
      : { status: 200, body: { chats } }
  )
  show()
  await ask()
  expect(await screen.findByRole('alert')).toHaveTextContent('This chat is full')
  expect(screen.getByRole('textbox')).toHaveValue('What is a money bill?')
})

it('is locked during recall', () => {
  gate.annotationsLocked = true
  show()
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(screen.getByRole('status')).toHaveTextContent('after the recall gate')
})

it.each(['unbound', 'wrong-page', 'wrong-paragraph', 'ocr'] as const)(
  'explains why a %s source cannot be opened as a verified citation',
  async (kind) => {
    const source = answer.passages[1]
    if (kind === 'unbound') source.citation = null
    if (kind === 'wrong-page') source.citation!.page += 1
    if (kind === 'wrong-paragraph') source.citation!.ordinal += 1
    if (kind === 'ocr') source.text_source = 'ocr'
    show()
    await ask()
    expect(await screen.findByText(/exact PDF source is unavailable/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /open Polity Reader, page 12/i })).toBeNull()
    expect(gate.requestReader).not.toHaveBeenCalled()
  }
)

it('opens only the verified page and requests no highlight for a malformed sentence quote', async () => {
  answer.sentences[0].quote = 'fabricated lines'
  show()
  await ask()
  await userEvent.click(await screen.findByRole('button', { name: /open Polity Reader, page 12/i }))
  expect(gate.requestReader).toHaveBeenCalledWith({
    documentId: 7,
    page: 12,
    citation: {
      ...answer.passages[1].citation,
      ask_reference: { selected_quote: null, privacy_revision: 0 }
    }
  })
})

it('keeps Ask closed while privacy state is uncertain', () => {
  gate.privacyUncertain = true
  show()
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(screen.getByRole('status')).toHaveTextContent(/privacy/i)
})

it('uses only the explicit standalone related search and never puts it into the next chat', async () => {
  answer = turn({
    question: 'Related study topic',
    status: 'passages',
    sentences: [],
    notice: 'Related passages only, not a verified answer. Nothing was sent to AI.',
    model: null
  })
  show()
  await userEvent.type(screen.getByRole('textbox'), 'Related study topic')
  await userEvent.click(screen.getByRole('button', { name: 'Find related passages offline' }))
  expect(
    await screen.findByText(/Related passages only, not a verified answer/)
  ).toBeInTheDocument()
  expect(posts()[0].body).toEqual({ question: 'Related study topic', related_only: true })
  answer = turn()
  await ask('A new question')
  await waitFor(() => expect(posts()).toHaveLength(2))
  expect(posts()[1].body).toEqual({ question: 'A new question', chat_id: null })
  expect(screen.queryByText(/Related passages only, not a verified answer/)).toBeNull()
})

it.each(['privacy', 'recall'] as const)(
  'discards a delayed offline result across a %s lock and remount',
  async (reason) => {
    const screenTree = (): React.JSX.Element => (
      <MemoryRouter>
        <AskBooks />
      </MemoryRouter>
    )
    const view = render(screenTree())
    let settle: (result: { status: number; body: Turn }) => void = () => {
      throw new Error('Offline request did not start')
    }
    await userEvent.type(screen.getByRole('textbox'), 'Private related question')
    api.mockImplementationOnce(() => new Promise((resolve) => (settle = resolve)))
    await userEvent.click(screen.getByRole('button', { name: 'Find related passages offline' }))
    expect(posts()).toHaveLength(1)

    if (reason === 'privacy') {
      gate.privacyPending = true
      gate.privacyRevision++
    } else {
      gate.annotationsLocked = true
    }
    view.rerender(screenTree())
    expect(screen.queryByRole('textbox')).toBeNull()
    await act(async () =>
      settle({
        status: 200,
        body: turn({
          id: 0,
          question: 'Private related question',
          status: 'passages',
          sentences: [],
          model: null
        })
      })
    )
    gate.privacyPending = false
    gate.annotationsLocked = false
    view.rerender(screenTree())
    expect(screen.getByRole('textbox')).toHaveValue('')
    expect(screen.queryByRole('article', { name: 'Private related question' })).toBeNull()
    expect(gate.requestReader).not.toHaveBeenCalled()
  }
)

it('pins one explicit PDF edition and range without a normal Ask fallback', async () => {
  show()
  const sha = 'd'.repeat(64)
  api.mockImplementationOnce(async () => ({
    status: 200,
    body: {
      books: [{ document_id: 7, title: 'Local Polity', book_sha256: sha, page_count: 80 }],
      truncated: false
    }
  }))
  await userEvent.click(screen.getByRole('button', { name: 'Choose PDF pages' }))
  const picker = await screen.findByRole('combobox', { name: 'PDF for offline related search' })
  expect(screen.getByRole('button', { name: 'Ask' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Find related passages offline' })).toBeDisabled()
  await userEvent.selectOptions(picker, '7')
  await userEvent.type(screen.getByLabelText('Your question'), 'Water storage')
  await userEvent.clear(screen.getByLabelText('First page'))
  await userEvent.type(screen.getByLabelText('First page'), '2')
  await userEvent.clear(screen.getByLabelText('Last page'))
  await userEvent.type(screen.getByLabelText('Last page'), '81')
  expect(screen.getByRole('button', { name: 'Find related passages offline' })).toBeDisabled()
  await userEvent.clear(screen.getByLabelText('Last page'))
  await userEvent.type(screen.getByLabelText('Last page'), '5')
  await userEvent.click(screen.getByRole('button', { name: 'Find related passages offline' }))
  await waitFor(() => expect(posts()).toHaveLength(1))
  expect(posts()[0].body).toEqual({
    question: 'Water storage',
    related_only: true,
    related_scope: { document_id: 7, book_sha256: sha, first_page: 2, last_page: 5 }
  })
})

it('checks the local index and explicitly prepares one bounded batch with its revision', async () => {
  show()
  const first = {
    revision: 'a'.repeat(64),
    model_fingerprint: 'a'.repeat(12),
    total_chunks: 1000,
    processed_chunks: 0,
    vector_chunks: 0,
    ready: false,
    has_cache: false,
    over_budget: false,
    computed_this_batch: 0
  }
  api.mockImplementationOnce(async () => ({ status: 200, body: first }))
  await userEvent.click(screen.getByRole('button', { name: 'Check local vector index' }))
  expect(await screen.findByText(/0\/1000 native paragraphs processed/)).toBeInTheDocument()
  expect(posts()).toHaveLength(0)
  api.mockImplementationOnce(async () => ({
    status: 200,
    body: {
      ...first,
      has_cache: true,
      processed_chunks: 256,
      vector_chunks: 200,
      revision: 'b'.repeat(64)
    }
  }))
  await userEvent.click(screen.getByRole('button', { name: 'Prepare next local batch' }))
  expect(await screen.findByText(/256\/1000 native paragraphs processed/)).toBeInTheDocument()
  expect(posts()[0]).toEqual({
    method: 'POST',
    path: '/ask/related-index/prepare',
    body: { confirmed: true, expected_revision: first.revision }
  })
  expect(screen.getByText(/incomplete/i)).toBeInTheDocument()
})

const emptyIndex = {
  revision: 'a'.repeat(64),
  model_fingerprint: 'a'.repeat(12),
  total_chunks: 16,
  processed_chunks: 0,
  vector_chunks: 0,
  ready: false,
  has_cache: false,
  over_budget: false,
  computed_this_batch: 0
}
const midIndex = {
  ...emptyIndex,
  revision: 'b'.repeat(64),
  processed_chunks: 8,
  vector_chunks: 8,
  has_cache: true,
  computed_this_batch: 8
}

it('prepares multiple local batches only after owner action, with stop between in-flight batches', async () => {
  show()
  api.mockImplementationOnce(async () => ({ status: 200, body: emptyIndex }))
  await userEvent.click(screen.getByRole('button', { name: 'Check local vector index' }))
  await screen.findByText(/0\/16 native paragraphs processed/)
  let finish!: (value: { status: number; body: unknown }) => void
  api.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  await userEvent.click(screen.getByRole('button', { name: 'Prepare all local batches' }))
  await screen.findByRole('button', { name: 'Stop after this batch' })
  expect(posts()).toHaveLength(1)
  await userEvent.click(screen.getByRole('button', { name: 'Stop after this batch' }))
  act(() => finish({ status: 200, body: midIndex }))
  await screen.findByText(/8\/16 native paragraphs processed/)
  expect(posts()).toHaveLength(1)
  api.mockImplementationOnce(async () => ({
    status: 200,
    body: {
      ...midIndex,
      revision: 'c'.repeat(64),
      ready: true,
      processed_chunks: 16,
      vector_chunks: 16
    }
  }))
  await userEvent.click(screen.getByRole('button', { name: 'Prepare all local batches' }))
  await screen.findByText(/16\/16 native paragraphs processed/)
  expect(posts()).toHaveLength(2)
  expect(posts()[1].body).toEqual({ confirmed: true, expected_revision: midIndex.revision })
})

it.each(['privacy', 'recall'])(
  'never starts another local batch or reveals late progress after %s remount',
  async (kind) => {
    const view = show()
    api.mockImplementationOnce(async () => ({ status: 200, body: emptyIndex }))
    await userEvent.click(screen.getByRole('button', { name: 'Check local vector index' }))
    await screen.findByText(/0\/16 native paragraphs processed/)
    let finish!: (value: { status: number; body: unknown }) => void
    api.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    await userEvent.click(screen.getByRole('button', { name: 'Prepare all local batches' }))
    expect(posts()).toHaveLength(1)
    if (kind === 'privacy') gate.privacyPending = true
    else gate.annotationsLocked = true
    view.rerender(
      <MemoryRouter>
        <AskBooks />
      </MemoryRouter>
    )
    act(() => finish({ status: 200, body: midIndex }))
    await act(async () => {
      await Promise.resolve()
    })
    expect(posts()).toHaveLength(1)
    gate.privacyPending = false
    gate.annotationsLocked = false
    gate.privacyRevision++
    view.rerender(
      <MemoryRouter>
        <AskBooks />
      </MemoryRouter>
    )
    expect(screen.queryByText(/8\/16 native paragraphs processed/)).toBeNull()
  }
)

it('recommends E5 only as an optional local setup and leaves lexical fallback active', async () => {
  show()
  expect(screen.getByText(/Recommended optional model: E5-small/)).toBeInTheDocument()
  expect(posts()).toHaveLength(0)
  api.mockImplementationOnce(async () => ({
    status: 200,
    body: { ...emptyIndex, model_fingerprint: null }
  }))
  await userEvent.click(screen.getByRole('button', { name: 'Check local vector index' }))
  expect(
    await screen.findByText(/No usable local embedding model is configured/)
  ).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Prepare all local batches' })).toBeDisabled()
  expect(posts()).toHaveLength(0)
})
