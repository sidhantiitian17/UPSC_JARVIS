import { LocaleProvider } from '../i18n/locale-context'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { Personal } from './personal'

vi.mock('../api/client', () => ({ api: vi.fn() }))

it('requests rules by default and offers rollback', async () => {
  vi.mocked(api)
    .mockResolvedValueOnce({ active: true })
    .mockResolvedValueOnce({ directive: { by: 'rules', value: 'discuss' } })
    .mockResolvedValueOnce({ active: false })
  render(<Personal />)
  const reset = await screen.findByRole('button', { name: 'Restore defaults' })
  fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'Discuss' } })
  fireEvent.click(screen.getByText('Check decisions'))
  expect(await screen.findByText(/discuss.*rules/)).toBeTruthy()
  expect(api).toHaveBeenCalledWith(
    'POST',
    '/review/decisions',
    expect.objectContaining({ ai: false })
  )
  fireEvent.click(reset)
  expect(await screen.findByText('Fit and apply if better')).toBeTruthy()
})

it('explains why AI decisions are off and uses local rules for every result', async () => {
  vi.mocked(api)
    .mockResolvedValueOnce({ active: false })
    .mockResolvedValueOnce({
      syllabus_node: { by: 'rules', value: 'unsure' },
      grounded: { by: 'rules', value: 'literal match' },
      directive: { by: 'rules', value: 'discuss' },
      trap_flag: { by: 'rules', value: 'always' },
      upsc_relevance: { by: 'rules', value: '0' }
    })
  render(<Personal />)
  expect(screen.getByText(/AI decisions are off.*independently reviewed/i)).toBeTruthy()
  expect(screen.queryByRole('checkbox', { name: /allow AI/i })).toBeNull()
  fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'Discuss taxes' } })
  fireEvent.click(screen.getByRole('button', { name: 'Check decisions' }))
  expect(await screen.findByText('upsc relevance: 0 · rules')).toBeTruthy()
  expect(screen.getAllByRole('listitem')).toHaveLength(5)
  expect(api).toHaveBeenLastCalledWith('POST', '/review/decisions', {
    prompt: 'Discuss taxes',
    topic: '',
    quote: '',
    answer: '',
    ai: false
  })
})

it('localizes the rule-only decision form while keeping exact user inputs, local-only checks and schedule controls', async () => {
  vi.mocked(api).mockReset()
  const schedule = {
    active: true,
    reason: 'Synthetic reason',
    decay: 0.5,
    default_brier: 0.20123,
    personal_brier: 0.10567
  }
  vi.mocked(api)
    .mockResolvedValueOnce(schedule)
    .mockResolvedValueOnce({ directive: { by: 'rules', value: 'discuss' } })
    .mockResolvedValueOnce({ ...schedule, active: false })
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <Personal />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  await screen.findByRole('button', { name: 'Restore defaults' })
  fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'Discuss taxes' } })
  fireEvent.change(screen.getByLabelText('Source quote'), {
    target: { value: 'Exact source excerpt' }
  })
  rerender(view('hi'))
  expect(screen.getByLabelText('प्रश्न')).toHaveValue('Discuss taxes')
  expect(screen.getByLabelText('स्रोत उद्धरण')).toHaveValue('Exact source excerpt')
  expect(screen.getByText(/AI निर्णय बंद हैं/)).toBeVisible()
  expect(screen.getByText(/Synthetic reason/)).toBeVisible()
  expect(screen.getByText(/0.20123.*0.10567/)).toBeVisible()
  expect(api).toHaveBeenCalledTimes(1)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'निर्णय जाँचें' }))
  })
  expect(api).toHaveBeenLastCalledWith('POST', '/review/decisions', {
    prompt: 'Discuss taxes',
    topic: '',
    quote: 'Exact source excerpt',
    answer: '',
    ai: false
  })
  expect(screen.getByText(/discuss.*rules/)).toBeVisible()
  rerender(view('en'))
  expect(screen.getByText(/directive: discuss · rules/)).toBeVisible()
  expect(api).toHaveBeenCalledTimes(2)
  rerender(view('hi'))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'डिफ़ॉल्ट बहाल करें' }))
  })
  expect(api).toHaveBeenLastCalledWith('POST', '/review/personal', { action: 'reset' })
  expect(screen.getByRole('button', { name: 'बेहतर हो तो फ़िट और लागू करें' })).toBeVisible()
})
