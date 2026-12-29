import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { components } from '@jarvis/shared'
import AppUpgrades from './agent.bottom.10.app-upgrades'

vi.setConfig({ testTimeout: 15_000 })

type View = components['schemas']['UpgradesView']
type Job = View['jobs'][number]
type Request = { method: string; path: string; body?: Record<string, unknown> }

const PLAN = 'a'.repeat(64)
const DIFF = 'b'.repeat(64)
const job = (more: Partial<Job> = {}): Job => ({
  id: 'c'.repeat(32),
  kind: 'mod',
  requirement: 'Show due cards',
  mod_id: null,
  state: 'draft',
  message: '',
  created_at: '2026-12-24T10:00:00Z',
  destination: null,
  steps: 0,
  max_steps: 80,
  refused: 0,
  result_mod: null,
  files: [],
  diff_digest: null,
  checks: [],
  startable: true,
  plan: { text: 'Start OpenCode … router.example.test', digest: PLAN, problem: null },
  ...more
})
const source = (more: Partial<Job>): Job =>
  job({ kind: 'source', diff_digest: DIFF, files: ['docs/a.md'], startable: false, ...more })

let view: View
let refuse: string | null
const api = vi.fn(async (request: Request): Promise<{ status: number; body: unknown }> => {
  if (request.path.endsWith('/diff')) return { status: 200, body: { diff: '-old\n+new' } }
  if (request.method !== 'GET' && refuse) return { status: 409, body: { detail: refuse } }
  return { status: 200, body: view }
})
const taps = (): Request[] =>
  api.mock.calls.map(([request]) => request).filter((request) => request.method !== 'GET')

function Where(): React.JSX.Element {
  return <p data-testid="where">{useLocation().pathname}</p>
}
async function show(jobs: Job[], more: Partial<View> = {}): Promise<void> {
  view = { ...view, jobs, ...more }
  render(
    <MemoryRouter>
      <Where />
      <AppUpgrades />
    </MemoryRouter>
  )
  await screen.findByRole('heading', { name: 'App upgrades' })
}

