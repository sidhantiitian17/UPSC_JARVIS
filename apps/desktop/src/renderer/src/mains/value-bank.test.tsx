import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { ValueBank } from './value-bank'

const id = 'a'.repeat(32)
const quote = 'A fictional local paragraph.'
const passage = {
  document_id: 7,
  chunk_id: 21,
  page: 2,
  ordinal: 0,
  char_start: 0,
  char_end: quote.length,
  quote,
  source_digest: 'b'.repeat(64),
  book_sha256: 'c'.repeat(64)
}
const metadata = {
  id,
  category: 'quote',
  document_id: 7,
  document_title: 'Local study book',
  page: 2,
  version: 1,
  tags: ['gs2'],
  attestation: 'unattested',
  status: 'needs-check'
}
const reviewed = {
  id,
  version: 1,
  category: 'quote',
  document_title: metadata.document_title,
  owner_note: 'Private note',
  passage,
  tags: ['gs2'],
  attestation: 'unattested',
  attested_at: null,
  status: 'verified-local-edition'
}
function setup(stale = false, initiallyEmpty = false): ReturnType<typeof vi.fn> {
  let saved = !initiallyEmpty
  const api = vi.fn(async ({ method, path }: { method: string; path: string }) => {
    if ((path === '/mains/value-bank' || path.startsWith('/mains/value-bank?')) && method === 'GET')
      return { status: 200, body: !saved || path.includes('q=nomatch') ? [] : [metadata] }
    if (path.endsWith('/attest'))
      return {
        status: 200,
        body: {
          ...reviewed,
          version: 2,
          attestation: 'owner-attested',
          attested_at: '2026-12-25T00:00:00Z'
        }
      }
    if (path === '/library/documents')
      return { status: 200, body: [{ id: 7, title: metadata.document_title, page_count: 4 }] }
    if (path === '/library/documents/7/pages/2/chunks')
      return {
        status: 200,
        body: [{ id: 21, page: 2, ordinal: 0, text: quote, char_start: 0, char_end: quote.length }]
      }
    if (path.endsWith('/preview')) return { status: 200, body: passage }
    if (path.endsWith('/review'))
      return stale ? { status: 409, body: null } : { status: 200, body: reviewed }
    if (method === 'POST' && path === '/mains/value-bank') {
      saved = true
      return { status: 200, body: reviewed }
    }
    if (path.endsWith('/use')) return { status: 200, body: reviewed }
    if (method === 'DELETE') return { status: 204, body: null }
    return { status: 404, body: null }
  })
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  return api
}
it('shows metadata only, requires exact source check and explicit use, then appends but never saves the draft', async () => {
  const api = setup()
  const insert = vi.fn()
  render(<ValueBank onInsert={insert} remaining={1000} />)
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Open value-addition bank' }))
  await screen.findByText(/needs source check/)
  expect(screen.queryByText(quote)).not.toBeInTheDocument()
  expect(screen.queryByText('Private note')).not.toBeInTheDocument()
  const entry = screen.getByRole('group', { name: /Entry 1 · quote · Local study book · page 2/ })
  expect(entry.textContent).not.toContain(id)
  await user.click(within(entry).getByRole('button', { name: /Review source for entry/ }))
  await screen.findByText(quote)
  expect(insert).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Recheck and append to draft' }))
  expect(api).toHaveBeenCalledWith({
    method: 'POST',
    path: `/mains/value-bank/${id}/use`,
    body: { version: 1, source_digest: passage.source_digest, confirmed: true }
  })
  expect(insert).toHaveBeenCalledWith(`\n\n${quote}\n[Source: Local study book, p. 2]`)
  expect(api.mock.calls.some(([request]) => request.path.includes('/attempts'))).toBe(false)
})
it('refuses stale review but allows separately confirmed deletion', async () => {
  const api = setup(true)
  const insert = vi.fn()
  render(<ValueBank onInsert={insert} remaining={1000} />)
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Open value-addition bank' }))
  const entry = await screen.findByRole('group', {
    name: /Entry 1 · quote · Local study book · page 2/
  })
  await user.click(within(entry).getByRole('button', { name: /Review source for entry/ }))
  await screen.findByRole('alert')
  expect(
    screen.queryByRole('button', { name: 'Recheck and append to draft' })
  ).not.toBeInTheDocument()
  await user.click(within(entry).getByRole('button', { name: /Delete entry \d/ }))
  expect(screen.queryByText(id, { exact: false })).not.toBeInTheDocument()
  expect(api.mock.calls.some(([r]) => r.method === 'DELETE')).toBe(false)
  await user.click(screen.getByRole('button', { name: 'Confirm delete bank entry' }))
  expect(api).toHaveBeenCalledWith({
    method: 'DELETE',
    path: `/mains/value-bank/${id}`,
    body: { version: 1, confirmed: true }
  })
  expect(insert).not.toHaveBeenCalled()
})
it('requires explicit save confirmation for a selected exact Library paragraph', async () => {
  const api = setup(false, true)
  render(<ValueBank />)
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Open value-addition bank' }))
  await screen.findByRole('option', { name: metadata.document_title })
  expect(screen.queryByText(/needs source check/)).not.toBeInTheDocument()
  await user.selectOptions(screen.getByLabelText('Authorized local PDF'), '7')
  await user.clear(screen.getByLabelText('PDF page'))
  await user.type(screen.getByLabelText('PDF page'), '2')
  await user.click(screen.getByRole('button', { name: 'Choose paragraph' }))
  await user.click(await screen.findByRole('button', { name: 'Preview paragraph 1' }))
  await screen.findByText('Exact source preview')
  await user.type(screen.getByLabelText('Private owner note'), 'Private note')
  expect(screen.getByRole('button', { name: 'Confirm save entry' })).toBeDisabled()
  await user.click(screen.getByRole('checkbox', { name: /reviewed this exact authorized passage/ }))
  await user.click(screen.getByRole('button', { name: 'Confirm save entry' }))
  expect(api).toHaveBeenCalledWith({
    method: 'POST',
    path: '/mains/value-bank',
    body: {
      document_id: 7,
      chunk_id: 21,
      source_digest: passage.source_digest,
      category: 'quote',
      owner_note: 'Private note',
      tags: [],
      confirmed: true
    }
  })
  await screen.findByText('Saved owner labels. Source must be checked again before use.')
  await user.click(screen.getByRole('button', { name: 'Close value-addition bank' }))
  await user.click(screen.getByRole('button', { name: 'Open value-addition bank' }))
  const entry = await screen.findByRole('group', {
    name: /Entry 1 · quote · Local study book · page 2/
  })
  expect(screen.queryByText(quote)).not.toBeInTheDocument()
  expect(screen.queryByLabelText('Private owner note')).not.toBeInTheDocument()
  const entryLabel = `1: ${metadata.document_title} page ${metadata.page}`
  expect(within(entry).getByRole('button', { name: `Delete entry ${entryLabel}` })).toBeEnabled()
  await user.click(
    within(entry).getByRole('button', {
      name: `Review source for entry ${entryLabel}`
    })
  )
  await screen.findByText('Current local source review')
  expect(screen.getByText(quote)).toBeInTheDocument()
  expect(screen.getByLabelText('Private owner note')).toHaveValue('Private note')
})

