import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ScannedTranscript } from './scanned-transcript'

const sha = 'a'.repeat(64)
const receipt = { document_id: 7, page: 4, status: 'unbound', revision: 'b'.repeat(64), text: null }
const saved = { document_id: 7, page: 4, status: 'pending-check', revision: 'c'.repeat(64) }
afterEach(() => vi.unstubAllGlobals())

it('never saves machine text automatically: user copies, corrects, confirms and explicitly saves', async () => {
  const api = vi
    .fn()
    .mockResolvedValueOnce({ status: 200, body: receipt })
    .mockResolvedValueOnce({ status: 200, body: saved })
  vi.stubGlobal('jarvis', { api })
  render(
    <ScannedTranscript documentId={7} page={4} bookSha256={sha} machineSuggestion="machine guess" />
  )
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Open corrected transcript' }))
  const editor = await screen.findByLabelText('Corrected transcription')
  expect(editor).toHaveValue('')
  fireEvent.click(
    screen.getByRole('button', { name: 'Replace unsaved text with machine suggestion' })
  )
  expect(editor).toHaveValue('machine guess')
  expect(screen.getByRole('button', { name: 'Save reviewed transcript' })).toBeDisabled()
  fireEvent.change(editor, { target: { value: 'Owner corrected' } })
  fireEvent.click(
    screen.getByRole('checkbox', {
      name: 'I reviewed this corrected text against the current page.'
    })
  )
  expect(api).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Save reviewed transcript' }))
  await waitFor(() => expect(api).toHaveBeenCalledTimes(2))
  expect(api).toHaveBeenLastCalledWith({
    method: 'PUT',
    path: '/library/transcripts',
    body: {
      document_id: 7,
      page: 4,
      book_sha256: sha,
      confirmed: true,
      expected_revision: receipt.revision,
      text: 'Owner corrected'
    }
  })
  expect(
    await screen.findByText(
      'Owner-reviewed transcript saved locally. Not an exact native PDF quotation.'
    )
  ).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Remove saved transcript' })).toBeDisabled()
})

it('search is opt-in and current-book scoped, and stale result exposes no text', async () => {
  const api = vi
    .fn()
    .mockResolvedValueOnce({ status: 200, body: { ...saved, text: null } })
    .mockResolvedValueOnce({
      status: 200,
      body: { status: 'pending-check', hits: [], more: false }
    })
  vi.stubGlobal('jarvis', { api })
  render(<ScannedTranscript documentId={7} page={4} bookSha256={sha} machineSuggestion={null} />)
  fireEvent.click(screen.getByRole('button', { name: 'Open corrected transcript' }))
  await screen.findByText(/Saved transcript pending/)
  fireEvent.change(screen.getByLabelText('Search reviewed transcripts in this book'), {
    target: { value: 'term' }
  })
  expect(api).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Search this exact book locally' }))
  expect(await screen.findByText('Edition pending; no transcript text shown.')).toBeInTheDocument()
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/library/transcripts/search',
    body: {
      document_id: 7,
      book_sha256: sha,
      confirmed: true,
      query: 'term'
    }
  })
})
