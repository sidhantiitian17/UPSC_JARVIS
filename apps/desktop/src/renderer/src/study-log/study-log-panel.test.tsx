import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { LogEntry, Quality } from './session-api'
import { StudyLogPanel } from './study-log-panel'
import { LocaleProvider } from '../i18n/locale-context'

const FORMULA = '100 × focused time ÷ elapsed time'
const missing: Quality = {
  status: 'not_recorded',
  score: null,
  elapsed_seconds: null,
  focused_seconds: null,
  pauses: null,
  pause_points: null,
  untimed_seconds: null,
  formula: FORMULA
}
const entry = (over: Partial<LogEntry>): LogEntry => ({
  id: 1,
  document_id: 7,
  document_title: 'Polity',
  started_at: '2026-12-01T10:00:00+00:00',
  ended_at: '2026-12-01T10:50:00+00:00',
  start_page: 5,
  end_page: 9,
  topics: [{ id: 'gs2.polity', title: 'Constitution' }],
  focused_seconds: 2700,
  result: 'passed',
  gate_correct: 8,
  gate_total: 10,
  can_retag: true,
  quality: missing,
  ...over
})
const good: Quality = {
  ...missing,
  status: 'scored',
  score: 80,
  elapsed_seconds: 3000,
  focused_seconds: 2700,
  pauses: { user_count: 1, user_seconds: 60, idle_count: 1, idle_seconds: 120 },
  pause_points: 10,
  untimed_seconds: 120
}
const leaf = (id: string, title: string): object => ({ id, title, children: [] })
const TREE = [
  { id: 'gs2', title: 'GS II', children: [leaf('gs2.polity', 'Constitution')] },
  { id: 'gs3', title: 'GS III', children: [leaf('gs3.economy', 'Indian Economy')] }
]

let sessions: LogEntry[]
let total: number
const api = vi.fn()
const sent = (): string[] =>
  api.mock.calls.map(([r]) => `${r.method} ${decodeURIComponent(r.path)}`)

beforeEach(() => {
  sessions = [entry({ quality: good }), entry({ id: 2, result: 'cancelled', can_retag: false })]
  total = 30
  api.mockReset().mockImplementation(async ({ method, path }) => {
    if (path === '/syllabus/tree') return { status: 200, body: TREE }
    if (path.startsWith('/sessions/export'))
      return { status: 200, body: { csv: 'date\r\n', sessions: 30 } }
    if (method === 'PUT') return { status: 200, body: {} }
    return {
      status: 200,
      body: {
        total,
        sessions,
        books: [{ id: 7, title: 'Polity' }],
        topics: [{ id: 'gs2.polity', title: 'Constitution' }]
      }
    }
  })
  vi.stubGlobal('jarvis', { api })
})
afterEach(() => vi.unstubAllGlobals())

async function open(): Promise<void> {
  render(<StudyLogPanel />)
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Show study log' }))
  await screen.findByRole('table')
}

it('shows each session with its result, quality and the formula', async () => {
  await open()
  const [, first, second] = screen.getAllByRole('row')
  for (const text of ['Polity', '5–9', 'Constitution', '45', 'Gate passed (8/10)', '80/100'])
    expect(within(first).getByText(text)).toBeInTheDocument()
  expect(
    within(first).getByText(
      '45 min focused of 50 min. 1 pause (1 min), 1 idle pause (2 min), 10 points off. 2 min without the timer.'
    )
  ).toBeInTheDocument()
  expect(within(second).getByText('Not recorded')).toBeInTheDocument()
  expect(within(second).queryByRole('button')).toBeNull()
  expect(screen.getByText(new RegExp(`Quality = ${FORMULA}`))).toBeInTheDocument()
})

it('pages, and starts again from the newest when a filter changes', async () => {
  await open()
  expect(screen.getByText('1–2 of 30')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Older' }))
  await waitFor(() => expect(sent()).toContain('GET /sessions?limit=25&offset=25'))
  expect(screen.getByRole('button', { name: 'Older' })).toBeDisabled()
  fireEvent.change(screen.getByLabelText('Result'), { target: { value: 'passed' } })
  fireEvent.change(screen.getByLabelText('Book'), { target: { value: '7' } })
  fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-01' } })
  await waitFor(() =>
    expect(sent().at(-1)).toBe(
      'GET /sessions?document_id=7&result=passed&first_day=2026-12-01&limit=25&offset=0'
    )
  )
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
  await waitFor(() => expect(sent().at(-1)).toBe('GET /sessions?limit=25&offset=0'))
})

it('exports every match of the filter as a CSV file', async () => {
  const create = vi.fn((blob: Blob) => (blob.size ? 'blob:log' : ''))
  vi.stubGlobal(
    'URL',
    Object.assign(class extends URL {}, { createObjectURL: create, revokeObjectURL: vi.fn() })
  )
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
  await open()
  fireEvent.change(screen.getByLabelText('Topic'), { target: { value: 'gs2.polity' } })
  fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }))
  expect(await screen.findByText(/The file has 30 sessions/)).toBeInTheDocument()
  expect(sent()).toContain('GET /sessions/export?node_id=gs2.polity')
  expect(create.mock.calls[0][0].type).toContain('text/csv')
  expect(click).toHaveBeenCalledOnce()
  click.mockRestore()
})

