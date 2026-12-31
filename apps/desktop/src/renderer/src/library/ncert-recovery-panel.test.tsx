import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { api, getPyqPapers, listDocuments } from '../api/client'
import { LocaleProvider } from '../i18n/locale-context'
import { NcertRecoveryPanel } from './ncert-recovery-panel'
import * as semanticQueue from './ncert-semantic-review-bundle'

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
  expect(screen.getByText(/1042 tagged/)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Open bundled NCERT page tags in PYQ Lab' }))
  expect(window.location.hash).toContain('/pyq?lab=1')
  window.location.hash = ''
  await user.selectOptions(screen.getByLabelText('Local PDF'), '5')
  await user.selectOptions(screen.getByLabelText('Local Prelims paper'), '0')
  await user.click(screen.getByRole('button', { name: 'Load question numbers' }))
  await user.click(await screen.findByRole('button', { name: 'Select all' }))
  await user.click(screen.getByRole('button', { name: 'Preview paragraph suggestions' }))
  const save = await screen.findByRole('button', { name: 'Save these suggestions' })
  expect(save).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Open suggested page 2 in Reader' }))
  expect(gate.requestReader).toHaveBeenCalledWith({ documentId: 5, page: 2 })
  expect(api).not.toHaveBeenCalledWith('POST', '/ncert-tags/install', expect.anything())
  gate.requestReader.mockClear()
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

it('browses a local metadata queue and opens only an explicitly selected, matching proof', async () => {
  vi.clearAllMocks()
  const queueRow = { ...row, year: 2018, number: 12 }
  vi.mocked(listDocuments).mockResolvedValue([
    { id: 5, title: 'Fictional PDF', scanned: false, chunks: 2, page_count: 2 } as never
  ])
  vi.mocked(getPyqPapers).mockResolvedValue([
    { phase: 'prelims', year: 2018, paper: 'gs-paper-1' } as never
  ])
  vi.mocked(api).mockImplementation(async (_method, url) => {
    if (url.startsWith('/ncert-tags/roster'))
      return {
        rows: [queueRow, { ...queueRow, question_id: 'other-fictional-q', number: 13 }]
      } as never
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
  const metadata = {
    pdf_sha256: preview.book_sha256,
    page: 2,
    external_question_id: 'UPSC-CSE-PRELIMS-2018-GS1-EN-012',
    version_origin: 'synthetic-origin',
    question_text_sha256: 'a'.repeat(64),
    question_version_id: 'b'.repeat(64),
    query_sha256: 'c'.repeat(64),
    paper_sha256: 'd'.repeat(64),
    question_page: 1,
    paragraph_text_sha256: 'e'.repeat(64)
  }
  const manifest = {
    schema: 'private-reader-compact-2016-19-en-v1',
    review_only: true,
    owner_reviewed: false,
    owner_verified: false,
    importable: false,
    app_preview_run: false,
    no_answer_key: true,
    rows: [
      {
        payload: metadata,
        book_code: 'demo1',
        classification: 'uncertain_candidate',
        owner_reviewed: false,
        owner_verified: false,
        importable: false,
        microtheme_id: null,
        app_local_source_proof_not_run: true,
        reader_preview_requires_local_document_and_question_selection: true,
        prior_exact_pair_diagnostic_label: null
      }
    ]
  }
  manifest.rows.push(
    ...Array.from({ length: 20 }, (_, i) => ({
      ...manifest.rows[0],
      payload: {
        ...metadata,
        external_question_id: 'UPSC-CSE-PRELIMS-2018-GS1-EN-' + String(i + 30).padStart(3, '0')
      }
    }))
  )
  const input = screen.getByLabelText('Open private review queue (JSON)')
  await user.upload(
    input,
    new File([JSON.stringify(manifest)], 'synthetic.json', { type: 'application/json' })
  )
  await screen.findByRole('button', { name: 'Use 2018 Q12 · demo1 · page 2' })
  expect(api).not.toHaveBeenCalled()
  expect(
    screen.queryByRole('button', { name: 'Use 2018 Q49 · demo1 · page 2' })
  ).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Next candidates' }))
  expect(screen.getByRole('button', { name: 'Use 2018 Q49 · demo1 · page 2' })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Previous candidates' }))
  await user.click(screen.getByRole('button', { name: 'Use 2018 Q12 · demo1 · page 2' }))
  expect(api).not.toHaveBeenCalled()
  expect(gate.requestReader).not.toHaveBeenCalled()
  await user.selectOptions(screen.getByLabelText('Local PDF'), '5')
  await user.click(screen.getByRole('button', { name: 'Load question numbers' }))
  const previewButton = await screen.findByRole('button', {
    name: 'Preview private candidate in Reader'
  })
  expect(previewButton).toBeEnabled()
  await user.click(screen.getByLabelText('Q12'))
  await user.click(screen.getByLabelText('Q13'))
  await user.click(previewButton)
  expect(api).toHaveBeenCalledTimes(1)
  expect(gate.requestReader).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Use 2018 Q12 · demo1 · page 2' }))
  await user.click(previewButton)
  expect(api).toHaveBeenCalledWith('POST', '/ncert-tags/receipt-preview', {
    ...metadata,
    document_id: 5,
    question_id: 'fictional-q'
  })
  expect(gate.requestReader).toHaveBeenCalledTimes(1)
  expect(api).not.toHaveBeenCalledWith('POST', '/ncert-tags/install', expect.anything())
})

it('displays manual-source proposal provenance without opening or saving automatically', async () => {
  vi.clearAllMocks()
  vi.mocked(listDocuments).mockResolvedValue([
    { id: 5, title: 'Fictional PDF', scanned: false, chunks: 2, page_count: 2 } as never
  ])
  vi.mocked(getPyqPapers).mockResolvedValue([
    { phase: 'prelims', year: 2025, paper: 'gs-paper-1' } as never
  ])
  const hash = 'a'.repeat(64)
  const spy = vi.spyOn(semanticQueue, 'parseNcertReviewQueueFile').mockResolvedValueOnce([
    {
      receipt: {
        external_question_id: 'UPSC-CSE-PRELIMS-2025-GS1-EN-071',
        version_origin: 'synthetic',
        question_text_sha256: hash,
        question_version_id: hash,
        query_sha256: hash,
        paper_sha256: hash,
        question_page: 33,
        pdf_sha256: hash,
        page: 2,
        paragraph_text_sha256: hash
      },
      bookCode: 'demo1',
      year: 2025,
      number: 71,
      independentReview: 'partial-direct',
      sourceProof: {
        nativeChapterAnchorReplayed: true,
        questionTextIndexBound: true,
        questionOriginalReplayStatus: 'source-crop-metadata-bound-not-owner-compared',
        localOwnerComparisonRequired: true
      },
      transcriptProvenance: {
        lane: 'manual-punctuation-proposal',
        sourceCropSha256: hash,
        sourceMetadataSha256: hash,
        frozenReferenceSha256: hash
      }
    }
  ])
  try {
    const user = userEvent.setup()
    render(
      <LocaleProvider locale="en">
        <NcertRecoveryPanel />
      </LocaleProvider>
    )
    await screen.findByRole('option', { name: 'Fictional PDF' })
    await user.upload(
      screen.getByLabelText('Open private review queue (JSON)'),
      new File(['{}'], 'synthetic.json', { type: 'application/json' })
    )
    await screen.findByRole('button', { name: 'Use 2025 Q71 · demo1 · page 2' })
    expect(
      screen.getByText(/separately visually supported punctuation proposal, not machine-exact/)
    ).toBeInTheDocument()
    expect(api).not.toHaveBeenCalled()
  } finally {
    spy.mockRestore()
  }
})
