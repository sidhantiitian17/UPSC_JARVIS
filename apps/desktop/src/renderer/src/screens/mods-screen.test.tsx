import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, expect, it, vi } from 'vitest'
import { api, ApiError } from '../api/client'
import { ModHostProvider } from '../mods/mod-host'
import type { InstalledMod, ModManifest, ModsView } from '../mods/mod-packages'
import { ModsScreen } from './mods-screen'
import { LocaleProvider } from '../i18n/locale-context'
import type { Locale } from '../i18n/catalogue'
import type { ThemeV2 } from '../mods/theme-profile'

vi.mock('../api/client', async (original) => ({
  ...(await original<typeof import('../api/client')>()),
  api: vi.fn()
}))

const DIGEST = 'b'.repeat(64)
const manifest: ModManifest = {
  format: 1,
  id: 'pulse',
  name: 'Pulse',
  version: '1.1.0',
  description: 'Shows numbers.',
  author: null,
  entry: 'mod.js',
  style: null,
  slots: [],
  commands: [{ name: 'pulse', title: 'Say it' }],
  capabilities: ['study.today', 'toast'],
  theme: null
}
const installed: InstalledMod = {
  id: 'pulse',
  digest: DIGEST,
  enabled: false,
  damaged: false,
  granted: [],
  previous_version: '1.0.0',
  last_error: null,
  manifest
}
const view = (more: Partial<ModsView> = {}): ModsView => ({
  available: true,
  folder: '/data/mods/drop',
  safe_mode: false,
  safe_mode_forced: false,
  state_unreadable: false,
  mods: [],
  drafts: [],
  ...more
})
const calls = (): unknown[][] => vi.mocked(api).mock.calls.filter(([method]) => method !== 'GET')

const open = (): void => {
  render(
    <MemoryRouter>
      <ModHostProvider>
        <ModsScreen />
      </ModHostProvider>
    </MemoryRouter>
  )
}
beforeEach(() => {
  vi.mocked(api).mockReset()
})

