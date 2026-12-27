import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, expect, it, vi } from 'vitest'
import type { components, LecturePage } from '@jarvis/shared'
import TopperMethod from '../slots/mains.bottom.20.topper-method'
import FromBrowser from '../slots/browser.bottom.20.answer-method'
import { handOver } from './transcript-handoff'
import { LocaleProvider } from '../i18n/locale-context'

type Schemas = components['schemas']
type Method = Schemas['AnswerMethod']
type Request = { method: string; path: string; body?: Record<string, unknown> }

const gate = vi.hoisted(() => ({
  privacyPending: false,
  privacyUncertain: false,
  privacyRevision: 0
}))
vi.mock('../gate/gate-host', () => ({ useGate: () => gate }))

const step = (id: number, text: string, more = {}): Method['steps'][number] => ({
  id,
  text,
  quote: '',
  at: null,
  origin: 'own',
  ...more
})
const method: Method = {
  label: "One person's method. Not a UPSC rule.",
  id: 1,
  title: 'Seven minute answers',
  source: 'A topper',
  link: 'https://www.youtube.com/watch?v=abcdefghijk',
  created_at: '',
  steps: [
    step(11, 'Underline the directive word', {
      origin: 'ai',
      quote: 'directive word ke neeche line lagao',
      at: 39
    }),
    step(12, 'Give one example'),
    step(13, 'End with a way forward')
  ],
  most_missed: null
}
const TEXT = 'sabse pehle question ko do baar padho'
const suggested: Schemas['SuggestedStep'][] = [
  { text: 'Read the question twice', quote: TEXT, at: 34, origin: 'ai' },
  { text: 'Tell your own story', quote: 'main khud pehle attempt mein', at: 3661, origin: 'ai' }
]

let methods: Method[]
let ticks: Record<string, string>
let failTick: boolean
let check: Schemas['MethodCheck']
const sheet = (): Schemas['MethodSheet'] => ({
  method,
  kind: 'attempt',
  answer_id: 5,
  prompt: 'Discuss ponds.',
  answer: 'Ponds store rain for the village.',
  ticks: { ...ticks } as Schemas['MethodSheet']['ticks']
})
const api = vi.fn(async ({ method: verb, path, body }: Request) => {
  const ok = (value: unknown): { status: number; body: unknown } => ({ status: 200, body: value })
  if (path === '/mains/methods/draft')
    return ok({
      steps: suggested,
      method: body?.use_ai ? 'ai' : 'words',
      notices: ['3 AI suggestions were left out.']
    })
  if (path === '/mains/methods' && verb === 'GET') return ok({ methods })
  if (path === '/mains/methods' || path === '/mains/methods/1') {
    if (verb === 'DELETE') methods = []
    return ok(method)
  }
  if (path === '/mains/attempts')
    return ok([
      { id: 5, prompt: 'Discuss ponds.', status: 'submitted', started_ms: 0 },
      { id: 6, prompt: 'Still writing', status: 'draft', started_ms: 0 }
    ])
  if (path === '/mains/evaluations/essays') return ok({ essays: [{ id: 5, prompt: 'Water' }] })
  if (path.endsWith('/check')) return ok(check)
  if (verb === 'PUT') {
    if (failTick) return { status: 404, body: { detail: 'not found' } }
    const id = path.split('/').at(-1) as string
    if (body?.state) ticks[id] = body.state as string
    else delete ticks[id]
  }
  return ok(sheet())
})
const sent = (verb: string): Request[] =>
  api.mock.calls.map(([r]) => r).filter((r) => r.method === verb)

let page: LecturePage | null
beforeEach(() => {
  methods = [method]
  ticks = { 11: 'missed' }
  failTick = false
  check = { findings: [], model: null, notice: null }
  page = null
  gate.privacyPending = false
  handOver(null)
  api.mockClear()
  Object.defineProperty(window, 'jarvis', {
    configurable: true,
    value: { api, ext: { lecture: { lecture: async () => page } } }
  })
})

