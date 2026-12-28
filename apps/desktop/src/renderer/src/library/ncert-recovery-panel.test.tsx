import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { api, getPyqPapers, listDocuments } from '../api/client'
import { LocaleProvider } from '../i18n/locale-context'
import { NcertRecoveryPanel } from './ncert-recovery-panel'

const gate = vi.hoisted(() => ({
  annotationsLocked: false,
  privacyPending: false,
  privacyUncertain: false,
  gateRevision: 0,
  privacyRevision: 0,
  requestReader: vi.fn()
}))
vi.mock('../gate/gate-host', () => ({ useGate: () => gate }))
vi.mock('../api/client', () => ({
  api: vi.fn(),
  listDocuments: vi.fn(),
  getPyqPapers: vi.fn()
}))
const row = {
  question_id: 'fictional-q',
  year: 2024,
  paper: 'gs-paper-1',
  number: 1,
  status: 'suggested',
  page: 2,
  chunk_id: 7,
  ordinal: 0,
  source_digest: 'a'.repeat(64)
}
const preview = {
  digest: 'b'.repeat(64),
  document_id: 5,
  book_sha256: 'c'.repeat(64),
  rows: [row],
  method: 'same-language-lexical',
  coverage: 'native text only'
}
const passage = {
  document_id: 5,
  page: 2,
  chunk_id: 7,
  ordinal: 0,
  source_digest: row.source_digest,
  book_sha256: preview.book_sha256,
  char_start: 0,
  char_end: 18,
  quote: 'Fictional passage.'
}

it('requires explicit preview and save, rechecks exact passage and preserves locale selection', async () => {
  vi.mocked(listDocuments).mockResolvedValue([
    { id: 5, title: 'Fictional PDF', scanned: false, chunks: 2, page_count: 2 } as never
  ])
  vi.mocked(getPyqPapers).mockResolvedValue([
    { phase: 'prelims', year: 2024, paper: 'gs-paper-1' } as never
  ])
  vi.mocked(api).mockImplementation(async (_method, url) => {
    if (url.startsWith('/ncert-tags/roster')) return { rows: [row] } as never
    if (url === '/ncert-tags/preview' || url === '/ncert-tags/install') return preview as never
    if (url === '/ncert-tags/document/5') return { rows: [row], stale: 0 } as never
    if (url === '/ncert-tags/open') return { row, passage, question: null } as never
    throw new Error('Unexpected request')
  })
  const user = userEvent.setup()
  const view = render(
    <LocaleProvider locale="en">
      <NcertRecoveryPanel />
    </LocaleProvider>
  )
  await screen.findByRole('option', { name: 'Fictional PDF' })
  expect(api).not.toHaveBeenCalled()
  await user.selectOptions(screen.getByLabelText('Local PDF'), '5')
  await user.selectOptions(screen.getByLabelText('Local Prelims paper'), '0')
  await user.click(screen.getByRole('button', { name: 'Load question numbers' }))
  await user.click(await screen.findByRole('button', { name: 'Select all' }))
  await user.click(screen.getByRole('button', { name: 'Preview paragraph suggestions' }))
  const save = await screen.findByRole('button', { name: 'Save these suggestions' })
  expect(save).toBeDisabled()
  view.rerender(
    <LocaleProvider locale="hi">
      <NcertRecoveryPanel />
    </LocaleProvider>
  )
  expect(screen.getByRole('button', { name: 'ये सुझाव सहेजें' })).toBeDisabled()
  expect(api).toHaveBeenCalledTimes(2)
  view.rerender(
    <LocaleProvider locale="en">
      <NcertRecoveryPanel />
    </LocaleProvider>
  )
  await user.click(screen.getByLabelText(/I am authorized/))
  await user.click(screen.getByRole('button', { name: 'Save these suggestions' }))
  expect(api).toHaveBeenCalledWith('POST', '/ncert-tags/install', {
    document_id: 5,
    question_ids: ['fictional-q'],
    digest: preview.digest,
    confirmed: true
  })
  await user.click(await screen.findByRole('button', { name: 'Recheck exact paragraph' }))
  expect(await screen.findByText('Fictional passage.')).toBeInTheDocument()
  expect(gate.requestReader).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Open exact paragraph in Reader' }))
  expect(gate.requestReader).toHaveBeenCalledWith({ documentId: 5, page: 2, citation: passage })
  gate.annotationsLocked = true
  view.rerender(
    <LocaleProvider locale="en">
      <NcertRecoveryPanel />
    </LocaleProvider>
  )
  expect(screen.queryByText('Fictional passage.')).not.toBeInTheDocument()
  gate.annotationsLocked = false
})

