import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { PracticeInsights } from './practice-insights'

afterEach(() => vi.unstubAllGlobals())

it('localizes filtered receipts and calibration without changing scores, topic titles, or loading again', async () => {
  const one = {
    completed: 1,
    eligible: 0,
    correct: 0,
    incorrect: 0,
    old_revision: 1,
    unscored: 0,
    expired: 0,
    skipped: 0,
    stale: 0,
    invalid: 0,
    unclassified_incorrect: 0,
    mistakes: { conceptual: 0, revision: 0, silly: 0, over_elimination: 0 },
    accuracy_pct: null,
    median_elapsed_seconds: null
  }
  const api = vi.fn(async () => ({
    status: 200,
    body: {
      overall: {
        ...one,
        completed: 4,
        eligible: 3,
        correct: 1,
        incorrect: 2,
        accuracy_pct: 33,
        median_elapsed_seconds: 40,
        unclassified_incorrect: 1
      },
      topics: [{ node_id: 'topic-fixture', title: 'Original subject', counts: one }],
      calibration: {
        first: {
          eligible: 4,
          with_confidence: 3,
          missing: 1,
          brier: 0.125,
          bins: [{ confidence_pct: 75, attempts: 1, correct: 1, observed_accuracy_pct: 100 }]
        },
        repeats: { eligible: 0, with_confidence: 0, missing: 0, brier: null, bins: [] }
      }
    }
  }))
  vi.stubGlobal('jarvis', { api })
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <PracticeInsights onBack={vi.fn()} />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  expect(await screen.findByText('33% · 1 of 3 eligible attempts correct')).toBeVisible()
  fireEvent.change(screen.getByLabelText('Filter by topic'), { target: { value: 'topic-fixture' } })
  expect(screen.getByText('No eligible score yet.')).toBeVisible()
  rerender(view('hi'))
  expect(screen.getByText('अभी कोई योग्य स्कोर नहीं।')).toBeVisible()
  expect(screen.getByLabelText('विषय से फ़िल्टर करें')).toHaveValue('topic-fixture')
  expect(screen.getByRole('option', { name: 'Original subject' })).toBeVisible()
  expect(screen.getByText('Brier स्कोर: 0.125')).toBeVisible()
  expect(api).toHaveBeenCalledTimes(1)
  fireEvent.change(screen.getByLabelText('विषय से फ़िल्टर करें'), { target: { value: 'all' } })
  expect(screen.getByText('33% · 3 योग्य प्रयासों में से 1 सही')).toBeVisible()
  rerender(view('en'))
  expect(screen.getByText('33% · 1 of 3 eligible attempts correct')).toBeVisible()
  expect(api).toHaveBeenCalledTimes(1)
})
