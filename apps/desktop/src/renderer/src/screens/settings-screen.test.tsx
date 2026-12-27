import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import { SettingsScreen } from './settings-screen'
import { LocaleProvider } from '../i18n/locale-context'

type Provider = {
  name: string
  kind: string
  enabled: boolean
  needs_key: boolean
  key_set: boolean
  secret_name: string | null
}

const providers: Provider[] = [
  {
    name: 'ollama',
    kind: 'local',
    enabled: true,
    needs_key: false,
    key_set: false,
    secret_name: null
  },
  {
    name: 'gemini',
    kind: 'recurring_free',
    enabled: true,
    needs_key: true,
    key_set: false,
    secret_name: 'gemini_key'
  },
  {
    name: 'credit-co',
    kind: 'one_time_credit',
    enabled: false,
    needs_key: true,
    key_set: false,
    secret_name: 'credit_key'
  }
]

function setup(
  opts: {
    aiResult?: unknown
    secretsError?: string
    picked?: string | null
    dashboardSave?: { status: number; body: unknown }
  } = {}
): {
  api: Mock
  secrets: { set: Mock; delete: Mock; names: Mock }
  pickFolder: Mock
} {
  let settings = {
    library_path: null as string | null,
    vault_path: null as string | null,
    focus_minutes: 50,
    break_minutes: 10,
    review_daily_limit: 40,
    exam_target: 'Prelims 2028',
    exam_date: null,
    pet_mode: 'coach',
    focus_guard_enabled: false,
    doomscroll_enabled: false,
    focus_app_rules: [],
    sleep_guard_enabled: true,
    sleep_start: '23:30',
    sleep_end: '05:30',
    daily_goal_minutes: 60,
    bad_day_goal_minutes: 20,
    providers,
    db_version: 2
  }
  let local = {
    revision: 'none',
    endpoint: 'http://127.0.0.1:11434/v1',
    model: '',
    saved: false,
    study_enabled: false,
    manual_local_active: false,
    needs_repair: false
  }
  const api = vi.fn(async (req: { method: string; path: string; body?: unknown }) => {
    if (req.method === 'GET' && req.path === '/platform')
      return { status: 200, body: { usage: [], limits: {}, today: {}, reports: [], versions: {} } }
    if (req.method === 'GET' && req.path === '/privacy/summary')
      return {
        status: 200,
        body: {
          categories: [],
          locations: { data_dir: null, vault_path: null, library_path: null },
          notes: []
        }
      }
    if (req.method === 'GET' && req.path === '/study-ai/queue') return { status: 200, body: [] }
    if (req.method === 'GET' && req.path === '/coach/setup') return { status: 200, body: null }
    if (req.method === 'GET' && req.path === '/study-ai')
      return {
        status: 200,
        body: {
          mode: 'local',
          offline: false,
          online_ready: false,
          consent_needed: false,
          status: 'Only a model on this computer is used.',
          notice: {
            digest: 'd',
            destinations: [],
            leaves_this_pc: [],
            never_sent: [],
            provider_notice: ''
          },
          providers: [],
          daily_limits: {},
          image_providers: [],
          calls_today: {},
          waiting: 0
        }
      }
    if (req.method === 'GET' && req.path === '/settings/local-model')
      return { status: 200, body: local }
    if (req.method === 'PUT' && req.path === '/settings/local-model') {
      local = { ...local, ...(req.body as object), saved: true, revision: local.revision + '-next' }
      return { status: 200, body: local }
    }
    if (req.method === 'POST' && req.path === '/llm/test-local')
      return {
        status: 200,
        body: { ok: true, provider: 'owner-local', model: local.model, text: 'pong' }
      }
    if (req.method === 'GET' && req.path === '/settings') return { status: 200, body: settings }
    if (req.method === 'PUT' && req.path === '/settings') {
      settings = { ...settings, ...(req.body as object) }
      return { status: 200, body: settings }
    }
    if (req.method === 'POST' && req.path === '/llm/test')
      return {
        status: 200,
        body: opts.aiResult ?? { ok: true, provider: 'ollama', model: 'm', text: 'pong' }
      }
    if (req.method === 'GET' && req.path === '/vault/dashboard')
      return {
        status: 200,
        body: {
          revision: 'a'.repeat(64),
          filename: 'JARVIS study dashboard.md',
          markdown: '# <img src=bad>\nVerified retained minutes today: 30'
        }
      }
    if (req.method === 'POST' && req.path === '/vault/dashboard')
      return (
        opts.dashboardSave ?? {
          status: 409,
          body: { detail: 'Study metrics or the vault folder changed. Preview again.' }
        }
      )
    if (req.method === 'GET' && req.path === '/vault/dashboard/live')
      return {
        status: 200,
        body: {
          revision: 'b'.repeat(64),
          dashboard_filename: 'JARVIS/Dashboard.md',
          dashboard_markdown: '# Live\n```dataview\nTABLE due_cards\n```',
          data_filename: 'JARVIS/Dashboard data.md',
          data_markdown: '---\ndue_cards: 3\n---\n# Data'
        }
      }
    if (req.method === 'POST' && req.path === '/vault/dashboard/live')
      return {
        status: 200,
        body: {
          dashboard_filename: 'JARVIS/Dashboard.md',
          data_filename: 'JARVIS/Dashboard data.md'
        }
      }
    return { status: 404, body: null }
  })
  const secrets = {
    set: vi.fn(async () => {
      if (opts.secretsError) throw new Error(opts.secretsError)
      settings = {
        ...settings,
        providers: providers.map((p) => (p.name === 'gemini' ? { ...p, key_set: true } : p))
      }
    }),
    delete: vi.fn(async () => {}),
    names: vi.fn(async () => [])
  }
  const pickFolder = vi.fn(async () => (opts.picked === undefined ? '/data/library' : opts.picked))
  ;(window as unknown as { jarvis: unknown }).jarvis = {
    platform: 'test',
    api,
    status: async () => ({ ready: true }),
    secrets,
    pickFolder
  }
  return { api, secrets, pickFolder }
}

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