beforeEach(() => {
  refuse = null
  view = {
    available: true,
    installed: true,
    program: '/bin/opencode',
    install_hint: 'OpenCode is not on this PC. Nothing was downloaded.',
    config: {
      engine: 'router',
      developer_mode: false,
      allow_local_mods: false,
      allow_router_mods: false
    },
    builder: 'OpenCode',
    native_models: [
      { id: 'opencode/deepseek-v4.1-flash-free', title: 'DeepSeek V4.1 Flash' },
      { id: 'opencode/hy4-flash-free', title: 'Hy4.1 Flash' }
    ],
    engine_problem: null,
    destination: 'your AI router at router.example.test (m1)',
    source_problem: null,
    busy: false,
    jobs: []
  }
  api.mockClear()
  vi.stubGlobal('jarvis', { api })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('says when OpenCode is not installed and does not offer a start', async () => {
  const problem = 'OpenCode is not on this PC.'
  await show([job({ plan: { text: 'x', digest: PLAN, problem } })], { installed: false })
  expect(screen.getByText(/Nothing was downloaded/)).toBeInTheDocument()
  expect(screen.getByText(`Cannot start yet: ${problem}`)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Start…' })).toBeDisabled()
})

it('adds a request, then starts it only from the plan that was shown', async () => {
  await show([])
  const user = userEvent.setup()
  await user.type(screen.getByLabelText('What should the app do?'), 'Show due cards')
  view = { ...view, jobs: [job()] }
  await user.click(screen.getByRole('button', { name: 'Add request' }))
  expect(taps()[0].body).toEqual({ requirement: 'Show due cards', kind: 'mod', mod_id: null })
  await user.click(await screen.findByRole('button', { name: 'Start…' }))
  expect(screen.getByText(/router\.example\.test$/)).toBeInTheDocument()
  expect(taps()).toHaveLength(1)
  await user.click(screen.getByRole('button', { name: 'Yes, start OpenCode' }))
  expect(taps()[1]).toMatchObject({
    path: `/upgrades/${job().id}/start`,
    body: { digest: PLAN, confirmed: true }
  })
})

it('follows a running request, can cancel it and shows how it ended', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  await show([job({ state: 'running', message: 'OpenCode is working.', startable: false })], {
    busy: true
  })
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(taps()[0].path).toMatch(/\/cancel$/)
  view = {
    ...view,
    busy: false,
    jobs: [job({ state: 'cancelled', message: 'You cancelled it.', refused: 2 })]
  }
  await act(() => vi.advanceTimersByTimeAsync(1600))
  expect(screen.getByText('You cancelled it.')).toBeInTheDocument()
  expect(screen.getByText(/2 attempts outside its folder/)).toBeInTheDocument()
})

it('shows honest step count without treating the step limit as 100%', async () => {
  await show(
    [job({ state: 'running', message: 'OpenCode is working.', steps: 12, startable: false })],
    {
      busy: true
    }
  )
  const bar = screen.getByRole<HTMLProgressElement>('progressbar', { name: 'Steps used' })
  expect(bar.hasAttribute('value')).toBe(false)
  expect(screen.getByText('Step 12 (limit 80)')).toBeInTheDocument()
})

it('sends a finished mod to the normal install flow', async () => {
  await show([job({ state: 'ready', message: 'Due clock 1.0.0 is waiting in Mods.' })])
  await userEvent.click(screen.getByRole('button', { name: 'Open Mods to install' }))
  await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/mods'))
  expect(taps()).toEqual([])
})

it('offers checks and apply only under the diff they belong to', async () => {
  await show([source({ state: 'review' })])
  const user = userEvent.setup()
  expect(screen.queryByRole('button', { name: 'Run checks' })).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Show diff' }))
  expect(await screen.findByText(/\+new/)).toBeInTheDocument()
  expect(screen.getByText(/not in a sandbox/)).toBeInTheDocument()
  view = { ...view, jobs: [source({ state: 'checked' })] }
  await user.click(screen.getByRole('button', { name: 'Run checks' }))
  view = { ...view, jobs: [source({ state: 'applied' })] }
  await user.click(await screen.findByRole('button', { name: 'Apply to the app' }))
  await user.click(await screen.findByRole('button', { name: 'Roll back' }))
  expect(taps().map((t) => [t.path.split('/').pop(), t.body])).toEqual(
    ['checks', 'apply', 'rollback'].map((step) => [step, { digest: DIFF, confirmed: true }])
  )
})

it('shows failed checks without an apply button, and a refusal in words', async () => {
  const checks = [{ name: 'Python tests', passed: false, output: '1 failed' }]
  await show([source({ state: 'checks_failed', checks })])
  const row = screen.getByRole('region', { name: 'Show due cards' })
  expect(within(row).getByText('1 failed')).toBeInTheDocument()
  await userEvent.click(within(row).getByRole('button', { name: 'Show diff' }))
  expect(within(row).queryByRole('button', { name: 'Apply to the app' })).toBeNull()
  refuse = 'The copy is gone. Build the change again.'
  await userEvent.click(within(row).getByRole('button', { name: 'Run checks' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(refuse)
})

it('keeps source changes behind developer mode', async () => {
  await show([], { source_problem: 'Source changes work only from its git source folder.' })
  expect(screen.getByRole('checkbox', { name: /Developer mode/ })).toBeDisabled()
  expect(screen.queryByRole('option', { name: /source/ })).toBeNull()
})

it('local mod generation is off until explicit owner opt-in, while source is locked', async () => {
  await show([], {
    config: {
      engine: 'local',
      developer_mode: false,
      allow_local_mods: false,
      allow_router_mods: false
    },
    source_problem: 'Isolation unavailable'
  })
  const checkbox = screen.getByRole('checkbox', { name: /Allow local mod generation/ })
  expect(checkbox).not.toBeChecked()
  expect(checkbox).toHaveAccessibleName(/not an operating-system sandbox/)
  expect(screen.getByRole('checkbox', { name: /Developer mode/ })).toBeDisabled()
  await userEvent.click(checkbox)
  expect(taps()[0]).toMatchObject({
    path: '/upgrades/config',
    body: { engine: 'local', allow_local_mods: true }
  })
})

it('confirms the displayed plan even if settings refresh changes the ticket', async () => {
  await show([job()])
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Start…' }))
  view = {
    ...view,
    config: {
      engine: 'local',
      developer_mode: false,
      allow_local_mods: false,
      allow_router_mods: false
    },
    jobs: [job({ plan: { text: 'Fresh local plan', digest: 'd'.repeat(64), problem: null } })]
  }
  await user.selectOptions(screen.getByLabelText('AI that builds it'), 'local')
  expect(screen.getByText(/router\.example\.test$/)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Yes, start OpenCode' }))
  expect(taps().at(-1)?.body).toEqual({ digest: PLAN, confirmed: true })
})

it('router mod generation requires a separate owner opt-in and discloses provider egress', async () => {
  await show([])
  const checkbox = screen.getByRole('checkbox', { name: /Allow my explicitly configured router/ })
  expect(checkbox).not.toBeChecked()
  expect(screen.getByText(/may be sent onward/)).toBeInTheDocument()
  expect(screen.getByRole('checkbox', { name: /Allow local mod generation/ })).toBeDisabled()
  await userEvent.click(checkbox)
  expect(taps()[0]).toMatchObject({
    path: '/upgrades/config',
    body: { engine: 'router', allow_router_mods: true }
  })
})

it('builds with the owner’s own plan and says nothing of OpenCode', async () => {
  const user = userEvent.setup()
  const text = 'Have Claude write a mod: “Show due cards”. This request goes to Anthropic'
  await show([job({ max_steps: 3, plan: { text, digest: PLAN, problem: null } })], {
    builder: 'Claude',
    installed: false,
    program: null,
    config: { ...view.config, engine: 'claude' },
    destination: 'Anthropic, through Claude Code on this PC, signed in with your own plan'
  })
  expect(screen.queryByText(/OpenCode/)).toBeNull()
  expect(screen.queryByLabelText(/Allow my explicitly configured router/)).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Start…' }))
  expect(taps()).toEqual([])
  expect(screen.getByText(text)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Yes, start Claude' }))
  expect(taps()).toEqual([
    expect.objectContaining({
      path: `/upgrades/${'c'.repeat(32)}/start`,
      body: { digest: PLAN, confirmed: true }
    })
  ])
})

it('lets OpenCode’s own free model write the mod and goes back to the router', async () => {
  await show([])
  const user = userEvent.setup()
  const choice = screen.getByLabelText('AI that builds it')
  expect(choice).toHaveValue('router')
  expect(screen.queryByText(/no paid model takes over/)).not.toBeInTheDocument()
  const free = 'opencode/deepseek-v4.1-flash-free' as const
  view = {
    ...view,
    config: { ...view.config, native_model: free, developer_mode: true },
    destination: 'OpenCode’s own free model DeepSeek V4.1 Flash (opencode.ai)'
  }
  await user.selectOptions(choice, 'DeepSeek V4.1 Flash (free, no key)')
  expect(taps()[0]).toMatchObject({
    path: '/upgrades/config',
    body: { engine: 'router', native_model: free }
  })
  expect(choice).toHaveValue(free)
  expect(screen.getByText(/no paid model takes over/)).toBeInTheDocument()
  expect(screen.getByText(/It needs OpenCode 2 and no account/)).toBeInTheDocument()
  // Neither the router's own switch nor a source change belongs to this choice.
  expect(screen.queryByText(/Allow my explicitly configured router/)).not.toBeInTheDocument()
  expect(screen.queryByRole('option', { name: /change to the app’s source/ })).toBeNull()
  await user.selectOptions(choice, 'My AI router (free models)')
  expect(taps()[1].body).toMatchObject({ engine: 'router', native_model: null })
})
