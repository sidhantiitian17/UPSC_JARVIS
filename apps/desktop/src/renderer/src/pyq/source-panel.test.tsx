import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type PyqSource } from '../api/client'
import { SourcePanel } from './source-panel'
import { LocaleProvider } from '../i18n/locale-context'

const mock = vi.hoisted(() => ({
  find: vi.fn(),
  compare: vi.fn(),
  openPage: vi.fn(),
  question: vi.fn(),
  split: vi.fn(),
  locked: false,
  revision: 0
}))
vi.mock('../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/client')>()),
  findPyqSources: mock.find,
  comparePyqSources: mock.compare,
  getPyqQuestion: mock.question
}))
vi.mock('../reader/split-view/split-view', () => ({
  SplitView: (props: unknown) => {
    mock.split(props)
    return <div>side-by-side stub</div>
  }
}))
vi.mock('../gate/gate-host', () => ({
  useGate: () => ({
    requestReader: mock.openPage,
    annotationsLocked: mock.locked,
    privacyRevision: mock.revision
  })
}))

const citation = (id: number, title: string, page: number, text: string): PyqSource => ({
  chunk_id: id,
  document_id: id + 20,
  title,
  text,
  page,
  char_start: 4,
  char_end: 4 + text.length,
  matched_terms: ['shoreline'],
  coverage: 0.5
})
const coast = citation(1, 'Coastal notes', 2, 'Coastal wetlands protect the shoreline.')
const water = citation(2, 'Water survey', 3, 'The shoreline survey recorded muddy wetlands.')
const unsaved = citation(3, 'Unsaved reading', 1, 'The shoreline eroded during storms.')
const record = {
  year: 2025,
  tags: [{ node_id: 'pre.env', title: 'Environment', status: 'accepted', source: 'owner' }],
  passages: [
    { ...coast, book_sha256: 'a'.repeat(64) },
    { ...water, book_sha256: 'b'.repeat(64) }
  ]
}

async function click(button: HTMLElement): Promise<void> {
  await act(async () => {
    fireEvent.click(button)
  })
}

async function loadSaved(): Promise<void> {
  render(<SourcePanel questionId="sample-id" />)
  await click(screen.getByRole('button', { name: /find local passages/i }))
  const a = screen.getByRole('checkbox', { name: /compare.*coastal notes.*page 2/i })
  const b = screen.getByRole('checkbox', { name: /compare.*water survey.*page 3/i })
  expect(screen.queryByRole('checkbox', { name: /unsaved reading/i })).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: /compare selected passages/i })).toBeDisabled()
  await click(a)
  expect(screen.getByRole('button', { name: /compare selected passages/i })).toBeDisabled()
  await click(b)
  await click(screen.getByRole('button', { name: /compare selected passages/i }))
}

describe('saved local source comparison', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mock.locked = false
    mock.revision = 0
    mock.find.mockResolvedValue({ saved: [coast, water], suggestions: [unsaved] })
  })

  it('compares only two selected saved citations and opens their verified page in Reader', async () => {
    mock.compare.mockResolvedValue(record)
    await loadSaved()
    const area = screen.getByRole('region', { name: /saved source comparison/i })
    expect(within(area).getByText(/2025.*environment/i)).toBeInTheDocument()
    expect(within(area).getByText(coast.text)).toBeInTheDocument()
    expect(within(area).getByText(water.text)).toBeInTheDocument()
    expect(within(area).getByText(/indexed excerpt/i)).toBeInTheDocument()
    await click(within(area).getByRole('button', { name: /open water survey, page 3/i }))
    expect(mock.compare).toHaveBeenCalledWith('sample-id', [1, 2])
    expect(mock.openPage).toHaveBeenCalledWith({ documentId: 22, page: 3 })
  })

  it('shows the changed-file refusal and never presents the stale comparison', async () => {
    mock.compare.mockRejectedValue(new ApiError(409, { detail: 'The saved PDF has changed.' }))
    await loadSaved()
    expect(screen.getByRole('alert')).toHaveTextContent(/PDF has changed/i)
    expect(
      screen.queryByRole('region', { name: /saved source comparison/i })
    ).not.toBeInTheDocument()
  })

  it('opens the saved pages side by side with the linked question', async () => {
    mock.compare.mockResolvedValue(record)
    mock.question.mockResolvedValue({ year: 2025, stem: 'Which wetland protects?' })
    await loadSaved()
    await click(screen.getByRole('button', { name: 'View pages side by side' }))
    expect(screen.getByText('side-by-side stub')).toBeInTheDocument()
    expect(mock.question).toHaveBeenCalledWith('sample-id')
    expect(mock.split.mock.lastCall?.[0]).toMatchObject({
      question: { year: 2025, stem: 'Which wetland protects?', tags: ['Environment'] },
      panes: [
        { document_id: 21, page: 2, quote: coast.text, book_sha256: 'a'.repeat(64) },
        { document_id: 22, page: 3, quote: water.text, book_sha256: 'b'.repeat(64) }
      ]
    })
  })

  it('discards a pending local source result across privacy lock and revision', async () => {
    let resolve!: (sources: unknown) => void
    mock.find.mockReturnValue(
      new Promise((done) => {
        resolve = done
      })
    )
    const view = render(<SourcePanel questionId="sample-id" />)
    await click(screen.getByRole('button', { name: /find local passages/i }))
    mock.locked = true
    view.rerender(<SourcePanel questionId="sample-id" />)
    expect(screen.queryByRole('region', { name: 'Local reading sources' })).not.toBeInTheDocument()
    await act(async () => {
      resolve({ saved: [coast, water], suggestions: [] })
    })
    mock.locked = false
    mock.revision++
    view.rerender(<SourcePanel questionId="sample-id" />)
    expect(screen.getByRole('button', { name: /find local passages/i })).toBeEnabled()
    expect(screen.queryByText(coast.text)).not.toBeInTheDocument()
  })
})

it('switches source comparison copy EN-HI-EN without losing selected citations or changing passage text', async () => {
  mock.find.mockResolvedValue({ saved: [coast, water], suggestions: [unsaved] })
  mock.compare.mockResolvedValue(record)
  mock.locked = false
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <SourcePanel questionId="sample-id" />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  await click(screen.getByRole('button', { name: 'Find local passages' }))
  await click(screen.getByRole('checkbox', { name: 'Compare Coastal notes, page 2' }))
  const lookups = mock.find.mock.calls.length
  rerender(view('hi'))
  expect(
    screen.getByRole('checkbox', { name: 'Coastal notes, पृष्ठ 2 की तुलना करें' })
  ).toBeChecked()
  expect(screen.getByText(coast.text)).toBeVisible()
  expect(mock.find).toHaveBeenCalledTimes(lookups)
  await click(screen.getByRole('checkbox', { name: 'Water survey, पृष्ठ 3 की तुलना करें' }))
  await click(screen.getByRole('button', { name: 'चुने हुए अंशों की तुलना करें' }))
  const area = screen.getByRole('region', { name: 'सहेजे गए स्रोतों की तुलना' })
  expect(within(area).getByText(water.text)).toBeVisible()
  await click(within(area).getByRole('button', { name: 'Water survey, पृष्ठ 3 खोलें' }))
  expect(mock.compare).toHaveBeenLastCalledWith('sample-id', [1, 2])
  expect(mock.openPage).toHaveBeenLastCalledWith({ documentId: 22, page: 3 })
  rerender(view('en'))
  expect(screen.getByRole('region', { name: 'Saved source comparison' })).toBeVisible()
})
