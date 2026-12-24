import { createHash } from 'node:crypto'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { MainsArchivePanel } from './mains-archive-panel'
import type { SourceRow } from './mains-archive-index'

vi.mock('../pyq/booklet-viewer', () => ({
  default: ({ unverified = false }: { unverified?: boolean }) => (
    <div aria-label="Synthetic archive viewer" data-unverified={String(unverified)} />
  )
}))

afterEach(() => vi.unstubAllGlobals())

const bytes = '%PDF-1.4\nfictional'
const sha = createHash('sha256').update(bytes).digest('hex')
const synthetic: SourceRow[] = [
  {
    year: 2026,
    slot: 'essay',
    choice: '',
    title: 'Synthetic essay',
    url: 'https://www.upsc.gov.in/essay.pdf',
    digest: sha
  },
  {
    year: 2026,
    slot: 'language-a',
    choice: 'Hindi',
    title: 'Synthetic qualifying',
    url: 'https://www.upsc.gov.in/hindi.pdf',
    digest: null
  },
  {
    year: 2026,
    slot: 'optional-1',
    choice: 'Sociology',
    title: 'Synthetic optional',
    url: 'https://www.upsc.gov.in/soc.pdf',
    digest: null
  }
]
const file = new File([bytes], 'private.pdf', { type: 'application/pdf' })

function cryptoDigest(): void {
  vi.stubGlobal('crypto', {
    subtle: {
      digest: async (_algorithm: string, data: ArrayBuffer) =>
        Uint8Array.from(createHash('sha256').update(new Uint8Array(data)).digest()).buffer
    }
  })
}

it('shows 99 historical locator slots but zero session byte matches, with year and alternative choices', async () => {
  render(
    <MemoryRouter>
      <MainsArchivePanel />
    </MemoryRouter>
  )
  expect(
    screen.getByText(
      /99\/99 historical source locators.*77\/99 historical digest pins.*0 current session byte matches/i
    )
  ).toBeInTheDocument()
  const list = screen.getByRole('list', { name: /nine mains paper slots/i })
  expect(within(list).getAllByRole('listitem')).toHaveLength(9)
  for (const label of ['Exam year', 'Qualifying Paper A', 'Optional subject']) {
    expect(screen.getByRole('combobox', { name: label, exact: true })).toHaveAttribute(
      'aria-label',
      label
    )
  }
  await userEvent.click(screen.getByText(/year completeness/i))
  const table = screen.getByRole('table', { name: /historical source completeness/i })
  expect(within(table).getAllByRole('row')).toHaveLength(12)
  await userEvent.click(within(table).getByRole('button', { name: '2016' }))
  expect(screen.getByLabelText('Exam year')).toHaveValue('2016')
  await userEvent.selectOptions(screen.getByLabelText('Optional subject'), 'Anthropology')
  expect(within(list).getByText(/Optional I · Anthropology/i)).toBeInTheDocument()
  await userEvent.click(within(list).getByRole('button', { name: 'Select english-b' }))
  expect(screen.getByRole('link', { name: /historical official-domain locator/i })).toHaveAttribute(
    'href',
    'https://www.upsc.gov.in/sites/default/files/ENGLISH%20%28COM%29.pdf'
  )
  expect(screen.getByLabelText('Local Mains PDF')).toBeDisabled()
  expect(
    screen.getByRole('checkbox', {
      name: 'I am authorized to use this private local PDF.',
      exact: true
    })
  ).toHaveAttribute('aria-label', 'I am authorized to use this private local PDF.')
})

it('only opens authorized matching pinned file and clears bytes when choosing another slot', async () => {
  cryptoDigest()
  render(
    <MemoryRouter>
      <MainsArchivePanel catalogue={synthetic} />
    </MemoryRouter>
  )
  await userEvent.click(screen.getByRole('button', { name: 'Select essay' }))
  await userEvent.click(screen.getByRole('checkbox'))
  await userEvent.upload(screen.getByLabelText('Local Mains PDF'), file)
  expect(await screen.findByText(/historical byte digest matches/i)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: /open digest-matched/i }))
  expect(await screen.findByLabelText('Synthetic archive viewer')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Select language-a' }))
  expect(screen.queryByLabelText('Synthetic archive viewer')).not.toBeInTheDocument()
  expect(screen.getByLabelText('Local Mains PDF')).toBeDisabled()
  await userEvent.click(screen.getByRole('checkbox'))
  await userEvent.upload(screen.getByLabelText('Local Mains PDF'), file)
  expect(await screen.findByText(/edition unverified/i)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /open digest-matched/i })).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: /open unverified private PDF/i })).toBeInTheDocument()
  expect(screen.getByLabelText('Local Mains PDF')).toHaveAccessibleDescription(/64 MiB/)
  expect(screen.queryByLabelText('Synthetic archive viewer')).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: /open unverified private PDF/i }))
  expect(await screen.findByLabelText('Synthetic archive viewer')).toHaveAttribute(
    'data-unverified',
    'true'
  )
  await userEvent.click(screen.getByRole('checkbox'))
  expect(screen.queryByLabelText('Synthetic archive viewer')).not.toBeInTheDocument()
})

it('refuses wrong pinned bytes and discards completed hash after consent is revoked', async () => {
  cryptoDigest()
  render(
    <MemoryRouter>
      <MainsArchivePanel catalogue={synthetic} />
    </MemoryRouter>
  )
  await userEvent.click(screen.getByRole('button', { name: 'Select essay' }))
  await userEvent.click(screen.getByRole('checkbox'))
  await userEvent.upload(
    screen.getByLabelText('Local Mains PDF'),
    new File(['%PDF-other'], 'wrong.pdf', { type: 'application/pdf' })
  )
  expect(await screen.findByText(/digest differs/i)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /open digest-matched/i })).not.toBeInTheDocument()
  let settle: (value: ArrayBuffer) => void = () => undefined
  const digest = vi.fn(
    () =>
      new Promise<ArrayBuffer>((resolve) => {
        settle = resolve
      })
  )
  vi.stubGlobal('crypto', { subtle: { digest } })
  await userEvent.upload(screen.getByLabelText('Local Mains PDF'), file)
  await waitFor(() => expect(digest).toHaveBeenCalledTimes(1))
  await userEvent.click(screen.getByRole('checkbox'))
  settle(Uint8Array.from(Buffer.from(sha, 'hex')).buffer)
  await waitFor(() =>
    expect(screen.getByRole('status')).toHaveTextContent('No local file checked.')
  )
  expect(screen.queryByRole('button', { name: /open digest-matched/i })).not.toBeInTheDocument()
})
