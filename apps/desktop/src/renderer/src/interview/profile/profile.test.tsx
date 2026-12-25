import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import type { components } from '@jarvis/shared'
import { HomeFactsPanel } from './home-facts'
import { InterviewPreparation } from './preparation'
import { InterviewScreen } from '../../screens/interview-screen'

vi.mock('../../gate/gate-host', () => ({ useGate: () => ({ privacyRevision: 1 }) }))

type Schemas = components['schemas']
type Request = { method: string; path: string; body?: unknown }
const bridge = vi.fn()
const empty = {
  state: '',
  district: '',
  graduation: '',
  work: [],
  hobbies: [],
  services: [],
  cadres: [],
  saved_at: null
}
const QUESTION = 'How did you begin with “Kites”, and when did you last give time to it?'
const questions: Schemas['LikelyQuestions'] = {
  label: 'practice questions, not predictions',
  note: null,
  lines: [{ field: 'hobbies', line: 'Kites', questions: [{ text: QUESTION, by: 'rules' }] }]
}
const ANSWER = 'First, I would ask the vendors.'
const range = { low: 50, median: 75, high: 75 }
const criterion = (
  id: Schemas['ContentCriterion']['id'],
  evidence: Schemas['ContentCriterion']['evidence'] = null
): Schemas['ContentCriterion'] => ({ id, title: `Title ${id}`, weight: 25, evidence, ...range })
const answer = (more: Partial<Schemas['InterviewAnswerOut']> = {}): unknown => ({
  id: 4,
  question: QUESTION,
  answer: ANSWER,
  source: 'typed',
  created_at: '2026-12-25T00:00:00Z',
  state: 'checks',
  steps_done: 0,
  steps_total: 0,
  words: 6,
  checks: [{ criterion: 'structure', status: 'ok', text: 'Ordering words.', quote: ANSWER }],
  result: null,
  ...more
})
const done = answer({
  state: 'done',
  result: {
    facts_to_check: ['the vendors'],
    notes: ['Only 2 of 3 readings finished.'],
    score: {
      format: 'interview-content-score',
      version: 1,
      label: 'practice score',
      answer_sha256: 'a'.repeat(64),
      passes: 2,
      wide: true,
      models: ['ollama: small'],
      scored_at: '2026-12-25T00:00:00Z',
      ...range,
      criteria: [
        criterion('facts'),
        criterion('balance'),
        criterion('ethics'),
        criterion('structure', { quote: 'First', start: 0, end: 5, comment: 'Clear order.' })
      ]
    }
  }
})

let routes: Record<string, unknown>
const sent = (method: string, path: string): Request | undefined =>
  bridge.mock.calls.map(([r]) => r as Request).find((r) => r.method === method && r.path === path)

beforeEach(() => {
  routes = {
    'GET /interview/profile': empty,
    'GET /interview/profile/questions': { ...questions, lines: [] },
    'GET /interview/answers': []
  }
  bridge.mockReset().mockImplementation(({ method, path }: Request) => {
    const body = routes[`${method} ${path}`]
    return Promise.resolve(
      body === undefined ? { status: 404, body: { detail: 'not found' } } : { status: 200, body }
    )
  })
  vi.stubGlobal('jarvis', { api: bridge })
})

it('saves the profile, lists its questions and takes one over for an answer', async () => {
  const user = userEvent.setup()
  render(<InterviewPreparation />)
  await user.type(await screen.findByLabelText('Hobbies (one per line)'), 'Kites\n\n Chess ')
  await user.type(screen.getByLabelText('Home state'), 'Imaginary Pradesh')
  routes['PUT /interview/profile'] = { ...empty, hobbies: ['Kites', 'Chess'], saved_at: 'now' }
  routes['GET /interview/profile/questions'] = questions
  await user.click(screen.getByRole('button', { name: 'Save profile' }))
  expect(sent('PUT', '/interview/profile')?.body).toMatchObject({
    state: 'Imaginary Pradesh',
    hobbies: ['Kites', 'Chess'],
    cadres: []
  })
  expect(await screen.findByText('Hobbies: Kites')).toBeInTheDocument()
  expect(screen.getByText(/practice questions, not predictions/)).toBeInTheDocument()
  await user.click(screen.getByText('Hobbies: Kites'))
  await user.click(screen.getByRole('button', { name: `Practise: ${QUESTION}` }))
  expect(screen.getByLabelText('Question to answer')).toHaveValue(QUESTION)
  expect(screen.getByLabelText('Answer to review')).toHaveFocus()
})