it('opens only a re-proved private receipt via the ordinary Reader without installation', async () => {
  vi.clearAllMocks()
  vi.mocked(listDocuments).mockResolvedValue([
    { id: 5, title: 'Fictional PDF', scanned: false, chunks: 2, page_count: 2 } as never
  ])
  vi.mocked(getPyqPapers).mockResolvedValue([
    { phase: 'prelims', year: 2024, paper: 'gs-paper-1' } as never
  ])
  vi.mocked(api).mockImplementation(async (_method, url) => {
    if (url.startsWith('/ncert-tags/roster')) return { rows: [row] } as never
    if (url === '/ncert-tags/receipt-preview')
      return {
        classification: 'uncertain_candidate',
        passage,
        selected_quote: 'Fictional',
        app_question_revision: 'd'.repeat(64)
      } as never
    throw new Error('Unexpected request')
  })
  const user = userEvent.setup()
  render(
    <LocaleProvider locale="en">
      <NcertRecoveryPanel />
    </LocaleProvider>
  )
  await screen.findByRole('option', { name: 'Fictional PDF' })
  await user.selectOptions(screen.getByLabelText('Local PDF'), '5')
  await user.selectOptions(screen.getByLabelText('Local Prelims paper'), '0')
  await user.click(screen.getByRole('button', { name: 'Load question numbers' }))
  await user.click(await screen.findByRole('button', { name: 'Select all' }))
  const metadata = {
    pdf_sha256: preview.book_sha256,
    page: 2,
    external_question_id: 'UPSC-CSE-PRELIMS-2024-GS1-EN-001',
    version_origin: 'local-test',
    question_text_sha256: 'a'.repeat(64),
    question_version_id: 'b'.repeat(64),
    query_sha256: 'c'.repeat(64),
    paper_sha256: 'd'.repeat(64),
    question_page: 1,
    paragraph_text_sha256: 'e'.repeat(64)
  }
  const field = screen.getByLabelText('Private candidate receipt (metadata JSON)')
  for (const extra of [{ text: 'synthetic' }, { path: 'sample.pdf' }, { verified: true }]) {
    await user.click(field)
    await user.paste(JSON.stringify({ ...metadata, ...extra }))
    await user.click(screen.getByRole('button', { name: 'Preview private candidate in Reader' }))
    expect(api).toHaveBeenCalledTimes(1)
    expect(gate.requestReader).not.toHaveBeenCalled()
    await user.clear(field)
  }
  await user.click(screen.getByLabelText('Private candidate receipt (metadata JSON)'))
  await user.paste(JSON.stringify(metadata))
  await user.click(screen.getByRole('button', { name: 'Preview private candidate in Reader' }))
  expect(api).toHaveBeenCalledWith('POST', '/ncert-tags/receipt-preview', {
    ...metadata,
    document_id: 5,
    question_id: 'fictional-q'
  })
  expect(gate.requestReader).toHaveBeenCalledWith({
    documentId: 5,
    page: 2,
    citation: {
      ...passage,
      ncert_receipt_reference: {
        request: {
          ...metadata,
          document_id: 5,
          question_id: 'fictional-q',
          expected_app_revision: 'd'.repeat(64)
        },
        selected_quote: 'Fictional',
        privacy_revision: 0,
        app_question_revision: 'd'.repeat(64)
      }
    }
  })
  expect(api).toHaveBeenCalledTimes(2)
})