it('installs without running, then asks for exact permissions before turning on', async () => {
  const user = userEvent.setup()
  const drafts: ModsView['drafts'] = [
    { source: 'drop', id: 'pulse', status: 'new', manifest, digest: DIGEST, error: null },
    { source: 'drop', id: 'broken', status: 'invalid', error: 'mod.json is missing' }
  ]
  vi.mocked(api)
    .mockResolvedValueOnce(view({ drafts }))
    .mockResolvedValueOnce(view({ mods: [installed] }))
    .mockResolvedValue(view({ mods: [{ ...installed, enabled: true, granted: ['toast'] }] }))
  open()
  expect(await screen.findByText('Cannot be installed: mod.json is missing')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Install Pulse' }))
  expect(calls()).toEqual([['POST', '/mod-packages/install', { source: 'drop', id: 'pulse' }]])
  const prompt = await screen.findByRole('region', { name: 'Permissions for Pulse' })
  expect(document.querySelector('iframe')).toBeNull()
  await user.click(within(prompt).getByRole('checkbox', { name: /today's numbers/i }))
  await user.click(within(prompt).getByRole('button', { name: 'Allow and turn on' }))
  expect(calls().at(-1)).toEqual([
    'POST',
    '/mod-packages/pulse/enable',
    { digest: DIGEST, capabilities: ['toast'], confirmed: true }
  ])
  expect(await screen.findByText('On')).toBeVisible()
  expect(document.querySelector('iframe')).not.toBeNull()
})

it('rolls back in one step and asks before removing', async () => {
  const user = userEvent.setup()
  vi.mocked(api).mockResolvedValue(view({ mods: [installed] }))
  open()
  await user.click(await screen.findByRole('button', { name: 'Go back to 1.0.0' }))
  expect(calls()).toEqual([['POST', '/mod-packages/pulse/rollback']])
  await user.click(screen.getByRole('button', { name: 'Remove' }))
  expect(calls()).toHaveLength(1)
  await user.click(screen.getByRole('button', { name: 'Remove Pulse' }))
  expect(calls().at(-1)).toEqual(['DELETE', '/mod-packages/pulse'])
})

it('explains a refused change in the words of the service', async () => {
  const user = userEvent.setup()
  vi.mocked(api)
    .mockResolvedValueOnce(view({ mods: [installed] }))
    .mockRejectedValueOnce(new ApiError(409, { detail: 'The mod changed since you reviewed it.' }))
  open()
  await user.click(await screen.findByRole('button', { name: 'Turn on' }))
  await user.click(screen.getByRole('button', { name: 'Allow and turn on' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('The mod changed since you reviewed')
})

it('turns safe mode on, and cannot undo the launch switch', async () => {
  const user = userEvent.setup()
  vi.mocked(api)
    .mockResolvedValueOnce(view())
    .mockResolvedValue(view({ safe_mode: true, safe_mode_forced: true }))
  open()
  await user.click(await screen.findByRole('checkbox', { name: /safe mode/i }))
  expect(calls()).toEqual([['PUT', '/mod-packages/safe-mode', { on: true }]])
  await waitFor(() => expect(screen.getByRole('checkbox', { name: /safe mode/i })).toBeDisabled())
})

it('says before going back that each version has its own saved data', async () => {
  const saving = { ...manifest, capabilities: ['storage' as const] }
  vi.mocked(api).mockResolvedValue(view({ mods: [{ ...installed, manifest: saving }] }))
  open()
  expect(
    await screen.findByText(/If you go back to 1\.0\.0, you see what it had saved/)
  ).toBeVisible()
})

function localized(locale: Locale): React.JSX.Element {
  return (
    <LocaleProvider locale={locale}>
      <MemoryRouter>
        <ModHostProvider>
          <ModsScreen />
        </ModHostProvider>
      </MemoryRouter>
    </LocaleProvider>
  )
}

it('keeps exact capability selection and waits for owner tap across Hindi and English', async () => {
  vi.mocked(api)
    .mockResolvedValueOnce(view({ mods: [installed] }))
    .mockResolvedValue(view({ mods: [{ ...installed, enabled: true, granted: ['toast'] }] }))
  const ui = render(localized('en'))
  fireEvent.click(await screen.findByRole('button', { name: 'Turn on' }))
  const prompt = screen.getByRole('region', { name: 'Permissions for Pulse' })
  fireEvent.click(within(prompt).getByRole('checkbox', { name: /today's numbers/i }))
  const reads = vi.mocked(api).mock.calls.length
  ui.rerender(localized('hi'))
  expect(screen.getByText(manifest.description)).toBeVisible()
  const hindi = screen.getByRole('region', { name: 'Pulse की अनुमतियाँ' })
  expect(within(hindi).getByRole('checkbox', { name: /आज के आँकड़े पढ़ें/ })).not.toBeChecked()
  expect(
    within(hindi).getByRole('checkbox', { name: /छोटे साधारण टेक्स्ट संदेश दिखाएँ/ })
  ).toBeChecked()
  expect(document.querySelector('iframe')).toBeNull()
  expect(vi.mocked(api).mock.calls).toHaveLength(reads)
  expect(calls()).toHaveLength(0)
  fireEvent.click(within(hindi).getByRole('button', { name: 'अनुमति दें और चालू करें' }))
  expect(calls()).toEqual([
    [
      'POST',
      '/mod-packages/pulse/enable',
      { digest: DIGEST, capabilities: ['toast'], confirmed: true }
    ]
  ])
  expect(await screen.findByText('चालू')).toBeVisible()
  ui.rerender(localized('en'))
  expect(screen.getByText('On')).toBeVisible()
  expect(screen.getByText(manifest.description)).toBeVisible()
  expect(calls()).toHaveLength(1)
})

it('keeps exact theme proposal and local confirmation nonce and digest during locale switch', async () => {
  const theme: ThemeV2 = {
    palette_version: 1,
    mode: 'custom',
    font: 'inter',
    text_scale: 100,
    bg: '#000000',
    surface: '#000000',
    surface2: '#000000',
    fg: '#FFFFFF',
    accent: '#FFFFFF',
    muted: '#FFFFFF',
    accent_fg: '#000000',
    info: '#FFFFFF',
    success: '#FFFFFF',
    warning: '#FFFFFF',
    danger: '#FFFFFF',
    line: '#FFFFFF'
  }
  const themeDraft: NonNullable<ModManifest['theme']> = {
    mode: 'custom',
    font: theme.font,
    text_scale: theme.text_scale,
    bg: theme.bg,
    surface: theme.surface,
    surface2: theme.surface2,
    fg: theme.fg,
    accent: theme.accent
  }
  const withTheme: InstalledMod = { ...installed, manifest: { ...manifest, theme: themeDraft } }
  vi.mocked(api).mockImplementation(async (method, path) => {
    if (path === '/mod-packages') return view({ mods: [withTheme] }) as never
    if (method === 'GET' && path === '/mods') return { revision: 'revision-fixture' } as never
    if (path === '/mods/propose/patch')
      return { nonce: 'nonce-fixture', digest: DIGEST, after: { theme } } as never
    if (path === '/mods/confirm') return {} as never
    throw Error(`unexpected mock request: ${method} ${path}`)
  })
  const ui = render(localized('en'))
  fireEvent.click(await screen.findByRole('button', { name: 'Preview theme' }))
  await screen.findByRole('button', { name: 'Use this theme' })
  const count = vi.mocked(api).mock.calls.length
  ui.rerender(localized('hi'))
  expect(screen.getByRole('button', { name: 'यह थीम इस्तेमाल करें' })).toBeVisible()
  expect(vi.mocked(api).mock.calls).toHaveLength(count)
  expect(calls()).toEqual([
    [
      'POST',
      '/mods/propose/patch',
      { patch: { theme: themeDraft }, expected_revision: 'revision-fixture' }
    ]
  ])
  fireEvent.click(screen.getByRole('button', { name: 'यह थीम इस्तेमाल करें' }))
  expect(calls().at(-1)).toEqual([
    'POST',
    '/mods/confirm',
    { nonce: 'nonce-fixture', digest: DIGEST, confirmed: true }
  ])
  expect(await screen.findByText(/थीम सेव हुई/)).toBeVisible()
  ui.rerender(localized('en'))
  expect(screen.getByText(/Theme saved/)).toBeVisible()
  expect(calls()).toHaveLength(2)
})
