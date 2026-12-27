import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import type { components } from '@jarvis/shared'
import { LocaleProvider } from '../i18n/locale-context'
import { CandidateThemesPanel } from './candidate-themes-panel'

type Report = components['schemas']['CandidateThemesOut']
const report: Report = {
  level: 'microtheme',
  roster_available: true,
  enough_data: true,
  year_from: 2021,
  year_to: 2024,
  tagged_years: 4,
  tagged_questions: 12,
  multi_tagged_questions: 4,
  omitted_themes: 0,
  years: [
    {
      year: 2024,
      local_rows: 5,
      readable_rows: 5,
      duplicate_locator_rows: 0,
      eligible_questions: 4,
      tagged_questions: 3,
      missing_tags: 1,
      multi_tagged_questions: 1
    }
  ],
  themes: [
    {
      node_id: 'micro',
      title: 'Polity',
      question_count: 12,
      year_count: 4,
      counts_by_year: { 2024: 3 },
      recent_question_count: 9,
      recent_year_count: 3,
      band: 'strong_recurrence',
      distractor_terms: [{ term: 'Finance Commission', question_count: 6, year_count: 4 }],
      distractor_noted_questions: 1,
      mistake_label_questions: { conceptual: 1, revision: 0, silly: 0, over_elimination: 1 },
      questions: [{ question_id: 'Q/1', year: 2024, number: 7, page: 3, revision: 'a'.repeat(64) }],
      omitted_questions: 11
    }
  ]
}

function setup(result: Report, detailStatus = 200): ReturnType<typeof vi.fn> {
  const bridge = vi.fn(async ({ path }: { path: string }) =>
    path.includes('/hypothesis')
      ? {
          status: 200,
          body: {
            node_id: 'micro',
            label: 'Unreviewed hypothesis, not a prediction',
            hypothesis: 'Hypothesis: revise Finance Commission distractors.',
            method: 'template',
            model: null,
            notice: 'AI is off, so a template hypothesis is shown.'
          }
        }
      : path.includes('/question/')
        ? {
            status: detailStatus,
            body:
              detailStatus === 200
                ? {
                    question_id: 'Q/1',
                    year: 2024,
                    number: 7,
                    page: 3,
                    stem: 'Recorded prompt',
                    options: ['One', 'Two', 'Three', 'Four']
                  }
                : null
          }
        : { status: 200, body: result }
  )
  ;(window as unknown as { jarvis: unknown }).jarvis = { api: bridge }
  render(<CandidateThemesPanel onBack={() => undefined} />)
  return bridge
}

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

it('shows local denominators, nonadditive counts and revision-bound local prompt without key or writes', async () => {
  const bridge = setup(report)
  expect(bridge).not.toHaveBeenCalled()
  await userEvent.type(screen.getByLabelText(/from year/i), '2021')
  await userEvent.type(screen.getByLabelText(/to year/i), '2024')
  await userEvent.click(screen.getByRole('button', { name: /check local recurrence/i }))
  expect(
    await screen.findByText(/12 distinct questions with structural tag matches/i)
  ).toBeInTheDocument()
  const sample = screen.getByRole('region', { name: /local sample denominators/i })
  expect(within(sample).getByText(/not additive/i)).toBeInTheDocument()
  expect(
    screen.getByText(
      /semantic re-approval after ontology or question edition changes is not verified/i
    )
  ).toBeInTheDocument()
  expect(screen.queryByText(/belong to multiple current microthemes/i)).not.toBeInTheDocument()
  expect(
    within(sample).getByRole('columnheader', { name: /no structural match/i })
  ).toBeInTheDocument()
  expect(screen.getByText(/owner-labelled mistake questions/i)).toHaveTextContent('Conceptual 1')
  await userEvent.click(screen.getByText(/recorded local questions/i))
  await userEvent.click(screen.getByRole('button', { name: /2024 Q7/i }))
  expect(await screen.findByText('Recorded prompt')).toBeInTheDocument()
  expect(screen.getByText(/answer and private notes are not shown/i)).toBeInTheDocument()
  expect(bridge).toHaveBeenCalledWith({
    method: 'GET',
    path: '/pyq/candidate-themes?year_from=2021&year_to=2024',
    body: undefined
  })
  expect(bridge).toHaveBeenCalledWith({
    method: 'GET',
    path: `/pyq/candidate-themes/question/Q%2F1?node_id=micro&revision=${'a'.repeat(64)}`,
    body: undefined
  })
  expect(bridge).toHaveBeenCalledTimes(2)
})

