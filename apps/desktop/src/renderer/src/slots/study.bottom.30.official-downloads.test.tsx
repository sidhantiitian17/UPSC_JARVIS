import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { api, addDocument } from '../api/client'
import Downloads from './study.bottom.30.official-downloads'

vi.mock('../api/client', () => ({ api: vi.fn(), addDocument: vi.fn() }))

it('requires an explicit download, shows provenance and offers a separate import', async () => {
  const url = 'https://ncert.nic.in/textbook/pdf/chapter.pdf'
  const sha256 = 'd'.repeat(64)
  vi.mocked(api).mockResolvedValue({
    source: 'NCERT',
    url,
    sha256,
    path: 'chapter.pdf',
    retrieved_at: '2026-12-01T00:00:00Z'
  })
  vi.mocked(addDocument).mockResolvedValue({ duplicate: false } as never)
  render(<Downloads />)
  await userEvent.type(screen.getByLabelText(/Direct PDF URL/), url)
  expect(api).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'Download PDF' }))
  expect(api).toHaveBeenCalledWith('POST', '/library/official-downloads', { url })
  expect(await screen.findByText(new RegExp(sha256))).toBeInTheDocument()
  expect(screen.getByText(/2026-12-01/)).toBeInTheDocument()
  expect(addDocument).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'Add to library' }))
  expect(addDocument).toHaveBeenCalledWith('chapter.pdf')
})
