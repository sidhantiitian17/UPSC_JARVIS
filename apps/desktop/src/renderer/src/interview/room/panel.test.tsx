import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PROFILE_CHANGED } from '../profile/profile-panel'
import { InterviewRoomPanel } from './panel'
import { LocaleProvider } from '../../i18n/locale-context'
import { SCREEN_CATALOGUES } from '../../i18n/screens'
import { INTERVIEW_PANEL_ROOM_MESSAGES } from '../../i18n/screens/interview-panel-room'

const gate = vi.hoisted(() => ({
  privacyRevision: 0,
  privacyPending: false,
  privacyUncertain: false
}))
vi.mock('../../gate/gate-host', () => ({ useGate: () => gate }))
vi.mock('./lifelike-stage', () => ({
  createLifelikeStage: vi.fn(async () => ({
    say: vi.fn(),
    listen: vi.fn(),
    resize: vi.fn(),
    destroy: vi.fn()
  }))
}))

const settings = {
  address: 'https://room.example.test',
  language: 'follow',
  style: 'board',
  minutes: 20,
  topics: ['Water'],
  send_profile: true,
  send_coverage: true,
  trial: false
}
const ready = {
  notice: ['Preparing an interview sends your topics to https://room.example.test.'],
  consent: true,
  code_set: true,
  blocked: null,
  settings,
  name: 'Asha Example',
  profile_lines: ['Chess'],
  prepared: false,
  preparation: {
    level: 'developing',
    why: 'The next level needs 50% of the syllabus covered.',
    basis: { coverage_pct: 45, revision_score_pct: null, mock_score_pct: 62, mocks_taken: 1 },
    subjects: [
      {
        subject: 'Polity',
        coverage_pct: 60,
        covered_topics: ['Parliament', 'Judiciary: Appointments'],
        last_revised: null,
        revisions: 0
      }
    ],
    headings: 2
  },
  last: null
}
const assessment = {
  assessed_preparation_level: 'advanced',
  coverage_gaps: ['The 73rd Amendment was shaky'],
  strong_areas: ['Fundamental Rights'],
  note: null
}
const found = {
  version: 1,
  interview_id: 'a'.repeat(32),
  transcript: [
    { member: 'chair', question: 'Why the service?', answer: 'To work in a distrikt.' },
    { member: 'w1', question: 'And the pay?', answer: '' }
  ],
  scorecard: {
    criteria: [
      { id: 'facts', score: 60, comment: 'Few examples. <b>Bold</b>' },
      { id: 'balance', score: 50, comment: 'Fair.' },
      { id: 'ethics', score: 70, comment: 'Kind.' },
      { id: 'structure', score: 40, comment: 'Loose.' }
    ],
    summary: 'Good calm answers.'
  }
}
let status: Record<string, unknown>
let result: { status: number; body: unknown }
let calls: { method: string; path: string; body?: unknown }[]
const setCode = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  status = { ...ready }
  result = { status: 200, body: found }
  calls = []
  setCode.mockResolvedValue(undefined)
  vi.stubGlobal('jarvis', {
    secrets: { set: setCode },
    api: vi.fn(async (request: { method: string; path: string; body?: unknown }) => {
      calls.push(request)
      const { method, path } = request
      if (path === '/interview/room') return { status: 200, body: status }
      if (path === '/interview/room/settings') {
        const body = request.body as { settings: unknown; consent: boolean }
        const blocked = body.consent ? null : 'Accept the notice first.'
        status = {
          ...status,
          settings: body.settings,
          consent: body.consent,
          blocked,
          code_set: true
        }
        return { status: 200, body: status }
      }
      if (path === '/interview/room/prepare') {
        status = { ...status, prepared: true }
        return { status: 201, body: { interview_id: found.interview_id } }
      }
      if (path === '/interview/room/now')
        return {
          status: 200,
          body: {
            seq: 1,
            member: 'm2',
            question: 'Why now?',
            age_ms: 0,
            over: false,
            problem: null
          }
        }
      if (path === '/interview/room/result') return result
      if (path === '/interview/room/results' && method === 'GET') return { status: 200, body: [] }
      if (path === '/interview/room/save')
        return {
          status: 201,
          body: {
            answer_ids: [7],
            deleted_there: true,
            result: {
              id: 1,
              created_at: '2026-12-26T00:00:00Z',
              overall: 55,
              scorecard: found.scorecard
            }
          }
        }
      return { status: method === 'DELETE' ? 204 : 200, body: null }
    })
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const open = (): ReturnType<typeof render> =>
  render(
    <MemoryRouter>
      <InterviewRoomPanel />
    </MemoryRouter>
  )
const sent = (path: string): unknown => calls.find((c) => c.path === path)?.body
const button = (name: string | RegExp): Promise<HTMLElement> =>
  screen.findByRole('button', { name })

it('shows the panel with sample questions and asks no server', async () => {
  open()
  fireEvent.click(await button('See the panel'))
  expect(await screen.findByRole('dialog', { name: 'Interview room' })).toBeVisible()
  expect(await screen.findByText(/Sample questions/)).toBeInTheDocument()
  expect(await screen.findByText(/is asking/)).toBeInTheDocument()
  expect(calls.map((c) => c.path)).not.toContain('/interview/room/now')
  fireEvent.keyDown(window, { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})

it('saves the code apart from the settings and needs a yes to the notice', async () => {
  status = { ...ready, consent: false, code_set: false, blocked: 'Accept the notice first.' }
  open()
  fireEvent.change(await screen.findByLabelText('Code of the server'), {
    target: { value: 'secret-code' }
  })
  expect(screen.queryByRole('button', { name: 'I agree' })).toBeNull()
  fireEvent.click(await button('Save these choices'))
  expect(await screen.findByText(/sends your topics to/)).toBeInTheDocument()
  expect(setCode).toHaveBeenCalledWith('interview_room_code', 'secret-code')
  fireEvent.click(await button('I agree'))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Prepare interview' })).toBeEnabled()
  )
  const saves = calls.filter((c) => c.path === '/interview/room/settings').map((c) => c.body)
  expect(saves).toEqual([
    { settings, consent: false },
    { settings, consent: true }
  ])
  expect(JSON.stringify(calls)).not.toContain('secret-code')
  await waitFor(() => expect(screen.getByLabelText('Code of the server')).toHaveValue(''))
})

it('a changed choice needs the yes again before it can be prepared', async () => {
  open()
  expect(await button('Prepare interview')).toBeEnabled()
  fireEvent.change(screen.getByLabelText(/Topics/), { target: { value: 'Water, Panchayati Raj' } })
  expect(screen.getByRole('button', { name: 'Prepare interview' })).toBeDisabled()
  fireEvent.click(await button('Save these choices'))
  await waitFor(() =>
    expect(sent('/interview/room/settings')).toEqual({
      settings: { ...settings, topics: ['Water', 'Panchayati Raj'] },
      consent: false
    })
  )
  expect(await button('I agree')).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Prepare interview' })).toBeDisabled()
})

it('sends an invented candidate during a trial and hides the own profile', async () => {
  status = { ...ready, settings: { ...settings, trial: true } }
  open()
  const trial = await screen.findByLabelText(/an invented person/)
  expect(trial).toBeChecked()
  expect(screen.queryByLabelText(/Also send my DAF/)).toBeNull()
  expect(screen.queryByLabelText(/topics I have covered/)).toBeNull()
  fireEvent.click(trial)
  expect(screen.getByLabelText(/Also send my DAF/)).toBeInTheDocument()
  expect(screen.getByLabelText(/topics I have covered/)).toBeChecked()
  expect(screen.getByRole('button', { name: 'Prepare interview' })).toBeDisabled()
  fireEvent.click(await button('Save these choices'))
  await waitFor(() =>
    expect(sent('/interview/room/settings')).toEqual({ settings, consent: false })
  )
})

it('asks for a name when the profile has none and shows a new one at once', async () => {
  status = { ...ready, name: '' }
  open()
  expect(await screen.findByText(/Write your name in your DAF/)).toBeInTheDocument()
  status = { ...ready }
  fireEvent(window, new Event(PROFILE_CHANGED))
  expect(await screen.findByText(/The board calls you Asha Example/)).toBeInTheDocument()
})

it('shows the level, what it rests on and what the last interview showed', async () => {
  status = { ...ready, last: { id: 1, created_at: 'x', overall: 62, trial: false, assessment } }
  open()
  const card = await screen.findByRole('region', { name: 'My preparation level' })
  expect(card).toHaveTextContent('My preparation level: Developing')
  expect(within(card).getByText('Developing')).toHaveAttribute('aria-current', 'step')
  expect(card).toHaveTextContent('Syllabus read and recalled45%')
  expect(card).toHaveTextContent('2 headings were read as a whole')
  expect(card).toHaveTextContent('nothing due yet')
  expect(card).toHaveTextContent('62 of 100 (1 interview)')
  expect(card).toHaveTextContent('Parliament; Judiciary: Appointments')
  expect(card).toHaveTextContent('The agent judged your answers: Advanced')
  expect(card).toHaveTextContent('The 73rd Amendment was shaky')
})

it('keeps the trial choice while an interview is on the server', async () => {
  status = { ...ready, prepared: true }
  open()
  const trial = await screen.findByLabelText(/an invented person/)
  expect(trial).toBeDisabled()
  expect(screen.getByText(/first delete the prepared interview/)).toBeInTheDocument()
  fireEvent.click(await button('Delete on the server'))
  status = { ...ready }
  fireEvent.click(await button('Yes, delete there'))
  await waitFor(() => expect(screen.getByLabelText(/an invented person/)).toBeEnabled())
})

it('says that the level is not known rather than low when nothing is counted', async () => {
  status = {
    ...ready,
    preparation: {
      ...ready.preparation,
      level: null,
      why: 'No level yet.',
      subjects: [],
      headings: 0
    }
  }
  open()
  const card = await screen.findByRole('region', { name: 'My preparation level' })
  expect(card).toHaveTextContent('My preparation level: not known yet')
  expect(card).toHaveTextContent('nothing counted yet')
  expect(card.querySelector('[aria-current]')).toBeNull()
  expect(card).not.toHaveTextContent('45%')
})

it('shows how prepared the answers were beside the result', async () => {
  status = { ...ready, prepared: true }
  result = { status: 200, body: { ...found, assessment } }
  open()
  fireEvent.click(await button('Get the result'))
  const judged = await screen.findByRole('region', { name: 'How prepared you were' })
  expect(judged).toHaveTextContent('Advanced')
  expect(judged).toHaveTextContent('Fundamental Rights')
})

it('prepares, then opens the room that follows the call', async () => {
  open()
  fireEvent.click(await button('Prepare interview'))
  fireEvent.click(await button('Open the room'))
  expect(await screen.findByText('Member 2 is asking')).toBeInTheDocument()
  expect(await screen.findByText('Why now?')).toBeInTheDocument()
})

it('shows the result as plain text, lets the owner correct it and saves', async () => {
  status = { ...ready, prepared: true }
  open()
  fireEvent.click(await button('Get the result'))
  expect(await screen.findByText(/55 of 100/)).toBeInTheDocument()
  expect(screen.getByText('Few examples. <b>Bold</b>')).toBeInTheDocument()
  expect(screen.getByText(/practice score/i)).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('Your answer 1'), {
    target: { value: 'To work in a district.' }
  })
  fireEvent.click(await button('Save on this PC'))
  await waitFor(() => expect(sent('/interview/room/save')).toBeDefined())
  expect(sent('/interview/room/save')).toEqual({
    turns: [{ question: 'Why the service?', answer: 'To work in a district.' }],
    score: false,
    delete_there: true
  })
  expect(await screen.findByText(/deleted on the server/)).toBeInTheDocument()
})

it('says when there is no result yet', async () => {
  status = { ...ready, prepared: true }
  result = { status: 404, body: { detail: 'Nothing there yet.' } }
  open()
  fireEvent.click(await button('Get the result'))
  expect(await screen.findByRole('alert')).toHaveTextContent('Nothing there yet.')
})

it('asks before it deletes what the server holds', async () => {
  status = { ...ready, prepared: true }
  open()
  fireEvent.click(await button('Delete on the server'))
  expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
  fireEvent.click(await button('Yes, delete there'))
  await waitFor(() =>
    expect(calls).toContainEqual({ method: 'DELETE', path: '/interview/room/data' })
  )
})

it('keeps every authored interview-panel placeholder across English and Hindi', () => {
  const { en, hi } = INTERVIEW_PANEL_ROOM_MESSAGES
  expect(Object.keys(hi).sort()).toEqual(Object.keys(en).sort())
  for (const key of Object.keys(en) as (keyof typeof en)[]) {
    expect(hi[key].match(/\{\w+\}/g)?.sort() ?? []).toEqual(en[key].match(/\{\w+\}/g)?.sort() ?? [])
    expect(hi[key]).toMatch(/[\u0900-\u097f]/)
  }
})

it('registers interview room for EN and HI catalogue parity', () => {
  expect(SCREEN_CATALOGUES['interview-panel-room']).toBe(INTERVIEW_PANEL_ROOM_MESSAGES)
})

it('shows the optional scoring label in Hindi without altering or submitting the result', async () => {
  status = { ...ready, prepared: true }
  render(
    <LocaleProvider locale="hi">
      <MemoryRouter>
        <InterviewRoomPanel />
      </MemoryRouter>
    </LocaleProvider>
  )
  fireEvent.click(await button('नतीजा लें'))
  expect(
    await screen.findByRole('checkbox', {
      name: 'सेटिंग्स में जिस AI को मैंने अनुमति दी है, उससे हर उत्तर का स्कोर भी पूछें'
    })
  ).not.toBeChecked()
  expect(screen.getByText(found.transcript[0].question)).toBeInTheDocument()
  expect(screen.getByDisplayValue(found.transcript[0].answer)).toBeInTheDocument()
  expect(sent('/interview/room/save')).toBeUndefined()
})

it('switches local interview labels without changing the draft or sending the DAF or consent', async () => {
  status = { ...ready, consent: false, code_set: false, blocked: 'Accept the notice first.' }
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <MemoryRouter>
        <InterviewRoomPanel />
      </MemoryRouter>
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  fireEvent.change(await screen.findByLabelText('Code of the server'), {
    target: { value: 'fixture-code' }
  })
  fireEvent.change(screen.getByLabelText(/Topics, separated/), {
    target: { value: 'Water, Panchayati Raj' }
  })
  const before = calls.slice()
  rerender(view('hi'))
  expect(screen.getByRole('heading', { name: 'पैनल कक्ष' })).toBeInTheDocument()
  expect(screen.getByLabelText('सर्वर का कोड')).toHaveValue('fixture-code')
  expect(screen.getByLabelText('विषय, कॉमा से अलग करें')).toHaveValue('Water, Panchayati Raj')
  expect(screen.getByLabelText('मेरा DAF भी भेजें: Chess')).toBeChecked()
  expect(screen.getByRole('button', { name: 'इंटरव्यू तैयार करें' })).toBeDisabled()
  expect(calls).toEqual(before)
  expect(setCode).not.toHaveBeenCalled()
  fireEvent.click(await button('ये विकल्प सहेजें'))
  expect(await screen.findByText(ready.notice[0])).toBeInTheDocument()
  expect(sent('/interview/room/settings')).toEqual({
    settings: { ...settings, topics: ['Water', 'Panchayati Raj'] },
    consent: false
  })
  expect(setCode).toHaveBeenCalledTimes(1)
  expect(setCode).toHaveBeenCalledWith('interview_room_code', 'fixture-code')
  const savedCalls = calls.slice()
  rerender(view('en'))
  expect(screen.getByRole('button', { name: 'I agree' })).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Prepare interview' })).toBeDisabled()
  expect(calls).toEqual(savedCalls)
  fireEvent.click(await button('I agree'))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Prepare interview' })).toBeEnabled()
  )
  expect(calls.filter((c) => c.path === '/interview/room/settings').map((c) => c.body)).toEqual([
    { settings: { ...settings, topics: ['Water', 'Panchayati Raj'] }, consent: false },
    { settings: { ...settings, topics: ['Water', 'Panchayati Raj'] }, consent: true }
  ])
  expect(calls.some((c) => c.path === '/interview/room/prepare')).toBe(false)
})
