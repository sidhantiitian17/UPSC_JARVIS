import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi, type Mock } from 'vitest'
import { createHash, webcrypto } from 'node:crypto'
import { rasterPhoto } from './ocr-photo-pdf'
vi.mock('./ocr-photo-pdf', async (load) => ({
  ...(await load<typeof import('./ocr-photo-pdf')>()),
  rasterPhoto: vi.fn()
}))
import { OcrPreview } from './ocr-preview'
const gate = vi.hoisted(() => ({
  annotationsLocked: false,
  privacyRevision: 0,
  privacyPending: false,
  privacyUncertain: false
}))
vi.mock('../gate/gate-host', () => ({ useGate: () => gate }))
import { DraftAnswer, type Attempt } from './attempt-forms'

const available = {
  available: true,
  engine: 'tesseract',
  language: 'eng',
  limitations: 'Machine suggestion only'
}
const pickedPdf = 'JVBERi0xLjc='
const selectedHash = createHash('sha256').update(Buffer.from(pickedPdf, 'base64')).digest('hex')
const suggestion = {
  status: 'machine-suggestion',
  engine: 'tesseract',
  language: 'eng',
  source_sha256: selectedHash,
  pages: [{ page: 1, text: 'machine draft' }],
  text: 'machine draft',
  limitations: 'Machine suggestion only'
}
type FixtureRequest = { path: string; method: string; body?: unknown }
type FixtureResponse = { status: number; body: typeof available | typeof suggestion }
function setup(
  answer = '',
  status = available
): {
  api: Mock<(request: FixtureRequest) => Promise<FixtureResponse>>
  pickMainsOcrPdf: Mock<() => Promise<import('@jarvis/shared').MainsOcrPdfResult>>
  onSave: Mock
} {
  vi.stubGlobal('crypto', webcrypto)
  const api = vi.fn(async (request: FixtureRequest) => ({
    status: 200,
    body: request.path === '/mains/ocr/status' ? status : suggestion
  }))
  const pickMainsOcrPdf = vi.fn(async (): Promise<import('@jarvis/shared').MainsOcrPdfResult> => ({
    kind: 'selected',
    pdf_base64: pickedPdf
  }))
  vi.stubGlobal('jarvis', { api, pickMainsOcrPdf })
  const onSave = vi.fn()
  const now = Date.now()
  const attempt = {
    answer,
    id: 1,
    marks: 10,
    target_words: 150,
    deadline_ms: now + 420000
  } as Attempt
  render(<DraftAnswer attempt={attempt} busy={false} onSave={onSave} onAutosave={vi.fn()} />)
  return { api, pickMainsOcrPdf, onSave }
}
afterEach(() => {
  vi.unstubAllGlobals()
  gate.annotationsLocked = false
  gate.privacyPending = false
  gate.privacyUncertain = false
  gate.privacyRevision = 0
})
async function openPreview(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Preview scanned answer' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Choose photos or PDF' }))
  await screen.findByLabelText('Correct machine transcription')
}

it('requires explicit corrected text and replacement consent; never auto-saves or submits', async () => {
  const { api, pickMainsOcrPdf, onSave } = setup('original answer')
  expect(api).not.toHaveBeenCalled()
  expect(pickMainsOcrPdf).not.toHaveBeenCalled()
  await openPreview()
  const original = screen.getByLabelText('Your answer')
  expect(original).toHaveValue('original answer')
  const corrected = screen.getByLabelText('Correct machine transcription')
  fireEvent.change(corrected, { target: { value: 'Corrected answer' } })
  const use = screen.getByRole('button', { name: 'Use corrected text in draft' })
  expect(use).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox', { name: /replace my existing/i }))
  fireEvent.change(original, { target: { value: 'changed original' } })
  expect(use).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox', { name: /replace my existing/i }))
  fireEvent.change(corrected, { target: { value: 'Final correction' } })
  expect(use).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox', { name: /replace my existing/i }))
  fireEvent.click(use)
  expect(original).toHaveValue('Final correction')
  expect(onSave).not.toHaveBeenCalled()
  expect(api).toHaveBeenCalledTimes(2)
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/mains/ocr/preview',
    body: { pdf_base64: pickedPdf }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
  expect(onSave).toHaveBeenCalledExactlyOnceWith('Final correction', false)
})

