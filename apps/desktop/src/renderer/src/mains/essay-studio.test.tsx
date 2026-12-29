import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { EssayStudio } from './essay-studio'
import { OutlinePanel } from './outline-panel'

vi.mock('../api/client', () => ({ api: vi.fn(), ApiError: class extends Error {} }))

const result = {
  preview_only: true,
  present_fields: ['thesis'],
  missing_fields: ['perspectives', 'counterargument', 'outline', 'conclusion'],
  distinct_perspective_lines: 0,
  distinct_outline_lines: 0,
  repeated_pairs: [],
  source: { status: 'none', passage: null }
}
it('shows owner-authored map and explicit structural review; changing notes clears the preview without saving', async () => {
  vi.mocked(api).mockReset()
  vi.mocked(api).mockImplementation(async (method, path) => {
    if (method === 'GET' && path === '/mains/outlines/sociology')
      return { mode: 'sociology', fields: [], draft: null }
    if (method === 'GET' && path === '/mains/outlines/essay')
      return { mode: 'essay', fields: [{ id: 'thesis', label: 'Thesis' }], draft: null }
    if (method === 'POST' && path === '/mains/essay/preview') return result
    throw Error('unexpected route')
  })
  const user = userEvent.setup()
  render(<OutlinePanel />)
  await user.click(screen.getByText('Specialty outline workshop'))
  await screen.findByLabelText('Practice question')
  await user.selectOptions(screen.getByLabelText('Practice specialty'), 'essay')
  await user.type(await screen.findByLabelText('Practice question'), 'Owner prompt')
  await user.type(screen.getByLabelText('Thesis'), 'My thesis')
  expect(screen.getByRole('region', { name: 'Essay Studio' })).toHaveTextContent('My thesis')
  expect(screen.queryByRole('region', { name: 'Structural self-review' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Check essay structure' }))
  expect(await screen.findByText('Structural self-review · not a grade')).toBeVisible()
  expect(api).toHaveBeenLastCalledWith('POST', '/mains/essay/preview', {
    prompt: 'Owner prompt',
    notes: {
      thesis: 'My thesis',
      perspectives: '',
      counterargument: '',
      outline: '',
      conclusion: ''
    },
    source: null,
    confirmed: true
  })
  expect(screen.getByRole('button', { name: 'Save private outline' })).toBeDisabled()
  await user.type(screen.getByLabelText('Thesis'), ' changed')
  expect(screen.queryByRole('region', { name: 'Structural self-review' })).not.toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(3)
  // Previewing and typing never save: zero PUTs in the whole essay flow.
  expect(vi.mocked(api).mock.calls.filter((call) => call[0] === 'PUT')).toHaveLength(0)
})

it('explicitly checks selected opinion revision and never shows a pending source quote', async () => {
  const opinion = {
    id: 'a'.repeat(32),
    revision: 'b'.repeat(64),
    issue: 'Invented topic',
    source_status: 'pending-check'
  }
  const source = {
    document_id: 1,
    chunk_id: 2,
    page: 3,
    book_sha256: 'c'.repeat(64),
    source_digest: 'd'.repeat(64),
    quote: 'Invented exact source'
  }
  vi.mocked(api).mockReset()
  vi.mocked(api).mockResolvedValueOnce([opinion])
  vi.mocked(api).mockResolvedValueOnce({
    ...result,
    source: { status: 'verified-local-edition', passage: source }
  })
  vi.mocked(api).mockResolvedValueOnce({
    ...result,
    source: { status: 'pending-check', passage: null }
  })
  const user = userEvent.setup()
  render(
    <EssayStudio
      prompt="Owner prompt"
      notes={{ thesis: 'My thesis' }}
      text={{ draft: '', rewrite: '' }}
      onTextChange={vi.fn()}
      disabled={false}
    />
  )
  expect(api).not.toHaveBeenCalled()
  await user.click(screen.getByText('Optional local source from Opinion Bank'))
  await user.click(screen.getByRole('button', { name: 'Load attached local opinion sources' }))
  await user.selectOptions(
    await screen.findByLabelText('Selected local opinion source'),
    opinion.id
  )
  await user.click(
    screen.getByRole('button', { name: 'Check essay structure and selected source' })
  )
  expect(await screen.findByText(source.quote)).toBeVisible()
  expect(api).toHaveBeenLastCalledWith(
    'POST',
    '/mains/essay/preview',
    expect.objectContaining({
      source: { opinion_id: opinion.id, revision: opinion.revision },
      confirmed: true
    })
  )
  await user.click(
    screen.getByRole('button', { name: 'Check essay structure and selected source' })
  )
  await waitFor(() => expect(screen.getByText(/Source is pending or changed/)).toBeVisible())
  expect(screen.queryByText(source.quote)).not.toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(3)
})
