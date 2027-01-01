import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import type { components } from '@jarvis/shared'
import { AppRoutes } from '../routes'

const prompt = 'Explain a trade-off in a hypothetical local policy.'
const answer = 'Time is limited. A simpler process can reduce delays.'
const passage = {
  chunk_id: 21,
  document_id: 7,
  page: 2,
  char_start: 0,
  char_end: 34,
  excerpt: 'A synthetic source supports study.',
  document_title: 'My local evidence',
  document_sha256: 'a'.repeat(64)
}
type AttemptFixture = components['schemas']['MainsAttemptOut']
const rubric: AttemptFixture['rubric'] = {
  revision: 0,
  schema_version: 1,
  label: 'Practice rubric',
  late_penalty_pct: 0,
  criteria: [
    { id: 'relevance', title: 'Question focus', guide: 'Address the directive.', weight: 25 },
    { id: 'structure', title: 'Structure', guide: 'Group related points.', weight: 75 }
  ]
}
const makeAttempt = (over: object = {}): AttemptFixture => ({
  id: 1,
  source: 'manual',
  bank_source: null,
  prompt,
  marks: 10,
  status: 'draft',
  started_ms: Date.now(),
  deadline_ms: Date.now() + 420_000,
  finished_ms: null,
  target_words: 150,
  revision: 0,
  answer: '',
  word_count: 0,
  late: null,
  elapsed_seconds: null,
  score_pct: null,
  review: null,
  rubric,
  ...over
})

