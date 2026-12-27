import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { AppRoutes } from '../routes'
// Preload the real lazy slot modules during collection, without mounting or mocking them.
// This isolates the locale assertion from first-time Vite transformer latency.
import '../slots/mains.bottom.10.essay-check'
import '../slots/mains.bottom.20.essay-reading'
import '../slots/mains.bottom.20.topper-method'
import '../slots/mains.top.20.topper-answers'
import { LocaleProvider } from '../i18n/locale-context'
import type { Locale } from '../i18n/catalogue'

const question = {
  id: 2,
  revision: 0,
  prompt: 'Explain a fictional council’s trade-off.',
  topic: 'Original private topic',
  marks: 15,
  provenance: 'manual-supplied',
  attribution: 'Original source note'
}
const rubric = {
  revision: 0,
  late_penalty_pct: 0,
  schema_version: 1,
  label: 'Practice rubric',
  criteria: [{ id: 'relevance', title: 'Question focus', weight: 100, guide: 'Original guide.' }]
}

afterEach(() => delete (window as unknown as { jarvis?: unknown }).jarvis)

it('switches Mains archive, private bank and rubric copy without changing data, consent or requests', async () => {
  const api = vi.fn(async (req: { path: string; method: string; body?: unknown }) => {
    if (req.path === '/mains/methods') return { status: 200, body: { methods: [] } }
    if (req.path === '/mains/rubric') return { status: 200, body: rubric }
    if (req.path === '/mains/rubric/preview') return { status: 200, body: rubric }
    if (req.path === '/mains/questions' && req.method === 'GET')
      return { status: 200, body: { items: [question], next_before_id: null } }
    if (req.path === '/mains/attempts/active') return { status: 200, body: null }
    if (req.path === '/mains/attempts') return { status: 200, body: [] }
    return { status: 404, body: null }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = { api }
  const view = (locale: Locale): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <MemoryRouter initialEntries={['/mains']}>
        <AppRoutes />
      </MemoryRouter>
    </LocaleProvider>
  )
  const mounted = render(view('en'))
  expect(await screen.findByRole('heading', { name: 'Mains Studio' })).toBeVisible()
  expect(await screen.findByText(question.prompt)).toBeVisible()
  expect(await screen.findByText('Original guide.')).toBeVisible()
  // The independent real EssayCheck slot is lazy. Its mount-only GET is startup traffic
  // even if the archive, bank and rubric are already visible. Settle it before measuring
  // whether locale changes and consent toggles trigger requests.
  expect(await screen.findByRole('heading', { name: 'Check a written essay' })).toBeVisible()
  const startupRequests = [
    [{ method: 'GET', path: '/study-ai' }],
    ...[
      '/mains/today',
      '/mains/questions',
      '/mains/attempts/active',
      '/mains/attempts',
      '/mains/rubric',
      '/agent/state',
      '/mains/evaluations/essays',
      '/mains/methods'
    ].map((path) => [{ method: 'GET', path, body: undefined }])
  ]
  // These independent lazy slots may resolve in either order, but the exact request multiset must match.
  const requestKeys = (requests: unknown[]): string[] =>
    requests.map((request) => JSON.stringify(request)).sort()
  await waitFor(() => expect(requestKeys(api.mock.calls)).toEqual(requestKeys(startupRequests)))
  const settledStartup = [...api.mock.calls]
  const archive = within(screen.getByText('Mains archive · 2016–2026').closest('section')!)
  const bank = within(screen.getByText('Private question bank').parentElement!)
  const rubricPanel = within(
    screen.getByRole('heading', { name: 'Practice rubric' }).parentElement!
  )
  fireEvent.click(archive.getByRole('button', { name: 'Select essay' }))
  expect(archive.getByLabelText('Local Mains PDF')).toBeDisabled()
  fireEvent.click(bank.getByRole('button', { name: 'Add a question' }))
  fireEvent.change(bank.getByLabelText('Bank question'), { target: { value: 'Exact draft' } })
  fireEvent.change(bank.getByLabelText('Study topic'), { target: { value: 'Exact topic' } })
  fireEvent.change(bank.getByLabelText('Where did this question come from?'), {
    target: { value: 'manual-supplied' }
  })
  expect(bank.getByRole('button', { name: 'Save question' })).toBeDisabled()
  fireEvent.click(rubricPanel.getByRole('button', { name: 'Preview rubric' }))
  await rubricPanel.findByText(/Validated preview/)
  const expectedRequests = [
    ...settledStartup,
    [
      {
        method: 'POST',
        path: '/mains/rubric/preview',
        body: { revision: 0, weights: { relevance: 100 }, late_penalty_pct: 0 }
      }
    ]
  ]
  expect(api.mock.calls).toEqual(expectedRequests)
  await act(async () => mounted.rerender(view('hi')))
  expect(screen.getByText('Mains अभ्यास केंद्र')).toBeVisible()
  expect(bank.getByText('निजी प्रश्न बैंक')).toBeVisible()
  expect(rubricPanel.getByText('अभ्यास मूल्यांकन मानदंड')).toBeVisible()
  expect(archive.getByLabelText('स्थानीय Mains PDF')).toBeDisabled()
  expect(bank.getByLabelText('बैंक प्रश्न')).toHaveValue('Exact draft')
  expect(bank.getByLabelText('अध्ययन विषय')).toHaveValue('Exact topic')
  expect(bank.getByRole('button', { name: 'प्रश्न सहेजें' })).toBeDisabled()
  expect(rubricPanel.getByRole('button', { name: 'मानदंड सहेजें' })).toBeEnabled()
  expect(bank.getByText(question.prompt)).toBeVisible()
  expect(rubricPanel.getByText('Original guide.')).toBeVisible()
  expect(bank.getByText(/Original source note/)).toBeVisible()
  expect(api.mock.calls).toEqual(expectedRequests)
  const pdfPermission = archive.getByRole('checkbox', {
    name: 'मुझे इस निजी स्थानीय PDF के उपयोग की अनुमति है।'
  })
  fireEvent.click(pdfPermission)
  expect(archive.getByLabelText('स्थानीय Mains PDF')).toBeEnabled()
  fireEvent.click(pdfPermission)
  expect(archive.getByLabelText('स्थानीय Mains PDF')).toBeDisabled()
  const questionPermission = bank.getByRole('checkbox', {
    name: 'मुझे इस प्रश्न के निजी उपयोग की अनुमति है।'
  })
  fireEvent.click(questionPermission)
  expect(bank.getByRole('button', { name: 'प्रश्न सहेजें' })).toBeEnabled()
  fireEvent.click(questionPermission)
  expect(bank.getByRole('button', { name: 'प्रश्न सहेजें' })).toBeDisabled()
  expect(api.mock.calls).toEqual(expectedRequests)
  await act(async () => mounted.rerender(view('en')))
  expect(bank.getByLabelText('Bank question')).toHaveValue('Exact draft')
  expect(bank.getByRole('button', { name: 'Save question' })).toBeDisabled()
  expect(rubricPanel.getByRole('button', { name: 'Save rubric' })).toBeEnabled()
  expect(bank.getByText(question.prompt)).toBeVisible()
  expect(api.mock.calls).toEqual(expectedRequests)
  await waitFor(() =>
    expect(api.mock.calls.filter(([req]) => req.method === 'PUT')).toHaveLength(0)
  )
  expect(api.mock.calls.filter(([req]) => req.method === 'POST')).toEqual([
    [
      {
        method: 'POST',
        path: '/mains/rubric/preview',
        body: { revision: 0, weights: { relevance: 100 }, late_penalty_pct: 0 }
      }
    ]
  ])
})
