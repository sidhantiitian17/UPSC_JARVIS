import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { BouncerList } from './bouncer-list'

afterEach(() => vi.unstubAllGlobals())
it('retains raw suggestions and requires explicit owner confirmation after EN-HI-EN switch', async () => {
  const suggestion = {
    question_id: 'q/1',
    number: 7,
    year: 2024,
    stem: 'Original question',
    page: 2,
    score: 3,
    reasons: ['Original reason']
  }
  let accepted = false
  const api = vi.fn(async (req: { method: string; path: string }) => {
    if (req.method === 'PUT') {
      accepted = true
      return { status: 200, body: { saved: true, current: true } }
    }
    return {
      status: 200,
      body: req.path.endsWith('/suggestions')
        ? [suggestion]
        : accepted
          ? [{ ...suggestion, current: true }]
          : []
    }
  })
  vi.stubGlobal('jarvis', { api })
  const onPractise = vi.fn(async () => undefined)
  const onOpen = vi.fn(async () => undefined)
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <BouncerList onBack={vi.fn()} onPractise={onPractise} onOpen={onOpen} />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  expect(await screen.findByText('Original reason')).toBeVisible()
  rerender(view('hi'))
  expect(screen.getByText('Original question')).toBeVisible()
  expect(screen.getByText('Original reason')).toBeVisible()
  expect(api).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByRole('button', { name: 'पुष्टि करें — Bouncer सेट में जोड़ें' }))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'सहेजे Bouncer का अभ्यास करें' })).toBeVisible()
  )
  expect(api).toHaveBeenCalledWith({
    method: 'PUT',
    path: '/pyq/questions/q%2F1/bouncer',
    body: undefined
  })
  expect(onPractise).not.toHaveBeenCalled()
  rerender(view('en'))
  fireEvent.click(screen.getByRole('button', { name: 'Practise saved Bouncer' }))
  expect(onPractise).toHaveBeenCalledWith('q/1')
})
