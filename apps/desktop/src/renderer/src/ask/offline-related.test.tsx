import { type RenderResult, act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { AskPanel } from './ask-panel'

const gate = vi.hoisted(() => ({
  annotationsLocked: false,
  privacyRevision: 0,
  privacyPending: false,
  privacyUncertain: false,
  requestReader: vi.fn()
}))
vi.mock('../gate/gate-host', () => ({ useGate: () => gate }))
type Request = { method: string; path: string; body?: Record<string, unknown> }
const sha = 'b'.repeat(64)
const passage = {
  id: 'S1',
  document_id: 7,
  title: 'Synthetic reader',
  page: 2,
  paragraph: 1,
  text: 'Synthetic source',
  citation: {
    document_id: 7,
    chunk_id: 9,
    source_digest: 'a'.repeat(64),
    book_sha256: sha,
    page: 2,
    ordinal: 0,
    char_start: 0,
    char_end: 16,
    quote: 'Synthetic source'
  }
}
const result = {
  id: 0,
  chat_id: 'a'.repeat(32),
  question: 'Test concept',
  status: 'passages',
  passages: [passage],
  sentences: [],
  related: [],
  notice: 'Keyword and concept matches only.',
  model: null,
  dropped: 0,
  gone: 0,
  asked_at: ''
}
const index = {
  revision: 'd'.repeat(64),
  model_fingerprint: 'a'.repeat(12),
  total_chunks: 6,
  processed_chunks: 0,
  vector_chunks: 0,
  ready: false,
  has_cache: false,
  over_budget: false,
  computed_this_batch: 0
}
type Reply = { status: number; body: unknown }
let delayed: Promise<Reply> | null
let reply: typeof result
const api = vi.fn(async (r: Request): Promise<Reply> => {
  if (r.path === '/ask/related-books')
    return {
      status: 200,
      body: {
        books: [{ document_id: 7, title: 'Synthetic reader', page_count: 12, book_sha256: sha }],
        truncated: false
      }
    }
  if (r.path === '/ask/related-index') return { status: 200, body: index }
  if (r.path === '/ask/related-index/prepare')
    return {
      status: 200,
      body: {
        ...index,
        revision: 'e'.repeat(64),
        processed_chunks: 6,
        computed_this_batch: 6,
        ready: true
      }
    }
  if (r.method === 'POST' && r.path === '/ask') return delayed ?? { status: 200, body: reply }
  return { status: 200, body: { chats: [] } }
})
const posts = (): Request[] => api.mock.calls.map(([r]) => r).filter((r) => r.method === 'POST')
beforeEach(() => {
  delayed = null
  reply = result
  gate.privacyRevision = 0
  gate.privacyPending = false
  gate.privacyUncertain = false
  gate.annotationsLocked = false
  gate.requestReader.mockClear()
  api.mockClear()
  vi.stubGlobal('jarvis', { api })
})
afterEach(() => vi.unstubAllGlobals())
const app = (locale: 'en' | 'hi' = 'en'): React.JSX.Element => (
  <MemoryRouter>
    <LocaleProvider locale={locale}>
      <AskPanel />
    </LocaleProvider>
  </MemoryRouter>
)
async function open(): Promise<void> {
  await userEvent.click(screen.getByRole('button', { name: 'Offline related search' }))
}
async function query(): Promise<void> {
  await userEvent.type(screen.getByLabelText('Offline related question'), 'Test concept')
  await userEvent.click(screen.getByRole('button', { name: 'Find related passages offline' }))
}
it('does not query on open, sends standalone request, and opens suggestions without answer highlighting', async () => {
  render(app())
  expect(screen.queryByLabelText('Offline related question')).toBeNull()
  await open()
  expect(posts()).toEqual([])
  await query()
  expect(await screen.findByText('Synthetic source')).toBeInTheDocument()
  expect(posts().map((r) => r.body)).toEqual([{ question: 'Test concept', related_only: true }])
  await userEvent.click(
    screen.getByRole('button', { name: /Synthetic reader, page 2, paragraph 1/ })
  )
  expect(gate.requestReader).toHaveBeenCalledWith({
    documentId: 7,
    page: 2,
    citation: { ...passage.citation, ask_reference: { selected_quote: null, privacy_revision: 0 } }
  })
})
it('refuses wrong edition/page scope', async () => {
  render(app())
  await open()
  await userEvent.click(screen.getByRole('button', { name: 'Choose PDF pages' }))
  await screen.findByRole('option', { name: 'Synthetic reader' })
  await userEvent.type(screen.getByLabelText('Offline related question'), 'Test concept')
  expect(screen.getByRole('button', { name: 'Find related passages offline' })).toBeDisabled()
  await userEvent.selectOptions(screen.getByLabelText('PDF for offline related search'), '7')
  await userEvent.clear(screen.getByLabelText('First page'))
  await userEvent.type(screen.getByLabelText('First page'), '2')
  expect(screen.getByRole('button', { name: 'Find related passages offline' })).toBeDisabled()
  await userEvent.clear(screen.getByLabelText('Last page'))
  await userEvent.type(screen.getByLabelText('Last page'), '4')
  reply = { ...result, passages: [{ ...passage, page: 8 }] }
  await userEvent.click(screen.getByRole('button', { name: 'Find related passages offline' }))
  expect(posts()[0].body).toEqual({
    question: 'Test concept',
    related_only: true,
    related_scope: { document_id: 7, book_sha256: sha, first_page: 2, last_page: 4 }
  })
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not check the local search.')
  expect(screen.queryByText('Synthetic source')).toBeNull()
})
it('discards a late response after privacy remount and locks during recall', async () => {
  let release!: (r: Reply) => void
  delayed = new Promise((resolve) => {
    release = resolve
  })
  const view = render(app())
  await open()
  await query()
  gate.privacyPending = true
  view.rerender(app())
  gate.privacyRevision = 1
  gate.privacyPending = false
  view.rerender(app())
  await act(async () => {
    release({ status: 200, body: result })
  })
  expect(screen.queryByText('Synthetic source')).toBeNull()
  gate.annotationsLocked = true
  view.rerender(app())
  expect(screen.queryByRole('button', { name: 'Offline related search' })).toBeNull()
})
it('checks status, then prepares only an explicitly confirmed batch', async () => {
  render(app())
  await open()
  expect(screen.queryByRole('button', { name: 'Prepare one local batch' })).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Check local search status' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Prepare one local batch' }))
  await waitFor(() => expect(screen.getByText('Local vector index ready.')).toBeInTheDocument())
  expect(posts()).toEqual([
    {
      method: 'POST',
      path: '/ask/related-index/prepare',
      body: { confirmed: true, expected_revision: index.revision }
    }
  ])
})
it('switches Hindi and English without querying', async () => {
  const view = render(app('hi'))
  await userEvent.click(screen.getByRole('button', { name: 'ऑफ़लाइन संबंधित खोज' }))
  expect(screen.getByLabelText('ऑफ़लाइन संबंधित सवाल')).toBeInTheDocument()
  view.rerender(app('en'))
  expect(screen.getByLabelText('Offline related question')).toBeInTheDocument()
  expect(posts()).toEqual([])
})

