import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { TimedSetPanel } from './timed-set-panel'
import { LocaleProvider } from '../i18n/locale-context'
import type { Locale } from '../i18n/catalogue'
import { api } from '../api/client'

vi.mock('../api/client', () => ({
  api: vi.fn(),
  ApiError: class extends Error {}
}))

const questions = [
  { id: 9, revision: 1, topic: 'Original topic one', marks: 10, prompt: 'Original question one' },
  { id: 7, revision: 2, topic: 'Original topic two', marks: 15, prompt: 'Original question two' }
]
const plan = {
  id: 'exact-set',
  revision: 4,
  can_start_next: true,
  blocked_reason: null,
  status: 'planned',
  items: questions.map((q) => ({
    question_id: q.id,
    topic: q.topic,
    marks: q.marks,
    attempt_status: 'not-started',
    frozen_question_available: true,
    attempt_id: null
  }))
}
const attempt = {
  id: 42,
  revision: 3,
  prompt: questions[1].prompt,
  status: 'draft',
  deadline_ms: 123456789,
  started_ms: 123000789,
  marks: 15,
  answer: 'Original answer'
}
const started = {
  ...plan,
  revision: 5,
  can_start_next: false,
  items: [...plan.items.slice(0, 1), { ...plan.items[1], attempt_status: 'draft', attempt_id: 42 }]
}

it('keeps chosen set order and exact timer handoff across locale changes; only explicit actions write', async () => {
  vi.mocked(api).mockReset()
  vi.mocked(api)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ items: questions, next_before_id: null })
    .mockResolvedValueOnce(plan)
    .mockResolvedValueOnce({ set: started, attempt })
  const onAttempt = vi.fn()
  const view = (locale: Locale): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <TimedSetPanel attemptState="none" onAttempt={onAttempt} />
    </LocaleProvider>
  )
  const mounted = render(view('en'))
  fireEvent.click(screen.getByRole('button', { name: 'Open timed writing set' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Choose questions for a set' }))
  const list = await screen.findByRole('list', { name: 'Saved writing prompts' })
  const options = within(list).getAllByRole('listitem')
  fireEvent.click(within(options[1]).getByRole('button', { name: 'Add to set' }))
  fireEvent.click(within(options[0]).getByRole('button', { name: 'Add to set' }))
  expect(screen.getByRole('button', { name: 'Save ordered set' })).toBeEnabled()
  mounted.rerender(view('hi'))
  expect(screen.getByRole('heading', { name: 'समयबद्ध लेखन सेट' })).toBeVisible()
  expect(screen.getByText('Original question one')).toBeVisible()
  expect(api).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByRole('button', { name: 'क्रमबद्ध सेट सहेजें' }))
  const start = await screen.findByRole('button', { name: 'सेट का अगला प्रश्न शुरू करें' })
  expect(api).toHaveBeenNthCalledWith(3, 'POST', '/mains/sets', {
    questions: [
      { question_id: 7, question_revision: 2 },
      { question_id: 9, question_revision: 1 }
    ]
  })
  fireEvent.click(start)
  expect(await screen.findByRole('button', { name: 'सेट का उत्तर फिर खोलें' })).toBeVisible()
  expect(api).toHaveBeenNthCalledWith(4, 'POST', '/mains/sets/current/next', {
    set_id: plan.id,
    revision: plan.revision
  })
  expect(onAttempt).toHaveBeenCalledExactlyOnceWith(attempt)
  mounted.rerender(view('en'))
  expect(screen.getByRole('button', { name: 'Resume set answer' })).toBeVisible()
  expect(api).toHaveBeenCalledTimes(4)
  expect(onAttempt).toHaveBeenCalledTimes(1)
})

it('keeps missing prior attempt distinct from not started and never enables a blocked next action', async () => {
  vi.mocked(api).mockReset()
  vi.mocked(api).mockResolvedValueOnce({
    ...plan,
    can_start_next: false,
    blocked_reason: 'attempt-removed',
    items: [{ ...plan.items[0], attempt_status: 'missing' }, plan.items[1]]
  })
  const mounted = render(
    <LocaleProvider locale="en">
      <TimedSetPanel attemptState="none" onAttempt={vi.fn()} />
    </LocaleProvider>
  )
  fireEvent.click(screen.getByRole('button', { name: 'Open timed writing set' }))
  expect(await screen.findByText(/Original topic one · 10 marks · missing/)).toBeVisible()
  expect(screen.getByText(/Original topic two · 15 marks · not-started/)).toBeVisible()
  mounted.rerender(
    <LocaleProvider locale="hi">
      <TimedSetPanel attemptState="none" onAttempt={vi.fn()} />
    </LocaleProvider>
  )
  expect(screen.getByText(/Original topic one · 10 अंक · उपलब्ध नहीं/)).toBeVisible()
  expect(screen.getByText(/Original topic two · 15 अंक · शुरू नहीं हुआ/)).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'सेट का अगला प्रश्न शुरू करें' })
  ).not.toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(1)
})
