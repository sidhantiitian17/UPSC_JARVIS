import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi, type Mock } from 'vitest'
import FirstRun from '../slots/today.top.05.first-run'

let api: Mock
let offered: boolean
let settings: Record<string, unknown>

beforeEach(() => {
  offered = true
  settings = { library_path: null, vault_path: null, exam_date: null }
  api = vi.fn(async ({ method, path, body }) => {
    if (path === '/first-run') {
      if (method === 'PUT' && body.finished) offered = false
      return { status: 200, body: { show: offered } }
    }
    if (path === '/settings') {
      if (method === 'PUT') settings = { ...settings, ...body }
      return { status: 200, body: settings }
    }
    return { status: 404, body: null }
  })
  ;(window as unknown as { jarvis: unknown }).jarvis = { api, pickFolder: async () => 'C:\\books' }
})
afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

const puts = (path: string): unknown[] =>
  api.mock.calls.filter(([r]) => r.method === 'PUT' && r.path === path).map(([r]) => r.body)

it('saves each step through the ordinary settings', async () => {
  render(<FirstRun />)
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Choose folder' }))
  expect(await screen.findByText('C:\\books')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Next' }))
  await user.click(screen.getByRole('button', { name: 'Skip this step' }))
  await user.type(screen.getByLabelText('Exam date'), '2028-05-28')
  await user.click(screen.getByRole('button', { name: 'Save date' }))
  expect(await screen.findByText('Saved: 2028-05-28')).toBeInTheDocument()
  expect(puts('/settings')).toEqual([{ library_path: 'C:\\books' }, { exam_date: '2028-05-28' }])
  expect(puts('/first-run')).toEqual([
    { started: true, finished: false },
    { started: true, finished: false }
  ])
})

it('can be skipped step by step without saving a setting', async () => {
  render(<FirstRun />)
  const user = userEvent.setup()
  await screen.findByRole('region', { name: 'First steps' })
  for (let i = 0; i < 3; i++)
    await user.click(screen.getByRole('button', { name: 'Skip this step' }))
  expect(screen.getByRole('heading', { name: 'Study AI', level: 2 })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Finish' }))
  await waitFor(() => expect(screen.queryByRole('region')).not.toBeInTheDocument())
  expect(puts('/settings')).toEqual([])
  expect(puts('/study-ai')).toEqual([])
  expect(offered).toBe(false)
})

it('can be closed at once and says when saving failed', async () => {
  const { unmount } = render(<FirstRun />)
  const user = userEvent.setup()
  const skip = await screen.findByRole('button', { name: 'Skip all' })
  api.mockResolvedValueOnce({ status: 500, body: null })
  await user.click(skip)
  expect(await screen.findByRole('alert')).toBeInTheDocument()
  await user.click(skip)
  await waitFor(() => expect(screen.queryByRole('region')).not.toBeInTheDocument())
  unmount()
  render(<FirstRun />)
  await waitFor(() => expect(api).toHaveBeenLastCalledWith({ method: 'GET', path: '/first-run' }))
  expect(screen.queryByRole('region')).not.toBeInTheDocument()
})
