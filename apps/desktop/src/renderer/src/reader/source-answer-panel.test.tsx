import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { BookmarkPanel } from './bookmark-panel'
import { LocaleProvider } from '../i18n/locale-context'

const chunk = {
  id: 11,
  page: 5,
  ordinal: 0,
  text: 'Invented river council passage.',
  char_start: 0,
  char_end: 31
}
const route = '/library/documents/7/chunks/11/qa'
const preview = {
  document_id: 7,
  chunk_id: 11,
  page: 5,
  ordinal: 0,
  passage: chunk.text,
  selection_digest: 'a'.repeat(64),
  setup_revision: 'r1',
  available: true,
  model: 'fixture-model',
  endpoint: 'http://127.0.0.1:11434/v1'
}
type Response = { status: number; body: unknown }
type Req = { method: string; path: string; body?: unknown }
afterEach(() => delete (window as unknown as { jarvis?: unknown }).jarvis)

function view(locale: 'en' | 'hi'): React.JSX.Element {
  return (
    <LocaleProvider locale={locale}>
      <BookmarkPanel documentId={7} page={5} />
    </LocaleProvider>
  )
}

it('keeps the exact local question, privacy confirmation and raw answer during locale changes', async () => {
  let finish!: (value: Response) => void
  const pending = new Promise<Response>((resolve) => {
    finish = resolve
  })
  const api = vi.fn(async (req: Req): Promise<Response> => {
    if (req.path === '/sessions/active') return { status: 200, body: null }
    if (req.path.includes('/pages/5/chunks')) return { status: 200, body: [chunk] }
    if (req.path === route && req.method === 'GET') return { status: 200, body: preview }
    if (req.path === route && req.method === 'POST') return pending
    return { status: 404, body: null }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = { api }
  const user = userEvent.setup()
  const rr = render(view('en'))
  await user.click(await screen.findByRole('button', { name: 'Ask from paragraph 1' }))
  await user.type(await screen.findByLabelText('Question for this paragraph'), 'कौन सी council?')
  const readCount = api.mock.calls.length
  rr.rerender(view('hi'))
  const panel = screen.getByRole('region', { name: 'चुने हुए स्रोत पर सवाल' })
  expect(within(panel).getByLabelText('इस अनुच्छेद का सवाल')).toHaveValue('कौन सी council?')
  expect(within(panel).getByText(chunk.text)).toBeVisible()
  expect(within(panel).getByText(/fixture-model.*127.0.0.1/)).toBeVisible()
  expect(within(panel).getByText(/पहले से अनुमति पा चुका अनुरोध.*सेटअप बदलने पर/)).toBeVisible()
  expect(api).toHaveBeenCalledTimes(readCount)
  await user.click(within(panel).getByRole('button', { name: 'सवाल और अंश स्थानीय मॉडल को भेजें' }))
  expect(api).toHaveBeenCalledWith({
    method: 'POST',
    path: route,
    body: {
      selection_digest: preview.selection_digest,
      setup_revision: preview.setup_revision,
      question: 'कौन सी council?',
      allow_local_model: true
    }
  })
  expect(within(panel).getByText('स्थानीय मॉडल का इंतज़ार…')).toBeVisible()
  rr.rerender(view('en'))
  expect(screen.getByText('Waiting for the local model…')).toBeVisible()
  expect(api).toHaveBeenCalledTimes(readCount + 1)
  await act(async () =>
    finish({
      status: 200,
      body: {
        selection_digest: preview.selection_digest,
        setup_revision: preview.setup_revision,
        status: 'excerpt',
        answer: 'river council',
        citation: chunk.text
      }
    })
  )
  const english = screen.getByRole('region', { name: 'Selected source question' })
  expect(within(english).getByText('river council')).toBeVisible()
  expect(within(english).getByText(/not a verified answer/i)).toBeVisible()
  rr.rerender(view('hi'))
  const hindi = screen.getByRole('region', { name: 'चुने हुए स्रोत पर सवाल' })
  expect(within(hindi).getByText('river council')).toBeVisible()
  expect(within(hindi).getAllByText(chunk.text)).toHaveLength(2)
  expect(within(hindi).getByText(/सत्यापित जवाब नहीं/)).toBeVisible()
  expect(api).toHaveBeenCalledTimes(readCount + 1)
})