describe('Settings screen', () => {
  it('switches the translated settings labels without mutating a long original folder path', async () => {
    const path = '/data/' + 'मूलFolderName'.repeat(20)
    const { api } = setup({ picked: path })
    const view = render(
      <LocaleProvider locale="en">
        <SettingsScreen />
      </LocaleProvider>
    )
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeInTheDocument()
    await userEvent.click(await screen.findByRole('button', { name: /choose library folder/i }))
    const originalPath = await screen.findByText(path)
    expect(originalPath).toHaveClass('wrap-anywhere')
    view.rerender(
      <LocaleProvider locale="hi">
        <SettingsScreen />
      </LocaleProvider>
    )
    expect(screen.getByRole('heading', { name: 'सेटिंग्स' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'फ़ोल्डर' })).toBeInTheDocument()
    expect(screen.getByText(path)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'AI प्रदाता' })).toBeInTheDocument()
    view.rerender(
      <LocaleProvider locale="en">
        <SettingsScreen />
      </LocaleProvider>
    )
    expect(screen.getByRole('heading', { name: 'Settings' })).toBeInTheDocument()
    expect(screen.getByText(path)).toBeInTheDocument()
    expect(
      api.mock.calls.filter(([r]) => r.method === 'PUT' && r.path === '/settings')
    ).toHaveLength(1)
  })

  it('groups the intended study brain and its controls in an honest setup order', async () => {
    const { api } = setup()
    render(<SettingsScreen />)
    const brain = within(screen.getByRole('region', { name: 'Study brain' }))
    expect(await brain.findByRole('heading', { name: 'Study brain', level: 2 })).toBeVisible()
    expect(brain.getByText(/secure worker is not connected/i)).toBeVisible()
    expect(
      brain.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)
    ).toEqual([
      'Google Antigravity CLI',
      'Proactive AI coaching',
      'Daily study reminder',
      'Study agent action review',
      'Study AI',
      'Local model',
      'AI providers',
      'Pair Antigravity CLI',
      'Experience mods',
      'Customize with OpenCode or Antigravity'
    ])
    expect(brain.getByText(/open AI study chat in Today/i)).toBeVisible()
    expect(brain.getByRole('button', { name: 'Choose CLI and check sign-in' })).toBeDisabled()
    expect(api).not.toHaveBeenCalledWith(expect.objectContaining({ method: 'POST' }))
  })

  it('lists providers with an honest status for each', async () => {
    setup()
    render(<SettingsScreen />)
    const list = await screen.findByRole('list', { name: /ai providers/i })
    const items = within(list).getAllByRole('listitem')
    expect(items).toHaveLength(3)
    expect(items[0]).toHaveTextContent(/ollama/i)
    expect(items[0]).toHaveTextContent(/no key needed/i)
    expect(items[1]).toHaveTextContent(/needs api key/i)
    expect(items[2]).toHaveTextContent(/disabled/i)
  })

  it('saves a key through the main process and never displays it', async () => {
    const { secrets } = setup()
    render(<SettingsScreen />)
    const input = await screen.findByLabelText(/gemini api key/i)
    expect(input).toHaveAttribute('type', 'password')
    await userEvent.type(input, 'AIza-VERY-SECRET')
    await userEvent.click(screen.getByRole('button', { name: /save gemini/i }))
    await waitFor(() => expect(secrets.set).toHaveBeenCalledWith('gemini_key', 'AIza-VERY-SECRET'))
    await waitFor(() => expect(screen.getByLabelText(/gemini api key/i)).toHaveValue(''))
    expect(document.body.textContent).not.toContain('AIza-VERY-SECRET')
    expect(await screen.findByText(/key saved/i)).toBeInTheDocument()
  })

  it('shows the reason when the OS keystore is unavailable', async () => {
    setup({ secretsError: 'encryption-unavailable' })
    render(<SettingsScreen />)
    await userEvent.type(await screen.findByLabelText(/gemini api key/i), 'k')
    await userEvent.click(screen.getByRole('button', { name: /save gemini/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/encryption/i)
  })

  it('chooses a folder with the native picker and saves it', async () => {
    const { api, pickFolder } = setup()
    render(<SettingsScreen />)
    await userEvent.click(await screen.findByRole('button', { name: /choose library folder/i }))
    await waitFor(() => expect(pickFolder).toHaveBeenCalled())
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith({
        method: 'PUT',
        path: '/settings',
        body: { library_path: '/data/library' }
      })
    )
    expect(await screen.findByText('/data/library')).toBeInTheDocument()
  })

  it('does nothing when the folder dialog is cancelled', async () => {
    const { api } = setup({ picked: null })
    render(<SettingsScreen />)
    await userEvent.click(await screen.findByRole('button', { name: /choose vault folder/i }))
    expect(api).not.toHaveBeenCalledWith(expect.objectContaining({ method: 'PUT' }))
  })

  it('Test AI shows the provider and answer, or the failure reason', async () => {
    setup()
    const { unmount } = render(<SettingsScreen />)
    const testAi = await screen.findByRole('button', { name: /test ai/i })
    expect(testAi).toHaveAccessibleDescription(/test ping.*online.*no study text or profile/i)
    expect(screen.getByText(/recall and tagging.*on this computer/i)).toBeInTheDocument()
    await userEvent.click(testAi)
    expect(await screen.findByText(/reachable via ollama/i)).toBeInTheDocument()
    unmount()
    setup({ aiResult: { ok: false, error: 'all providers failed for ping' } })
    render(<SettingsScreen />)
    await userEvent.click(await screen.findByRole('button', { name: /test ai/i }))
    expect(await screen.findByText(/all providers failed/i)).toBeInTheDocument()
  })

  it('has exactly one primary action', async () => {
    setup()
    render(<SettingsScreen />)
    await screen.findByRole('list', { name: /ai providers/i })
    const primary = screen
      .getAllByRole('button')
      .filter((b) => b.getAttribute('data-variant') === 'primary')
    expect(primary).toHaveLength(1)
  })

  it('shows and saves the focus timer lengths', async () => {
    const { api } = setup()
    render(<SettingsScreen />)
    const focus = await screen.findByRole('spinbutton', { name: /focus minutes/i })
    expect(focus).toHaveValue(50)
    expect(screen.getByRole('spinbutton', { name: /break minutes/i })).toHaveValue(10)
    await userEvent.clear(focus)
    await userEvent.type(focus, '25')
    await userEvent.click(screen.getByRole('button', { name: /save timer/i }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith({
        method: 'PUT',
        path: '/settings',
        body: { focus_minutes: 25, break_minutes: 10 }
      })
    )
  })

  it('shows the exam target (Prelims 2028 by default) and saves a change', async () => {
    const { api } = setup()
    render(<SettingsScreen />)
    const input = await screen.findByRole('textbox', { name: /exam target/i })
    expect(input).toHaveValue('Prelims 2028')
    await userEvent.clear(input)
    await userEvent.type(input, 'Prelims 2029')
    await userEvent.click(screen.getByRole('button', { name: /save exam target/i }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith({
        method: 'PUT',
        path: '/settings',
        body: { exam_target: 'Prelims 2029' }
      })
    )
  })

  it('shows and saves the daily goals that drive streaks', async () => {
    const { api } = setup()
    render(<SettingsScreen />)
    const goal = await screen.findByRole('spinbutton', { name: /daily goal minutes/i })
    expect(goal).toHaveValue(60)
    expect(screen.getByRole('spinbutton', { name: /bad-day goal minutes/i })).toHaveValue(20)
    await userEvent.clear(goal)
    await userEvent.type(goal, '45')
    await userEvent.click(screen.getByRole('button', { name: /save goals/i }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith({
        method: 'PUT',
        path: '/settings',
        body: { daily_goal_minutes: 45, bad_day_goal_minutes: 20 }
      })
    )
  })

  it('shows the sleep window and saves changes', async () => {
    const { api } = setup()
    render(<SettingsScreen />)
    expect(await screen.findByRole('checkbox', { name: /sleep guard/i })).toBeChecked()
    expect(screen.getByLabelText(/sleep starts/i)).toHaveValue('23:30')
    expect(screen.getByLabelText(/sleep ends/i)).toHaveValue('05:30')
    await userEvent.click(screen.getByRole('checkbox', { name: /sleep guard/i }))
    await userEvent.click(screen.getByRole('button', { name: /save sleep guard/i }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith({
        method: 'PUT',
        path: '/settings',
        body: { sleep_guard_enabled: false, sleep_start: '23:30', sleep_end: '05:30' }
      })
    )
  })

  it('saves the exam date', async () => {
    const { api } = setup()
    render(<SettingsScreen />)
    const date = await screen.findByLabelText(/^exam date$/i)
    await userEvent.type(date, '2028-05-28')
    await userEvent.click(screen.getByRole('button', { name: /save exam date/i }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith({
        method: 'PUT',
        path: '/settings',
        body: { exam_date: '2028-05-28' }
      })
    )
  })

  it('clears the exam date by sending no date', async () => {
    const { api } = setup()
    render(<SettingsScreen />)
    const date = await screen.findByLabelText(/^exam date$/i)
    await userEvent.type(date, '2028-05-28')
    await userEvent.clear(date)
    await userEvent.click(screen.getByRole('button', { name: /save exam date/i }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith({
        method: 'PUT',
        path: '/settings',
        body: { exam_date: null }
      })
    )
  })

  it('shows the pet mode and status, saves a new mode and can say hello', async () => {
    const { api } = setup()
    const pet = {
      event: vi.fn(),
      setMode: vi.fn(async () => undefined),
      status: vi.fn(async () => ({ available: true, mode: 'coach' })),
      test: vi.fn(async () => true)
    }
    ;(window as unknown as { jarvis: { pet: unknown } }).jarvis.pet = pet
    render(<SettingsScreen />)
    expect(await screen.findByText(/pet is connected/i)).toBeInTheDocument()
    const mode = screen.getByRole('combobox', { name: /pet mode/i })
    expect(mode).toHaveValue('coach')
    await userEvent.selectOptions(mode, 'strict')
    await userEvent.click(screen.getByRole('button', { name: /save pet mode/i }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith({
        method: 'PUT',
        path: '/settings',
        body: { pet_mode: 'strict' }
      })
    )
    expect(pet.setMode).toHaveBeenCalledWith('strict')
    await userEvent.click(screen.getByRole('button', { name: /say hello/i }))
    expect(pet.test).toHaveBeenCalled()
  })

  it('explains kindly when OpenPets is not running', async () => {
    setup()
    ;(window as unknown as { jarvis: { pet: unknown } }).jarvis.pet = {
      event: vi.fn(),
      setMode: vi.fn(),
      status: vi.fn(async () => ({ available: false, mode: 'coach' })),
      test: vi.fn(async () => false)
    }
    render(<SettingsScreen />)
    expect(await screen.findByText(/openpets is not running/i)).toBeInTheDocument()
  })

  it('Focus Guard is off by default, explains what it stores, and is switched on with consent', async () => {
    const { api } = setup()
    const setEnabled = vi.fn(async () => undefined)
    ;(window as unknown as { jarvis: { focus: unknown } }).jarvis.focus = {
      setEnabled,
      setSession: vi.fn(),
      sync: vi.fn(async () => undefined)
    }
    render(<SettingsScreen />)
    const box = await screen.findByRole('checkbox', { name: /focus guard/i })
    expect(box).not.toBeChecked()
    expect(screen.getByText(/never window titles or web addresses/i)).toBeInTheDocument()
    expect(screen.getByText(/only while a focus block is running/i)).toBeInTheDocument()
    await userEvent.click(box)
    await userEvent.click(screen.getByRole('button', { name: /save focus guard/i }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith({
        method: 'PUT',
        path: '/settings',
        body: { focus_guard_enabled: true, doomscroll_enabled: false, focus_app_rules: [] }
      })
    )
    expect(setEnabled).toHaveBeenCalledWith(true)
  })

  it('doomscroll detector is a separate opt-in and custom app rules are saved', async () => {
    const { api } = setup()
    ;(window as unknown as { jarvis: { focus: unknown } }).jarvis.focus = {
      setEnabled: vi.fn(async () => undefined),
      setSession: vi.fn(),
      sync: vi.fn(async () => undefined)
    }
    render(<SettingsScreen />)
    const box = await screen.findByRole('checkbox', { name: /doomscroll detector/i })
    expect(box).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: /focus guard/i })).not.toBeChecked()
    await userEvent.click(box)
    await userEvent.type(screen.getByLabelText(/custom app rules/i), 'My Game = distraction')
    await userEvent.click(screen.getByRole('button', { name: /save focus guard/i }))
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith({
        method: 'PUT',
        path: '/settings',
        body: {
          focus_guard_enabled: false,
          doomscroll_enabled: true,
          focus_app_rules: [{ app: 'My Game', category: 'distraction' }]
        }
      })
    )
  })
})

it('local setup requires save before testing or enabling study use', async () => {
  const user = userEvent.setup()
  const { api } = setup()
  render(<SettingsScreen />)
  const tag = await screen.findByLabelText('Local model tag')
  expect(screen.getByRole('button', { name: 'Test local model' })).toBeDisabled()
  await user.type(tag, 'fixture:3b')
  await user.click(screen.getByRole('button', { name: 'Save local model' }))
  expect(api).toHaveBeenCalledWith({
    method: 'PUT',
    path: '/settings/local-model',
    body: {
      revision: 'none',
      endpoint: 'http://127.0.0.1:11434/v1',
      model: 'fixture:3b',
      study_enabled: false
    }
  })
  await user.click(await screen.findByRole('button', { name: 'Test local model' }))
  expect(await screen.findByText(/owner-local.*pong/i)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Enable local study use' }))
  expect(api).toHaveBeenCalledWith({
    method: 'PUT',
    path: '/settings/local-model',
    body: {
      revision: 'none-next',
      endpoint: 'http://127.0.0.1:11434/v1',
      model: 'fixture:3b',
      study_enabled: true
    }
  })
  await user.clear(tag)
  await user.type(tag, 'changed')
  expect(screen.getByRole('button', { name: 'Test local model' })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Save local model' }))
  expect(api).toHaveBeenCalledWith({
    method: 'PUT',
    path: '/settings/local-model',
    body: {
      revision: 'none-next-next',
      endpoint: 'http://127.0.0.1:11434/v1',
      model: 'changed',
      study_enabled: false
    }
  })
})

describe('vault dashboard snapshot', () => {
  it('previews only after a configured vault and saves only the exact supplied revision', async () => {
    const { api } = setup({ picked: '/synthetic/vault' })
    const user = userEvent.setup()
    render(<SettingsScreen />)
    expect(await screen.findByRole('button', { name: 'Preview dashboard' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Choose vault folder' }))
    const previewButton = screen.getByRole('button', { name: 'Preview dashboard' })
    await waitFor(() => expect(previewButton).toBeEnabled())
    expect(api.mock.calls.filter(([req]) => req.path === '/vault/dashboard')).toHaveLength(0)

    await user.click(previewButton)
    const panel = screen.getByRole('region', { name: 'Vault dashboard' })
    expect(
      await within(panel).findByText(/verified retained minutes today: 30/i)
    ).toHaveTextContent('<img src=bad>')
    expect(panel.querySelector('img')).toBeNull()
    expect(within(panel).getByText(/plain markdown/i)).toBeVisible()
    expect(
      api.mock.calls.filter(([req]) => req.path === '/vault/dashboard').map(([req]) => req.method)
    ).toEqual(['GET'])
    await user.click(within(panel).getByRole('button', { name: 'Save dashboard to vault' }))
    expect(api).toHaveBeenCalledWith({
      method: 'POST',
      path: '/vault/dashboard',
      body: { revision: 'a'.repeat(64) }
    })
    expect(await within(panel).findByRole('alert')).toHaveTextContent(/preview again/i)
    expect(
      within(panel).queryByRole('button', { name: 'Save dashboard to vault' })
    ).not.toBeInTheDocument()
  })

  it('shows a confirmed save and preserves a staging cleanup warning', async () => {
    setup({
      picked: '/synthetic/vault',
      dashboardSave: {
        status: 201,
        body: {
          filename: 'JARVIS study dashboard.md',
          cleanup_warning: 'A temporary staging file may remain in the original vault.'
        }
      }
    })
    const user = userEvent.setup()
    render(<SettingsScreen />)
    await user.click(await screen.findByRole('button', { name: 'Choose vault folder' }))
    const previewButton = screen.getByRole('button', { name: 'Preview dashboard' })
    await waitFor(() => expect(previewButton).toBeEnabled())
    await user.click(previewButton)
    await user.click(await screen.findByRole('button', { name: 'Save dashboard to vault' }))
    const receipt = await within(
      screen.getByRole('region', { name: 'Vault dashboard' })
    ).findByRole('status')
    expect(receipt).toHaveTextContent('Saved to your vault: JARVIS study dashboard.md')
    expect(receipt).toHaveTextContent('A temporary staging file may remain in the original vault.')
  })

  it('previews and enables the live Dataview dashboard pair with the exact revision', async () => {
    const { api } = setup({ picked: '/synthetic/vault' })
    const user = userEvent.setup()
    render(<SettingsScreen />)
    await user.click(await screen.findByRole('button', { name: 'Choose vault folder' }))
    const panel = screen.getByRole('region', { name: 'Vault dashboard' })
    const liveButton = within(panel).getByRole('button', { name: 'Preview live dashboard' })
    await waitFor(() => expect(liveButton).toBeEnabled())
    expect(api.mock.calls.filter(([req]) => req.path === '/vault/dashboard/live')).toHaveLength(0)

    await user.click(liveButton)
    expect(await within(panel).findByText(/TABLE due_cards/)).toBeVisible()
    expect(within(panel).getByText(/due_cards: 3/)).toBeVisible()
    expect(within(panel).getByText(/Dataview plugin/i)).toBeVisible()
    await user.click(within(panel).getByRole('button', { name: 'Enable live dashboard' }))
    expect(api).toHaveBeenCalledWith({
      method: 'POST',
      path: '/vault/dashboard/live',
      body: { revision: 'b'.repeat(64) }
    })
    const receipt = await within(panel).findByRole('status')
    expect(receipt).toHaveTextContent('Live dashboard on: JARVIS/Dashboard.md')
    expect(receipt).toHaveTextContent('JARVIS/Dashboard data.md')
  })
})

it('offers the manual NotebookLM handoff from Settings', async () => {
  setup()
  render(<SettingsScreen />)
  const card = within(await screen.findByRole('region', { name: 'NotebookLM' }))
  expect(card.getByRole('checkbox', { name: /only upload/i })).not.toBeChecked()
  expect(card.queryByRole('link')).not.toBeInTheDocument()
})
