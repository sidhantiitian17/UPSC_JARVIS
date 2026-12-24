import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { CoachChat } from './coach-chat'
import { api } from '../api/client'

vi.mock('../api/client', () => ({ api: vi.fn() }))

afterEach(() => vi.resetAllMocks())

it('only sends a question after explicit approval and never repeats automatically', async () => {
  const setup = {
    base_url: 'https://example.test/v1',
    model: 'study/model',
    secret_name: 'coach_route',
    revision: 'rev',
    key_set: true
  }
  vi.mocked(api).mockImplementation(async (method, path) => {
    if (method === 'GET' && path === '/coach/setup') return setup as never
    if (path === '/coach/ask') return { answer: 'Review first.' } as never
    throw new Error('unexpected call')
  })
  const user = userEvent.setup()
  render(<CoachChat />)
  expect(api).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Open AI study chat' }))
  const input = await screen.findByLabelText('Study question')
  await user.type(input, 'What now?')
  const ask = screen.getByRole('button', { name: 'Ask study coach' })
  expect(ask).toBeDisabled()
  await user.click(screen.getByRole('checkbox'))
  await user.click(ask)
  await waitFor(() => expect(screen.getByText('Review first.')).toBeInTheDocument())
  expect(api).toHaveBeenCalledWith('POST', '/coach/ask', {
    revision: 'rev',
    question: 'What now?',
    approved: true
  })
  expect(ask).toBeDisabled()
  expect(vi.mocked(api).mock.calls.filter((call) => call[1] === '/coach/ask')).toHaveLength(1)
})

it('retires an encrypted key only after a distinct route is saved successfully', async () => {
  const setup = {
    base_url: 'https://example.test/v1',
    model: 'study/model',
    secret_name: 'coach_old',
    revision: 'rev',
    key_set: true
  }
  const remove = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('jarvis', { secrets: { delete: remove } })
  try {
    let attempts = 0
    vi.mocked(api).mockImplementation(async (method, path) => {
      if (method === 'GET' && path === '/coach/setup') return setup as never
      if (method === 'PUT' && path === '/coach/setup') {
        attempts += 1
        if (attempts === 1) return setup as never
        if (attempts === 2) throw new Error('failed before save')
        return {
          ...setup,
          model: 'study/new',
          secret_name: 'coach_new',
          revision: 'new',
          key_set: false
        } as never
      }
      throw new Error('unexpected call')
    })
    const user = userEvent.setup()
    render(<CoachChat />)
    await user.click(screen.getByRole('button', { name: 'Open AI study chat' }))
    const model = await screen.findByLabelText('Model ID')
    const save = screen.getByRole('button', { name: 'Save router' })
    await user.click(save)
    await waitFor(() => expect(save).toBeEnabled())
    expect(remove).not.toHaveBeenCalled()
    await user.clear(model)
    await user.type(model, 'study/new')
    await user.click(save)
    expect(await screen.findByText(/Request failed/)).toBeInTheDocument()
    expect(remove).not.toHaveBeenCalled()
    await user.click(save)
    await waitFor(() => expect(remove).toHaveBeenCalledExactlyOnceWith('coach_old'))
    expect(await screen.findByText('No key configured.')).toBeInTheDocument()
  } finally {
    vi.unstubAllGlobals()
  }
})
