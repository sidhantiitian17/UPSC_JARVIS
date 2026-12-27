import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BookmarkPanel } from './bookmark-panel'
import { LocaleProvider } from '../i18n/locale-context'

const chunk = {
  id: 11,
  page: 5,
  ordinal: 0,
  char_start: 0,
  char_end: 17,
  text: 'Invented passage.'
}
const source = {
  document_id: 7,
  chunk_id: 11,
  page: 5,
  ordinal: 0,
  char_start: 0,
  char_end: 17,
  quote: chunk.text,
  book_sha256: 'b'.repeat(64),
  source_digest: 'd'.repeat(64)
}
const route = '/library/documents/7/chunks/11/annotation'
const saved = {
  ...source,
  id: 'a'.repeat(32),
  version: 1,
  note: 'Private note',
  created_at: 't',
  updated_at: 't'
}
type Res = { status: number; body: unknown }
function setup(
  get: () => Res | Promise<Res> = () => ({
    status: 200,
    body: { source, annotation: null, reference: null }
  })
): ReturnType<typeof vi.fn> {
  const api = vi.fn(async (req: { method: string; path: string; body?: unknown }): Promise<Res> => {
    if (req.path === '/sessions/active') return { status: 200, body: null }
    if (req.path.includes('/pages/5/chunks')) return { status: 200, body: [chunk] }
    if (req.path.includes('/pages/6/chunks')) return { status: 200, body: [] }
    if (req.path === route && req.method === 'GET') return get()
    if (req.path === route && req.method === 'POST') return { status: 200, body: saved }
    if (req.path === route && req.method === 'PUT')
      return { status: 409, body: { detail: 'Source changed' } }
    if (req.path === route && req.method === 'DELETE')
      return { status: 200, body: { deleted: true } }
    return { status: 404, body: null }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = { api }
  return api
}
afterEach(() => delete (window as unknown as { jarvis?: unknown }).jarvis)

describe('Private paragraph annotations', () => {
  it('loads only on explicit open and saves only after owner confirmation', async () => {
    const api = setup()
    render(<BookmarkPanel documentId={7} page={5} />)
    const open = await screen.findByRole('button', { name: 'Annotate paragraph 1' })
    expect(api.mock.calls.some(([r]) => r.path === route)).toBe(false)
    await userEvent.click(open)
    await screen.findByLabelText('Private margin note')
    expect(screen.getByRole('button', { name: 'Save highlight' })).toBeDisabled()
    await userEvent.type(screen.getByLabelText('Private margin note'), 'Private note')
    await userEvent.click(screen.getByLabelText('I confirm this exact paragraph and note.'))
    await userEvent.click(screen.getByRole('button', { name: 'Save highlight' }))
    await screen.findByText('Saved indexed paragraph highlight')
    expect(api).toHaveBeenCalledWith({
      method: 'POST',
      path: route,
      body: { source_digest: source.source_digest, note: 'Private note', confirmed: true }
    })
  })
  it('does not show stale text or auto-delete; requires explicit versioned deletion', async () => {
    const api = setup(() => ({
      status: 200,
      body: { source: null, annotation: null, reference: { id: saved.id, version: 2 } }
    }))
    render(<BookmarkPanel documentId={7} page={5} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Annotate paragraph 1' }))
    await screen.findByText(/stored note is not shown/)
    expect(screen.queryByLabelText('Private margin note')).not.toBeInTheDocument()
    expect(screen.queryByText('Private note')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete annotation' })).toBeDisabled()
    await userEvent.click(screen.getByLabelText('I want to delete this saved annotation.'))
    await userEvent.click(screen.getByRole('button', { name: 'Delete annotation' }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith({
        method: 'DELETE',
        path: route,
        body: { id: saved.id, version: 2, confirmed: true }
      })
    )
  })
  it('discards pending preview after lock or page change', async () => {
    let finish!: (r: Res) => void
    const api = setup(
      () =>
        new Promise<Res>((resolve) => {
          finish = resolve
        })
    )
    const { rerender } = render(<BookmarkPanel documentId={7} page={5} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Annotate paragraph 1' }))
    await waitFor(() => expect(api.mock.calls.some(([r]) => r.path === route)).toBe(true))
    rerender(<BookmarkPanel documentId={7} page={5} annotationsLocked />)
    await act(async () =>
      finish({
        status: 200,
        body: { source, annotation: saved, reference: { id: saved.id, version: 1 } }
      })
    )
    expect(screen.queryByRole('button', { name: 'Annotate paragraph 1' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Private margin note')).not.toBeInTheDocument()
    rerender(<BookmarkPanel documentId={7} page={6} />)
    expect(screen.queryByLabelText('Private margin note')).not.toBeInTheDocument()
    expect(api.mock.calls.filter(([r]) => r.method !== 'GET')).toHaveLength(0)
  })
  it('clears an edited note and quote when a versioned update is refused', async () => {
    const api = setup(() => ({
      status: 200,
      body: { source, annotation: saved, reference: { id: saved.id, version: 1 } }
    }))
    render(<BookmarkPanel documentId={7} page={5} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Annotate paragraph 1' }))
    const input = await screen.findByLabelText('Private margin note')
    expect(input).toHaveValue('Private note')
    await userEvent.clear(input)
    await userEvent.type(input, 'edited private note')
    await userEvent.click(screen.getByLabelText('I confirm this exact paragraph and note.'))
    await userEvent.click(screen.getByRole('button', { name: 'Save note changes' }))
    await screen.findByRole('alert')
    expect(screen.queryByLabelText('Private margin note')).not.toBeInTheDocument()
    expect(api).toHaveBeenCalledWith({
      method: 'PUT',
      path: route,
      body: { id: saved.id, version: 1, note: 'edited private note', confirmed: true }
    })
  })
  it('refuses a source belonging to another page without revealing its note', async () => {
    setup(() => ({
      status: 200,
      body: {
        source: { ...source, page: 6 },
        annotation: { ...saved, page: 6 },
        reference: { id: saved.id, version: 1 }
      }
    }))
    render(<BookmarkPanel documentId={7} page={5} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Annotate paragraph 1' }))
    await screen.findByRole('alert')
    expect(screen.queryByLabelText('Private margin note')).not.toBeInTheDocument()
  })
})

it('keeps the private note and owner confirmation across locale switches, with one explicit save', async () => {
  const api = setup()
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <BookmarkPanel documentId={7} page={5} />
    </LocaleProvider>
  )
  const user = userEvent.setup()
  const rr = render(view('en'))
  await user.click(await screen.findByRole('button', { name: 'Annotate paragraph 1' }))
  await user.type(await screen.findByLabelText('Private margin note'), 'Private note')
  await user.click(screen.getByLabelText('I confirm this exact paragraph and note.'))
  const reads = api.mock.calls.length
  rr.rerender(view('hi'))
  expect(screen.getByRole('region', { name: 'अनुच्छेद का निजी नोट' })).toHaveTextContent(chunk.text)
  expect(screen.getByLabelText('निजी मार्जिन नोट')).toHaveValue('Private note')
  expect(screen.getByLabelText('मैं इस सटीक अनुच्छेद और नोट की पुष्टि करता हूँ।')).toBeChecked()
  expect(api).toHaveBeenCalledTimes(reads)
  await user.click(screen.getByRole('button', { name: 'हाइलाइट सहेजें' }))
  await screen.findByText('इंडेक्स किए गए अनुच्छेद का हाइलाइट सहेजा गया')
  expect(api).toHaveBeenCalledWith({
    method: 'POST',
    path: route,
    body: { source_digest: source.source_digest, note: 'Private note', confirmed: true }
  })
  expect(api.mock.calls.filter(([r]) => r.path === route && r.method === 'POST')).toHaveLength(1)
  const savedCalls = api.mock.calls.length
  rr.rerender(view('en'))
  expect(screen.getByRole('region', { name: 'Paragraph annotation' })).toHaveTextContent(chunk.text)
  expect(screen.getByLabelText('Private margin note')).toHaveValue('Private note')
  expect(screen.getByLabelText('I confirm this exact paragraph and note.')).not.toBeChecked()
  expect(screen.getByRole('button', { name: 'Delete annotation' })).toBeDisabled()
  expect(api).toHaveBeenCalledTimes(savedCalls)
})

it('requires the same explicit versioned delete after switching a hidden-source annotation', async () => {
  const api = setup(() => ({
    status: 200,
    body: { source: null, annotation: null, reference: { id: saved.id, version: 2 } }
  }))
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <BookmarkPanel documentId={7} page={5} />
    </LocaleProvider>
  )
  const rr = render(view('en'))
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Annotate paragraph 1' }))
  await screen.findByText(/stored note is not shown/)
  const reads = api.mock.calls.length
  rr.rerender(view('hi'))
  expect(screen.getByText(/सहेजा हुआ नोट नहीं दिखाया जा रहा/)).toBeVisible()
  expect(screen.queryByLabelText('निजी मार्जिन नोट')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'नोट हटाएँ' })).toBeDisabled()
  expect(api).toHaveBeenCalledTimes(reads)
  await user.click(screen.getByLabelText('मैं इस सहेजे हुए नोट को हटाना चाहता हूँ।'))
  rr.rerender(view('en'))
  expect(screen.getByLabelText('I want to delete this saved annotation.')).toBeChecked()
  expect(api).toHaveBeenCalledTimes(reads)
  await user.click(screen.getByRole('button', { name: 'Delete annotation' }))
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith({
      method: 'DELETE',
      path: route,
      body: { id: saved.id, version: 2, confirmed: true }
    })
  )
  expect(api.mock.calls.filter(([r]) => r.method === 'DELETE' && r.path === route)).toHaveLength(1)
  expect(screen.queryByRole('region', { name: 'Paragraph annotation' })).not.toBeInTheDocument()
})
