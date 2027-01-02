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
  name: null,
  can_add_second: false,
  agent: false,
  checked: false,
  on: false,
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
  if (request.path.endsWith('/usage'))
    return {
      status: 200,
      body: {
        buckets: [{ id: 'gemini-5h', remaining_percent: 92, reset_time: '2026-12-31T00:00:00Z' }]
      }
    }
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

it('offers Antigravity by name in the engine dropdown', () => {
  const names = (own_plans: AgentState['own_plans']): string[] =>
    enginesFor({ own_plans } as AgentState).map(([, label]) => label)
  expect(names([]).join()).not.toContain('my plan')
  const offered = names([
    { id: 'claude', label: 'Claude, my plan' },
    { id: 'claude-2', label: 'Claude, my plan “Work”' },
    { id: 'google', label: 'Google, my plan' }
  ])
  expect(offered[0]).toBe('Antigravity — Powered by Antigravity') // the brain, first
  expect(offered).toEqual(expect.arrayContaining(['Claude, my plan', 'Claude, my plan “Work”']))
})

it('adds a second account under the owner’s name and says it is not a way round limits', async () => {
  plans = [on({ can_add_second: true })]
  next = [on(), on({ id: 'claude-2', name: 'Work', login: 'out', problem: 'Sign in first.' })]
  render(<OwnPlansCard />)
  await userEvent.click(await screen.findByRole('button', { name: 'Add a second Claude account' }))
  expect(screen.getByText(/not a way round a plan’s limits/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Add account' })).toBeDisabled()
  await userEvent.type(screen.getByLabelText('Your name for this account'), ' Work ')
  await userEvent.click(screen.getByRole('button', { name: 'Add account' }))
  const second = await screen.findByRole('listitem', { name: 'Claude, Work' })
  expect(last()).toMatchObject({ path: '/agent/plans/claude/second', body: { name: 'Work' } })
  expect(screen.queryByRole('button', { name: 'Add a second Claude account' })).toBeNull()

  await userEvent.click(within(second).getByRole('button', { name: 'Sign in to Claude' }))
  await waitFor(() => expect(last()).toMatchObject({ path: '/agent/plans/claude-2/sign-in' }))
  next = [on({ can_add_second: true })]
  await userEvent.click(within(second).getByRole('button', { name: 'Sign out and remove' }))
  await waitFor(() => expect(second).not.toBeInTheDocument())
  expect(last()).toMatchObject({ method: 'DELETE', path: '/agent/plans/claude-2' })
})

it('asks for the lock test of a program that is an agent, and leaves it off until the owner switches it on', async () => {
  const google = (more: Partial<Plan> = {}): Plan =>
    on({ id: 'google', title: 'Google', program: 'Antigravity', agent: true, ...more })
  plans = [google({ problem: 'Run the lock test for Antigravity in Settings first.' })]
  next = [google({ checked: true })]
  render(<OwnPlansCard />)
  const here = await screen.findByRole('listitem', { name: 'Google Antigravity' })
  expect(within(here).getByText('Powered by Antigravity')).toBeInTheDocument()
  expect(within(here).queryByLabelText('Model')).toBeNull()
  expect(within(here).queryByRole('checkbox')).toBeNull()
  expect(api).toHaveBeenCalledTimes(1)
  await userEvent.click(within(here).getByRole('button', { name: 'Run the lock test' }))
  expect(await screen.findByRole('status')).toHaveTextContent('stays off until you switch it on')
  expect(within(here).getByRole('button', { name: 'Run the lock test again' })).toBeEnabled()
  const use = within(here).getByRole('checkbox', { name: /Use Antigravity in this app/ })
  expect(use).not.toBeChecked()
  expect(within(here).getByText(/cannot see every file Antigravity reads/)).toBeInTheDocument()
  expect(here).not.toHaveTextContent(/safe|passed/i)
  next = [google({ checked: true, on: true })]
  await userEvent.click(use)
  await waitFor(() => expect(use).toBeChecked())
  expect(last()).toMatchObject({
    method: 'PUT',
    path: '/agent/plans/google/on',
    body: { on: true }
  })
})

it('shows why a lock test failed and that the plan is off again', async () => {
  const google = on({ id: 'google', title: 'Google', program: 'Antigravity', agent: true })
  plans = [{ ...google, checked: true, on: true }]
  api.mockImplementationOnce(async () => ({ status: 200, body: { available: true, plans } }))
  api.mockImplementationOnce(async () => {
    plans = [google]
    return { status: 422, body: { detail: 'Antigravity used its own file or command tools.' } }
  })
  render(<OwnPlansCard />)
  const here = await screen.findByRole('listitem', { name: 'Google Antigravity' })
  await userEvent.click(within(here).getByRole('button', { name: 'Run the lock test again' }))
  expect(await screen.findByRole('status')).toHaveTextContent('own file or command tools')
  expect(within(here).getByRole('button', { name: 'Run the lock test' })).toBeEnabled()
  expect(within(here).queryByRole('checkbox')).toBeNull()
})

it('shows what is left of the Google plan, only when asked', async () => {
  plans = [on({ id: 'google', title: 'Google', program: 'Antigravity', agent: true })]
  render(<OwnPlansCard />)
  const here = await screen.findByRole('listitem', { name: 'Google Antigravity' })
  expect(api).toHaveBeenCalledTimes(1)
  await userEvent.click(within(here).getByRole('button', { name: 'What is left of my plan' }))
  expect(await screen.findByRole('status')).toHaveTextContent('gemini-5h: 92% left')
  expect(last()).toMatchObject({ method: 'POST', path: '/agent/plans/google/usage' })
})

it('connects Antigravity in one click without asking for a file', async () => {
  const google = (more: Partial<Plan> = {}): Plan =>
    plan({
      id: 'google',
      title: 'Google',
      program: 'Antigravity',
      agent: true,
      install_page: 'https://antigravity.google/',
      sign_in_command: 'agy login',
      sign_out_command: 'agy logout',
      ...more
    })
  plans = [google({ found: 'C:\\Users\\me\\AppData\\Local\\agy\\bin\\agy.exe' })]
  next = [
    google({
      path: 'C:\\Users\\me\\AppData\\Local\\agy\\bin\\agy.exe',
      version: '1.6.4',
      login: 'out',
      problem: 'Sign in to Antigravity first.'
    })
  ]
  render(<OwnPlansCard />)
  const here = await screen.findByRole('listitem', { name: 'Google Antigravity' })
  expect(within(here).getByText('Powered by Antigravity')).toBeInTheDocument()
  // Consent, before connecting: study material goes to Google through Antigravity.
  expect(within(here).getByText(/study material.*goes to Google through/)).toBeInTheDocument()
  expect(within(here).queryByLabelText('Program')).toBeNull() // no file asked for
  await userEvent.click(within(here).getByRole('button', { name: 'Connect Antigravity' }))
  expect(last()).toMatchObject({
    method: 'POST',
    path: '/agent/plans/google/connect',
    body: { path: null } // the app finds agy itself
  })
  expect(
    await within(here).findByRole('button', { name: 'Sign in to Antigravity' })
  ).toBeInTheDocument()
})

it('offers choosing the agy file only as a fallback when it is not found', async () => {
  plans = [
    plan({
      id: 'google',
      title: 'Google',
      program: 'Antigravity',
      agent: true,
      install_page: 'https://antigravity.google/'
    })
  ]
  render(<OwnPlansCard />)
  const here = await screen.findByRole('listitem', { name: 'Google Antigravity' })
  expect(within(here).getByRole('link', { name: /install Antigravity/ })).toHaveAttribute(
    'href',
    'https://antigravity.google/'
  )
  expect(within(here).queryByLabelText('Program')).toBeNull()
  await userEvent.click(within(here).getByRole('button', { name: 'Choose the agy file yourself' }))
  expect(within(here).getByLabelText('Program')).toBeInTheDocument()
  expect(within(here).getByRole('button', { name: 'Choose file…' })).toBeInTheDocument()
})

it('says it is loading, and offers a retry instead of an empty card when loading fails', async () => {
  plans = [plan({ id: 'google', title: 'Google', program: 'Antigravity', agent: true })]
  api.mockImplementationOnce(async () => ({ status: 500, body: { detail: 'sidecar hiccup' } }))
  render(<OwnPlansCard />)
  expect(await screen.findByText('sidecar hiccup')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByRole('listitem', { name: 'Google Antigravity' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Connect Antigravity' })).toBeInTheDocument()
})
