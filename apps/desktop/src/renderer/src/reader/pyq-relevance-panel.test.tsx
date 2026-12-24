import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PyqRelevancePanel } from './pyq-relevance-panel'

const mock = vi.hoisted(() => ({ navigate: vi.fn() }))
vi.mock('react-router-dom', () => ({ useNavigate: () => mock.navigate }))
afterEach(() => {
  vi.unstubAllGlobals()
  mock.navigate.mockClear()
})

it('rechecks the same PDF mapping and revision before opening a PYQ, and refuses stale mapping', async () => {
  const chunk = {
    id: 2,
    page: 4,
    ordinal: 0,
    text: 'Exact synthetic text',
    char_start: 0,
    char_end: 20
  }
  const response = {
    status: 'linked',
    node_id: 'node',
    node_title: 'Topic',
    mapping_revision: 'b'.repeat(64),
    source: {
      document_id: 1,
      chunk_id: 2,
      page: 4,
      ordinal: 0,
      quote: chunk.text,
      char_start: 0,
      char_end: 20,
      book_sha256: 'a'.repeat(64),
      source_digest: 'd'.repeat(64)
    },
    questions: [
      {
        id: 'Q-1',
        revision: 'c'.repeat(64),
        year: 2024,
        paper: 'gs-paper-1',
        number: 3,
        page: 7,
        stem: 'Which synthetic option?',
        source_url: 'https://upsc.gov.in/fiction.pdf',
        source_sha256: 'f'.repeat(64)
      }
    ]
  }
  let stale = false
  const api = vi.fn(async () => ({
    status: 200,
    body: stale ? { ...response, mapping_revision: '0'.repeat(64) } : response
  }))
  vi.stubGlobal('jarvis', { api })
  render(
    <PyqRelevancePanel
      documentId={1}
      chunk={chunk}
      loadedBookSha256={response.source.book_sha256}
      onClose={vi.fn()}
    />
  )
  expect(await screen.findByText('Which synthetic option?')).toBeInTheDocument()
  expect(mock.navigate).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Recheck and open PYQ 3' }))
  await waitFor(() =>
    expect(mock.navigate).toHaveBeenCalledWith('/pyq/question/Q-1?revision=' + 'c'.repeat(64))
  )
  stale = true
  fireEvent.click(screen.getByRole('button', { name: 'Recheck and open PYQ 3' }))
  expect(await screen.findByRole('alert')).toBeInTheDocument()
  expect(mock.navigate).toHaveBeenCalledTimes(1)
})

it('refuses the same paragraph from a replaced edition while the old PDF remains open', async () => {
  const chunk = {
    id: 2,
    page: 4,
    ordinal: 0,
    text: 'Exact synthetic text',
    char_start: 0,
    char_end: 20
  }
  const response = {
    status: 'linked',
    node_id: 'node',
    node_title: 'Topic',
    mapping_revision: 'b'.repeat(64),
    source: {
      document_id: 1,
      chunk_id: 2,
      page: 4,
      ordinal: 0,
      quote: chunk.text,
      char_start: 0,
      char_end: 20,
      book_sha256: 'a'.repeat(64),
      source_digest: 'd'.repeat(64)
    },
    questions: [
      {
        id: 'Q-1',
        revision: 'c'.repeat(64),
        year: 2024,
        paper: 'gs-paper-1',
        number: 3,
        page: 7,
        stem: 'Same excerpt different edition',
        source_url: 'https://upsc.gov.in/fiction.pdf',
        source_sha256: 'f'.repeat(64)
      }
    ]
  }
  vi.stubGlobal('jarvis', { api: vi.fn(async () => ({ status: 200, body: response })) })
  render(
    <PyqRelevancePanel
      documentId={1}
      chunk={chunk}
      loadedBookSha256={'0'.repeat(64)}
      onClose={vi.fn()}
    />
  )
  expect(await screen.findByRole('alert')).toBeInTheDocument()
  expect(screen.queryByText('Same excerpt different edition')).not.toBeInTheDocument()
  expect(mock.navigate).not.toHaveBeenCalled()
})