const show = (): ReturnType<typeof render> =>
  render(
    <MemoryRouter initialEntries={['/mains']}>
      <Routes>
        <Route path="/mains" element={<TopperMethod />} />
        <Route path="/browser" element={<FromBrowser />} />
      </Routes>
    </MemoryRouter>
  )

it('says it is one person’s method, marks AI steps and links to the source', async () => {
  methods = [{ ...method, most_missed: { answers: 5, steps: [13], missed: 3 } }]
  show()
  const item = within(await screen.findByRole('list', { name: 'My methods' }))
  expect(
    item.getByText(/Steps from Seven minute answers, as one person's method\. Not a UPSC rule\./)
  ).toBeVisible()
  expect(item.getByText('Suggested by AI.')).toBeInTheDocument()
  expect(item.getByText(/At 0:39/)).toHaveTextContent('directive word ke neeche line lagao')
  const link = item.getByRole('link', { name: 'Open the source' })
  expect(link).toHaveAttribute('href', method.link)
  expect(link).toHaveAttribute('target', '_blank')
  expect(item.getByText(/In your last 5 answers/)).toHaveTextContent(
    'you ticked “missed” most often, 3 times, on: End with a way forward'
  )
})

it('saves only kept steps, in the owner’s words and order, and never the pasted text', async () => {
  methods = []
  show()
  const owner = userEvent.setup()
  await owner.click(await screen.findByRole('button', { name: 'Make a method' }))
  expect(screen.getByText(/The pasted text is not saved/)).toBeVisible()
  await owner.click(screen.getByLabelText('Transcript or notes'))
  await owner.paste(TEXT)
  await owner.click(screen.getByRole('button', { name: 'Find steps' }))
  expect(await screen.findByText(/Some may not be steps/)).toBeVisible()
  expect(screen.getByText('3 AI suggestions were left out.')).toBeVisible()
  expect(sent('POST')[0].body).toEqual({ text: TEXT, use_ai: false })
  expect(screen.getByText(/0 of 2 steps kept/)).toBeVisible()
  expect(screen.getByText(/At 1:01:01/)).toBeVisible()

  await owner.type(screen.getByLabelText('Title'), 'My way')
  await owner.click(screen.getByRole('button', { name: 'Save method' }))
  expect(screen.getByRole('alert')).toHaveTextContent('Keep at least one step.')

  await owner.click(screen.getByRole('checkbox', { name: 'Keep step 1' }))
  await owner.type(screen.getByLabelText('Step 1'), ' slowly{Enter}')
  await owner.click(screen.getByRole('button', { name: 'Add my own step' }))
  await owner.type(screen.getByLabelText('Step 3'), 'Leave a margin')
  await owner.click(screen.getByRole('button', { name: 'Move step 3 up' }))
  await owner.click(screen.getByRole('button', { name: 'Move step 2 up' }))
  expect(sent('POST')).toHaveLength(1)
  await owner.click(screen.getByRole('button', { name: 'Save method' }))
  await screen.findByText(/No method saved yet/)
  expect(sent('POST')[1]).toEqual({
    method: 'POST',
    path: '/mains/methods',
    body: {
      title: 'My way',
      source: '',
      link: '',
      steps: [
        { id: null, text: 'Leave a margin', quote: '', at: null, origin: 'own' },
        { id: null, text: 'Read the question twice slowly', quote: TEXT, at: 34, origin: 'ai' }
      ]
    }
  })
})

it('sends the text to AI only on its own button, and keeps chosen steps on a second search', async () => {
  show()
  const owner = userEvent.setup()
  await owner.click(await screen.findByRole('button', { name: 'Make a method' }))
  await owner.click(screen.getByRole('button', { name: 'Ask AI to find steps' }))
  expect(screen.getByRole('alert')).toHaveTextContent('Paste the transcript')
  expect(sent('POST')).toHaveLength(0)
  await owner.type(screen.getByLabelText('Transcript or notes'), 'x')
  await owner.click(screen.getByRole('button', { name: 'Ask AI to find steps' }))
  await screen.findByText(/not that the advice is right/)
  expect(sent('POST')[0].body).toEqual({ text: 'x', use_ai: true })
  await owner.click(screen.getByRole('checkbox', { name: 'Keep step 2' }))
  await owner.click(screen.getByRole('button', { name: 'Find steps' }))
  await screen.findByText(/1 of 3 steps kept/)
  expect(screen.getByLabelText('Step 1')).toHaveValue('Tell your own story')
})

it('edits a method with its step ids and deletes it after a question', async () => {
  show()
  const owner = userEvent.setup()
  await owner.click(await screen.findByRole('button', { name: 'Edit' }))
  await owner.click(screen.getByRole('checkbox', { name: 'Keep step 2' }))
  await owner.click(screen.getByRole('button', { name: 'Save method' }))
  await screen.findByRole('list', { name: 'My methods' })
  expect(sent('PUT')[0].path).toBe('/mains/methods/1')
  expect((sent('PUT')[0].body?.steps as { id: number }[]).map((s) => s.id)).toEqual([11, 13])

  await owner.click(screen.getByRole('button', { name: 'Delete' }))
  expect(sent('DELETE')).toHaveLength(0)
  await owner.click(screen.getByRole('button', { name: 'Yes, delete' }))
  expect(await screen.findByText(/No method saved yet/)).toBeVisible()
})

const open = async (owner: ReturnType<typeof userEvent.setup>): Promise<void> => {
  await owner.click(await screen.findByRole('button', { name: 'Use on an answer' }))
  await owner.selectOptions(await screen.findByLabelText('Your answer'), 'attempt/5')
  await screen.findByRole('region', { name: 'Checklist' })
}
const steps = (text: string): ReturnType<typeof within> =>
  within(screen.getByRole('group', { name: text }))

it('ticks steps beside the submitted answer and can take a tick back', async () => {
  show()
  const owner = userEvent.setup()
  await open(owner)
  expect(screen.queryByRole('option', { name: /Still writing/ })).not.toBeInTheDocument()
  expect(screen.getByRole('option', { name: 'Essay: Water' })).toBeInTheDocument()
  expect(screen.getByRole('region', { name: 'Answer text' })).toHaveTextContent('Ponds store rain')
  expect(screen.getByText('1 of 3 steps ticked by you: 1 missed')).toBeVisible()
  await owner.click(steps('Give one example').getByRole('button', { name: 'Done' }))
  await owner.click(steps('Underline the directive word').getByRole('button', { name: 'Missed' }))
  expect(screen.getByText('1 of 3 steps ticked by you: 1 done')).toBeVisible()
  await waitFor(() => expect(ticks).toEqual({ 12: 'done' }))
  expect(document.body.textContent).not.toMatch(/\d\s*%|\bscore\b|\d marks/i)
})

it('shows what AI found beside the ticks and changes none of them', async () => {
  check = {
    model: 'ollama: small',
    notice: null,
    findings: [
      { step_id: 11, result: 'met', quote: 'Ponds store rain' },
      { step_id: 12, result: 'no_proof', quote: '' },
      { step_id: 13, result: 'not_found', quote: '' }
    ]
  }
  show()
  const owner = userEvent.setup()
  await open(owner)
  await owner.click(screen.getByRole('button', { name: 'Ask AI where each step is' }))
  expect(await screen.findByText('AI: found here.')).toBeVisible()
  expect(screen.getByText('AI could not show where.')).toBeVisible()
  expect(screen.getByText('AI: not found.')).toBeVisible()
  expect(screen.getByText(/ollama: small, can be mistaken/)).toBeVisible()
  expect(
    steps('Underline the directive word').getByRole('button', { name: 'Missed' })
  ).toHaveAttribute('aria-pressed', 'true')
  expect(sent('PUT')).toHaveLength(0)
})

it('puts a tick back when it could not be saved', async () => {
  failTick = true
  show()
  const owner = userEvent.setup()
  await open(owner)
  await owner.click(steps('Give one example').getByRole('button', { name: 'Done' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('was not saved')
  expect(screen.getByText('1 of 3 steps ticked by you: 1 missed')).toBeVisible()
})

it('takes the open transcript from the Focus Browser only on a press', async () => {
  render(
    <MemoryRouter initialEntries={['/browser']}>
      <Routes>
        <Route path="/mains" element={<TopperMethod />} />
        <Route path="/browser" element={<FromBrowser />} />
      </Routes>
    </MemoryRouter>
  )
  const owner = userEvent.setup()
  const press = (): Promise<void> =>
    owner.click(screen.getByRole('button', { name: 'Make an answer method' }))
  await press()
  expect(await screen.findByText(/No video is open/)).toBeVisible()
  const video: LecturePage = {
    id: 'abcdefghijk',
    channel: '@topper',
    playlist: '',
    title: 'How I write - YouTube',
    description: '',
    unlocked: false,
    at: 0,
    playing: false,
    transcript: ''
  }
  page = video
  await press()
  expect(await screen.findByText(/Unlock the video first/)).toBeVisible()
  page = { ...video, unlocked: true, transcript: 'one caption' }
  await press()
  expect(await screen.findByText(/Choose “Show transcript”/)).toBeVisible()
  const transcript = `0:01\n${TEXT} `.repeat(8).trim()
  page = { ...video, unlocked: true, transcript }
  await press()
  expect(await screen.findByLabelText('Transcript or notes')).toHaveValue(transcript)
  expect(screen.getByLabelText('Title')).toHaveValue('How I write')
  expect(screen.getByLabelText('Person or channel (optional)')).toHaveValue('@topper')
  expect(screen.getByLabelText('Link (optional)')).toHaveValue(
    'https://www.youtube.com/watch?v=abcdefghijk'
  )
  expect(sent('POST')).toHaveLength(0)
})

it('shows nothing while private data is being deleted', () => {
  gate.privacyPending = true
  const { container } = show()
  expect(container).toBeEmptyDOMElement()
  expect(api).not.toHaveBeenCalled()
})

it('offers another try when methods cannot load', async () => {
  api.mockResolvedValueOnce({ status: 500, body: null })
  show()
  expect(await screen.findByRole('status')).toHaveTextContent('That did not work')
  await userEvent.click(screen.getByRole('button', { name: 'Load methods again' }))
  expect(await screen.findByRole('list', { name: 'My methods' })).toBeVisible()
})

it('roundtrips the editor language without losing private draft or issuing AI or save requests', async () => {
  methods = []
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <MemoryRouter initialEntries={['/mains']}>
        <Routes>
          <Route path="/mains" element={<TopperMethod />} />
        </Routes>
      </MemoryRouter>
    </LocaleProvider>
  )
  const mounted = render(view('en'))
  await screen.findByText(/No method saved yet/)
  const owner = userEvent.setup()
  await owner.click(screen.getByRole('button', { name: 'Make a method' }))
  await owner.type(screen.getByLabelText('Title'), 'My private method')
  await owner.type(screen.getByLabelText('Transcript or notes'), TEXT)
  await owner.click(screen.getByRole('button', { name: 'Add my own step' }))
  await owner.type(screen.getByLabelText('Step 1'), 'Use own words')
  const requests = [...api.mock.calls]
  mounted.rerender(view('hi'))
  expect(screen.getByLabelText('नाम')).toHaveValue('My private method')
  expect(screen.getByLabelText('ट्रांसक्रिप्ट या नोट्स')).toHaveValue(TEXT)
  expect(screen.getByLabelText('चरण 1')).toHaveValue('Use own words')
  expect(screen.getByRole('checkbox', { name: 'चरण 1 रखें' })).toBeChecked()
  expect(api.mock.calls).toEqual(requests)
  mounted.rerender(view('en'))
  expect(screen.getByLabelText('Title')).toHaveValue('My private method')
  expect(screen.getByLabelText('Step 1')).toHaveValue('Use own words')
  expect(api.mock.calls).toEqual(requests)
})