const target = {
  available: true,
  mode: 'local-model',
  provider: 'chosen',
  model: 'local-fixture:4b',
  endpoint: 'http://127.0.0.1:11434/v1'
}
type MockAttempt = ReturnType<typeof makeAttempt> | null
function setup(
  initial: MockAttempt = null,
  local = false,
  setBank = false
): ReturnType<typeof vi.fn> {
  const choices = [
    { id: 11, revision: 0, topic: 'Federalism', marks: 10, prompt: 'Short owner bank prompt.' },
    { id: 22, revision: 1, topic: 'Data ethics', marks: 15, prompt: 'Long owner bank prompt.' }
  ]
  let planned: {
    id: string
    revision: number
    status: string
    blocked_reason: null
    can_start_next: boolean
    items: {
      question_id: number
      question_revision: number
      topic: string
      marks: number
      attempt_id: number | null
      attempt_status: string
      frozen_question_available: boolean
    }[]
  } | null = null
  let attempt = initial
  const api = vi.fn(async (req: { method: string; path: string; body?: unknown }) => {
    if (req.path === '/mains/sets/current') return { status: 200, body: planned }
    if (setBank && req.path === '/mains/questions?limit=20') {
      return { status: 200, body: { items: choices, next_before_id: null } }
    }
    if (req.path === '/mains/sets' && req.method === 'POST') {
      planned = {
        id: 'f'.repeat(32),
        revision: 0,
        status: 'planned',
        blocked_reason: null,
        can_start_next: true,
        items: [...choices].reverse().map((question) => ({
          question_id: question.id,
          question_revision: question.revision,
          topic: question.topic,
          marks: question.marks,
          attempt_id: null,
          attempt_status: 'not-started',
          frozen_question_available: true
        }))
      }
      return { status: 201, body: planned }
    }
    if (req.path === '/mains/sets/current/next' && planned) {
      attempt = makeAttempt({
        source: 'question-bank',
        prompt: 'Long owner bank prompt.',
        marks: 15,
        deadline_ms: Date.now() + 660_000
      })
      planned = {
        ...planned,
        revision: 1,
        status: 'in-progress',
        can_start_next: false,
        items: planned.items.map((item, index) =>
          index === 0 ? { ...item, attempt_id: 1, attempt_status: 'draft' } : item
        )
      }
      return { status: 201, body: { set: planned, attempt } }
    }
    if (req.path === '/mains/attempts/1/evidence/search') return { status: 200, body: [passage] }
    if (req.path === '/mains/attempts/1/evidence') {
      return req.method === 'POST'
        ? {
            status: 201,
            body: {
              ...passage,
              id: 'b'.repeat(32),
              edition_status: 'verified-local-edition',
              review_revision: 0,
              judgement: null,
              note: ''
            }
          }
        : { status: 200, body: [] }
    }
    if (req.path === `/mains/attempts/1/evidence/${'b'.repeat(32)}/review`) {
      return {
        status: 200,
        body: {
          ...passage,
          id: 'b'.repeat(32),
          edition_status: 'verified-local-edition',
          review_revision: 1,
          judgement: 'contradicts',
          note: 'My note'
        }
      }
    }
    if (req.path === '/mains/feedback/status') {
      return { status: 200, body: local ? target : { available: false, mode: 'unavailable' } }
    }
    if (req.method === 'POST' && req.path.endsWith('/feedback')) {
      return {
        status: 200,
        body: {
          mode: 'local-model',
          rubric_revision: 0,
          input_truncated: false,
          remarks: [
            { dimension: 'body', kind: 'improve', quote: answer, comment: 'Name one trade-off.' }
          ],
          facts: [
            {
              kind: 'law',
              quote: 'It is set up under Article 370.',
              text: 'Check this Article, Act or judgment in the official text.'
            }
          ]
        }
      }
    }
    if (req.path === '/mains/questions')
      return { status: 200, body: { items: [], next_before_id: null } }
    if (req.path === '/mains/rubric') return { status: 200, body: rubric }
    if (req.method === 'GET' && req.path === '/mains/attempts') {
      return { status: 200, body: attempt ? [attempt] : [] }
    }
    if (req.path === '/mains/attempts/active') return { status: 200, body: attempt }
    if (req.method === 'POST' && req.path === '/mains/attempts') {
      attempt = makeAttempt()
      return { status: 201, body: attempt }
    }
    if (req.path.endsWith('/draft')) {
      attempt = makeAttempt({ ...(req.body as object), revision: 1 })
      return { status: 200, body: attempt }
    }
    if (req.path.endsWith('/submit')) {
      attempt = makeAttempt({
        ...(req.body as object),
        status: 'submitted',
        revision: 2,
        finished_ms: Date.now(),
        late: true,
        elapsed_seconds: 421
      })
      return { status: 200, body: attempt }
    }
    if (req.path.endsWith('/review')) {
      attempt = makeAttempt({
        status: 'submitted',
        revision: 3,
        answer,
        score_pct: 100,
        review: {
          method: 'self-review',
          label: 'Self-reviewed practice score',
          score_pct: 100,
          ratings: { relevance: 4, structure: 4 },
          note: 'Write a stronger conclusion.'
        }
      })
      return { status: 200, body: attempt }
    }
    if (req.method === 'DELETE' && req.path.endsWith('?confirm=yes')) {
      attempt = null
      return { status: 204, body: null }
    }
    return { status: 404, body: null }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = { api }
  render(
    <MemoryRouter initialEntries={['/mains']}>
      <AppRoutes />
    </MemoryRouter>
  )
  return api
}

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

describe('timed Mains practice', () => {
  it('starts a manual prompt, saves and submits the answer, and accepts only explicit self-review', async () => {
    const api = setup()
    const owner = userEvent.setup()
    const promptField = await screen.findByLabelText('Your prompt')
    await owner.click(promptField)
    await owner.paste(prompt)
    expect(promptField).toHaveValue(prompt)
    await owner.click(screen.getByRole('button', { name: 'Start practice' }))
    expect(await screen.findByRole('timer', { name: 'Time remaining' })).toBeInTheDocument()
    expect(screen.getByText('Manual prompt')).toBeInTheDocument()
    const sheet = screen.getByRole('region', { name: 'Question paper' })
    expect(sheet).toHaveTextContent('Civil Services (Main) Examination — practice question')
    expect(sheet).toHaveTextContent('not an official UPSC question')
    expect(sheet).toHaveTextContent('Q.1')
    expect(sheet).toHaveTextContent('(Answer in 150 words)')
    expect(sheet).toHaveTextContent('Maximum Marks: 10')
    // The saved methods load by themselves after the page; count only once that read is done.
    await waitFor(() =>
      expect(api.mock.calls.some(([request]) => request.path === '/mains/methods')).toBe(true)
    )
    const requestsBeforeCoach = api.mock.calls.length
    await owner.click(screen.getByText('Directive coach'))
    expect(screen.getByText('Suggested starting point: Explain')).toBeVisible()
    await owner.selectOptions(screen.getByLabelText('Choose a directive guide'), 'Analyse')
    expect(screen.getByText(/break the issue into parts/i)).toBeVisible()
    expect(api.mock.calls.length).toBe(requestsBeforeCoach)

    const answerField = screen.getByLabelText('Your answer')
    await owner.click(answerField)
    await owner.paste(answer)
    expect(answerField).toHaveValue(answer)
    await owner.click(screen.getByRole('button', { name: 'Save draft' }))
    expect(await screen.findByText('Draft saved on this PC.')).toBeInTheDocument()
    await owner.click(screen.getByRole('button', { name: 'Finish answer' }))
    expect(await screen.findByText(/submitted after the time limit/i)).toBeInTheDocument()
    expect(await screen.findByText(/local AI feedback is not enabled/i)).toBeInTheDocument()
    expect(
      api.mock.calls.some(([req]) => req.method === 'POST' && req.path.endsWith('/feedback'))
    ).toBe(false)
    expect(screen.getByRole('button', { name: 'Save self-review' })).toBeDisabled()
    await owner.selectOptions(screen.getByRole('combobox', { name: 'Question focus' }), '4')
    await owner.selectOptions(screen.getByRole('combobox', { name: 'Structure' }), '4')
    const reviewField = screen.getByLabelText('Next improvement')
    await owner.click(reviewField)
    await owner.paste('Write a stronger conclusion.')
    expect(reviewField).toHaveValue('Write a stronger conclusion.')
    await owner.click(screen.getByRole('button', { name: 'Save self-review' }))
    expect(await screen.findByText(/self-reviewed practice score: 100%/i)).toBeInTheDocument()
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith({
        method: 'PUT',
        path: '/mains/attempts/1/review',
        body: {
          revision: 2,
          ratings: { relevance: 4, structure: 4 },
          note: 'Write a stronger conclusion.'
        }
      })
    )
  })

  it('shows the destination and requests local feedback only after an explicit click', async () => {
    const api = setup(makeAttempt({ status: 'submitted', revision: 2, answer }), true)
    const owner = userEvent.setup()
    const send = await screen.findByRole('button', { name: 'Send this answer to the local model' })
    expect(screen.getByText(target.endpoint)).toBeInTheDocument()
    expect(screen.getByText(target.model)).toBeInTheDocument()
    expect(api.mock.calls.some(([req]) => req.method === 'POST')).toBe(false)

    await owner.click(send)
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith({
        method: 'POST',
        path: '/mains/attempts/1/feedback',
        body: {
          allow_local_model: true,
          revision: 2,
          provider: target.provider,
          model: target.model,
          endpoint: target.endpoint
        }
      })
    )
    const facts = await screen.findByRole('region', { name: 'Facts to check' })
    expect(within(facts).getByText('It is set up under Article 370.')).toBeInTheDocument()
    expect(within(facts).getByText(/Check this Article, Act or judgment/)).toBeInTheDocument()
    expect(screen.getByText('Name one trade-off.')).toBeInTheDocument()
    expect(screen.getByText('Revision hints, not marks')).toBeInTheDocument()
    expect(api.mock.calls.filter(([req]) => req.method === 'POST')).toHaveLength(1)
  })

  it('attaches only the exact local passage explicitly selected for a submitted answer', async () => {
    const api = setup(makeAttempt({ status: 'submitted', revision: 2, answer }))
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Manage local citations' }))
    await user.click(await screen.findByLabelText('Search your local Library'))
    await user.paste('local source')
    await user.click(screen.getByRole('button', { name: 'Find local passages' }))
    expect(await screen.findByText('My local evidence · page 2')).toBeVisible()
    expect(
      api.mock.calls.some(
        ([req]) => req.path === '/mains/attempts/1/evidence' && req.method === 'POST'
      )
    ).toBe(false)
    await user.click(screen.getByRole('button', { name: 'Attach this passage' }))
    expect(await screen.findByText(/exact local edition checked/i)).toBeVisible()
    expect(api).toHaveBeenCalledWith({
      method: 'POST',
      path: '/mains/attempts/1/evidence',
      body: { ...passage, confirm: true }
    })
    await user.selectOptions(screen.getByLabelText('Your assessment'), 'contradicts')
    await user.type(screen.getByLabelText('Private evidence note'), 'My note')
    expect(
      api.mock.calls.some(([req]) => req.path.endsWith('/review') && req.method === 'PUT')
    ).toBe(false)
    await user.click(screen.getByRole('button', { name: 'Save my evidence assessment' }))
    expect(api).toHaveBeenCalledWith({
      method: 'PUT',
      path: `/mains/attempts/1/evidence/${'b'.repeat(32)}/review`,
      body: { review_revision: 0, judgement: 'contradicts', note: 'My note', confirm: true }
    })
    expect(await screen.findByText('Saved owner assessment: contradicts')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Check cited edition' }))
    expect(await screen.findByRole('alert')).toBeVisible()
    expect(screen.queryByText('Saved owner assessment: contradicts')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Private evidence note')).not.toBeInTheDocument()
  })

  it('freezes the owner-selected order without starting an attempt until expressly requested', async () => {
    const api = setup(null, false, true)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Open timed writing set' }))
    await user.click(await screen.findByRole('button', { name: 'Choose questions for a set' }))
    const prompts = await screen.findByRole('list', { name: 'Saved writing prompts' })
    const add = within(prompts).getAllByRole('button', { name: 'Add to set' })
    await user.click(add[1])
    await user.click(add[0])
    await user.click(screen.getByRole('button', { name: 'Save ordered set' }))
    expect(await screen.findByText('0 of 2 answers submitted')).toBeVisible()
    expect(api).toHaveBeenCalledWith({
      method: 'POST',
      path: '/mains/sets',
      body: {
        questions: [
          { question_id: 22, question_revision: 1 },
          { question_id: 11, question_revision: 0 }
        ]
      }
    })
    expect(api.mock.calls.some(([req]) => req.path === '/mains/sets/current/next')).toBe(false)
    await user.click(screen.getByRole('button', { name: 'Start next set question' }))
    expect(await screen.findByRole('timer', { name: 'Time remaining' })).toBeInTheDocument()
    expect(screen.getByText('Long owner bank prompt.')).toBeVisible()
    expect(api).toHaveBeenCalledWith({
      method: 'POST',
      path: '/mains/sets/current/next',
      body: { set_id: 'f'.repeat(32), revision: 0 }
    })
  })

  it('reopens an expired draft with its text and asks before deleting', async () => {
    const api = setup(makeAttempt({ answer, deadline_ms: Date.now() - 2000 }))
    const owner = userEvent.setup()
    expect(await screen.findByLabelText('Your answer')).toHaveValue(answer)
    expect(screen.getByRole('timer', { name: 'Time remaining' })).toHaveTextContent('00:00')
    expect(screen.getByText(/time is up/i)).toBeInTheDocument()
    await owner.click(screen.getByRole('button', { name: 'Delete attempt' }))
    expect(api.mock.calls.some(([req]) => req.method === 'DELETE')).toBe(false)
    await owner.click(screen.getByRole('button', { name: 'Confirm delete' }))
    expect(await screen.findByText('Practice attempt deleted.')).toBeInTheDocument()
    expect(screen.getByLabelText('Your prompt')).toBeInTheDocument()
  })
})

describe('private Mains reference comparison', () => {
  async function openComparison(): Promise<{
    user: ReturnType<typeof userEvent.setup>
    bridge: ReturnType<typeof vi.fn>
    comparison: HTMLElement
  }> {
    const user = userEvent.setup()
    const bridge = setup(makeAttempt({ status: 'submitted', answer, revision: 2 }))
    await user.click(await screen.findByRole('button', { name: 'Compare with a reference' }))
    const comparison = screen.getByRole('region', { name: 'Reference comparison' })
    return { user, bridge, comparison }
  }

  it('compares literal permitted text with the exact submitted answer without writes', async () => {
    const { user, bridge, comparison } = await openComparison()
    const find = within(comparison)
    expect(find.getByLabelText('Reference passage')).toBeDisabled()
    expect(find.getByLabelText('Choose a local text file')).toBeDisabled()
    expect(find.getByRole('button', { name: 'Compare answers' })).toBeDisabled()
    const before = bridge.mock.calls.length
    await user.click(find.getByRole('checkbox', { name: /mine or authorized/i }))
    await user.type(find.getByLabelText('Reference passage'), '<em>Plain reference</em>')
    expect(find.queryByRole('article')).not.toBeInTheDocument()
    await user.click(find.getByRole('button', { name: 'Compare answers' }))
    expect(find.getByRole('article', { name: 'Your submitted answer' })).toHaveTextContent(answer)
    const reference = find.getByRole('article', { name: 'Your reference passage' })
    expect(reference).toHaveTextContent('<em>Plain reference</em>')
    expect(reference.querySelector('em')).toBeNull()
    expect(find.getByText(/not verified.*not graded/i)).toBeVisible()
    expect(bridge.mock.calls).toHaveLength(before)
  })

  it('previews a local UTF-8 file only after permission and removes all state on close', async () => {
    const { user, comparison } = await openComparison()
    const find = within(comparison)
    await user.click(find.getByRole('checkbox', { name: /mine or authorized/i }))
    const file = new File(['A synthetic local reference. प्रमाण\nLine 2.'], 'reference.txt', {
      type: 'text/plain'
    })
    await user.upload(find.getByLabelText('Choose a local text file'), file)
    await waitFor(() =>
      expect(find.getByLabelText('Reference passage')).toHaveValue(
        'A synthetic local reference. प्रमाण\nLine 2.'
      )
    )
    await user.click(find.getByRole('button', { name: 'Compare answers' }))
    expect(find.getByRole('article', { name: 'Your reference passage' })).toHaveTextContent(
      'A synthetic local reference. प्रमाण Line 2.'
    )
    await user.click(screen.getByRole('button', { name: 'Close reference comparison' }))
    expect(screen.queryByText(/synthetic local reference/i)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Compare with a reference' }))
    expect(screen.getByLabelText('Reference passage')).toHaveValue('')
    expect(screen.getByLabelText('Reference passage')).toBeDisabled()
  })

  it('refuses invalid local bytes and clears evidence on permission withdrawal', async () => {
    const { user, comparison } = await openComparison()
    const find = within(comparison)
    const permit = find.getByRole('checkbox', { name: /mine or authorized/i })
    await user.click(permit)
    const input = find.getByLabelText('Choose a local text file')
    await user.upload(input, new File([new Uint8Array([0xc3, 0x28])], 'invalid.txt'))
    expect(await find.findByRole('alert')).toHaveTextContent(/valid utf-8/i)
    expect(find.getByRole('button', { name: 'Compare answers' })).toBeDisabled()
    await user.upload(input, new File(['x'.repeat(32_001)], 'oversized.txt'))
    expect(await find.findByRole('alert')).toHaveTextContent(/32 kb/i)
    const field = find.getByLabelText('Reference passage')
    await user.type(field, 'My temporary text.')
    await user.click(find.getByRole('button', { name: 'Compare answers' }))
    await user.click(permit)
    expect(find.queryByRole('article')).not.toBeInTheDocument()
    expect(field).toBeDisabled()
    expect(field).toHaveValue('')
  })

  it('rejects unsupported files and oversized byte input before reading, and limits decoded text', async () => {
    const { user, comparison } = await openComparison()
    const find = within(comparison)
    await user.click(find.getByRole('checkbox', { name: /mine or authorized/i }))
    const input = find.getByLabelText('Choose a local text file')
    const read = vi.spyOn(FileReader.prototype, 'readAsArrayBuffer')
    try {
      fireEvent.change(input, { target: { files: [new File(['example'], 'not-text.pdf')] } })
      expect(find.getByRole('alert')).toHaveTextContent(/valid utf-8/i)
      fireEvent.change(input, {
        target: { files: [new File(['x'.repeat(32_001)], 'too-many-bytes.txt')] }
      })
      expect(find.getByRole('alert')).toHaveTextContent(/32 kb/i)
      expect(read).not.toHaveBeenCalled()
      fireEvent.change(input, {
        target: { files: [new File(['x'.repeat(8_001)], 'too-many-characters.txt')] }
      })
      await waitFor(() => expect(find.getByRole('alert')).toHaveTextContent(/8,000 characters/i))
      expect(read).toHaveBeenCalledTimes(1)
      expect(find.getByLabelText('Reference passage')).toHaveValue('')
    } finally {
      read.mockRestore()
    }
  })

  it('recovers if the local file read cannot start', async () => {
    const { user, comparison } = await openComparison()
    const find = within(comparison)
    await user.click(find.getByRole('checkbox', { name: /mine or authorized/i }))
    const read = vi.spyOn(FileReader.prototype, 'readAsArrayBuffer').mockImplementation(() => {
      throw new DOMException('Synthetic read failure', 'NotReadableError')
    })
    try {
      await user.upload(
        find.getByLabelText('Choose a local text file'),
        new File(['Fictional'], 'reference.txt')
      )
      expect(find.getByRole('alert')).toHaveTextContent(/could not read/i)
      expect(find.queryByRole('status')).not.toBeInTheDocument()
      await user.type(find.getByLabelText('Reference passage'), 'Local text after failure')
      expect(find.getByRole('button', { name: 'Compare answers' })).toBeEnabled()
    } finally {
      read.mockRestore()
    }
  })

  it('never lets a late file read replace newer manual text or restore a cleared reference', async () => {
    const { user, comparison } = await openComparison()
    const find = within(comparison)
    await user.click(find.getByRole('checkbox', { name: /mine or authorized/i }))
    const input = find.getByLabelText('Choose a local text file')
    const field = find.getByLabelText('Reference passage')
    const delayed: FileReader[] = []
    const read = vi.spyOn(FileReader.prototype, 'readAsArrayBuffer').mockImplementation(function (
      this: FileReader
    ) {
      delayed.push(this)
    })
    try {
      await user.upload(input, new File(['old'], 'delayed.txt'))
      expect(find.getByRole('status')).toHaveTextContent('Reading text on this device')
      await user.type(field, 'Newer typed text.')
      const [reader] = delayed
      if (!reader) throw new Error('The file reader was not started')
      Object.defineProperty(reader, 'result', { value: new TextEncoder().encode('Stale').buffer })
      act(() => reader.dispatchEvent(new Event('load')))
      expect(field).toHaveValue('Newer typed text.')
      await user.click(find.getByRole('button', { name: 'Clear reference' }))
      act(() => reader.dispatchEvent(new Event('load')))
      expect(field).toHaveValue('')
    } finally {
      read.mockRestore()
    }
  })

  it('resets authorization and text when the saved attempt revision changes', async () => {
    const { user, comparison } = await openComparison()
    const find = within(comparison)
    await user.click(find.getByRole('checkbox', { name: /mine or authorized/i }))
    await user.type(
      find.getByLabelText('Reference passage'),
      'Reference for prior attempt version.'
    )
    await user.click(find.getByRole('button', { name: 'Compare answers' }))
    await user.selectOptions(screen.getByRole('combobox', { name: 'Question focus' }), '4')
    await user.selectOptions(screen.getByRole('combobox', { name: 'Structure' }), '4')
    await user.click(screen.getByRole('button', { name: 'Save self-review' }))
    expect(await screen.findByText(/self-reviewed practice score/i)).toBeVisible()
    expect(screen.queryByText('Reference for prior attempt version.')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Compare with a reference' }))
    expect(screen.getByLabelText('Reference passage')).toBeDisabled()
    expect(screen.getByLabelText('Reference passage')).toHaveValue('')
  })

  it('does not carry a reference across a new practice or reopen', async () => {
    const { user, comparison } = await openComparison()
    const find = within(comparison)
    await user.click(find.getByRole('checkbox', { name: /mine or authorized/i }))
    await user.type(find.getByLabelText('Reference passage'), 'Private temporary reference.')
    await user.click(find.getByRole('button', { name: 'Compare answers' }))
    await user.click(screen.getByRole('button', { name: 'New practice' }))
    expect(screen.queryByRole('region', { name: 'Reference comparison' })).not.toBeInTheDocument()
    expect(screen.queryByText('Private temporary reference.')).not.toBeInTheDocument()
  })
})

describe('timed answer autosave', () => {
  afterEach(() => vi.useRealTimers())

  const draftPuts = (api: ReturnType<typeof vi.fn>): unknown[] =>
    api.mock.calls
      .map(([req]) => req as { method: string; path: string; body?: unknown })
      .filter((req) => req.method === 'PUT' && req.path.endsWith('/draft'))
      .map((req) => req.body)

  it('saves typed text after a few seconds without a button press', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const api = setup(makeAttempt())
    const field = await screen.findByLabelText('Your answer')
    fireEvent.change(field, { target: { value: answer } })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000)
    })
    expect(draftPuts(api)).toEqual([{ answer, revision: 0 }])
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000)
    })
    expect(draftPuts(api)).toHaveLength(1)
  })

  it('saves the latest text when the screen is left before the next autosave', async () => {
    const api = setup(makeAttempt())
    const field = await screen.findByLabelText('Your answer')
    fireEvent.change(field, { target: { value: answer } })
    cleanup()
    await waitFor(() => expect(draftPuts(api)).toEqual([{ answer, revision: 0 }]))
  })
})
