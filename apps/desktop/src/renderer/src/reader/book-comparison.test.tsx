import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { BookComparison } from './book-comparison'

vi.mock('./split-view/split-view', () => ({
  SplitView: ({ panes }: { panes: { title: string; page: number }[] }) => (
    <div>{panes.map((pane) => `${pane.title} p${pane.page}`).join(' | ')}</div>
  )
}))

afterEach(() => vi.unstubAllGlobals())

it('compares only selected books and opens only a rechecked exact passage', async () => {
  const p = {
    document_id: 1,
    chunk_id: 9,
    page: 2,
    ordinal: 1,
    char_start: 50,
    char_end: 70,
    quote: 'The fictional canal.',
    source_digest: 'a'.repeat(64),
    book_sha256: 'b'.repeat(64)
  }
  let changed = false
  const api = vi.fn(async (request: { path: string }) =>
    request.path === '/library/compare'
      ? {
          status: 200,
          body: {
            query: 'canal',
            sources: [
              { document_id: 1, title: 'One', status: 'candidate', passage: p },
              { document_id: 2, title: 'Two', status: 'no-match', passage: null }
            ]
          }
        }
      : { status: 200, body: changed ? { ...p, quote: 'wrong' } : p }
  )
  vi.stubGlobal('jarvis', { api })
  const onOpen = vi.fn()
  render(
    <BookComparison
      docs={[
        { id: 1, title: 'One' },
        { id: 2, title: 'Two' },
        { id: 3, title: 'Other' }
      ]}
      onOpen={onOpen}
    />
  )
  fireEvent.click(screen.getByLabelText('One'))
  fireEvent.click(screen.getByLabelText('Two'))
  fireEvent.change(screen.getByLabelText('Comparison topic or question'), {
    target: { value: 'canal' }
  })
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Compare selected books' }))
  expect(await screen.findByText(p.quote)).toBeInTheDocument()
  expect(api).toHaveBeenCalledWith({
    method: 'POST',
    path: '/library/compare',
    body: { document_ids: [1, 2], query: 'canal' }
  })
  expect(screen.getByText(/no lexical candidate/i)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Recheck and open page 2' }))
  await waitFor(() => expect(onOpen).toHaveBeenCalledWith(p))
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/library/compare/recheck',
    body: {
      document_id: 1,
      chunk_id: 9,
      source_digest: p.source_digest
    }
  })
  changed = true
  fireEvent.click(screen.getByRole('button', { name: 'Recheck and open page 2' }))
  await screen.findByRole('alert')
  expect(onOpen).toHaveBeenCalledTimes(1)
})

it('opens two found passages side by side', async () => {
  const passage = (document_id: number, page: number): object => ({
    document_id,
    chunk_id: document_id,
    page,
    ordinal: 0,
    char_start: 0,
    char_end: 5,
    quote: `quote ${document_id}`,
    source_digest: 'a'.repeat(64),
    book_sha256: 'b'.repeat(64)
  })
  vi.stubGlobal('jarvis', {
    api: vi.fn(async () => ({
      status: 200,
      body: {
        query: 'canal',
        sources: [
          { document_id: 1, title: 'One', status: 'candidate', passage: passage(1, 2) },
          { document_id: 2, title: 'Two', status: 'candidate', passage: passage(2, 7) }
        ]
      }
    }))
  })
  render(
    <BookComparison
      docs={[
        { id: 1, title: 'One' },
        { id: 2, title: 'Two' }
      ]}
      onOpen={vi.fn()}
    />
  )
  fireEvent.click(screen.getByLabelText('One'))
  fireEvent.click(screen.getByLabelText('Two'))
  fireEvent.change(screen.getByLabelText('Comparison topic or question'), {
    target: { value: 'canal' }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Compare selected books' }))
  fireEvent.click(await screen.findByRole('button', { name: 'View pages side by side' }))
  expect(screen.getByText('One p2 | Two p7')).toBeInTheDocument()
})
