import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { api, listChunks, listDocuments } from '../api/client'
import { HomeStateInterviewPack } from './home-state-pack'

const gate = vi.hoisted(() => ({
  privacyPending: false,
  privacyUncertain: false,
  privacyRevision: 0,
  requestReader: vi.fn()
}))
vi.mock('../gate/gate-host', () => ({ useGate: () => gate }))
vi.mock('../api/client', () => ({ api: vi.fn(), listChunks: vi.fn(), listDocuments: vi.fn() }))
afterEach(() => {
  vi.resetAllMocks()
  gate.privacyPending = false
  gate.privacyUncertain = false
  gate.privacyRevision = 0
})
const quote = 'Synthetic local paragraph.'
const passage = {
  document_id: 1,
  chunk_id: 7,
  page: 1,
  ordinal: 0,
  char_start: 0,
  char_end: quote.length,
  quote,
  book_sha256: 'a'.repeat(64),
  source_digest: 'b'.repeat(64)
}
const chunk = { id: 7, page: 1, ordinal: 0, char_start: 0, char_end: quote.length, text: quote }
function fill(): void {
  fireEvent.click(screen.getByRole('button', { name: 'Open home-state interview pack' }))
  fireEvent.change(screen.getByLabelText('Public state or district'), {
    target: { value: 'Example state' }
  })
  fireEvent.change(screen.getByLabelText('Local issue or theme'), {
    target: { value: 'Water access' }
  })
  fireEvent.change(screen.getByLabelText('My short claim (optional, not fact-checked)'), {
    target: { value: 'Owner claim' }
  })
}
async function choose(): Promise<void> {
  vi.mocked(listDocuments).mockResolvedValue([
    {
      id: 1,
      title: 'Local PDF',
      path: '/PRIVATE',
      page_count: 2,
      scanned: false,
      chunks: 2,
      last_page: 1
    }
  ])
  vi.mocked(listChunks).mockResolvedValue([chunk])
  fireEvent.click(screen.getByRole('button', { name: 'Choose an optional local source' }))
  const select = await screen.findByLabelText('Local document')
  await waitFor(() => expect(select).toBeEnabled())
  fireEvent.change(select, { target: { value: '1' } })
  fireEvent.click(screen.getByRole('button', { name: 'Load paragraph locators' }))
  const preview = await screen.findByRole('button', { name: 'Preview paragraph 1' })
  await waitFor(() => expect(preview).toBeEnabled())
  expect(screen.queryByText(quote)).not.toBeInTheDocument()
  fireEvent.click(preview)
  expect(await screen.findByText(quote)).toBeVisible()
  fireEvent.click(screen.getByRole('checkbox', { name: /Use this exact local excerpt/ }))
}
it('prompt-only creates no API call or storage write and clear destroys drafts', () => {
  const storage = vi.spyOn(Storage.prototype, 'setItem')
  try {
    render(<HomeStateInterviewPack />)
    fill()
    fireEvent.click(screen.getByRole('button', { name: 'Build prompt-only practice pack' }))
    expect(screen.getByRole('region', { name: 'Home-state practice questions' })).toBeVisible()
    fireEvent.change(screen.getByLabelText('Private home-state draft 1'), {
      target: { value: 'Never saved' }
    })
    expect(api).not.toHaveBeenCalled()
    expect(listDocuments).not.toHaveBeenCalled()
    expect(storage).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Clear home-state pack and drafts' }))
    expect(screen.queryByLabelText('Private home-state draft 1')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Public state or district')).toHaveValue('')
  } finally {
    storage.mockRestore()
  }
})
it('only attaches a fresh exact source and Reader independently rechecks it', async () => {
  const calls = vi.mocked(api).mockResolvedValue(passage)
  render(<HomeStateInterviewPack />)
  fill()
  await choose()
  expect(calls).toHaveBeenLastCalledWith('POST', '/opinions/source-preview', {
    document_id: 1,
    chunk_id: 7
  })
  fireEvent.click(screen.getByRole('button', { name: 'Build with rechecked local excerpt' }))
  expect(await screen.findByText(/Rechecked exact local excerpt/)).toBeVisible()
  expect(calls).toHaveBeenLastCalledWith('POST', '/library/compare/recheck', {
    document_id: 1,
    chunk_id: 7,
    source_digest: passage.source_digest
  })
  expect(screen.queryByText('/PRIVATE')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Recheck and open in Reader' }))
  await waitFor(() =>
    expect(gate.requestReader).toHaveBeenCalledWith({ documentId: 1, page: 1, citation: passage })
  )
  expect(calls).toHaveBeenCalledTimes(3)
  expect(screen.queryByText(quote)).not.toBeInTheDocument()
})
it('changed or moved source becomes prompt-only, and privacy cancels late previews', async () => {
  const calls = vi.mocked(api).mockResolvedValueOnce(passage).mockRejectedValueOnce(Error('moved'))
  const { rerender } = render(<HomeStateInterviewPack />)
  fill()
  await choose()
  fireEvent.click(screen.getByRole('button', { name: 'Build with rechecked local excerpt' }))
  expect(await screen.findByText(/Selected passage changed/)).toBeVisible()
  expect(screen.queryByText(quote)).not.toBeInTheDocument()
  expect(screen.getByRole('region', { name: 'Home-state practice questions' })).toBeVisible()
  let resolveLate: (p: typeof passage) => void = () => undefined
  const late = new Promise<typeof passage>((resolve) => {
    resolveLate = resolve
  })
  calls.mockImplementationOnce(async () => late)
  fireEvent.click(screen.getByRole('button', { name: 'Preview paragraph 1' }))
  gate.privacyPending = true
  rerender(<HomeStateInterviewPack />)
  await act(async () => {
    resolveLate(passage)
    await late
  })
  expect(screen.queryByText(quote)).not.toBeInTheDocument()
  gate.privacyPending = false
  gate.privacyRevision++
  rerender(<HomeStateInterviewPack />)
  expect(screen.queryByLabelText('Public state or district')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Open home-state interview pack' }))
  expect(screen.getByLabelText('Public state or district')).toHaveValue('')
  expect(screen.queryByText(quote)).not.toBeInTheDocument()
})
