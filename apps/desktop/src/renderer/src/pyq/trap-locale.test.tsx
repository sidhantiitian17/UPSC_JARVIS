import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { TrapLab, WordingCues } from './trap-lab'

afterEach(() => vi.unstubAllGlobals())

it('changes wording cue and stats presentation, not evidence, without rereading or evaluating a choice', async () => {
  const api = vi.fn(async (req: { path: string }) => ({
    status: 200,
    body: req.path.endsWith('/stats')
      ? {
          eligible_attempts: 2,
          rows: [
            {
              kind: 'extreme_modifier',
              accuracy_pct: 50,
              correct_attempts: 1,
              eligible_attempts: 2,
              distinct_questions: 1
            }
          ]
        }
      : {
          cues: [
            {
              kind: 'extreme_modifier',
              evidence: [{ location: 'stem', text: 'Original exact wording' }]
            }
          ]
        }
  }))
  vi.stubGlobal('jarvis', { api })
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <WordingCues attemptId="local" />
      <TrapLab onBack={vi.fn()} />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  expect(await screen.findByText('50% · 1 of 2 correct')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Show wording cues' }))
  expect(await screen.findByText('Question wording: Original exact wording')).toBeVisible()
  rerender(view('hi'))
  expect(screen.getByText('प्रश्न की शब्दावली: Original exact wording')).toBeVisible()
  expect(screen.getByText('50% · 2 में से 1 सही')).toBeVisible()
  expect(api).toHaveBeenCalledTimes(2)
  rerender(view('en'))
  expect(screen.getByText('Question wording: Original exact wording')).toBeVisible()
  expect(api).toHaveBeenCalledTimes(2)
})
