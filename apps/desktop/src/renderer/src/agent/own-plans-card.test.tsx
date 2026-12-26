import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { components } from '@jarvis/shared'
import type { AgentState } from './agent-context'
import { enginesFor } from './engines'
import { OwnPlansCard } from './own-plans-card'

type Plan = components['schemas']['OwnPlanOut']
type Request = { method: string; path: string; body?: unknown }

const plan = (more: Partial<Plan> = {}): Plan => ({
  id: 'claude',
  title: 'Claude',
  company: 'Anthropic',
  program: 'Claude Code',
  found: null,
  path: null,
  version: null,
  login: 'unknown',
  checked_at: null,
  model: null,
  problem: 'Connect your Claude plan first.',
  install_page: 'https://code.claude.com/docs/en/setup',
  sign_in_command: 'claude auth login',
  sign_out_command: 'claude auth logout',
  ...more
})
const EXE = 'C:\\Users\\me\\.local\\bin\\claude.exe'
const on = (more: Partial<Plan> = {}): Plan =>
  plan({ path: EXE, version: '2.1.0', login: 'plan', problem: null, ...more })

let plans: Plan[]
let next: Plan[]
let opened: boolean
const api = vi.fn(async (request: Request): Promise<{ status: number; body: unknown }> => {
  if (request.path.endsWith('/sign-in')) return { status: 200, body: { opened } }
  if (request.method !== 'GET') plans = next
  return { status: 200, body: { available: true, plans } }
})
const last = (): Request | undefined => api.mock.calls.at(-1)?.[0]
const row = (): Promise<HTMLElement> => screen.findByRole('listitem', { name: 'Claude' })

beforeEach(() => {
  api.mockClear()
  opened = true
  vi.stubGlobal('jarvis', { api })
})
afterEach(() => vi.unstubAllGlobals())

it('shows the program it found and starts it only when the owner connects', async () => {
  plans = [plan({ found: EXE })]
  next = [on()]
  render(<OwnPlansCard />)
  const claude = await row()
  expect(within(claude).getByLabelText('Program')).toHaveValue(EXE)
  expect(api).toHaveBeenCalledTimes(1)
  await userEvent.click(within(claude).getByRole('button', { name: 'Connect Claude' }))
  expect(await screen.findByText('Signed in, Claude Code 2.1.0')).toBeInTheDocument()
  expect(last()).toMatchObject({
    method: 'POST',
    path: '/agent/plans/claude/connect',
    body: { path: EXE }
  })
})

it('links to the company when the program is missing and installs nothing', async () => {
  plans = [plan()]
  render(<OwnPlansCard />)
  const claude = await row()
  expect(within(claude).getByRole('link')).toHaveAttribute(
    'href',
    'https://code.claude.com/docs/en/setup'
  )
  expect(within(claude).getByRole('button', { name: 'Connect Claude' })).toBeDisabled()
})

it('opens the sign-in of the company and asks for no password here', async () => {
  plans = [on({ login: 'out', problem: 'Sign in to Claude Code first.' })]
  render(<OwnPlansCard />)
  const claude = await row()
  expect(claude.querySelector('input[type=password]')).toBeNull()
  await userEvent.click(within(claude).getByRole('button', { name: 'Sign in to Claude' }))
  expect(await screen.findByRole('status')).toHaveTextContent('opened its own sign-in')
  opened = false
  await userEvent.click(within(claude).getByRole('button', { name: 'Sign in to Claude' }))
  await waitFor(() =>
    expect(screen.getByRole('status')).toHaveTextContent('Type “claude auth login” in a terminal')
  )
})

it('saves another model and removes the plan', async () => {
  plans = [on()]
  next = [on({ model: 'sonnet' })]
  render(<OwnPlansCard />)
  await userEvent.type(within(await row()).getByLabelText('Model'), 'sonnet')
  await userEvent.click(screen.getByRole('button', { name: 'Save model' }))
  await waitFor(() => expect(last()).toMatchObject({ method: 'PUT', body: { model: 'sonnet' } }))
  next = [plan()]
  await userEvent.click(await screen.findByRole('button', { name: 'Remove from this app' }))
  expect(await screen.findByText('Not connected')).toBeInTheDocument()
  expect(last()).toMatchObject({ method: 'DELETE', path: '/agent/plans/claude' })
})

it('offers the plans as an AI only where this computer has them switched on', () => {
  const names = (own_plans: boolean): string[] =>
    enginesFor({ own_plans } as AgentState).map(([id]) => id)
  expect(names(false)).not.toContain('claude')
  expect(names(true)).toEqual(expect.arrayContaining(['claude', 'chatgpt', 'antigravity']))
})