it('replaces the topics of a session and reloads the log', async () => {
  await open()
  fireEvent.click(screen.getByRole('button', { name: /^Change topics of Polity/ }))
  const old = await screen.findByRole('checkbox', { name: /Constitution/ })
  expect(old).toBeChecked()
  expect(screen.getByText(/progress from this session move/)).toBeInTheDocument()
  fireEvent.click(old)
  expect(screen.getByRole('button', { name: 'Save topics' })).toBeDisabled()
  fireEvent.change(screen.getByLabelText('Find a topic'), { target: { value: 'economy' } })
  fireEvent.click(screen.getByRole('checkbox', { name: /Indian Economy/ }))
  sessions = [entry({ topics: [{ id: 'gs3.economy', title: 'Indian Economy' }] })]
  fireEvent.click(screen.getByRole('button', { name: 'Save topics' }))
  await waitFor(() =>
    expect(within(screen.getByRole('table')).getByText('Indian Economy')).toBeInTheDocument()
  )
  expect(api).toHaveBeenCalledWith(
    expect.objectContaining({
      method: 'PUT',
      path: '/sessions/1/tags',
      body: { node_ids: ['gs3.economy'] }
    })
  )
  expect(screen.queryByLabelText('Find a topic')).toBeNull()
})

it('switches the open topic picker and measured quality without reloading or changing the receipt', async () => {
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <StudyLogPanel />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  fireEvent.click(screen.getByRole('button', { name: 'Show study log' }))
  await screen.findByRole('table')
  fireEvent.click(screen.getByRole('button', { name: /^Change topics of Polity/ }))
  await screen.findByRole('checkbox', { name: /Constitution/ })
  fireEvent.change(screen.getByLabelText('Find a topic'), { target: { value: 'economy' } })
  fireEvent.click(screen.getByRole('checkbox', { name: /Indian Economy/ }))
  const beforeSwitch = api.mock.calls.length
  rerender(view('hi'))
  expect(screen.getByRole('region', { name: 'Polity के विषय' })).toBeVisible()
  expect(screen.getByLabelText('विषय खोजें')).toHaveValue('economy')
  expect(screen.getByRole('checkbox', { name: /Indian Economy/ })).toBeChecked()
  expect(screen.getByText('80/100')).toBeVisible()
  expect(screen.getByText(/50 मिनट में से 45 मिनट फ़ोकस/)).toBeVisible()
  expect(api).toHaveBeenCalledTimes(beforeSwitch)
  rerender(view('en'))
  expect(screen.getByLabelText('Find a topic')).toHaveValue('economy')
  expect(screen.getByRole('checkbox', { name: /Indian Economy/ })).toBeChecked()
  expect(api).toHaveBeenCalledTimes(beforeSwitch)
  fireEvent.click(screen.getByRole('button', { name: 'Save topics' }))
  expect(api).toHaveBeenCalledWith(
    expect.objectContaining({
      method: 'PUT',
      path: '/sessions/1/tags',
      body: { node_ids: ['gs2.polity', 'gs3.economy'] }
    })
  )
  await waitFor(() => expect(screen.queryByLabelText('Find a topic')).toBeNull())
})

it('says when the log is empty or cannot be read', async () => {
  sessions = []
  total = 0
  render(<StudyLogPanel />)
  const toggle = screen.getByRole('button', { name: 'Show study log' })
  fireEvent.click(toggle)
  expect(await screen.findByText(/No sessions yet/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
  fireEvent.click(toggle)
  api.mockResolvedValue({ status: 500, body: null })
  fireEvent.click(toggle)
  expect(await screen.findByRole('alert')).toHaveTextContent('That did not work')
  expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
})

it('opens flashcards from a finished log row, fetching only on preview', async () => {
  await open()
  const [, first, second] = screen.getAllByRole('row')
  expect(within(second).queryByRole('button', { name: /flashcards/i })).toBeNull()
  fireEvent.click(within(first).getByRole('button', { name: /flashcards of Polity/i }))
  expect(
    await screen.findByRole('button', { name: /preview session flashcards/i })
  ).toBeInTheDocument()
  expect(sent().some((call) => call.includes('/flashcards'))).toBe(false)
})
