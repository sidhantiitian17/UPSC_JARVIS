import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi, type Mock } from 'vitest'
import { literalLoopback } from '../lib/literal-loopback'
import { StudyAiCard } from './study-ai-card'

let ai: Record<string, unknown>
let router: Record<string, unknown> | null
let queue: Record<string, unknown>[]
let api: Mock
let secrets: { set: Mock; delete: Mock }

beforeEach(() => {
  router = null
  queue = []
  ai = {
    mode: 'local',
    offline: false,
    online_ready: false,
    consent_needed: false,
    status: 'Only a model on this computer is used.',
    notice: {
      digest: 'digest-1',
      destinations: [{ name: 'gemini', address: 'https://gemini.example.test' }],
      leaves_this_pc: ['The question you asked.'],
      never_sent: ['API keys.'],
      provider_notice: 'Free services may keep requests.'
    },
    providers: ['gemini', 'omniroute'],
    image_providers: [],
    calls_today: { gemini: 3 },
    waiting: 0
  }
  api = vi.fn(async ({ method, path, body }) => {
    if (path === '/study-ai/queue' && method === 'GET') return { status: 200, body: queue }
    if (path === '/study-ai/queue/replay') {
      queue = []
      return { status: 200, body: { done: 1, failed: 0, pending: 0, message: null } }
    }
    if (path === '/study-ai') {
      if (method === 'PUT') ai = { ...ai, ...body, online_ready: body.mode === 'online' }
      return { status: 200, body: ai }
    }
    if (path === '/coach/setup') {
      if (method === 'PUT')
        router = { ...body, revision: 'r', secret_name: 'coach_new', key_set: false }
      return { status: 200, body: router }
    }
    return { status: 404, body: null }
  })
  secrets = {
    set: vi.fn(async () => void (router = { ...router, key_set: true })),
    delete: vi.fn(async () => {})
  }
  ;(window as unknown as { jarvis: unknown }).jarvis = { api, secrets }
})

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

const puts = (path: string): unknown[] =>
  api.mock.calls.filter(([r]) => r.method === 'PUT' && r.path === path).map(([r]) => r.body)

it('turns on online AI only after the notice is accepted', async () => {
  const user = userEvent.setup()
  render(<StudyAiCard onSaved={vi.fn()} />)
  await user.click(await screen.findByRole('radio', { name: 'Free online AI' }))
  const notice = within(screen.getByRole('region', { name: /before you turn on online ai/i }))
  expect(notice.getByText(/gemini.example.test/)).toBeVisible()
  expect(notice.getByText('The question you asked.')).toBeVisible()
  expect(puts('/study-ai')).toEqual([])
  await user.click(notice.getByRole('button', { name: /i agree/i }))
  expect(puts('/study-ai')).toEqual([{ mode: 'online', accept_notice: 'digest-1' }])
  await waitFor(() => expect(screen.queryByText(/what can leave/i)).not.toBeInTheDocument())
})

it('saves the offline switch and offers no daily limit, only photo reading', async () => {
  const user = userEvent.setup()
  render(<StudyAiCard onSaved={vi.fn()} />)
  await user.click(await screen.findByRole('checkbox', { name: 'Offline switch' }))
  await user.click(screen.getByText('Photo reading'))
  expect(screen.getByText(/3 calls today/)).toBeInTheDocument()
  expect(screen.getByText(/sets no daily AI limit/)).toBeInTheDocument()
  expect(screen.queryByLabelText(/daily limit/i)).toBeNull()
  await user.click(screen.getByLabelText('OmniRoute reads photos'))
  expect(puts('/study-ai')).toEqual([{ offline: true }, { image_providers: ['omniroute'] }])
})

it('saves a FreeLLMAPI router and its key in one step', async () => {
  const user = userEvent.setup()
  const onSaved = vi.fn()
  render(<StudyAiCard onSaved={onSaved} />)
  await user.type(await screen.findByLabelText('Router address'), 'http://localhost:3001/v1')
  await user.type(screen.getByLabelText('Router model'), 'auto')
  await user.type(screen.getByLabelText('Router key'), 'my-router-key')
  await user.click(screen.getByRole('button', { name: 'Save free AI router' }))
  expect(await screen.findByText('Router and key saved.')).toBeVisible()
  expect(puts('/coach/setup')).toEqual([{ base_url: 'http://127.0.0.1:3001/v1', model: 'auto' }])
  expect(secrets.set).toHaveBeenCalledWith('coach_new', 'my-router-key')
  expect(screen.getByLabelText('Router key')).toHaveValue('')
  expect(onSaved).toHaveBeenCalled()
})

it('only rewrites the exact host localhost', () => {
  expect(literalLoopback(' https://localhost.example.test/v1')).toBe(
    'https://localhost.example.test/v1'
  )
})

it('retries and discards waiting requests', async () => {
  const user = userEvent.setup()
  ai = { ...ai, mode: 'online', online_ready: true, waiting: 1 }
  queue = [{ id: 7, task: 'ca_digest', created_at: 'x', status: 'pending', tries: 1 }]
  render(<StudyAiCard onSaved={vi.fn()} />)
  expect(await screen.findByText(/ca digest · pending · tried 1 times/)).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Discard request 7' }))
  expect(api).toHaveBeenCalledWith(
    expect.objectContaining({ method: 'DELETE', path: '/study-ai/queue/7' })
  )
  await user.click(screen.getByRole('button', { name: 'Try again now' }))
  expect(await screen.findByText('1 answered, 0 still waiting.')).toBeVisible()
})
