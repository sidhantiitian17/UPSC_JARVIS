import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { AppRoutes } from '../routes'
import { QuestionBank } from './question-bank'

const prompt = 'Explain one trade-off in a fictional council.'
const question = {
  id: 2,
  revision: 0,
  prompt,
  topic: 'Governance',
  marks: 15,
  provenance: 'manual-supplied',
  attribution: ''
}

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

it('saves a private topic question only with permission and starts the original timer', async () => {
  let saved = false
  const api = vi.fn(async ({ method, path }: { method: string; path: string; body?: unknown }) => {
    if (path === '/mains/attempts/active') return { status: 200, body: null }
    if (path === '/mains/attempts') return { status: 200, body: [] }
    if (method === 'GET' && path.startsWith('/mains/questions')) {
      return { status: 200, body: { items: saved ? [question] : [], next_before_id: null } }
    }
    if (method === 'POST' && path === '/mains/questions') {
      saved = true
      return { status: 201, body: question }
    }
    if (method === 'POST' && path === '/mains/questions/2/practice')
      return {
        status: 201,
        body: {
          id: 8,
          revision: 0,
          prompt,
          answer: '',
          status: 'draft',
          source: 'question-bank',
          bank_source: {
            question_id: 2,
            question_revision: 0,
            topic: 'Governance',
            provenance: 'manual-supplied'
          },
          marks: 15,
          deadline_ms: Date.now() + 660_000,
          target_words: 250,
          rubric: { revision: 0, criteria: [] }
        }
      }
    return { status: 404, body: null }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = { api }
  render(
    <MemoryRouter initialEntries={['/mains']}>
      <AppRoutes />
    </MemoryRouter>
  )
  const owner = userEvent.setup()
  await owner.click(await screen.findByRole('button', { name: 'Add a question' }))
  await owner.click(screen.getByLabelText('Bank question'))
  await owner.paste(prompt)
  await owner.click(screen.getByLabelText('Study topic'))
  await owner.paste('Governance')
  await owner.selectOptions(screen.getByLabelText('Question format'), '15')
  await owner.selectOptions(
    screen.getByLabelText('Where did this question come from?'),
    'manual-supplied'
  )
  expect(screen.getByRole('button', { name: 'Save question' })).toBeDisabled()
  await owner.click(screen.getByLabelText('I have permission to use this question privately.'))
  await owner.click(screen.getByRole('button', { name: 'Save question' }))
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith({
      method: 'POST',
      path: '/mains/questions',
      body: {
        prompt,
        topic: 'Governance',
        marks: 15,
        provenance: 'manual-supplied',
        attribution: '',
        allow_private_use: true
      }
    })
  )
  await owner.click(screen.getByLabelText('Filter by study topic'))
  await owner.paste('Governance')
  await owner.click(screen.getByRole('button', { name: 'Filter questions' }))
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith({
      method: 'GET',
      path: '/mains/questions?topic=Governance',
      body: undefined
    })
  )
  await owner.click(await screen.findByRole('button', { name: 'Try intro and conclusion drill' }))
  expect(screen.getByText(/bank question 2 · revision 0/i)).toBeVisible()
  await owner.type(screen.getByLabelText('Two-line introduction'), 'Opening idea.')
  await owner.type(screen.getByLabelText('Two-line conclusion'), 'A final thought.')
  expect(screen.getByText(/2 words · 13\/240 characters/i)).toBeVisible()
  expect(screen.getByText(/temporary scratch work only unless you choose/i)).toBeVisible()
  expect(screen.queryByRole('timer', { name: 'Time remaining' })).not.toBeInTheDocument()
  expect(api.mock.calls.filter(([req]) => req.method !== 'GET')).toHaveLength(1)
  await owner.click(screen.getByRole('button', { name: 'Close and discard drill' }))
  await owner.click(screen.getByRole('button', { name: 'Try intro and conclusion drill' }))
  expect(screen.getByLabelText('Two-line introduction')).toHaveValue('')
  expect(screen.getByLabelText('Two-line conclusion')).toHaveValue('')
  await owner.click(screen.getByRole('button', { name: 'Close and discard drill' }))
  await owner.click(await screen.findByRole('button', { name: 'Start timed practice' }))
  expect(await screen.findByText('Saved bank question')).toBeInTheDocument()
  expect(screen.getByRole('timer', { name: 'Time remaining' })).toBeInTheDocument()
  expect(screen.getByLabelText('Your answer')).toHaveValue('')
  expect(api).toHaveBeenCalledWith({
    method: 'POST',
    path: '/mains/questions/2/practice',
    body: { revision: 0 }
  })
})

