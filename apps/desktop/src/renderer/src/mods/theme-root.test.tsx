import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi, type Mock } from 'vitest'
import App from '../App'

const CORE = {
  today_priority: 'balanced',
  reader_default_zoom: 'fit',
  reader_density: 'comfortable'
}
const LIGHT = {
  palette_version: 1,
  mode: 'light',
  bg: '#FFFFFF',
  surface: '#F9F9F9',
  surface2: '#F0F0F0',
  fg: '#111111',
  muted: '#333333',
  accent: '#003366',
  accent_fg: '#FFFFFF',
  info: '#003366',
  success: '#005500',
  warning: '#553300',
  danger: '#880000',
  line: '#555555',
  font: 'source-serif',
  text_scale: 150
}
const DARK = {
  ...LIGHT,
  mode: 'dark',
  bg: '#111111',
  surface: '#181818',
  surface2: '#222222',
  fg: '#FFFFFF',
  muted: '#CCCCCC',
  accent: '#FFCC55',
  accent_fg: '#111111',
  info: '#AADDFF',
  success: '#AAFFCC',
  warning: '#FFCC55',
  danger: '#FFBBBB',
  line: '#AAAAAA',
  font: 'mono',
  text_scale: 112
}

function setup(initial: unknown): {
  api: Mock<(request: { path: string }) => Promise<{ status: number; body: unknown }>>
  refresh: (next: unknown) => void
} {
  let body = initial
  const api = vi.fn(async ({ path }: { path: string }) =>
    path === '/mods' ? { status: 200, body } : { status: 404, body: null }
  )
  ;(window as unknown as { jarvis: unknown }).jarvis = {
    api,
    platform: 'test',
    status: async () => ({ ready: true })
  }
  window.location.hash = '#/unknown'
  return {
    api,
    refresh(next: unknown) {
      body = next
      act(() => window.dispatchEvent(new Event('jarvis:mods-changed')))
    }
  }
}

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
  document.documentElement.removeAttribute('style')
  document.documentElement.removeAttribute('data-theme')
  document.documentElement.removeAttribute('data-app-text-scale')
  window.location.hash = ''
})

it('applies only committed theme across root navigation, keeping controls and reset accessible', async () => {
  const { refresh } = setup({
    profile: { ...CORE, theme: LIGHT },
    pending: { profile: { ...CORE, theme: DARK } }
  })
  const root = document.documentElement
  const { unmount } = render(<App />)
  await waitFor(() => expect(root.style.getPropertyValue('--app-bg')).toBe('#FFFFFF'))
  expect(root.style.getPropertyValue('--app-fg')).toBe('#111111')
  expect(root.style.getPropertyValue('--app-accent')).toBe('#003366')
  expect(root.style.getPropertyValue('--app-font')).toContain('Source Serif 4 Variable')
  expect(root.style.getPropertyValue('--app-serif-font')).toContain('Source Serif 4 Variable')
  expect(root.style.fontSize).toBe('150%')
  expect(root.style.colorScheme).toBe('light')
  expect(root).toHaveAttribute('data-theme', 'light')
  const nav = screen.getByRole('navigation', { name: 'Main' })
  await userEvent.click(within(nav).getByRole('link', { name: 'Study' }))
  expect(screen.getByRole('main')).toBeVisible()
  expect(within(nav).getByRole('link', { name: 'Study' })).toHaveAttribute('aria-current', 'page')
  expect(root.style.getPropertyValue('--app-bg')).toBe('#FFFFFF')
  expect(screen.getByRole('link', { name: 'Skip to content' })).toBeInTheDocument()
  refresh({ profile: { ...CORE, theme: DARK } })
  await waitFor(() => expect(root.style.getPropertyValue('--app-bg')).toBe('#111111'))
  expect(root.style.fontSize).toBe('112%')
  expect(root.style.colorScheme).toBe('dark')
  expect(root.style.getPropertyValue('--app-font')).toContain('monospace')
  refresh({ profile: { ...CORE, theme: null } })
  await waitFor(() => expect(root.style.getPropertyValue('--app-bg')).toBe(''))
  for (const key of [
    '--app-surface',
    '--app-fg',
    '--app-accent',
    '--app-info',
    '--app-font',
    '--app-serif-font'
  ]) {
    expect(root.style.getPropertyValue(key)).toBe('')
  }
  expect(root.style.fontSize).toBe('')
  expect(root.style.colorScheme).toBe('')
  expect(root).not.toHaveAttribute('data-theme')
  expect(root).not.toHaveAttribute('data-app-text-scale')
  unmount()
})

