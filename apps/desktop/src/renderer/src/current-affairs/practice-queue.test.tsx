import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PracticeQueue } from './practice-queue'
import { LocaleProvider } from '../i18n/locale-context'

const privacy = vi.hoisted(() => ({
  privacyRevision: 0,
  privacyPending: false,
  privacyUncertain: false,
  requestReader: vi.fn()
}))
vi.mock('../gate/gate-host', () => ({ useGate: () => privacy }))

afterEach(() => {
  Reflect.deleteProperty(window, 'jarvis')
  privacy.privacyRevision = 0
  privacy.privacyPending = false
  privacy.privacyUncertain = false
})

it('loads only on explicit date selection, then opens one existing exercise without auto proof', async () => {
  const api = vi.fn(async () => ({
    status: 200,
    body: {
      day: '2027-01-01',
      page: 1,
      total: 1,
      limit: 50,
      has_more: false,
      items: [
        {
          source_id: 'synthetic',
          source_name: 'Fixture source',
          title: 'Saved test headline',
          url: 'https://example.invalid',
          indexed_links: 1,
          unresolved_links: 2
        }
      ]
    }
  }))
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  const { rerender } = render(
    <LocaleProvider locale="en">
      <PracticeQueue />
    </LocaleProvider>
  )
  expect(api).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('Practice publication date (IST)'), {
    target: { value: '2027-01-01' }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Load linked practice' }))
  expect(await screen.findByText('Saved test headline')).toBeInTheDocument()
  expect(screen.getByText(/1 indexed.*2 unresolved/)).toBeInTheDocument()
  rerender(
    <LocaleProvider locale="hi">
      <PracticeQueue />
    </LocaleProvider>
  )
  expect(screen.getByRole('region', { name: 'दैनिक लिंक किए गए अंशों का अभ्यास' })).toBeVisible()
  expect(screen.getByText('Saved test headline')).toBeVisible()
  expect(screen.getByText(/Fixture source · 1 इंडेक्स किए लिंक, 2 अपुष्ट लिंक/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Saved test headline चुनें' }))
  expect(screen.getByRole('button', { name: 'लिंक किए गए अंशों का अभ्यास करें' })).toBeVisible()
  rerender(
    <LocaleProvider locale="en">
      <PracticeQueue />
    </LocaleProvider>
  )
  expect(screen.getByRole('button', { name: 'Practice from linked passages' })).toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(1)
  expect(api).toHaveBeenCalledWith(
    expect.objectContaining({ path: '/current-affairs/practice-queue?day=2027-01-01&page=1' })
  )
})

it('discards an older date response after the owner changes date', async () => {
  let finish!: (value: object) => void
  const api = vi.fn(
    () =>
      new Promise<object>((resolve) => {
        finish = resolve
      })
  )
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  render(<PracticeQueue />)
  fireEvent.change(screen.getByLabelText('Practice publication date (IST)'), {
    target: { value: '2027-01-01' }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Load linked practice' }))
  fireEvent.change(screen.getByLabelText('Practice publication date (IST)'), {
    target: { value: '2027-01-02' }
  })
  await act(async () =>
    finish({ status: 200, body: { day: '2027-01-01', items: [], total: 1, page: 1 } })
  )
  expect(screen.queryByText(/saved headlines with passage links/)).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Load linked practice' })).toBeEnabled()
})

it('selects two exact saved headlines, then requires explicit mixed build and all choices before checking', async () => {
  const first = {
    source_id: 'synthetic',
    source_name: 'Fixture',
    title: 'Water headline',
    url: 'https://example.invalid/water',
    indexed_links: 1,
    unresolved_links: 0
  }
  const second = { ...first, title: 'Energy headline', url: 'https://example.invalid/energy' }
  const api = vi
    .fn()
    .mockResolvedValueOnce({
      status: 200,
      body: {
        day: '2027-01-01',
        page: 1,
        total: 2,
        limit: 50,
        has_more: false,
        items: [first, second]
      }
    })
    .mockResolvedValueOnce({
      status: 200,
      body: {
        status: 'ready',
        requested: 10,
        count: 2,
        selected_headlines: 2,
        distinct_passages: 2,
        receipt: 'a'.repeat(64),
        questions: [
          { stem: 'First cloze', options: ['One', 'Two', 'Three', 'Four'] },
          { stem: 'Second cloze', options: ['Five', 'Six', 'Seven', 'Eight'] }
        ]
      }
    })
    .mockResolvedValueOnce({ status: 200, body: { status: 'pending', items: [] } })
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  render(<PracticeQueue />)
  fireEvent.change(screen.getByLabelText('Practice publication date (IST)'), {
    target: { value: '2027-01-01' }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Load linked practice' }))
  fireEvent.click(
    await screen.findByRole('checkbox', { name: 'Select Water headline for mixed quiz' })
  )
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select Energy headline for mixed quiz' }))
  expect(api).toHaveBeenCalledTimes(1)
  fireEvent.click(
    screen.getByRole('button', { name: 'Build mixed quiz from selected local links' })
  )
  expect(
    await screen.findByText(/2\/10 exact questions across 2 distinct linked passages/)
  ).toBeInTheDocument()
  expect(api).toHaveBeenLastCalledWith(
    expect.objectContaining({
      path: '/current-affairs/revision/mixed',
      body: {
        day: '2027-01-01',
        headlines: [
          { source_id: first.source_id, url: first.url },
          { source_id: second.source_id, url: second.url }
        ],
        confirmed: true
      }
    })
  )
  const check = screen.getByRole('button', { name: 'Check all mixed source answers' })
  expect(check).toBeDisabled()
  fireEvent.click(screen.getByRole('radio', { name: 'One' }))
  expect(check).toBeDisabled()
  fireEvent.click(screen.getByRole('radio', { name: 'Five' }))
  fireEvent.click(check)
  expect(
    await screen.findByText('Sources changed; no answer revealed. Rebuild the mixed quiz.')
  ).toBeInTheDocument()
})

it('retires a pending private roster and requires a fresh load even on same-epoch recovery', async () => {
  let finish!: (value: object) => void
  const entry = {
    source_id: 'synthetic',
    source_name: 'Fixture',
    title: 'PRIVATE OLD HEADLINE',
    url: 'https://example.invalid/old',
    indexed_links: 1,
    unresolved_links: 0
  }
  const queue = { day: '2027-01-01', items: [entry], total: 1, page: 1 }
  const api = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    .mockResolvedValueOnce({ status: 200, body: queue })
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  const { rerender } = render(<PracticeQueue />)
  fireEvent.change(screen.getByLabelText('Practice publication date (IST)'), {
    target: { value: '2027-01-01' }
  })
  const oldLoad = screen.getByRole('button', { name: 'Load linked practice' })
  fireEvent.click(oldLoad)
  privacy.privacyPending = true
  rerender(<PracticeQueue />)
  expect(screen.getByRole('button', { name: 'Load linked practice' })).toBeDisabled()
  privacy.privacyPending = false
  rerender(<PracticeQueue />)
  await act(async () => finish({ status: 200, body: queue }))
  expect(screen.queryByText(entry.title)).not.toBeInTheDocument()
  fireEvent.click(oldLoad)
  expect(api).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Load linked practice' }))
  expect(await screen.findByText(entry.title)).toBeInTheDocument()
  privacy.privacyRevision = 1
  rerender(<PracticeQueue />)
  expect(screen.queryByText(entry.title)).not.toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(2)
})
