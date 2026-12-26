import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { LocaleProvider } from '../i18n/locale-context'
import { ConsolidationPractice } from './consolidation-practice'
import { TimerProvider } from '../timer/timer-context'

const card = {
  card_id: 1,
  question_id: 101,
  subject: 'Polity',
  due: '2026-11-07',
  revision: 'a'.repeat(64),
  stem: 'Synthetic question?',
  options: ['Answer A', 'Answer B'],
  answered_index: null,
  pyq_source: null
}
afterEach(() => vi.unstubAllGlobals())
it('retains the chosen answer and exact source evidence through locale changes, no ratings or hidden reads', async () => {
  const api = vi.fn(async (req: { method: string; path: string }) => {
    if (req.path === '/review/queue') return { status: 200, body: [card] }
    if (req.path.includes('/preview?revision='))
      return {
        status: 200,
        body: {
          answer_index: 1,
          explanation: 'Synthetic explanation',
          source_quote: 'Synthetic source excerpt'
        }
      }
    return { status: 404, body: null }
  })
  vi.stubGlobal('jarvis', { platform: 'test', api })
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <MemoryRouter>
        <TimerProvider>
          <ConsolidationPractice />
        </TimerProvider>
      </MemoryRouter>
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Start consolidation practice' }))
  })
  fireEvent.click(screen.getByRole('radio', { name: 'Answer B' }))
  rerender(view('hi'))
  const panel = screen.getByRole('region', { name: 'साप्ताहिक समेकन अभ्यास' })
  expect(within(panel).getByText('Synthetic question?')).toBeVisible()
  expect(within(panel).getByRole('radio', { name: 'Answer B' })).toBeChecked()
  const calls = api.mock.calls.filter(([req]) => req.path === '/review/queue')
  expect(calls).toHaveLength(1)
  await act(async () => {
    fireEvent.click(within(panel).getByRole('button', { name: 'अभ्यास उत्तर जाँचें' }))
  })
  expect(within(panel).getByText(/सही। दर्ज उत्तर: Answer B/)).toBeVisible()
  expect(within(panel).getByText('Synthetic source excerpt')).toBeVisible()
  rerender(view('en'))
  expect(screen.getByText('Correct. Recorded answer: Answer B')).toBeVisible()
  expect(api.mock.calls.filter(([req]) => req.path === '/review/queue')).toHaveLength(2)
  expect(api.mock.calls.filter(([req]) => req.path.includes('/preview?revision='))).toHaveLength(1)
  expect(api.mock.calls.every(([req]) => req.method === 'GET')).toBe(true)
})
