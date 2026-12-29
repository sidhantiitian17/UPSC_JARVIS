import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi, type Mock } from 'vitest'
import type { components } from '@jarvis/shared'
import { CaMainsPromptPanel } from './mains-prompt-panel'
import { LocaleProvider } from '../i18n/locale-context'

const url = 'https://example.invalid/fixture'
const saved: components['schemas']['RelatedTarget'][] = [
  { kind: 'node', target_id: 'micro', title: 'Synthetic topic', matched_terms: [] },
  {
    kind: 'chunk',
    target_id: '8',
    title: 'Synthetic PDF',
    matched_terms: [],
    document_id: 2,
    page: 3
  }
]
const input = {
  source_id: 'fixture',
  url,
  node_id: 'micro',
  ca_chunk_id: 8,
  directive: 'Discuss',
  marks: 10
}
function passage(
  doc: number,
  chunk: number,
  page: number,
  quote: string,
  digit: string
): components['schemas']['ComparedPassage'] {
  return {
    document_id: doc,
    chunk_id: chunk,
    page,
    quote,
    ordinal: 0,
    char_start: 0,
    char_end: quote.length,
    book_sha256: digit.repeat(64),
    source_digest: 'c'.repeat(64)
  }
}
const preview = {
  ...input,
  status: 'offline-ca-static-practice-template',
  headline: {
    source_id: 'fixture',
    url,
    title: 'Synthetic context',
    provenance: 'owner_supplied_snapshot'
  },
  node_title: 'Synthetic topic',
  prompt: 'Discuss the synthetic topic, using both exact sources.',
  static_source: {
    ...passage(1, 7, 1, 'Synthetic static passage.', 'a'),
    mapping_revision: 'd'.repeat(64),
    node_revision: 'e'.repeat(64)
  },
  ca_source: passage(2, 8, 3, 'Synthetic current passage.', 'b'),
  target_words: 150,
  duration_seconds: 420,
  review_digest: 'f'.repeat(64),
  preview_token: '1'.repeat(64)
}
type Req = { method: string; path: string; body?: unknown }
function setup(): Mock<(request: Req) => Promise<{ status: number; body: unknown }>> {
  const mock = vi.fn<(request: Req) => Promise<{ status: number; body: unknown }>>(
    async (request: Req) =>
      request.path.endsWith('/preview')
        ? { status: 200, body: preview }
        : {
            status: 201,
            body: {
              id: 1,
              prompt: preview.prompt,
              topic: 'micro',
              marks: 10,
              provenance: 'manual-authored',
              attribution: 'receipt ' + preview.review_digest
            }
          }
  )
  vi.stubGlobal('jarvis', { api: mock })
  render(<CaMainsPromptPanel sourceId="fixture" url={url} saved={saved} />)
  fireEvent.click(screen.getByRole('button', { name: 'Build linked Mains practice prompt' }))
  return mock
}
afterEach(() => vi.unstubAllGlobals())
async function select(): Promise<void> {
  fireEvent.change(screen.getByLabelText('Static microtheme'), { target: { value: 'micro' } })
  fireEvent.change(screen.getByLabelText('Current affairs passage'), { target: { value: '8' } })
  fireEvent.click(screen.getByRole('button', { name: 'Preview linked practice question' }))
  await screen.findByText('Synthetic static passage.')
}
it('requires explicit saved source selection, exact dual preview and private approval before saving', async () => {
  const mock = setup()
  expect(screen.getByRole('button', { name: 'Preview linked practice question' })).toBeDisabled()
  await select()
  expect(screen.getByText('Synthetic current passage.')).toBeVisible()
  expect(screen.getByText(/headline context \(not verified fact\)/i)).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Save private Mains practice question' })
  ).toBeDisabled()
  fireEvent.click(screen.getByLabelText(/I reviewed the exact prompt/))
  fireEvent.click(screen.getByRole('button', { name: 'Save private Mains practice question' }))
  await screen.findByText('Saved a private manual practice question in your Mains question bank.')
  expect(mock).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/current-affairs/mains-prompt/save',
    body: {
      ...input,
      review_digest: preview.review_digest,
      preview_token: preview.preview_token,
      confirmed: true,
      allow_private_use: true
    }
  })
  expect(screen.queryByText('Synthetic current passage.')).not.toBeInTheDocument()
})
it('clears preview on selection change, handles stale save, and leaves no excerpts on close', async () => {
  const mock = setup()
  await select()
  fireEvent.change(screen.getByLabelText('Practice marks'), { target: { value: '15' } })
  expect(screen.queryByText('Synthetic static passage.')).not.toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('Practice marks'), { target: { value: '10' } })
  await select()
  mock.mockResolvedValueOnce({ status: 409, body: { detail: 'changed' } })
  fireEvent.click(screen.getByLabelText(/I reviewed the exact prompt/))
  fireEvent.click(screen.getByRole('button', { name: 'Save private Mains practice question' }))
  await screen.findByRole('alert')
  expect(screen.queryByText('Synthetic current passage.')).not.toBeInTheDocument()
  expect(screen.queryByText(/Saved a private manual/)).not.toBeInTheDocument()
  await select()
  fireEvent.click(screen.getByRole('button', { name: 'Close linked practice prompt' }))
  await waitFor(() =>
    expect(screen.queryByText('Synthetic static passage.')).not.toBeInTheDocument()
  )
  expect(screen.queryByText('Synthetic current passage.')).not.toBeInTheDocument()
})