it('says why no AI question was added and deletes only after a second press', async () => {
  const user = userEvent.setup()
  routes['GET /interview/profile'] = { ...empty, hobbies: ['Kites'], saved_at: 'now' }
  routes['GET /interview/profile/questions'] = questions
  routes['POST /interview/profile/questions'] = { ...questions, note: 'Study AI is off.' }
  render(<InterviewPreparation />)
  await user.click(await screen.findByRole('button', { name: 'Add AI questions' }))
  expect(await screen.findByText('Study AI is off.')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Delete profile' }))
  expect(sent('DELETE', '/interview/profile')).toBeUndefined()
  routes['DELETE /interview/profile'] = null
  routes['GET /interview/profile'] = empty
  routes['GET /interview/profile/questions'] = { ...questions, lines: [] }
  await user.click(screen.getByRole('button', { name: 'Yes, delete profile and its questions' }))
  expect(await screen.findByText('Profile and its questions deleted.')).toBeInTheDocument()
  expect(screen.queryByText('Hobbies: Kites')).not.toBeInTheDocument()
})

it('explains refused contact details', async () => {
  const user = userEvent.setup()
  render(<InterviewPreparation />)
  await user.type(await screen.findByLabelText('Home state'), 'me@example.com')
  bridge.mockResolvedValueOnce({ status: 422, body: { detail: [{ msg: 'x' }] } })
  await user.click(screen.getByRole('button', { name: 'Save profile' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/leave out web and email addresses/i)
  expect(screen.getByLabelText('Home state')).toHaveValue('me@example.com')
})

it('attaches the current draft review to coaching only after separate save and AI actions', async () => {
  const user = userEvent.setup()
  render(<InterviewScreen />)
  await user.click(screen.getByText('Start text practice'))
  const draft = screen.getByLabelText('Private answer draft')
  await user.type(draft, ANSWER)
  await user.click(screen.getByText('Coaching report'))
  expect(bridge).not.toHaveBeenCalled()
  const question = screen.getByText(/Tell us about a public-service issue/).textContent
  routes['POST /interview/answers'] = answer({ question: question! })
  routes['POST /interview/answers/4/review'] = { ...(done as object), question }
  await user.click(screen.getByText('Save and check draft'))
  expect(sent('POST', '/interview/answers')?.body).toEqual({
    question,
    answer: ANSWER,
    source: 'typed'
  })
  expect(sent('POST', '/interview/answers/4/review')).toBeUndefined()
  expect(screen.queryByLabelText('Content practice score')).toBeNull()
  await user.click(await screen.findByText('Get AI review'))
  const score = await screen.findByLabelText('Content practice score')
  expect(score.closest('details')).toHaveTextContent('Coaching report')
  expect(score).toHaveTextContent('50 to 75')
  expect(score).toHaveTextContent('Clear order.')
  expect(screen.getByText(/Practice score: unavailable/)).toBeVisible()
  await user.type(draft, ' More.')
  expect(screen.queryByLabelText('Content practice score')).toBeNull()
})

it('shows code checks first, then the labelled range with quotes', async () => {
  const user = userEvent.setup()
  routes['POST /interview/answers'] = answer()
  routes['POST /interview/answers/4/review'] = done
  render(<InterviewPreparation />)
  await user.type(screen.getByLabelText('Question to answer'), 'Why?')
  await user.type(screen.getByLabelText('Answer to review'), ANSWER)
  await user.click(screen.getByRole('button', { name: 'Save and check answer' }))
  const region = await screen.findByRole('region', { name: 'Checked answer' })
  expect(within(region).getByText('Ordering words.', { exact: false })).toBeInTheDocument()
  expect(screen.queryByText(/practice score/)).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Get AI review' }))
  const score = await screen.findByRole('region', { name: 'Content practice score' })
  expect(score).toHaveTextContent('50 to 75 out of 100 · practice score')
  expect(score).toHaveTextContent('This is not a UPSC mark')
  expect(score).toHaveTextContent('The readings differ a lot')
  expect(within(score).getByText('Clear order.')).toBeInTheDocument()
  expect(within(score).getAllByText(/no exact words/i)).toHaveLength(3)
  expect(screen.getByText('Only 2 of 3 readings finished.')).toBeInTheDocument()
  expect(screen.getByText('the vendors')).toBeInTheDocument()
})

it('a home-state fact cannot be ticked before it has a source', async () => {
  const user = userEvent.setup()
  const fact = {
    id: 1,
    statement: 'Two hospitals.',
    source_title: '',
    source_place: '',
    status: 'needs_source',
    checked_at: null
  }
  const facts = { look_up: ['Main crops, from the state economic survey'], facts: [fact] }
  routes = { 'GET /interview/home-facts': facts, 'PUT /interview/home-facts/1': fact }
  render(<HomeFactsPanel />)
  const tick = await screen.findByRole('checkbox')
  expect(tick).toBeDisabled()
  expect(screen.getByText(/needs a source/i)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: /^Change fact/ }))
  await user.type(screen.getByLabelText(/^Source: report/), 'Handbook')
  await user.type(screen.getByLabelText(/^Place in the source/), 'page 2')
  const sourced = { ...fact, source_title: 'Handbook', source_place: 'page 2' }
  routes['GET /interview/home-facts'] = { ...facts, facts: [{ ...sourced, status: 'not_checked' }] }
  await user.click(screen.getByRole('button', { name: 'Save changed fact' }))
  expect(sent('PUT', '/interview/home-facts/1')?.body).toEqual({
    statement: 'Two hospitals.',
    source_title: 'Handbook',
    source_place: 'page 2'
  })
  await waitFor(() => expect(screen.getByRole('checkbox')).toBeEnabled())
  routes['PUT /interview/home-facts/1/tick'] = fact
  await user.click(screen.getByRole('checkbox'))
  expect(sent('PUT', '/interview/home-facts/1/tick')?.body).toEqual({ checked: true })
})
