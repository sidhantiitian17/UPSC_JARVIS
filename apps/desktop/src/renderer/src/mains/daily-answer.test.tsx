import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { DailyAnswer } from './daily-answer'

afterEach(() => vi.unstubAllGlobals())

const token = 'a'.repeat(64)
const habit = {
  written_today: 0,
  days_in_a_row: 3,
  best_run: 5,
  days_written: 9,
  last_seven: [0, 0, 1, 0, 1, 2, 0].map((answers, i) => ({ day: `2026-03-0${i + 1}`, answers }))
}
const daily = {
  day: '2026-03-07',
  state: 'suggested',
  active_attempt_id: null,
  habit,
  suggestion: {
    token,
    question_id: 4,
    prompt: 'Discuss a made-up council.',
    marks: 15,
    minutes: 11,
    target_words: 250,
    origin: 'official-pdf',
    topic: 'Councils',
    paper: 'gs-2',
    year: 2021,
    reason: 'An official question you have not answered yet.'
  }
}

it('shows one question with its timer and origin, and starts exactly that one', async () => {
  const attempt = { id: 8 }
  const api = vi.fn(async ({ path }: { path: string }) =>
    path === '/mains/today' ? { status: 200, body: daily } : { status: 201, body: attempt }
  )
  vi.stubGlobal('jarvis', { api })
  const onAttempt = vi.fn()
  render(<DailyAnswer attemptState="none" disabled={false} onAttempt={onAttempt} />)
  expect(await screen.findByText('Discuss a made-up council.')).toBeVisible()
  expect(screen.getByText('GS II · 2021 · Councils · Official paper')).toBeVisible()
  expect(screen.getByText('3 days in a row')).toBeVisible()
  const week = within(screen.getByRole('list', { name: 'Answers in the last seven days' }))
  expect(week.getAllByRole('listitem')).toHaveLength(7)
  expect(week.getByText(/: 2 answers$/)).toBeInTheDocument()
  await userEvent.click(
    screen.getByRole('button', { name: 'Start: 15 marks, 11 minutes, 250 words' })
  )
  await waitFor(() => expect(onAttempt).toHaveBeenCalledWith(attempt))
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/mains/today/start',
    body: { token }
  })
})

it('swaps the question on request and says when the shown one changed', async () => {
  const other = { ...daily, suggestion: { ...daily.suggestion, prompt: 'Analyse another one.' } }
  let refuse = false
  const api = vi.fn(async ({ path }: { path: string }) => {
    if (path === '/mains/today') return { status: 200, body: daily }
    if (refuse) return { status: 409, body: { detail: "Today's question changed." } }
    return { status: 200, body: other }
  })
  vi.stubGlobal('jarvis', { api })
  render(<DailyAnswer attemptState="none" disabled={false} onAttempt={vi.fn()} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Suggest another' }))
  expect(await screen.findByText('Analyse another one.')).toBeVisible()
  refuse = true
  await userEvent.click(screen.getByRole('button', { name: /^Start/ }))
  expect(await screen.findByText("Today's question changed.")).toBeVisible()
})

it.each([
  ['done', /Done for today: 1 answer written/],
  ['writing', /answer in progress/],
  ['nothing', /no question to suggest yet/]
])('says what to do in state %s', async (state, text) => {
  const body = { ...daily, state, suggestion: null, habit: { ...habit, written_today: 1 } }
  vi.stubGlobal('jarvis', { api: vi.fn(async () => ({ status: 200, body })) })
  render(<DailyAnswer attemptState="none" disabled={false} onAttempt={vi.fn()} />)
  expect(await screen.findByText(text)).toBeVisible()
  expect(screen.queryByRole('button', { name: /^Start/ })).not.toBeInTheDocument()
})

it('changes daily habit chrome across EN-HI-EN without replacing the exact suggested question', async () => {
  const attempt = { id: 81, deadline_ms: 123456789, prompt: daily.suggestion.prompt }
  const api = vi.fn(async ({ path }: { path: string }) =>
    path === '/mains/today' ? { status: 200, body: daily } : { status: 201, body: attempt }
  )
  vi.stubGlobal('jarvis', { api })
  const onAttempt = vi.fn()
  const mounted = render(
    <LocaleProvider locale="en">
      <DailyAnswer attemptState="none" disabled={false} onAttempt={onAttempt} />
    </LocaleProvider>
  )
  expect(await screen.findByText(daily.suggestion.prompt)).toBeVisible()
  mounted.rerender(
    <LocaleProvider locale="hi">
      <DailyAnswer attemptState="none" disabled={false} onAttempt={onAttempt} />
    </LocaleProvider>
  )
  expect(screen.getByRole('heading', { name: 'आज का उत्तर' })).toBeVisible()
  expect(screen.getByText(daily.suggestion.prompt)).toBeVisible()
  expect(screen.getByText(daily.suggestion.reason)).toBeVisible()
  expect(screen.getByText('लगातार 3 दिन')).toBeVisible()
  expect(
    within(screen.getByRole('list', { name: 'पिछले सात दिनों के उत्तर' })).getAllByRole('listitem')
  ).toHaveLength(7)
  expect(api).toHaveBeenCalledTimes(1)
  expect(onAttempt).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'शुरू करें: 15 अंक, 11 मिनट, 250 शब्द' }))
  await waitFor(() => expect(onAttempt).toHaveBeenCalledExactlyOnceWith(attempt))
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/mains/today/start',
    body: { token }
  })
  mounted.rerender(
    <LocaleProvider locale="en">
      <DailyAnswer attemptState="none" disabled={false} onAttempt={onAttempt} />
    </LocaleProvider>
  )
  expect(screen.getByRole('heading', { name: "Today's answer" })).toBeVisible()
  expect(screen.getByText(daily.suggestion.prompt)).toBeVisible()
  expect(api).toHaveBeenCalledTimes(2)
})
