import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { SectionalPanel } from './sectional-panel'

afterEach(() => vi.unstubAllGlobals())

it('switches EN-HI-EN through setup, a saved sectional answer and history without an extra request', async () => {
  const run = {
    run_id: 'run-fixture',
    topic_title: 'Original subject',
    size: 5,
    rubric: 'no_penalty',
    expires_at: '2099-01-01T00:00:00Z',
    status: 'active',
    items: [
      {
        position: 1,
        year: 2024,
        number: 5,
        page: 3,
        stem: 'Original sectional question.',
        options: ['First', 'Second', 'Third', 'Fourth'],
        choice: null
      }
    ]
  }
  let finished = false
  const totals = {
    scored_runs: 1,
    invalidated_runs: 0,
    correct: 1,
    incorrect: 0,
    skipped: 4,
    accuracy_pct: 100,
    attempted: 1,
    avg_seconds_per_question: 30
  }
  const score = { points_thirds: 6, max_points_thirds: 30, correct: 1, incorrect: 0, skipped: 4 }
  const api = vi.fn(async (req: { method: string; path: string; body?: unknown }) => {
    if (req.path.endsWith('/topics'))
      return {
        status: 200,
        body: [{ topic_id: 'topic-fixture', title: 'Original subject', eligible: 5 }]
      }
    if (req.path.endsWith('/active') || req.path.endsWith('/latest'))
      return { status: 200, body: null }
    if (req.path.endsWith('/aggregate'))
      return {
        status: 200,
        body: finished
          ? {
              combined: totals,
              topics: [{ topic_id: 'topic-fixture', topic_title: 'Original subject', ...totals }],
              history: [
                {
                  run_id: run.run_id,
                  topic_title: 'Original subject',
                  finished_at: '2026-01-01T20:00:00Z',
                  size: 5,
                  result: score,
                  accuracy_pct: 100,
                  seconds_per_question: 30,
                  status: 'finished'
                }
              ]
            }
          : { history: [], topics: [], combined: {} }
      }
    if (req.path.endsWith('/items/1'))
      return { status: 200, body: { run_id: run.run_id, position: 1, choice: 'b' } }
    if (req.path.endsWith('/finish')) {
      finished = true
      return {
        status: 200,
        body: {
          ...run,
          status: 'finished',
          result: {
            points_thirds: 6,
            max_points_thirds: 30,
            correct: 1,
            incorrect: 0,
            skipped: 4,
            answers: [{ position: 1, correct_choice: 'b', outcome: 'correct' }]
          }
        }
      }
    }
    return { status: 200, body: run }
  })
  vi.stubGlobal('jarvis', { api })
  const onBack = vi.fn()
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <SectionalPanel onBack={onBack} />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  fireEvent.change(await screen.findByLabelText('Syllabus topic'), {
    target: { value: 'topic-fixture' }
  })
  fireEvent.change(screen.getByLabelText('Practice marking'), { target: { value: 'no_penalty' } })
  const count = api.mock.calls.length
  rerender(view('hi'))
  expect(screen.getByLabelText('सिलेबस विषय')).toHaveValue('topic-fixture')
  expect(api).toHaveBeenCalledTimes(count)
  fireEvent.click(screen.getByRole('button', { name: 'मिनी-मॉक शुरू करें' }))
  expect(await screen.findByText('Original sectional question.')).toBeVisible()
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/pyq/sectional',
    body: { topic_id: 'topic-fixture', size: 5, rubric: 'no_penalty' }
  })
  fireEvent.click(screen.getByRole('radio', { name: 'Second' }))
  await waitFor(() => expect(screen.getByRole('radio', { name: 'Second' })).toBeChecked())
  expect(api).toHaveBeenLastCalledWith({
    method: 'PUT',
    path: '/pyq/sectional/run-fixture/items/1',
    body: { choice: 'b' }
  })
  rerender(view('en'))
  expect(screen.getByRole('radio', { name: 'Second' })).toBeChecked()
  fireEvent.click(screen.getByRole('button', { name: 'Finish mini-mock' }))
  expect(await screen.findByText('Local practice score: 2 of 10')).toBeVisible()
  expect(await screen.findByText(/2 Jan 2026 · Original subject/)).toBeVisible()
  const afterFinish = api.mock.calls.length
  rerender(view('hi'))
  expect(screen.getByText(/Original subject: 100% सटीकता/)).toBeVisible()
  expect(screen.getByText(/2 जन॰? 2026|2 जनवरी 2026/)).toBeVisible()
  expect(api).toHaveBeenCalledTimes(afterFinish)
  expect(screen.getByText('स्थानीय अभ्यास स्कोर: 2 / 10')).toBeVisible()
  expect(screen.getByText(/मालिक की पुष्टि वाला विकल्प B: Second/)).toBeVisible()
})
