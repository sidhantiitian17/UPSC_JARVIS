import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi, type Mock } from 'vitest'
import { CaSavedSources } from './ca-saved-sources'
import type { CheckedPassage } from '../reader/checked-source'
const gate = vi.hoisted(() => ({
  requestReader: vi.fn(),
  privacyRevision: 0,
  privacyPending: false,
  privacyUncertain: false
}))
vi.mock('../gate/gate-host', () => ({ useGate: () => gate }))
function passage(
  document_id: number,
  chunk_id: number,
  quote: string,
  hex: string
): CheckedPassage {
  return {
    document_id,
    chunk_id,
    page: 1,
    ordinal: 0,
    char_start: 0,
    char_end: quote.length,
    quote,
    book_sha256: hex.repeat(64),
    source_digest: hex.repeat(64)
  }
}
const staticSource = passage(1, 2, 'Synthetic static phrase.', 'a')
const caSource = passage(3, 4, 'Synthetic current phrase.', 'b')
const result = {
  question_id: 1,
  revision: 0,
  status: 'verified',
  review_digest: 'c'.repeat(64),
  static_source: staticSource,
  ca_source: caSource
}
type Req = { method: string; path: string; body?: unknown }
type Res = { status: number; body: unknown }
function setup(): Mock<(req: Req) => Promise<Res>> {
  gate.requestReader.mockClear()
  const mock = vi.fn<(req: Req) => Promise<{ status: number; body: unknown }>>(async (req) => ({
    status: 200,
    body: req.path === '/library/compare/recheck' ? staticSource : result
  }))
  vi.stubGlobal('jarvis', { api: mock })
  render(<CaSavedSources questionId={1} revision={0} disabled={false} />)
  return mock
}
afterEach(() => {
  gate.privacyRevision = 0
  gate.privacyPending = false
  gate.privacyUncertain = false
  vi.unstubAllGlobals()
})
async function check(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Recheck saved practice sources' }))
  await screen.findByText(staticSource.quote)
}
it('only explicitly rechecks both saved passages and opens a pinned reader request', async () => {
  const mock = setup()
  expect(mock).not.toHaveBeenCalled()
  await check()
  expect(screen.getByText(caSource.quote)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Open verified static page' }))
  await waitFor(() =>
    expect(gate.requestReader).toHaveBeenCalledExactlyOnceWith({
      documentId: 1,
      page: 1,
      citation: {
        ...staticSource,
        ca_mains_reference: {
          question_id: 1,
          revision: 0,
          review_digest: result.review_digest,
          role: 'static'
        }
      }
    })
  )
  expect(screen.queryByText(staticSource.quote)).not.toBeInTheDocument()
})
it('does not open an old page if the binding changes, and unbound history has no source text', async () => {
  const mock = setup()
  await check()
  mock.mockResolvedValueOnce({
    status: 200,
    body: {
      ...result,
      status: 'pending',
      static_source: null,
      ca_source: null,
      review_digest: null
    }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Open verified current-affairs page' }))
  await screen.findByText(/Saved source evidence changed/)
  expect(gate.requestReader).not.toHaveBeenCalled()
  expect(screen.queryByText(caSource.quote)).not.toBeInTheDocument()
  mock.mockResolvedValueOnce({
    status: 200,
    body: {
      ...result,
      status: 'unbound',
      static_source: null,
      ca_source: null,
      review_digest: null
    }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Recheck saved practice sources' }))
  await screen.findByText(/No current local CA source binding/)
  expect(screen.queryByText(staticSource.quote)).not.toBeInTheDocument()
})

it('privacy lock immediately retires a visible source and a late old open request', async () => {
  const mock = vi.fn<(req: Req) => Promise<Res>>(async () => ({ status: 200, body: result }))
  vi.stubGlobal('jarvis', { api: mock })
  gate.requestReader.mockClear()
  const view = render(<CaSavedSources questionId={1} revision={0} disabled={false} />)
  await check()
  let finish: (value: Res) => void = () => undefined
  mock.mockImplementationOnce(
    () =>
      new Promise<Res>((resolve) => {
        finish = resolve
      })
  )
  fireEvent.click(screen.getByRole('button', { name: 'Open verified static page' }))
  gate.privacyPending = true
  view.rerender(<CaSavedSources questionId={1} revision={0} disabled={false} />)
  expect(screen.queryByText(staticSource.quote)).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Recheck saved practice sources' })).toBeDisabled()
  gate.privacyPending = false
  gate.privacyRevision += 1
  view.rerender(<CaSavedSources questionId={1} revision={0} disabled={false} />)
  await act(async () => finish({ status: 200, body: result }))
  expect(gate.requestReader).not.toHaveBeenCalled()
  expect(screen.queryByText(staticSource.quote)).not.toBeInTheDocument()
})