const batch = (n: number): Reply => ({
  status: 200,
  body: {
    ...index,
    revision: String(n).repeat(64),
    processed_chunks: n * 2,
    computed_this_batch: 2,
    ready: n === 3
  }
})
async function startIndex(): Promise<{ view: RenderResult; all: HTMLElement }> {
  const view = render(app())
  await open()
  await userEvent.click(screen.getByRole('button', { name: 'Check local search status' }))
  const all = await screen.findByRole('button', { name: 'Prepare all remaining batches' })
  expect(posts()).toHaveLength(0)
  return { view, all }
}

it('runs serial batches only on request and uses the latest receipt after stopping', async () => {
  const { all } = await startIndex()
  let finish!: (r: Reply) => void
  api.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  await userEvent.click(all)
  expect(posts()).toHaveLength(1)
  await userEvent.click(screen.getByRole('button', { name: 'Stop after this batch' }))
  await act(async () => finish(batch(1)))
  expect(posts()).toHaveLength(1)
  expect(screen.getByText('2 of 6 passages prepared.')).toBeVisible()
  api.mockResolvedValueOnce(batch(2)).mockResolvedValueOnce(batch(3))
  await userEvent.click(screen.getByRole('button', { name: 'Prepare all remaining batches' }))
  expect(await screen.findByText('Local vector index ready.')).toBeVisible()
  expect(posts().map((r) => r.body?.expected_revision)).toEqual([
    index.revision,
    '1'.repeat(64),
    '2'.repeat(64)
  ])
  expect(
    posts().every((r) => r.path === '/ask/related-index/prepare' && r.body?.confirmed === true)
  ).toBe(true)
})

it('does not continue single-batch mode after an incomplete response', async () => {
  await startIndex()
  api.mockResolvedValueOnce(batch(1))
  await userEvent.click(screen.getByRole('button', { name: 'Prepare one local batch' }))
  expect(await screen.findByText('2 of 6 passages prepared.')).toBeVisible()
  expect(posts()).toHaveLength(1)
})

it.each(['privacy', 'recall', 'close', 'unmount'])(
  'stops a pending sequence on %s',
  async (reason) => {
    const { view, all } = await startIndex()
    let finish!: (r: Reply) => void
    api.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    await userEvent.click(all)
    if (reason === 'close')
      await userEvent.click(screen.getByRole('button', { name: 'Close offline search' }))
    else if (reason === 'unmount') view.unmount()
    else {
      if (reason === 'recall') gate.annotationsLocked = true
      else gate.privacyRevision++
      view.rerender(app())
    }
    await act(async () => finish(batch(1)))
    expect(posts()).toHaveLength(1)
  }
)

it.each([
  { status: 409, body: {} },
  { status: 503, body: { error: 'sidecar-not-ready' } },
  { status: 200, body: { ...index, computed_this_batch: 2, processed_chunks: 2 } },
  { status: 200, body: { ...index, revision: sha, computed_this_batch: 1, processed_chunks: 2 } },
  { status: 200, body: { ...index, revision: sha, computed_this_batch: 0 } },
  {
    status: 200,
    body: {
      ...index,
      revision: sha,
      computed_this_batch: 2,
      processed_chunks: 2,
      model_fingerprint: 'c'.repeat(12)
    }
  }
])('requires a fresh check after rejection or inconsistent progress %#', async (response) => {
  const { all } = await startIndex()
  api.mockResolvedValueOnce(response)
  await userEvent.click(all)
  expect(await screen.findByText(/Could not check the local search/)).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Prepare all remaining batches' })).toBeNull()
  expect(posts()).toHaveLength(1)
})

it.each([{ ready: true }, { over_budget: true }, { model_fingerprint: null }])(
  'keeps preparation unavailable for status %#',
  async (override) => {
    render(app())
    await open()
    api.mockResolvedValueOnce({ status: 200, body: { ...index, ...override } })
    await userEvent.click(screen.getByRole('button', { name: 'Check local search status' }))
    await screen.findByText('0 of 6 passages prepared.')
    expect(screen.queryByRole('button', { name: 'Prepare all remaining batches' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Prepare one local batch' })).toBeNull()
    expect(posts()).toHaveLength(0)
  }
)
