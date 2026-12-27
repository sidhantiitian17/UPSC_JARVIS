import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { RecentlyRemoved } from './recently-removed'

const SHA = 'a'.repeat(64)

function setup(filePresent = true): {
  api: ReturnType<typeof vi.fn>
  onChanged: ReturnType<typeof vi.fn>
} {
  let rows = [
    {
      sha256: SHA,
      title: 'Polity',
      path: 'C:\\books\\Polity.pdf',
      page_count: 120,
      removed_at: '2026-12-27T10:00:00+00:00',
      file_present: filePresent
    }
  ]
  const api = vi.fn(async ({ method, path }: { method: string; path: string }) => {
    if (path === '/library/recently-removed' && method === 'GET') return { status: 200, body: rows }
    if (path === `/library/recently-removed/${SHA}/restore` && method === 'POST') {
      rows = []
      return { status: 200, body: { document_id: 7, title: 'Polity', duplicate: false } }
    }
    if (path === `/library/recently-removed/${SHA}` && method === 'DELETE') {
      rows = []
      return { status: 200, body: { removed: true } }
    }
    return { status: 404, body: null }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = { api }
  return { api, onChanged: vi.fn() }
}

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

it('adds a removed book back and says what does not come back', async () => {
  const { api, onChanged } = setup()
  render(<RecentlyRemoved onChanged={onChanged} />)
  expect(await screen.findByText('Polity')).toBeInTheDocument()
  expect(screen.getByText(/old sessions, cards and notes do not come back/)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Add back' }))
  expect(await screen.queryByText('Polity')).not.toBeInTheDocument()
  expect(api.mock.calls.map(([r]) => `${r.method} ${r.path}`)).toContain(
    `POST /library/recently-removed/${SHA}/restore`
  )
  expect(onChanged).toHaveBeenCalled()
})

it('cannot add back a missing file, and forgetting asks first', async () => {
  const { api } = setup(false)
  render(<RecentlyRemoved onChanged={vi.fn()} />)
  expect(await screen.findByText(/no longer at that place/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Add back' })).toBeDisabled()
  await userEvent.click(screen.getByRole('button', { name: 'Forget' }))
  expect(screen.getByText(/PDF file itself is not deleted/)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Forget entry' }))
  expect(await screen.queryByText('Polity')).not.toBeInTheDocument()
  expect(api.mock.calls.map(([r]) => `${r.method} ${r.path}`)).toContain(
    `DELETE /library/recently-removed/${SHA}`
  )
})
