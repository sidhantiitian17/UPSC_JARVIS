import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { EvidencePacketCard } from './evidence-packet-card'

afterEach(() => vi.unstubAllGlobals())

it('requires selected exact excerpts and an explicit local review, never an automatic transfer', async () => {
  const candidates = [1, 2].map((id) => ({
    title: `Book ${id}`,
    passage: {
      document_id: id,
      chunk_id: id,
      page: 2,
      ordinal: 0,
      char_start: 0,
      char_end: 6,
      quote: `text ${id}`,
      source_digest: 'a'.repeat(64),
      book_sha256: 'b'.repeat(64)
    }
  }))
  const packet = {
    provider: 'antigravity',
    disposition: 'preview-only',
    packet_digest: 'c'.repeat(64),
    citations: candidates.map((c) => c.passage),
    model_input: {
      question: 'Compare?',
      excerpts: candidates.map((c, i) => ({ id: `Q${i + 1}`, quote: c.passage.quote }))
    }
  }
  const api = vi.fn(async (request: { path: string }) => ({
    status: 200,
    body: request.path.endsWith('/preview')
      ? packet
      : { disposition: 'ready-for-review-not-sent', packet }
  }))
  vi.stubGlobal('jarvis', { api })
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <EvidencePacketCard candidates={candidates} />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  fireEvent.click(screen.getByLabelText(/Book 1/))
  fireEvent.click(screen.getByLabelText(/Book 2/))
  fireEvent.change(screen.getByLabelText('Question for these excerpts'), {
    target: { value: 'Compare?' }
  })
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Preview exact evidence packet' }))
  const text = (await screen.findByLabelText(
    'Exact proposed input (not sent)'
  )) as HTMLTextAreaElement
  expect(JSON.parse(text.value)).toEqual(packet.model_input)
  const confirm = screen.getByRole('button', { name: 'Confirm packet review (not sent)' })
  expect(confirm).toBeDisabled()
  rerender(view('hi'))
  expect(
    screen.getByRole('button', { name: 'साक्ष्य समीक्षा की पुष्टि करें (भेजा नहीं गया)' })
  ).toBeDisabled()
  expect(screen.getByLabelText('प्रस्तावित सटीक इनपुट (भेजा नहीं गया)')).toHaveValue(
    JSON.stringify(packet.model_input, null, 2)
  )
  expect(api).toHaveBeenCalledTimes(1)
  rerender(view('en'))
  fireEvent.click(screen.getByLabelText(/I reviewed these exact excerpts/))
  fireEvent.click(confirm)
  expect(
    await screen.findByText(/Not sent\. Antigravity execution is not enabled/i)
  ).toBeInTheDocument()
  expect(api.mock.calls.map(([r]) => r.path)).toEqual([
    '/library/compare/evidence/preview',
    '/library/compare/evidence/authorize'
  ])
  fireEvent.change(screen.getByLabelText('Question for these excerpts'), {
    target: { value: 'Another question' }
  })
  expect(screen.queryByLabelText('Exact proposed input (not sent)')).not.toBeInTheDocument()
})
