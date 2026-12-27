import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../i18n/locale-context'
import { PrivateNotebook } from './private-notebook'

const revision = 'a'.repeat(64)
const question = {
  year: 2026,
  phase: 'prelims',
  paper: 'gs-paper-1',
  number: 1,
  page: 3,
  source_url: 'https://www.upsc.gov.in/fixtures/synthetic.pdf',
  revision,
  stem: 'Synthetic stem',
  options: ['First', 'Second'],
  entry: null
}
const entry = {
  question_id: 'synthetic',
  year: 2026,
  phase: 'prelims',
  paper: 'gs-paper-1',
  number: 1,
  revision,
  token: '43284ebd-1a63-4d07-8f35-0164c5942554',
  note: null,
  stale: true
}

afterEach(() => {
  Reflect.deleteProperty(window, 'jarvis')
})

it('previews the answer-free question and sends only an explicit revision-bound note', async () => {
  const api = vi.fn(async ({ method }) => ({
    status: 200,
    body:
      method === 'GET' ? question : { ...question, entry: { ...entry, stale: false, note: 'Mine' } }
  }))
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  render(<PrivateNotebook initialQuestionId="synthetic" onBack={vi.fn()} />)
  expect(await screen.findByText('Synthetic stem')).toBeVisible()
  expect(screen.getByText(/Page 3/)).toBeVisible()
  expect(screen.queryByLabelText('Answer')).not.toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(1)
  fireEvent.change(screen.getByLabelText('Private note (optional)'), { target: { value: 'Mine' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save bookmark' }))
  expect(await screen.findByText('Saved to your private notebook.')).toBeVisible()
  expect(api).toHaveBeenLastCalledWith({
    method: 'PUT',
    path: '/pyq/notebook/synthetic',
    body: { revision, note: 'Mine', token: null }
  })
})

it('keeps stale entries inert and deletes only after explicit confirmation', async () => {
  const api = vi.fn(async ({ method }) => ({
    status: 200,
    body: method === 'GET' ? [entry] : { deleted: true }
  }))
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  render(<PrivateNotebook onBack={vi.fn()} />)
  expect(await screen.findByText(/Stale bookmark/)).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Open exact question' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Delete bookmark' }))
  expect(api).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Confirm delete' }))
  await waitFor(() => expect(screen.queryByText(/Stale bookmark/)).not.toBeInTheDocument())
  expect(api).toHaveBeenLastCalledWith({
    method: 'DELETE',
    path: `/pyq/notebook/synthetic/${revision}?token=${entry.token}`,
    body: undefined
  })
})

it('switches EN-HI-EN without reopening the exact question or writing the private draft before saving', async () => {
  const api = vi.fn(async ({ method }) => ({
    status: 200,
    body:
      method === 'GET'
        ? question
        : { ...question, entry: { ...entry, stale: false, note: 'Mine exact' } }
  }))
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <PrivateNotebook initialQuestionId="synthetic" onBack={vi.fn()} />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  expect(await screen.findByText(question.stem)).toBeVisible()
  fireEvent.change(screen.getByLabelText('Private note (optional)'), {
    target: { value: 'Mine exact' }
  })
  rerender(view('hi'))
  expect(screen.getByLabelText('निजी नोट (वैकल्पिक)')).toHaveValue('Mine exact')
  expect(screen.getByText(question.stem)).toBeVisible()
  expect(screen.getByText(new RegExp(question.source_url))).toBeVisible()
  expect(api).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'बुकमार्क सहेजें' }))
  expect(await screen.findByText('आपकी निजी नोटबुक में सहेजा गया।')).toBeVisible()
  expect(api).toHaveBeenLastCalledWith({
    method: 'PUT',
    path: '/pyq/notebook/synthetic',
    body: { revision, note: 'Mine exact', token: null }
  })
  rerender(view('en'))
  expect(screen.getByText('Saved to your private notebook.')).toBeVisible()
  expect(api).toHaveBeenCalledTimes(2)
})
