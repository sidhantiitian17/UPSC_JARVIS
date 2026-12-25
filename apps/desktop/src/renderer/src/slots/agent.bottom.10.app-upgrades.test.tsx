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
    config: { engine: 'router', developer_mode: false },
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

it('offers explicit native model preview selection without starting a request', async () => {
  await show([])
  await userEvent.selectOptions(
    screen.getByLabelText('OpenCode model source'),
    'opencode/deepseek-v4.1-flash-free'
  )
  expect(taps()).toHaveLength(1)
  expect(taps()[0]).toMatchObject({
    method: 'PUT',
    path: '/upgrades/config',
    body: { engine: 'router', native_model: 'opencode/deepseek-v4.1-flash-free' }
  })
})

it('discloses the disabled native route, no fallback, and leaves existing source actions unchanged', async () => {
  const model = 'opencode/deepseek-v4.1-flash-free'
  const problem = 'V1 unsupported; V2 proof missing'
  await show(
    [
      job({ plan: { text: 'Preview only; sends nothing.', digest: PLAN, problem } }),
      source({ id: 'd'.repeat(32), state: 'review', requirement: 'Existing source review' })
    ],
    {
      config: { engine: 'router', developer_mode: true, native_model: model },
      engine_problem: problem,
      destination: null,
      native_preview: {
        model,
        adapter_version: 1,
        candidate_cli_version: '2.6.7',
        proven_cli_version: null,
        destination: 'OpenCode Console (https://opencode.ai)',
        disclosure:
          'Unpaid content may be used to improve service. No key, paid fallback or dispatch.',
        terms_url: 'https://opencode.ai/legal/terms-of-service',
        catalog_url: 'https://opencode.ai/docs/console/models/',
        dispatch_allowed: false,
        allowed_calls: 0,
        problem
      }
    }
  )
  expect(screen.getByText(/Unpaid content may be used/)).toBeInTheDocument()
  expect(screen.getByText(/Candidate CLI 2.6.7.*not verified/)).toBeInTheDocument()
  expect(screen.getByText(/Allowed native calls: 0/)).toBeInTheDocument()
  expect(screen.getByText(/Preview only; sends nothing/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Start…' })).toBeDisabled()
  expect(screen.getByLabelText('AI for OpenCode')).toBeDisabled()
  expect(screen.queryByRole('option', { name: /change to the app’s source/ })).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Start…' }))
  expect(taps()).toEqual([])
  await userEvent.click(screen.getByRole('button', { name: 'Show diff' }))
  expect(await screen.findByRole('button', { name: 'Run checks' })).toBeEnabled()
})
