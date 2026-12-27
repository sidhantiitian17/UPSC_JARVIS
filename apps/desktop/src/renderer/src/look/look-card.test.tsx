import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { tokens } from '../design/tokens'
import { LookCard } from './look-card'

vi.mock('../api/client', () => ({ api: vi.fn() }))

const c = tokens.black
const black = {
  palette_version: 2,
  mode: 'black',
  font: 'noto',
  text_scale: 125,
  bg: c.bg,
  surface: c.surface,
  surface2: c.surface2,
  fg: c.text,
  muted: c.textMuted,
  accent: c.accent,
  accent_fg: c.accentContrast,
  info: c.info,
  success: c.success,
  warning: c.warning,
  danger: c.danger,
  line: c.line
}
let mods: { profile: { theme: unknown }; revision: string | null; pending: unknown }
beforeEach(() => {
  mods = { profile: { theme: null }, revision: 'a', pending: null }
  vi.mocked(api).mockReset()
  vi.mocked(api).mockImplementation(async (method, path) =>
    method === 'GET' ? mods : path.endsWith('/patch') ? { nonce: 'n', digest: 'd' } : {}
  )
})

it('shows Graphite as the look in use when none was chosen', async () => {
  render(<LookCard />)
  expect(await screen.findByRole('button', { name: /^Graphite in use/ })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
})

it('changes the look with one click and keeps the font and text size', async () => {
  mods.profile.theme = black
  const changed = vi.fn()
  window.addEventListener('jarvis:mods-changed', changed)
  render(<LookCard />)
  await screen.findByRole('button', { name: /^Graphite, black in use/ })
  await userEvent.click(screen.getByRole('button', { name: /^Kaanch/ }))
  await waitFor(() => expect(changed).toHaveBeenCalled())
  expect(api).toHaveBeenCalledWith('POST', '/mods/propose/patch', {
    patch: { theme: { mode: 'light', font: 'noto', text_scale: 125 } },
    expected_revision: 'a'
  })
  expect(api).toHaveBeenCalledWith('POST', '/mods/confirm', {
    nonce: 'n',
    digest: 'd',
    confirmed: true
  })
  window.removeEventListener('jarvis:mods-changed', changed)
})

it('leaves a change that already waits to the owner', async () => {
  render(<LookCard />)
  await screen.findByRole('button', { name: /in use/ })
  mods.pending = { nonce: 'other' }
  await userEvent.click(screen.getByRole('button', { name: /^Kaanch/ }))
  expect(await screen.findByRole('alert')).toHaveTextContent('already waits')
  expect(api).not.toHaveBeenCalledWith('POST', expect.anything(), expect.anything())
})

it('says so when the change fails, and the old look stays marked', async () => {
  render(<LookCard />)
  await screen.findByRole('button', { name: /in use/ })
  vi.mocked(api).mockRejectedValue(new Error('down'))
  await userEvent.click(screen.getByRole('button', { name: /^Kaanch/ }))
  expect(await screen.findByRole('alert')).toHaveTextContent('was not changed')
  expect(screen.getByRole('button', { name: /^Graphite in use/ })).toBeEnabled()
})
