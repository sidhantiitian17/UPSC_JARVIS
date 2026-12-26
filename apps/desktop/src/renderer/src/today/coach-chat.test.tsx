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
    if (path === '/coach/ask')
      return {
        answer: 'Review first.',
        grounding: {
          verified_minutes_today: 25,
          due_reviews: 3,
          recall_waiting: false,
          notice: 'Based only on today’s counts. Not grounded in your books; no book text was sent.'
        }
      } as never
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
  expect(screen.getByText(/25 verified minutes today, 3 due reviews/)).toBeInTheDocument()
  expect(screen.getByText(/Not grounded in your books/)).toBeInTheDocument()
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

it('opens a local customization composer offline and never sends unsupported owner commands to AI', async () => {
  const profile = {
    today_priority: 'balanced',
    reader_default_zoom: 'fit',
    reader_density: 'comfortable',
    theme: null
  }
  vi.mocked(api).mockImplementation(async (method, path) => {
    if (method === 'GET' && path === '/mods')
      return { profile, revision: null, can_undo: false, pending: null } as never
    if (method === 'POST' && path === '/mods/propose')
      throw Object.assign(new Error('unsupported'), { status: 422 })
    throw new Error('unexpected call')
  })
  const user = userEvent.setup()
  render(<CoachChat />)
  await user.click(screen.getByRole('button', { name: 'Customize JARVIS' }))
  expect(api).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Open experience mods' }))
  const input = await screen.findByLabelText('Your customization request')
  await user.type(input, 'run scripts')
  await user.click(screen.getByRole('button', { name: 'Preview command' }))
  expect(await screen.findByText(/unsupported customization request/i)).toBeVisible()
  expect(api).toHaveBeenCalledWith('POST', '/mods/propose', {
    command: 'run scripts',
    expected_revision: null
  })
  expect(vi.mocked(api).mock.calls.map((call) => call[1])).toEqual(['/mods', '/mods/propose'])
})

it('slash input stays local even with a configured router and requires an explicit proposal and confirmation', async () => {
  const profile = {
    today_priority: 'balanced',
    reader_default_zoom: 'fit',
    reader_density: 'comfortable',
    theme: null
  }
  const state = { profile, revision: null, can_undo: false, pending: null }
  const proposal = {
    nonce: 'a'.repeat(32),
    digest: 'b'.repeat(64),
    kind: 'patch',
    origin: 'owner-local',
    before: profile,
    after: { ...profile, today_priority: 'plan-first' },
    expected_revision: null,
    expires_at: '2027-01-02T03:04:05Z'
  }
  vi.mocked(api).mockImplementation(async (method, path) => {
    if (path === '/coach/setup')
      return {
        base_url: 'https://example.test/v1',
        model: 'study/model',
        secret_name: 'coach_route',
        revision: 'rev',
        key_set: true
      } as never
    if (method === 'GET' && path === '/mods') return state as never
    if (method === 'POST' && path === '/mods/propose') return proposal as never
    if (method === 'POST' && path === '/mods/confirm')
      return {
        ...state,
        profile: proposal.after,
        revision: 'c'.repeat(32),
        can_undo: true
      } as never
    throw new Error('unexpected call')
  })
  const user = userEvent.setup()
  render(<CoachChat />)
  await user.click(screen.getByRole('button', { name: 'Open AI study chat' }))
  await user.type(await screen.findByLabelText('Study question'), '/mods today plan-first')
  await user.click(screen.getByRole('button', { name: 'Preview local command' }))
  expect(vi.mocked(api).mock.calls.map((call) => call[1])).toEqual(['/coach/setup'])
  await user.click(screen.getByRole('button', { name: 'Open experience mods' }))
  expect(await screen.findByLabelText('Your customization request')).toHaveValue(
    '/mods today plan-first'
  )
  await user.click(screen.getByRole('button', { name: 'Preview command' }))
  await screen.findByRole('heading', { name: 'Review proposed change' })
  expect(screen.getByRole('button', { name: 'Apply exact change' })).toBeDisabled()
  await user.click(
    screen.getByRole('checkbox', { name: 'I approve these exact experience changes' })
  )
  await user.click(screen.getByRole('button', { name: 'Apply exact change' }))
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith('POST', '/mods/confirm', {
      nonce: proposal.nonce,
      digest: proposal.digest,
      confirmed: true
    })
  )
  expect(vi.mocked(api).mock.calls.map((call) => call[1])).toEqual([
    '/coach/setup',
    '/mods',
    '/mods/propose',
    '/mods/confirm'
  ])
})