it('abstains for sparse data and invalid input instead of inventing candidates', async () => {
  const bridge = setup({ ...report, enough_data: false, tagged_years: 1, themes: [] })
  await userEvent.type(screen.getByLabelText(/from year/i), '2025')
  await userEvent.type(screen.getByLabelText(/to year/i), '2024')
  expect(screen.getByRole('button', { name: /check local recurrence/i })).toBeDisabled()
  expect(bridge).not.toHaveBeenCalled()
  await userEvent.clear(screen.getByLabelText(/from year/i))
  await userEvent.click(screen.getByRole('button', { name: /check local recurrence/i }))
  expect(await screen.findByText(/evidence too sparse/i)).toBeInTheDocument()
  expect(screen.queryByRole('list', { name: /retrospective themes/i })).not.toBeInTheDocument()
})

it('refuses stale question excerpt without retaining prompt', async () => {
  setup(report, 409)
  await userEvent.click(screen.getByRole('button', { name: /check local recurrence/i }))
  await userEvent.click(await screen.findByText(/recorded local questions/i))
  await userEvent.click(screen.getByRole('button', { name: /2024 Q7/i }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/edition unavailable/i)
  expect(screen.queryByText('Recorded prompt')).not.toBeInTheDocument()
})

it('labels topic-level recurrence as an unreviewed hypothesis', async () => {
  setup({ ...report, level: 'topic' })
  await userEvent.click(screen.getByRole('button', { name: /check local recurrence/i }))
  expect(
    await screen.findByRole('heading', { name: 'Recurring topic tags (hypothesis)' })
  ).toBeInTheDocument()
  expect(screen.getByText(/no reviewed micro-theme exists yet/i)).toBeInTheDocument()
  expect(screen.getByText(/treat every result as a hypothesis/i)).toBeInTheDocument()
})

it('shows qualitative band, distractor terms and an ephemeral template hypothesis', async () => {
  const bridge = setup(report)
  await userEvent.click(screen.getByRole('button', { name: /check local recurrence/i }))
  expect(await screen.findByText(/strong recurrence/i)).toBeInTheDocument()
  expect(screen.getByText(/Finance Commission/)).toBeInTheDocument()
  expect(screen.getByText(/qualitative band, no probability/i)).toBeInTheDocument()
  expect(document.body.textContent).not.toContain('%')
  await userEvent.click(screen.getByRole('button', { name: /draft ai hypothesis/i }))
  expect(
    await screen.findByText(/Hypothesis: revise Finance Commission distractors/)
  ).toBeInTheDocument()
  expect(screen.getByText(/unreviewed hypothesis, not a prediction/i)).toBeInTheDocument()
  expect(screen.getByText(/template hypothesis is shown/i)).toBeInTheDocument()
  expect(bridge).toHaveBeenCalledWith({
    method: 'POST',
    path: '/pyq/candidate-themes/hypothesis',
    body: { node_id: 'micro', year_from: 2021, year_to: 2024, use_ai: true }
  })
})

it('switches EN-HI-EN preserving sample denominators, theme identity and exact revision link, without requesting a hypothesis', async () => {
  const bridge = vi.fn(async ({ path }: { path: string }) => ({
    status: 200,
    body: path.includes('/question/')
      ? {
          question_id: 'Q/1',
          year: 2024,
          number: 7,
          page: 3,
          stem: 'Recorded prompt',
          options: ['One', 'Two', 'Three', 'Four']
        }
      : report
  }))
  ;(window as unknown as { jarvis: unknown }).jarvis = { api: bridge }
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <CandidateThemesPanel onBack={vi.fn()} />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  await userEvent.type(screen.getByLabelText('From year (optional)'), '2021')
  await userEvent.type(screen.getByLabelText('To year (optional)'), '2024')
  await userEvent.click(screen.getByRole('button', { name: 'Check local recurrence' }))
  expect(await screen.findByText(/12 distinct questions with structural tag matches/)).toBeVisible()
  rerender(view('hi'))
  expect(screen.getByText(/12 अलग प्रश्नों में संरचनात्मक टैग मेल/)).toBeVisible()
  expect(screen.getByLabelText('वर्ष से (वैकल्पिक)')).toHaveValue('2021')
  expect(screen.getByRole('heading', { name: 'Polity' })).toBeVisible()
  expect(bridge).toHaveBeenCalledTimes(1)
  await userEvent.click(screen.getByText(/दर्ज स्थानीय प्रश्न/))
  await userEvent.click(screen.getByRole('button', { name: /2024 Q7/ }))
  expect(await screen.findByText('Recorded prompt')).toBeVisible()
  expect(bridge).toHaveBeenLastCalledWith({
    method: 'GET',
    path: '/pyq/candidate-themes/question/Q%2F1?node_id=micro&revision=' + 'a'.repeat(64),
    body: undefined
  })
  rerender(view('en'))
  expect(screen.getByRole('button', { name: 'Back to candidate themes' })).toBeVisible()
  expect(screen.getByText('Recorded prompt')).toBeVisible()
  expect(bridge).toHaveBeenCalledTimes(2)
})
