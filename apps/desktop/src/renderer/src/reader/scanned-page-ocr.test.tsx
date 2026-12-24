import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ScannedPageOcr } from './scanned-page-ocr'

const sha = 'a'.repeat(64)
const suggestion = {
  status: 'machine-suggestion',
  engine: 'tesseract',
  language: 'eng',
  source_sha256: sha,
  pages: [{ page: 4, text: 'Synthetic page suggestion' }],
  text: 'Synthetic page suggestion'
}

afterEach(() => vi.unstubAllGlobals())

it('requires explicit owner action and accepts only exact page and edition result', async () => {
  const api = vi.fn().mockResolvedValue({ status: 200, body: suggestion })
  vi.stubGlobal('jarvis', { api })
  render(<ScannedPageOcr documentId={7} page={4} bookSha256={sha} />)
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Preview this page with local OCR' }))
  expect(await screen.findByLabelText('Unverified OCR machine suggestion')).toHaveTextContent(
    suggestion.text
  )
  expect(api).toHaveBeenCalledWith({
    path: '/library/documents/7/pages/4/ocr-preview',
    method: 'POST',
    body: { book_sha256: sha, confirmed: true }
  })
  expect(api).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Discard OCR preview' }))
  expect(screen.queryByLabelText('Unverified OCR machine suggestion')).not.toBeInTheDocument()
})

it('refuses wrong edition and hides stale result on discard or keyed page navigation', async () => {
  let complete!: (value: { status: number; body: typeof suggestion }) => void
  const api = vi
    .fn()
    .mockResolvedValueOnce({ status: 200, body: { ...suggestion, source_sha256: 'b'.repeat(64) } })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve
        })
    )
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve
        })
    )
  vi.stubGlobal('jarvis', { api })
  const { rerender } = render(
    <ScannedPageOcr key="four" documentId={7} page={4} bookSha256={sha} />
  )
  fireEvent.click(screen.getByRole('button', { name: 'Preview this page with local OCR' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('No suggestion retained')
  expect(screen.queryByLabelText('Unverified OCR machine suggestion')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Preview this page with local OCR' }))
  fireEvent.click(screen.getByRole('button', { name: 'Discard OCR preview' }))
  await act(async () => complete({ status: 200, body: suggestion }))
  expect(screen.queryByLabelText('Unverified OCR machine suggestion')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Preview this page with local OCR' }))
  rerender(<ScannedPageOcr key="five" documentId={7} page={5} bookSha256={sha} />)
  await act(async () => complete({ status: 200, body: suggestion }))
  expect(screen.queryByLabelText('Unverified OCR machine suggestion')).not.toBeInTheDocument()
  expect(screen.getByRole('heading')).toHaveTextContent('Scanned page 5')
})