it('searches metadata and attests only after explicit owner attestation', async () => {
  const api = setup()
  render(<ValueBank />)
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Open value-addition bank' }))
  await screen.findByText(/not owner-attested/)
  expect(screen.getByText(/tags: gs2/)).toBeInTheDocument()
  await user.type(screen.getByLabelText('Search bank metadata'), 'nomatch')
  await user.click(screen.getByRole('button', { name: 'Search bank' }))
  expect(api).toHaveBeenCalledWith({ method: 'GET', path: '/mains/value-bank?q=nomatch' })
  await user.clear(screen.getByLabelText('Search bank metadata'))
  await user.click(screen.getByRole('button', { name: 'Search bank' }))
  const entry = await screen.findByRole('group', {
    name: /Entry 1 · quote · Local study book · page 2/
  })
  await user.click(within(entry).getByRole('button', { name: /Review source for entry/ }))
  await screen.findByText(quote)
  expect(screen.getByRole('button', { name: 'Attest as owner' })).toBeDisabled()
  await user.click(screen.getByRole('checkbox', { name: /personally checked this fact/ }))
  await user.click(screen.getByRole('button', { name: 'Attest as owner' }))
  expect(api).toHaveBeenCalledWith({
    method: 'POST',
    path: `/mains/value-bank/${id}/attest`,
    body: { version: 1, source_digest: passage.source_digest, attested: true }
  })
  await screen.findByText(/Owner-attested against the exact source/)
})
