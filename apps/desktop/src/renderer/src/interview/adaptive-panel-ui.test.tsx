import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { AdaptiveInterviewPanel } from './adaptive-panel'
import { LocaleProvider } from '../i18n/locale-context'
import type { Context } from './adaptive-panel-model'

const gate = vi.hoisted(() => ({
  privacyPending: false,
  privacyUncertain: false,
  privacyRevision: 0
}))
vi.mock('../api/client', () => ({ api: vi.fn() }))
vi.mock('../gate/gate-host', () => ({ useGate: () => gate }))
afterEach(() => {
  vi.resetAllMocks()
  gate.privacyPending = false
  gate.privacyUncertain = false
  gate.privacyRevision = 0
})
const context: Context = {
  context_revision: 'a'.repeat(64),
  roster_available: true,
  window_days: 28,
  topics: [
    {
      id: 'gs.a',
      title: 'Polity',
      signals: [
        { kind: 'checked_study', count: 1 },
        { kind: 'reviewed_ca', count: 1 }
      ]
    }
  ],
  evidence: [
    { kind: 'checked_study', observed: 1, mapped: 1, unmapped: 0 },
    { kind: 'pyq_mistakes', observed: 0, mapped: 0, unmapped: 0 },
    { kind: 'due_reviews', observed: 0, mapped: 0, unmapped: 0 },
    { kind: 'mains_submissions', observed: 0, mapped: 0, unmapped: 0 },
    { kind: 'reviewed_ca', observed: 2, mapped: 1, unmapped: 1 }
  ],
  omitted_topics: 0
}
const route = {
  status: 'ready',
  provider: 'owner-local',
  revision: 'b'.repeat(32),
  endpoint: 'http://127.0.0.1:20128/v1',
  model: 'fixture-model'
}
function answer(value: string): void {
  fireEvent.change(screen.getByLabelText('Your private panel answer'), { target: { value } })
}
async function selectTopic(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Load recent study signals' }))
  const topic = await screen.findByRole('checkbox', { name: /Polity/ })
  expect(topic).toHaveAccessibleName(
    /Owner-marked reviewed CA headlines.*not quiz\/article accuracy/
  )
  expect(
    screen.getByText(/only exact current-edition link\/receipt matches within 28 days/)
  ).toBeVisible()
  await waitFor(() => expect(topic).toBeEnabled())
  fireEvent.click(topic)
  fireEvent.click(screen.getByRole('button', { name: 'Start adaptive panel' }))
}
async function prepareModel(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Check configured panel model' }))
  expect(await screen.findByText(/Configured model: fixture-model/)).toBeVisible()
  answer('For example, a fictional administrative case.')
  const review = screen.getByRole('button', { name: 'Review exact next model request' })
  await waitFor(() => expect(review).toBeEnabled())
  fireEvent.click(review)
}
type Body = {
  turn_id: string
  session_id: string
  revision: number
  route_revision: string
  context_revision: string
  topic_id: string | null
  history: unknown[]
}
const response = (body: Body, question = 'What other evidence would you seek?'): unknown => ({
  status: 'question',
  turn_id: body.turn_id,
  session_id: body.session_id,
  revision: body.revision,
  route_revision: body.route_revision,
  context_revision: body.context_revision,
  topic_id: body.topic_id,
  panel_role: 'policy',
  question,
  follow_up_of: body.history.length
})
it('general local conversation responds to phrasing, preserves previous answers and clears', () => {
  render(<AdaptiveInterviewPanel />)
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('checkbox', { name: /General local practice/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Start adaptive panel' }))
  answer('A brief claim.')
  fireEvent.click(screen.getByRole('button', { name: 'Submit & continue scripted panel' }))
  expect(screen.getByText(/Give one concrete example/)).toBeVisible()
  answer('For example, evidence in a public report.')
  fireEvent.click(screen.getByRole('button', { name: 'Submit & continue scripted panel' }))
  expect(screen.getByText(/strongest contrary view/)).toBeVisible()
  const transcript = screen.getByRole('list', { name: 'Private interview transcript' })
  expect(within(transcript).getByText('A brief claim.')).toBeVisible()
  expect(within(transcript).getByText('For example, evidence in a public report.')).toBeVisible()
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Finish and clear private transcript' }))
  expect(
    screen.queryByRole('list', { name: 'Private interview transcript' })
  ).not.toBeInTheDocument()
})
it('selected topic and current answer/history reach configured model only on exact explicit Send', async () => {
  const calls = vi.mocked(api).mockImplementation(async (method, path, body) => {
    if (method === 'GET') return path.endsWith('/context') ? context : route
    return response(body as Body)
  })
  render(<AdaptiveInterviewPanel />)
  await selectTopic()
  expect(
    screen.getByText(/Polity: Discuss an issue from a headline you marked reviewed/)
  ).toBeVisible()
  answer('First local answer.')
  fireEvent.click(screen.getByRole('button', { name: 'Submit & continue scripted panel' }))
  await prepareModel()
  const send = screen.getByRole('button', { name: 'Send approved panel turn' })
  expect(send).toBeDisabled()
  expect(calls.mock.calls.filter(([method]) => method === 'POST')).toHaveLength(0)
  const metadata = screen.getByRole('region', { name: 'Exact next model topic and angle' })
  expect(metadata).toHaveTextContent('Topic ID: gs.a')
  expect(metadata).toHaveTextContent('Topic label: Polity')
  expect(within(metadata).getByText('checked_study: 1')).toBeVisible()
  expect(within(metadata).getByText('reviewed_ca: 1')).toBeVisible()
  expect(metadata).toHaveTextContent('Follow-up angle: judgment')
  const approval = screen.getByRole('checkbox', { name: /I approve sending exactly/ })
  fireEvent.click(approval)
  expect(send).toBeEnabled()
  answer('For example, evidence in a public report.')
  expect(approval).not.toBeChecked()
  expect(send).toBeDisabled()
  expect(metadata).toHaveTextContent('Follow-up angle: ethics')
  fireEvent.click(approval)
  fireEvent.click(send)
  expect(await screen.findByText('What other evidence would you seek?')).toBeVisible()
  expect(calls).toHaveBeenLastCalledWith(
    'POST',
    '/interview/turn',
    expect.objectContaining({
      approved: true,
      route_revision: route.revision,
      context_revision: context.context_revision,
      topic_id: 'gs.a',
      revision: 1,
      current_answer: 'For example, evidence in a public report.',
      angle: 'ethics',
      history: [expect.objectContaining({ answer: 'First local answer.' })]
    })
  )
  expect(screen.getByText('For example, evidence in a public report.')).toBeVisible()
  expect(screen.getByText(/Configured model panel \(role: policy\)/)).toBeVisible()
})
it('cancel ignores late model question, preserves draft and privacy epoch clears all transcript', async () => {
  let resolveLate: (value: unknown) => void = () => undefined
  const late = new Promise((resolve) => {
    resolveLate = resolve
  })
  let body: Body | undefined
  vi.mocked(api).mockImplementation(async (method, path, value) => {
    if (method === 'GET') return path.endsWith('/context') ? context : route
    body = value as Body
    return late
  })
  const { rerender } = render(<AdaptiveInterviewPanel />)
  await selectTopic()
  await prepareModel()
  fireEvent.click(screen.getByRole('checkbox', { name: /I approve sending exactly/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Send approved panel turn' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel pending response' }))
  await act(async () => {
    resolveLate(response(body!))
    await late
  })
  expect(screen.queryByText('What other evidence would you seek?')).not.toBeInTheDocument()
  expect(screen.getByLabelText('Your private panel answer')).toHaveValue(
    'For example, a fictional administrative case.'
  )
  expect(
    screen.queryByRole('list', { name: 'Private interview transcript' })
  ).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Submit & continue scripted panel' }))
  expect(screen.getByRole('list', { name: 'Private interview transcript' })).toBeVisible()
  gate.privacyPending = true
  rerender(<AdaptiveInterviewPanel />)
  expect(
    screen.queryByText('For example, a fictional administrative case.')
  ).not.toBeInTheDocument()
  gate.privacyPending = false
  gate.privacyRevision++
  rerender(<AdaptiveInterviewPanel />)
  expect(
    screen.queryByRole('list', { name: 'Private interview transcript' })
  ).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Start adaptive panel' })).toBeDisabled()
})

it('not-connected provider cannot send and general script remains explicit', async () => {
  const calls = vi.mocked(api).mockResolvedValue({
    status: 'not_connected',
    provider: null,
    revision: null,
    endpoint: null,
    model: null
  })
  render(<AdaptiveInterviewPanel />)
  fireEvent.click(screen.getByRole('checkbox', { name: /General local practice/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Start adaptive panel' }))
  fireEvent.click(screen.getByRole('button', { name: 'Check configured panel model' }))
  expect(await screen.findByText(/Not connected. No model request/)).toBeVisible()
  answer('A local answer.')
  expect(screen.queryByRole('button', { name: 'Send approved panel turn' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Submit & continue scripted panel' }))
  expect(screen.getByText('A local answer.')).toBeVisible()
  expect(calls).toHaveBeenCalledTimes(1)
})

it('retains exact model disclosure and per-turn consent across EN → HI → EN without dispatch on locale changes', async () => {
  const calls = vi.mocked(api).mockImplementation(async (method, path, body) => {
    if (method === 'GET') return path.endsWith('/context') ? context : route
    return response(body as Body)
  })
  const draw = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <AdaptiveInterviewPanel />
    </LocaleProvider>
  )
  const view = render(draw('en'))
  await selectTopic()
  answer('First local answer.')
  fireEvent.click(screen.getByRole('button', { name: 'Submit & continue scripted panel' }))
  await prepareModel()
  view.rerender(draw('hi'))
  expect(screen.getByLabelText('आपका निजी पैनल उत्तर')).toHaveValue(
    'For example, a fictional administrative case.'
  )
  const metadata = screen.getByRole('region', { name: 'अगले मॉडल का सटीक विषय और दृष्टिकोण' })
  expect(metadata).toHaveTextContent('gs.a')
  expect(metadata).toHaveTextContent('Polity')
  expect(within(metadata).getByText('checked_study: 1')).toBeVisible()
  expect(within(metadata).getByText('reviewed_ca: 1')).toBeVisible()
  const send = screen.getByRole('button', { name: 'स्वीकृत पैनल टर्न भेजें' })
  expect(send).toBeDisabled()
  expect(calls).toHaveBeenCalledTimes(2)
  const consent = screen.getByRole('checkbox', { name: /मैं केवल यही टर्न/ })
  fireEvent.click(consent)
  expect(send).toBeEnabled()
  fireEvent.change(screen.getByLabelText('आपका निजी पैनल उत्तर'), {
    target: { value: 'For example, evidence in a public report.' }
  })
  expect(consent).not.toBeChecked()
  expect(send).toBeDisabled()
  expect(calls).toHaveBeenCalledTimes(2)
  view.rerender(draw('en'))
  expect(screen.getByLabelText('Your private panel answer')).toHaveValue(
    'For example, evidence in a public report.'
  )
  expect(screen.getByRole('button', { name: 'Send approved panel turn' })).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox', { name: /I approve sending exactly/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Send approved panel turn' }))
  expect(await screen.findByText('What other evidence would you seek?')).toBeVisible()
  expect(calls).toHaveBeenLastCalledWith(
    'POST',
    '/interview/turn',
    expect.objectContaining({
      approved: true,
      topic_id: 'gs.a',
      context_revision: context.context_revision,
      route_revision: route.revision,
      revision: 1,
      current_answer: 'For example, evidence in a public report.',
      angle: 'ethics',
      history: [expect.objectContaining({ answer: 'First local answer.' })]
    })
  )
  view.rerender(draw('hi'))
  expect(screen.getByText('What other evidence would you seek?')).toBeVisible()
  expect(calls).toHaveBeenCalledTimes(3)
})

it('localizes pending, failure, empty evidence and privacy states without new API calls on language changes', async () => {
  let reject: (reason: Error) => void = () => undefined
  const waiting = new Promise((_, refuse) => {
    reject = refuse
  })
  const calls = vi.mocked(api).mockImplementationOnce(() => waiting)
  const draw = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <AdaptiveInterviewPanel />
    </LocaleProvider>
  )
  const view = render(draw('en'))
  fireEvent.click(screen.getByRole('button', { name: 'Load recent study signals' }))
  expect(screen.getByText('Working on the explicit request…')).toBeVisible()
  view.rerender(draw('hi'))
  expect(screen.getByText('स्पष्ट अनुरोध पर काम हो रहा है…')).toBeVisible()
  expect(calls).toHaveBeenCalledTimes(1)
  await act(async () => {
    reject(Error('private fixture text'))
    await waiting.catch(() => undefined)
  })
  expect(
    await screen.findByText(
      'स्थानीय कॉन्फ़िगरेशन की जाँच नहीं हो सकी। आप अभी भी सामान्य स्क्रिप्टेड अभ्यास चुन सकते हैं।'
    )
  ).toBeVisible()
  expect(screen.queryByText('private fixture text')).not.toBeInTheDocument()
  view.rerender(draw('en'))
  expect(screen.getByText(/Could not check this local configuration/)).toBeVisible()
  expect(calls).toHaveBeenCalledTimes(1)
  calls.mockResolvedValueOnce({
    ...context,
    topics: [],
    evidence: context.evidence.map((entry) => ({ ...entry, mapped: 0, unmapped: entry.observed })),
    roster_available: false
  })
  view.rerender(draw('hi'))
  fireEvent.click(screen.getByRole('button', { name: 'हाल के अध्ययन संकेत लोड करें' }))
  expect(
    await screen.findByText('इस स्नैपशॉट के लिए विषय से जुड़े अध्ययन संकेत उपलब्ध नहीं हैं।')
  ).toBeVisible()
  expect(
    screen.getByText('वर्तमान समीक्षित सूची उपलब्ध नहीं है। केवल सामान्य अभ्यास करें।')
  ).toBeVisible()
  expect(screen.getByRole('button', { name: 'अनुकूलनशील पैनल शुरू करें' })).toBeDisabled()
  gate.privacyPending = true
  view.rerender(draw('hi'))
  expect(
    screen.getByText('गोपनीयता सत्यापन लंबित होने के कारण निजी साक्षात्कार पैनल साफ़ किया गया।')
  ).toBeVisible()
  expect(
    screen.queryByText('इस स्नैपशॉट के लिए विषय से जुड़े अध्ययन संकेत उपलब्ध नहीं हैं।')
  ).not.toBeInTheDocument()
  expect(calls).toHaveBeenCalledTimes(2)
})