it('rejects malformed CSS and low-contrast forged resolved palettes; legacy and null are safe', async () => {
  const { refresh, api } = setup({ profile: { ...CORE, theme: { ...DARK, mode: 'custom' } } })
  const root = document.documentElement
  render(<App />)
  await waitFor(() => expect(root.style.colorScheme).toBe('dark'))
  root.style.setProperty('--unrelated', 'keep')
  refresh({ profile: { ...CORE, theme: { ...LIGHT, bg: 'url(https://example.test)' } } })
  await waitFor(() => expect(root.style.getPropertyValue('--app-bg')).toBe(''))
  expect(root.style.getPropertyValue('--unrelated')).toBe('keep')
  refresh({ profile: { ...CORE, theme: { ...LIGHT, mode: 'custom' } } })
  await waitFor(() => expect(root.style.colorScheme).toBe('light'))
  refresh({ profile: { ...CORE, theme: { ...LIGHT, fg: '#FFFFFF' } } })
  await waitFor(() => expect(root.style.colorScheme).toBe(''))
  refresh({ profile: CORE, pending: { profile: { ...CORE, theme: LIGHT } } })
  await waitFor(() =>
    expect(api.mock.calls.filter(([request]) => request.path === '/mods')).toHaveLength(5)
  )
  expect(root.style.getPropertyValue('--app-bg')).toBe('')
  expect(root.style.fontSize).toBe('')
})

it('never applies a pending 200% proposal, applies committed 200% and resets to legacy', async () => {
  const { refresh } = setup({
    profile: { ...CORE, theme: LIGHT },
    pending: { after: { ...CORE, theme: { ...LIGHT, text_scale: 200 } } }
  })
  const root = document.documentElement
  render(<App />)
  await waitFor(() => expect(root.style.fontSize).toBe('150%'))
  expect(root.dataset.appTextScale).toBe('150')
  refresh({ profile: { ...CORE, theme: { ...LIGHT, text_scale: 200 } }, pending: null })
  await waitFor(() => expect(root.style.fontSize).toBe('200%'))
  expect(root.dataset.appTextScale).toBe('200')
  expect(screen.getByRole('navigation', { name: 'Main' })).toBeVisible()
  expect(screen.getByRole('link', { name: 'Skip to content' })).toBeInTheDocument()
  refresh({ profile: { ...CORE, theme: null }, pending: null })
  await waitFor(() => expect(root.style.fontSize).toBe(''))
  expect(root).not.toHaveAttribute('data-app-text-scale')
})

it('uses only the committed locale for core navigation and restores exact English without changing routes', async () => {
  const { refresh } = setup({
    profile: { ...CORE, theme: null, locale: 'en' },
    pending: { after: { ...CORE, locale: 'hi' } }
  })
  render(<App />)
  const nav = screen.getByRole('navigation', { name: 'Main' })
  expect(within(nav).getByRole('link', { name: 'Study' })).toBeInTheDocument()
  const hrefs = within(nav)
    .getAllByRole('link')
    .map((link) => link.getAttribute('href'))
  refresh({ profile: { ...CORE, theme: null, locale: 'hi' } })
  const hindi = await screen.findByRole('navigation', { name: 'मुख्य नेविगेशन' })
  expect(hindi).toHaveAttribute('lang', 'hi')
  expect(
    within(hindi)
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'))
  ).toEqual(hrefs)
  await userEvent.click(within(hindi).getByRole('link', { name: 'अध्ययन' }))
  expect(window.location.hash).toBe('#/study')
  expect(screen.getByRole('link', { name: 'मुख्य सामग्री पर जाएँ' })).toHaveAttribute('lang', 'hi')
  refresh({ profile: { ...CORE, theme: null, locale: 'en' } })
  expect(await screen.findByRole('navigation', { name: 'Main' })).toBeVisible()
  expect(screen.getByRole('link', { name: 'Study' })).toHaveAttribute('aria-current', 'page')
  refresh({ profile: { ...CORE, theme: null, locale: 'invalid' } })
  expect(screen.getByRole('navigation', { name: 'Main' })).toBeVisible()
})
