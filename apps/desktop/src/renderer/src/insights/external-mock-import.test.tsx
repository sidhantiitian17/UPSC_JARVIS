import { LocaleProvider } from '../i18n/locale-context'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi, type Mock } from 'vitest'
import { ExternalMockImport } from './external-mock-import'

const csv = 'date,title,score,max_score\n2026-12-23,"Mock, practice",65.5,100\n'
const row = { date: '2026-12-23', title: 'Mock, practice', score: '65.50', max_score: '100.00' }
const preview = {
  results: [row],
  preview_token: 'a'.repeat(64),
  duplicate_count: 0,
  already_saved_count: 0
}
const apiPath = '/insights/external-mocks'
type Request = { method: string; path: string; body?: unknown }
type Response = { status: number; body: unknown }
const ok = (body: unknown): Response => ({ status: 200, body })
function installApi(call: (req: Request) => Promise<Response>): Mock<typeof call> {
  const api = vi.fn(call)
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  return api
}

function choose(body: string | Uint8Array = csv, name = 'private-try.csv'): void {
  fireEvent.change(screen.getByLabelText('Choose CSV'), {
    target: { files: [new File([body as BlobPart], name, { type: 'text/csv' })] }
  })
}

afterEach(() => {
  Reflect.deleteProperty(window, 'jarvis')
})

it('previews before saving and then loads only the separate local ledger', async () => {
  const api = installApi(async ({ path }) => {
    if (path.endsWith('/preview')) return ok(preview)
    if (path.endsWith('/save')) return ok({ inserted_count: 1, duplicate_count: 0 })
    return ok({ results: [row] })
  })
  render(<ExternalMockImport />)
  expect(api).not.toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: 'Save reviewed results' })).toBeNull()
  choose()
  const reviewed = await screen.findByRole('table', { name: 'Results to review' })
  expect(within(reviewed).getByText('Mock, practice')).toBeVisible()
  expect(within(reviewed).getByText('65.50 / 100.00')).toBeVisible()
  expect(api).toHaveBeenCalledExactlyOnceWith({
    method: 'POST',
    path: apiPath + '/preview',
    body: { csv }
  })

  fireEvent.click(screen.getByRole('button', { name: 'Save reviewed results' }))
  expect(await screen.findByText('Saved 1 result. Skipped 0 duplicates.')).toBeVisible()
  expect(api).toHaveBeenNthCalledWith(2, {
    method: 'POST',
    path: apiPath + '/save',
    body: { csv, preview_token: preview.preview_token }
  })
  const saved = await screen.findByRole('table', { name: 'Saved external practice results' })
  expect(within(saved).getByText('Mock, practice')).toBeVisible()
  expect(screen.getByText(/do not count toward XP/i)).toBeVisible()
})

it('ignores a stale preview after selecting another file while the request runs', async () => {
  let finish!: (response: Response) => void
  const api = installApi(({ body, path }) => {
    if (path.endsWith('/preview') && (body as { csv: string }).csv === csv) {
      return new Promise((resolve) => {
        finish = resolve
      })
    }
    return Promise.resolve(ok({ ...preview, results: [{ ...row, title: 'Other mock' }] }))
  })
  render(<ExternalMockImport />)
  choose()
  await waitFor(() => expect(api).toHaveBeenCalledTimes(1))
  choose(csv.replace('Mock, practice', 'Other mock'), 'different.csv')
  expect(await screen.findByText('Other mock')).toBeVisible()
  await act(async () => finish(ok(preview)))
  expect(screen.queryByText('Mock, practice')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Discard preview' }))
  expect(screen.queryByRole('button', { name: 'Save reviewed results' })).toBeNull()
  expect(api.mock.calls.every(([request]) => !request.path.endsWith('/save'))).toBe(true)
})

it('rejects an oversized file without contacting the sidecar', async () => {
  const api = installApi(async () => ok(preview))
  render(<ExternalMockImport />)
  choose('z'.repeat(65_537))
  expect(await screen.findByRole('alert')).toHaveTextContent('no larger than 64 KiB')
  expect(api).not.toHaveBeenCalled()
})

it('refuses damaged UTF-8 rather than replacing private CSV characters', async () => {
  const api = installApi(async () => ok(preview))
  render(<ExternalMockImport />)
  choose(new Uint8Array([0xc3, 0x28]))
  expect(await screen.findByRole('alert')).toHaveTextContent('valid UTF-8')
  expect(api).not.toHaveBeenCalled()
})

it('refuses repeat save during a pending request and permits safe retry when unconfirmed', async () => {
  let fail!: (error: Error) => void
  const api = installApi(async ({ path }) => {
    if (path.endsWith('/preview')) return ok(preview)
    return new Promise((_resolve, reject) => {
      fail = reject
    })
  })
  render(<ExternalMockImport />)
  choose()
  const button = await screen.findByRole('button', { name: 'Save reviewed results' })
  fireEvent.click(button)
  fireEvent.click(button)
  expect(api).toHaveBeenCalledTimes(2)
  await act(async () => fail(new Error('unknown result')))
  expect(await screen.findByRole('alert')).toHaveTextContent('could not confirm')
  expect(button).toBeEnabled()
})

it('clears a stale preview when the sidecar requires a fresh file selection', async () => {
  installApi(async ({ path }) => {
    if (path.endsWith('/preview')) return ok(preview)
    return {
      status: 409,
      body: { detail: 'The CSV or results ledger changed. Preview again before saving.' }
    }
  })
  render(<ExternalMockImport />)
  choose()
  fireEvent.click(await screen.findByRole('button', { name: 'Save reviewed results' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Preview again')
  expect(screen.queryByRole('button', { name: 'Save reviewed results' })).toBeNull()
})

it('changes locale after the private CSV preview without changing the signed preview receipt or saving automatically', async () => {
  const api = installApi(async ({ path }) => {
    if (path.endsWith('/preview')) return ok(preview)
    if (path.endsWith('/save')) return ok({ inserted_count: 1, duplicate_count: 0 })
    return ok({ results: [row] })
  })
  const view = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <ExternalMockImport />
    </LocaleProvider>
  )
  const { rerender } = render(view('en'))
  choose()
  expect(await screen.findByRole('table', { name: 'Results to review' })).toBeVisible()
  rerender(view('hi'))
  const table = screen.getByRole('table', { name: 'समीक्षा के लिए परिणाम' })
  expect(within(table).getByText(row.title)).toBeVisible()
  expect(within(table).getByText('65.50 / 100.00')).toBeVisible()
  expect(api).toHaveBeenCalledTimes(1)
  rerender(view('en'))
  expect(screen.getByRole('table', { name: 'Results to review' })).toBeVisible()
  rerender(view('hi'))
  fireEvent.click(screen.getByRole('button', { name: 'समीक्षित परिणाम सहेजें' }))
  expect(await screen.findByText('1 परिणाम सहेजा। 0 डुप्लिकेट छोड़े।')).toBeVisible()
  expect(api).toHaveBeenNthCalledWith(2, {
    method: 'POST',
    path: apiPath + '/save',
    body: { csv, preview_token: preview.preview_token }
  })
  expect(await screen.findByRole('table', { name: 'सहेजे बाहरी अभ्यास परिणाम' })).toBeVisible()
  rerender(view('en'))
  expect(screen.getByText('Saved 1 result. Skipped 0 duplicates.')).toBeVisible()
})