it('preserves exact source choices, unmodified prompt, both quotes and private consent through EN-HI-EN', async () => {
  const api = vi.fn(async (request: Req) =>
    request.path.endsWith('/preview')
      ? { status: 200, body: preview }
      : {
          status: 201,
          body: {
            id: 1,
            prompt: preview.prompt,
            topic: 'micro',
            marks: 10,
            provenance: 'manual-authored',
            attribution: 'receipt ' + preview.review_digest
          }
        }
  )
  vi.stubGlobal('jarvis', { api })
  const panel = <CaMainsPromptPanel sourceId="fixture" url={url} saved={saved} />
  const { rerender } = render(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  fireEvent.click(screen.getByRole('button', { name: 'Build linked Mains practice prompt' }))
  fireEvent.change(screen.getByLabelText('Static microtheme'), { target: { value: 'micro' } })
  fireEvent.change(screen.getByLabelText('Current affairs passage'), { target: { value: '8' } })
  rerender(<LocaleProvider locale="hi">{panel}</LocaleProvider>)
  expect(screen.getByLabelText('स्थिर सूक्ष्म-विषय')).toHaveValue('micro')
  expect(screen.getByLabelText('समसामयिकी अंश')).toHaveValue('8')
  expect(screen.getByLabelText('अभ्यास निर्देश')).toHaveValue('Discuss')
  expect(screen.getByLabelText('अभ्यास अंक')).toHaveValue('10')
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(
    screen.getByRole('button', { name: 'लिंक किए अभ्यास प्रश्न का पूर्वावलोकन करें' })
  )
  expect(await screen.findByText(preview.static_source.quote)).toBeVisible()
  expect(screen.getByText(preview.ca_source.quote)).toBeVisible()
  expect(screen.getByText(preview.prompt)).toBeVisible()
  expect(screen.getByText('10 अंक · 150 शब्द · 7 मिनट')).toBeVisible()
  expect(screen.getByRole('button', { name: 'निजी Mains अभ्यास प्रश्न सहेजें' })).toBeDisabled()
  expect(api).toHaveBeenCalledExactlyOnceWith({
    method: 'POST',
    path: '/current-affairs/mains-prompt/preview',
    body: input
  })
  fireEvent.click(
    screen.getByRole('checkbox', {
      name: 'मैंने सटीक प्रश्न और दोनों स्थानीय अंशों की समीक्षा की है और इन्हें निजी उपयोग में ले सकता हूँ।'
    })
  )
  rerender(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  expect(screen.getByRole('checkbox', { name: /I reviewed the exact prompt/ })).toBeChecked()
  expect(screen.getByText(preview.prompt)).toBeVisible()
  expect(api).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Save private Mains practice question' }))
  expect(
    await screen.findByText('Saved a private manual practice question in your Mains question bank.')
  ).toBeVisible()
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/current-affairs/mains-prompt/save',
    body: {
      ...input,
      review_digest: preview.review_digest,
      preview_token: preview.preview_token,
      confirmed: true,
      allow_private_use: true
    }
  })
})
