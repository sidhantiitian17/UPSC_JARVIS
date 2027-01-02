import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError } from '../api/client'
import { CopyRow } from './copy-row'
import { CopyViewer } from './viewer'
import type { TopperCopy } from './shared'

vi.mock('../api/client', async (original) => ({
  ...(await original<typeof import('../api/client')>()),
  api: vi.fn()
}))
const rendered: number[] = []
vi.mock('../reader/pdfjs-engine', () => ({
  pdfjsEngine: {
    open: async () => ({
      numPages: 5,
      destroy: () => undefined,
      getPage: async (n: number) => ({
        baseWidth: 600,
        render: async () => void rendered.push(n)
      })
    })
  }
}))

const copy: TopperCopy = {
  key: 'k1',
  label: 'Asha Rao · AIR 1 · CSE 2024 · GS1',
  topper: 'Asha Rao',
  rank: 1,
  year: 2024,
  url: 'https://copies.example.org/a.pdf',
  host: 'copies.example.org',
  paper: 'GS1',
  source: 'Inst A',
  questions: 20,
  link: 'served',
  checked: null,
  saved: false,
  document_id: null,
  document_pages: null
}

beforeEach(() => {
  rendered.length = 0
  vi.mocked(api).mockReset()
})

describe('Reading a topper copy inside the app', () => {
  it('opens from the copy row with name, AIR, year, paper and source, and closes back', async () => {
    vi.mocked(api).mockResolvedValue({ copy, base64: btoa('%PDF-fake'), size_bytes: 9 } as never)
    const user = userEvent.setup()
    render(
      <ul>
        <CopyRow copy={copy} linksChecked="2026-12-25" />
      </ul>
    )
    // The publisher link stays as the fallback.
    expect(screen.getByRole('link', { name: 'Open at copies.example.org' })).toHaveAttribute(
      'href',
      copy.url
    )
    await user.click(screen.getByRole('button', { name: /^Read in Jarvis/ }))
    const dialog = await screen.findByRole('dialog', { name: /Reading Asha Rao/ })
    expect(api).toHaveBeenCalledWith('POST', '/topper-answers/copies/k1/open')
    expect(within(dialog).getByRole('heading', { name: 'Asha Rao' })).toBeInTheDocument()
    expect(dialog).toHaveTextContent('AIR 1 · CSE 2024 · GS1')
    expect(dialog).toHaveTextContent('Published by Inst A (copies.example.org)')
    expect(await within(dialog).findByText('Page 1 of 5')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Next page' }))
    expect(await within(dialog).findByText('Page 2 of 5')).toBeInTheDocument()
    expect(rendered).toContain(2)
    await user.click(within(dialog).getByRole('button', { name: 'Close reader' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('opens at the question page and clamps it to the copy', async () => {
    vi.mocked(api).mockResolvedValue({ copy, base64: btoa('%PDF-fake'), size_bytes: 9 } as never)
    render(<CopyViewer copy={copy} page={4} onClose={() => undefined} />)
    expect(await screen.findByText('Page 4 of 5')).toBeInTheDocument()
  })

  it('says plainly when the publisher refuses, keeping the browser fallback', async () => {
    vi.mocked(api).mockRejectedValue(
      new ApiError(502, { detail: 'The publisher would not serve this copy to the app.' })
    )
    const onClose = vi.fn()
    const user = userEvent.setup()
    render(<CopyViewer copy={copy} onClose={onClose} />)
    expect(await screen.findByRole('alert')).toHaveTextContent(/would not serve/)
    expect(screen.getByRole('link', { name: 'Open at copies.example.org' })).toHaveAttribute(
      'href',
      copy.url
    )
    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalled()
  })

  it('retries the fetch in place after a publisher refusal', async () => {
    vi.mocked(api)
      .mockRejectedValueOnce(new ApiError(502, { detail: 'The publisher did not answer.' }))
      .mockResolvedValue({ copy, base64: btoa('%PDF-fake'), size_bytes: 9 } as never)
    const user = userEvent.setup()
    render(<CopyViewer copy={copy} onClose={() => undefined} />)
    await user.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Page 1 of 5')).toBeInTheDocument()
  })
})
