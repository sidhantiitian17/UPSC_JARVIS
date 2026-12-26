import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { TimerContext, type TimerApi } from '../timer/timer-context'
import { ApplicationPanel, useApplicationPart, type ApplicationPart } from './application-part'
import { EARLY_MS, EarlyApplication } from './early-application'

const part = (over: Partial<ApplicationPart> = {}): ApplicationPart => ({
  session_id: 3,
  state: 'ready',
  target: 1,
  note: null,
  questions: [
    {
      id: 8,
      kind: 'application',
      stem: 'A new case arises. What follows?',
      options: ['One', 'Two', 'Three', 'Four'],
      page: 12,
      ordinal: 1,
      answer: null
    }
  ],
  ...over
})

function mockApi(status = 200): ReturnType<typeof vi.fn> {
  const api = vi.fn(async (req: { path: string }) => {
    if (req.path === '/sessions/active') return { status, body: { id: 3 } }
    if (req.path.endsWith('/answer'))
      return {
        status,
        body: {
          question_id: 8,
          correct: false,
          chosen_index: 0,
          answer_index: 1,
          explanation: 'The rule settles it.',
          source_quote: 'The exact sentence.'
        }
      }
    if (req.path.endsWith('/report')) return { status: 204, body: null }
    return { status, body: part({ state: 'preparing', questions: [] }) }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = { platform: 'test', api }
  return api
}

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

describe('ApplicationPanel', () => {
  it('says it is unscored and shows the quote only after an answer', async () => {
    const api = mockApi()
    render(<ApplicationPanel part={part()} />)
    expect(screen.getByText(/not part of your score/i)).toBeInTheDocument()
    expect(screen.getByText(/written by AI/i)).toBeInTheDocument()
    expect(screen.getByText(/application question · not scored/i)).toBeInTheDocument()
    expect(screen.queryByText(/exact sentence/i)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'One' }))
    expect(await screen.findByText(/correct answer: Two/i)).toBeInTheDocument()
    expect(screen.getByText(/exact sentence/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Two' })).toBeDisabled()
    expect(api).toHaveBeenCalledWith(
      expect.objectContaining({
        path: '/sessions/3/gate/application/8/answer',
        body: { chosen_index: 0 }
      })
    )
  })

  it('labels blanks and says why there is no AI question', () => {
    const blank = { ...part().questions[0], kind: 'blank' as const }
    render(<ApplicationPanel part={part({ questions: [blank], note: 'Study AI is off.' })} />)
    expect(screen.getByText(/Study AI is off\. Unused source-text blanks/)).toBeInTheDocument()
    expect(screen.queryByText(/written by AI/i)).not.toBeInTheDocument()
    expect(screen.getByText(/source-text blank · not scored/i)).toBeInTheDocument()
  })

  it('removes a reported question and says when an answer was not saved', async () => {
    mockApi(409)
    render(<ApplicationPanel part={part()} />)
    await userEvent.click(screen.getByRole('button', { name: 'One' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/not saved/i)
    await userEvent.click(screen.getByRole('button', { name: /report this question/i }))
    expect(await screen.findByText(/reported and removed/i)).toBeInTheDocument()
  })
})

describe('EarlyApplication', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())
  const timer = (state: TimerApi['state']): TimerApi => ({ state }) as unknown as TimerApi
  const show = (state: TimerApi['state']): React.JSX.Element => (
    <TimerContext.Provider value={timer(state)}>
      <EarlyApplication />
    </TimerContext.Provider>
  )

  it('asks once, shortly before a focus block ends', async () => {
    const api = mockApi()
    const prepared = (): number =>
      api.mock.calls.filter(([r]) => r.path === '/sessions/3/gate/application').length
    const now = Date.now()
    const totalMs = EARLY_MS + 60_000
    const block = { kind: 'focus' as const, totalMs }
    const view = render(
      show({ status: 'running', ...block, endsAt: now + totalMs, segmentStart: now, bankedMs: 0 })
    )
    await act(() => vi.advanceTimersByTimeAsync(59_000))
    expect(api).not.toHaveBeenCalled()
    await act(() => vi.advanceTimersByTimeAsync(2_000))
    expect(prepared()).toBe(1)
    view.rerender(show({ status: 'expired', ...block, focusedMs: totalMs }))
    await act(() => vi.advanceTimersByTimeAsync(1_000))
    expect(prepared()).toBe(1)
  })

  it('does nothing during a break', async () => {
    const api = mockApi()
    render(show({ status: 'expired', kind: 'break', totalMs: 1, focusedMs: 0 }))
    await act(() => vi.advanceTimersByTimeAsync(EARLY_MS))
    expect(api).not.toHaveBeenCalled()
  })
})

describe('application retry', () => {
  it('retries a failed preparation request instead of giving up', async () => {
    vi.useFakeTimers()
    try {
      let calls = 0
      const api = vi.fn(async () => {
        calls += 1
        if (calls === 1) throw new Error('sidecar busy')
        return { status: 200, body: part() }
      })
      ;(window as unknown as { jarvis: unknown }).jarvis = { platform: 'test', api }
      function Probe(): React.JSX.Element {
        const next = useApplicationPart(3, true)
        return <p>{next ? next.state : 'waiting'}</p>
      }
      render(<Probe />)
      await act(() => vi.advanceTimersByTimeAsync(0))
      expect(screen.getByText('waiting')).toBeInTheDocument()
      await act(() => vi.advanceTimersByTimeAsync(3000))
      expect(screen.getByText('ready')).toBeInTheDocument()
      expect(calls).toBe(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('offers an explicit retry when saving an answer fails', async () => {
    let answers = 0
    const api = vi.fn(async (req: { path: string }) => {
      if (req.path.endsWith('/answer')) {
        answers += 1
        if (answers === 1) return { status: 409, body: null }
        return {
          status: 200,
          body: {
            question_id: 8,
            correct: true,
            chosen_index: 0,
            answer_index: 0,
            explanation: 'The rule settles it.',
            source_quote: 'The exact sentence.'
          }
        }
      }
      return { status: 200, body: part() }
    })
    ;(window as unknown as { jarvis: unknown }).jarvis = { platform: 'test', api }
    render(<ApplicationPanel part={part()} />)
    await userEvent.click(screen.getByRole('button', { name: 'One' }))
    await userEvent.click(await screen.findByRole('button', { name: /retry saving/i }))
    expect(await screen.findByText(/correct/i)).toBeInTheDocument()
    expect(answers).toBe(2)
  })
})

it('switches optional application practice en → hi → en without resubmitting or translating evidence', async () => {
  const api = mockApi()
  const fixture = part({ note: 'Study AI is off.' })
  const show = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <ApplicationPanel part={fixture} />
    </LocaleProvider>
  )
  const view = render(show('en'))
  expect(screen.getByRole('heading', { name: 'Application practice' })).toBeInTheDocument()
  view.rerender(show('hi'))
  expect(screen.getByRole('heading', { name: 'अनुप्रयोग अभ्यास' })).toBeInTheDocument()
  expect(screen.getByText('A new case arises. What follows?')).toBeInTheDocument()
  expect(screen.getByText(/Study AI is off\./)).toBeInTheDocument()
  expect(screen.queryByText(/exact sentence/i)).not.toBeInTheDocument()
  expect(api).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'One' }))
  expect(await screen.findByText('✕ गलत। सही उत्तर: Two')).toBeInTheDocument()
  expect(screen.getByText('The rule settles it.')).toBeInTheDocument()
  expect(screen.getByText(/The exact sentence\./)).toBeInTheDocument()
  expect(screen.getByText('स्रोत: पृष्ठ 12, अनुच्छेद 2')).toBeInTheDocument()
  view.rerender(show('en'))
  expect(screen.getByText('✕ Incorrect. Correct answer: Two')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Two' })).toBeDisabled()
  expect(api).toHaveBeenCalledTimes(1)
  expect(api).toHaveBeenCalledWith(
    expect.objectContaining({
      path: '/sessions/3/gate/application/8/answer',
      body: { chosen_index: 0 }
    })
  )
})