it('cancel discards a late OCR response and preserves old answer', async () => {
  const { api, onSave } = setup('original')
  let resolve: (value: { status: number; body: unknown }) => void = () => undefined
  api
    .mockImplementationOnce(async () => ({ status: 200, body: available }))
    .mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r
        }) as never
    )
  fireEvent.click(screen.getByRole('button', { name: 'Preview scanned answer' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Choose photos or PDF' }))
  await waitFor(() => expect(api).toHaveBeenCalledTimes(2))
  fireEvent.click(screen.getByRole('button', { name: 'Cancel OCR preview' }))
  await act(async () => resolve({ status: 200, body: suggestion }))
  expect(screen.queryByLabelText('Correct machine transcription')).not.toBeInTheDocument()
  expect(screen.getByLabelText('Your answer')).toHaveValue('original')
  expect(onSave).not.toHaveBeenCalled()
})

it('unavailable local engine never opens picker or requests preview', async () => {
  const { api, pickMainsOcrPdf, onSave } = setup('original', { ...available, available: false })
  fireEvent.click(screen.getByRole('button', { name: 'Preview scanned answer' }))
  expect(await screen.findByText(/local Tesseract OCR is unavailable/i)).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Choose photos or PDF' })).not.toBeInTheDocument()
  expect(pickMainsOcrPdf).not.toHaveBeenCalled()
  expect(api).toHaveBeenCalledExactlyOnceWith({
    method: 'GET',
    path: '/mains/ocr/status',
    body: undefined
  })
  expect(onSave).not.toHaveBeenCalled()
})

it('refuses a malformed machine preview inconsistent with per-page text', async () => {
  const { api, onSave } = setup('original')
  api
    .mockImplementationOnce(async () => ({ status: 200, body: available }))
    .mockImplementationOnce(async () => ({
      status: 200,
      body: { ...suggestion, text: 'unbound extra text' }
    }))
  fireEvent.click(screen.getByRole('button', { name: 'Preview scanned answer' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Choose photos or PDF' }))
  expect(await screen.findByText(/local OCR could not complete/i)).toBeVisible()
  expect(screen.queryByLabelText('Correct machine transcription')).not.toBeInTheDocument()
  expect(screen.getByLabelText('Your answer')).toHaveValue('original')
  expect(onSave).not.toHaveBeenCalled()
})

it('refuses valid-shaped OCR text from a different selected PDF digest', async () => {
  const { api, onSave } = setup('original')
  const unrelatedDigest = createHash('sha256').update('%PDF-different').digest('hex')
  api
    .mockImplementationOnce(async () => ({ status: 200, body: available }))
    .mockImplementationOnce(async () => ({
      status: 200,
      body: { ...suggestion, source_sha256: unrelatedDigest }
    }))
  fireEvent.click(screen.getByRole('button', { name: 'Preview scanned answer' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Choose photos or PDF' }))
  expect(await screen.findByText(/local OCR could not complete/i)).toBeVisible()
  expect(screen.queryByLabelText('Correct machine transcription')).not.toBeInTheDocument()
  expect(screen.getByLabelText('Your answer')).toHaveValue('original')
  expect(onSave).not.toHaveBeenCalled()
})

it('cannot preview when actual selected bytes cannot be independently hashed', async () => {
  const { api, onSave } = setup('original')
  vi.stubGlobal('crypto', {})
  fireEvent.click(screen.getByRole('button', { name: 'Preview scanned answer' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Choose photos or PDF' }))
  expect(await screen.findByText(/local OCR could not complete/i)).toBeVisible()
  expect(api).toHaveBeenCalledTimes(1)
  expect(screen.queryByLabelText('Correct machine transcription')).not.toBeInTheDocument()
  expect(screen.getByLabelText('Your answer')).toHaveValue('original')
  expect(onSave).not.toHaveBeenCalled()
})

it('cancel during selected-byte hashing discards result without sending any preview request', async () => {
  const { api, onSave } = setup('original')
  let completeDigest: (value: ArrayBuffer) => void = () => undefined
  const digest = vi.fn(
    () =>
      new Promise<ArrayBuffer>((resolve) => {
        completeDigest = resolve
      })
  )
  vi.stubGlobal('crypto', { subtle: { digest } })
  fireEvent.click(screen.getByRole('button', { name: 'Preview scanned answer' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Choose photos or PDF' }))
  await waitFor(() => expect(digest).toHaveBeenCalledTimes(1))
  fireEvent.click(screen.getByRole('button', { name: 'Cancel OCR preview' }))
  await act(async () => completeDigest(Uint8Array.from(Buffer.from(selectedHash, 'hex')).buffer))
  expect(api).toHaveBeenCalledTimes(1)
  expect(screen.queryByLabelText('Correct machine transcription')).not.toBeInTheDocument()
  expect(screen.getByLabelText('Your answer')).toHaveValue('original')
  expect(onSave).not.toHaveBeenCalled()
})

it.each(['JVBERi0xLjc', 'JVBERi0xLjc=\n', 'JVBERi0xLjd=', 'YWJj'])(
  'refuses noncanonical base64 or non-PDF bytes before OCR',
  async (badBase64) => {
    const { api, pickMainsOcrPdf, onSave } = setup('original')
    pickMainsOcrPdf.mockResolvedValueOnce({ kind: 'selected', pdf_base64: badBase64 })
    fireEvent.click(screen.getByRole('button', { name: 'Preview scanned answer' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Choose photos or PDF' }))
    expect(await screen.findByText(/local OCR could not complete/i)).toBeVisible()
    expect(api).toHaveBeenCalledTimes(1)
    expect(screen.queryByLabelText('Correct machine transcription')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Your answer')).toHaveValue('original')
    expect(onSave).not.toHaveBeenCalled()
  }
)

it('creates only explicitly selected corrected text worksheet, never alters the answer, and invalidates it on edit/cancel', async () => {
  const { api, onSave } = setup('original answer')
  const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  const writeText = vi.fn(async () => undefined)
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  try {
    await openPreview()
    const corrected = screen.getByLabelText('Correct machine transcription')
    fireEvent.change(corrected, { target: { value: 'Corrected fictional line' } })
    fireEvent.click(screen.getByRole('button', { name: 'Compare corrected text for practice' }))
    const line = screen.getByRole('checkbox', { name: 'Corrected fictional line' })
    expect(line).toBeDisabled()
    fireEvent.click(
      screen.getByLabelText(
        'I checked these corrections against my selected PDF and want to practise them.'
      )
    )
    fireEvent.click(line)
    fireEvent.click(
      screen.getByRole('button', { name: 'Create printable text practice sheet (1/12)' })
    )
    const worksheet = screen.getByLabelText('Selected practice worksheet') as HTMLTextAreaElement
    expect(worksheet.value).toContain('Corrected fictional line')
    expect(worksheet.value).not.toContain(suggestion.text)
    expect(worksheet.value).not.toContain('original answer')
    expect(writeText).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Copy selected practice worksheet' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledExactlyOnceWith(worksheet.value))
    expect(screen.getByLabelText('Your answer')).toHaveValue('original answer')
    expect(onSave).not.toHaveBeenCalled()
    expect(api).toHaveBeenCalledTimes(2)
    fireEvent.change(corrected, { target: { value: 'New correction' } })
    expect(screen.queryByLabelText('Selected practice worksheet')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Copy selected practice worksheet' })
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel OCR preview' }))
    expect(screen.queryByLabelText('Correction practice worksheet')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Your answer')).toHaveValue('original answer')
  } finally {
    if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard)
    else Reflect.deleteProperty(navigator, 'clipboard')
  }
})

it('permits explicit photo reorder, verifies local PDF identity and exposes word cues without submitting', async () => {
  const { api, pickMainsOcrPdf, onSave } = setup()
  pickMainsOcrPdf.mockResolvedValueOnce({
    kind: 'photos',
    images: [
      { media_type: 'image/png', base64: 'first' },
      { media_type: 'image/jpeg', base64: 'second' }
    ]
  })
  vi.mocked(rasterPhoto)
    .mockResolvedValueOnce({ width: 200, height: 400, jpeg: '/9j/AQ==' })
    .mockResolvedValueOnce({ width: 600, height: 400, jpeg: '/9j/Ag==' })
  let posted = ''
  api.mockImplementation(async ({ path, body }) => {
    if (path.endsWith('/status')) return { status: 200, body: available }
    const bytes = Buffer.from((body as { pdf_base64: string }).pdf_base64, 'base64')
    posted = bytes.toString('ascii')
    return {
      status: 200,
      body: {
        ...suggestion,
        source_sha256: createHash('sha256').update(bytes).digest('hex'),
        pages: [
          {
            page: 1,
            text: suggestion.text,
            width: 750,
            height: 500,
            unclear: [{ text: 'machine', box: [10, 20, 30, 40] }],
            unclear_truncated: false
          },
          { page: 2, text: '', width: 250, height: 500, unclear: [], unclear_truncated: false }
        ]
      }
    }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Preview scanned answer' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Choose photos or PDF' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Move page 2 up' }))
  expect(api).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Read ordered photos locally' }))
  await screen.findByLabelText('Correct machine transcription')
  expect(posted.indexOf('/Width 600 /Height 400')).toBeLessThan(
    posted.indexOf('/Width 200 /Height 400')
  )
  const marker = screen.getByTitle('machine')
  expect(marker).toHaveStyle({ left: `${(100 * 10) / 750}%` })
  expect(onSave).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel OCR preview' }))
  expect(screen.queryByTitle('machine')).not.toBeInTheDocument()
})

it('drops an in-flight source response as soon as privacy locks, without reappearing after unlock', async () => {
  vi.stubGlobal('crypto', webcrypto)
  let resolve: (result: FixtureResponse) => void = () => undefined
  const api = vi.fn(async ({ path }: FixtureRequest) =>
    path.endsWith('/status')
      ? { status: 200, body: available }
      : new Promise<FixtureResponse>((r) => {
          resolve = r
        })
  )
  vi.stubGlobal('jarvis', {
    api,
    pickMainsOcrPdf: vi.fn(async () => ({ kind: 'selected', pdf_base64: pickedPdf }))
  })
  const onUse = vi.fn()
  const view = render(<OcrPreview draft="" disabled={false} onUse={onUse} />)
  fireEvent.click(screen.getByRole('button', { name: 'Preview scanned answer' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Choose photos or PDF' }))
  await waitFor(() => expect(api).toHaveBeenCalledTimes(2))
  gate.privacyPending = true
  view.rerender(<OcrPreview draft="" disabled={false} onUse={onUse} />)
  await act(async () => resolve({ status: 200, body: suggestion }))
  gate.privacyPending = false
  gate.privacyRevision++
  view.rerender(<OcrPreview draft="" disabled={false} onUse={onUse} />)
  expect(screen.queryByLabelText('Correct machine transcription')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Preview scanned answer' })).toBeInTheDocument()
  expect(onUse).not.toHaveBeenCalled()
})