it('keeps scratch slots specific to each displayed bank revision and bounded', async () => {
  let rows = [
    { ...question, prompt: 'First original practice question.' },
    { ...question, id: 3, prompt: 'Second original practice question.' }
  ]
  const api = vi.fn(async () => ({ status: 200, body: { items: rows, next_before_id: null } }))
  ;(window as unknown as { jarvis: unknown }).jarvis = { api }
  const startAttempt = vi.fn()
  render(<QuestionBank practiceDisabled={false} onPractice={startAttempt} />)
  const owner = userEvent.setup()
  const first = within((await screen.findByText(rows[0].prompt)).closest('li')!)
  const second = within(screen.getByText(rows[1].prompt).closest('li')!)
  await owner.click(first.getByRole('button', { name: 'Try intro and conclusion drill' }))
  await owner.type(first.getByLabelText('Two-line introduction'), 'First private scratch')
  await owner.click(second.getByRole('button', { name: 'Try intro and conclusion drill' }))
  expect(second.getByLabelText('Two-line introduction')).toHaveValue('')
  fireEvent.change(second.getByLabelText('Two-line introduction'), {
    target: { value: 'z'.repeat(500) }
  })
  expect(second.getByLabelText('Two-line introduction')).toHaveValue('z'.repeat(240))
  expect(second.getByText('1 word · 240/240 characters')).toBeVisible()
  rows = [{ ...rows[0], revision: 1, prompt: 'Edited original practice question.' }, rows[1]]
  await owner.click(screen.getByRole('button', { name: 'Filter questions' }))
  const revised = within((await screen.findByText(rows[0].prompt)).closest('li')!)
  expect(revised.queryByLabelText('Two-line introduction')).not.toBeInTheDocument()
  await owner.click(revised.getByRole('button', { name: 'Try intro and conclusion drill' }))
  expect(revised.getByText(/bank question 2 · revision 1/i)).toBeVisible()
  expect(revised.getByLabelText('Two-line introduction')).toHaveValue('')
  expect(startAttempt).not.toHaveBeenCalled()
  expect(api.mock.calls).toHaveLength(2)
})

it('filters by paper, year, marks and origin, and keeps an official question official', async () => {
  const official = {
    ...question,
    origin: 'official-pdf',
    paper: 'gs-2',
    year: 2021,
    word_limit: 250,
    source_url: 'https://www.upsc.gov.in/made-up.pdf',
    source_sha256: 'e'.repeat(64),
    topic: 'made.gs2',
    topic_title: 'Councils'
  }
  const api = vi.fn(async ({ method }: { method: string; path: string }) =>
    method === 'GET'
      ? { status: 200, body: { items: [official], next_before_id: null } }
      : { status: 200, body: official }
  )
  ;(window as unknown as { jarvis: unknown }).jarvis = { api }
  render(<QuestionBank practiceDisabled={false} onPractice={vi.fn()} />)
  const owner = userEvent.setup()
  expect(
    await screen.findByText('GS II · 2021 · Councils · 15 marks · 250 words · Official paper')
  ).toBeVisible()
  await owner.selectOptions(screen.getByLabelText('Filter by paper'), 'gs-2')
  await owner.type(screen.getByLabelText('Filter by year'), '2021')
  await owner.selectOptions(screen.getByLabelText('Filter by marks'), '15')
  await owner.selectOptions(screen.getByLabelText('Filter by origin'), 'official-pdf')
  await owner.click(screen.getByRole('button', { name: 'Filter questions' }))
  await waitFor(() =>
    expect(api).toHaveBeenLastCalledWith({
      method: 'GET',
      path: '/mains/questions?paper=gs-2&year=2021&marks=15&origin=official-pdf',
      body: undefined
    })
  )
  await owner.click(await screen.findByRole('button', { name: 'Edit question' }))
  expect(screen.getByLabelText('Paper (optional)')).toBeDisabled()
  expect(screen.getByLabelText('Year (optional)')).toBeDisabled()
  await owner.click(screen.getByRole('button', { name: 'Save question' }))
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith({
      method: 'PUT',
      path: '/mains/questions/2',
      body: {
        prompt,
        topic: 'made.gs2',
        marks: 15,
        provenance: 'manual-supplied',
        attribution: '',
        allow_private_use: true,
        paper: 'gs-2',
        year: 2021,
        word_limit: 250,
        revision: 0
      }
    })
  )
})

it('offers the native source check only from the chosen supported GS-I bank row', async () => {
  const supported = {
    ...question,
    origin: 'official-pdf',
    paper: 'gs-1',
    year: 2021,
    source_url: 'https://upsc.gov.in/invented.pdf',
    source_sha256: 'e'.repeat(64),
    source_page: 2,
    source_number: '5',
    word_limit: 250
  }
  const unsupported = { ...supported, id: 3, prompt: 'Another invented topic.', paper: 'gs-2' }
  const api = vi.fn(async ({ path }: { path: string }) => {
    if (path.startsWith('/mains/questions'))
      return { status: 200, body: { items: [supported, unsupported], next_before_id: null } }
    return { status: 404, body: null }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = { api }
  render(<QuestionBank practiceDisabled={false} onPractice={vi.fn()} />)
  const first = within((await screen.findByText(supported.prompt)).closest('li')!)
  const second = within(screen.getByText(unsupported.prompt).closest('li')!)
  expect(first.getByRole('button', { name: 'Check local Mains source' })).toBeVisible()
  expect(second.queryByRole('button', { name: 'Check local Mains source' })).toBeNull()
  expect(api.mock.calls).toHaveLength(1)
  await userEvent.click(first.getByRole('button', { name: 'Check local Mains source' }))
  expect(await first.findByRole('alert')).toHaveTextContent('held')
  expect(api).toHaveBeenCalledWith({
    method: 'POST',
    path: '/mains/archive/association/status',
    body: { year: 2021, slot: 'gs-1', choice: '' }
  })
  expect(second.queryByRole('region', { name: 'Local Mains source eligibility' })).toBeNull()
  expect(api.mock.calls.some(([request]) => request.path.includes('native-source-confirm'))).toBe(
    false
  )
})
