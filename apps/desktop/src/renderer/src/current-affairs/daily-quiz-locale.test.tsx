import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { api } from '../api/client'
import { DailyQuiz } from './daily-quiz'

vi.mock('../api/client', () => ({ api: vi.fn(), ApiError: class extends Error {} }))
afterEach(() => vi.resetAllMocks())
const day = '2027-01-01'
const quizId = 'a'.repeat(32)
const open = {
  quiz_id: quizId,
  day,
  status: 'open',
  questions: [
    {
      stem: 'The fictional plan covers ___ states.',
      options: ['12', '13', '14', '15'],
      kind: 'blank',
      origin: 'prior_week',
      by: 'ai'
    }
  ],
  results: [],
  notice: 'Raw server notice'
}
const done = {
  ...open,
  status: 'done',
  correct: 1,
  results: [
    {
      choice: 1,
      answer_index: 1,
      correct: true,
      source_quote: 'The fictional plan covers 13 states.',
      title: 'Synthetic source title',
      url: 'https://example.invalid/quiz'
    }
  ]
}
it('keeps the exact quiz/answer selection and source receipt across locales, creates only on explicit click', async () => {
  vi.mocked(api)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(open)
    .mockResolvedValueOnce(done)
    .mockResolvedValueOnce(open)
  const panel = <DailyQuiz day={day} />
  const { rerender } = render(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  await waitFor(() => expect(screen.getByRole('button', { name: 'Start quiz' })).toBeEnabled())
  expect(api).toHaveBeenCalledExactlyOnceWith('GET', '/current-affairs/daily/quiz?day=2027-01-01')
  fireEvent.click(screen.getByRole('button', { name: 'Start quiz' }))
  fireEvent.click(await screen.findByRole('radio', { name: '13' }))
  rerender(<LocaleProvider locale="hi">{panel}</LocaleProvider>)
  expect(screen.getByRole('region', { name: 'दैनिक क्विज़' })).toBeVisible()
  expect(screen.getByRole('radio', { name: '13' })).toBeChecked()
  expect(screen.getByText(/The fictional plan covers ___ states\./)).toBeVisible()
  expect(screen.getByText('Raw server notice')).toBeVisible()
  expect(screen.getByText(/रिक्त स्थान भरें · पिछले सप्ताह से अतिरिक्त प्रश्न/)).toBeVisible()
  expect(api).toHaveBeenCalledTimes(2)
  expect(api).toHaveBeenLastCalledWith('POST', '/current-affairs/daily/quiz', {
    day,
    use_ai: false,
    replace: false
  })
  fireEvent.click(screen.getByRole('button', { name: '1 / 1 जमा करें' }))
  expect(await screen.findByText('अभ्यास स्कोर: 1 / 1')).toBeVisible()
  expect(screen.getByText(done.results[0].source_quote)).toBeVisible()
  expect(screen.getByRole('link', { name: 'स्रोत: Synthetic source title' })).toHaveAttribute(
    'href',
    done.results[0].url
  )
  expect(api).toHaveBeenLastCalledWith('POST', '/current-affairs/daily/quiz/answers', {
    day,
    quiz_id: quizId,
    choices: [1]
  })
  rerender(<LocaleProvider locale="en">{panel}</LocaleProvider>)
  expect(screen.getByText('Practice score: 1 of 1')).toBeVisible()
  expect(screen.getByText('13 (your choice) (in the source)')).toBeVisible()
  expect(api).toHaveBeenCalledTimes(3)
  fireEvent.click(screen.getByRole('button', { name: 'New quiz with AI help' }))
  await waitFor(() =>
    expect(api).toHaveBeenLastCalledWith('POST', '/current-affairs/daily/quiz', {
      day,
      use_ai: true,
      replace: true
    })
  )
  expect(api).toHaveBeenCalledTimes(4)
})
