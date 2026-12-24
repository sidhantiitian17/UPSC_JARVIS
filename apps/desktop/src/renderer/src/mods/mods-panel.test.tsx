import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { ModsPanel } from './mods-panel'
import { ThemeSummary } from './theme-design'
import type { Theme } from './theme-design-contract'

vi.mock('../api/client', () => ({ api: vi.fn() }))
afterEach(() => vi.resetAllMocks())

const profile = {
  today_priority: 'balanced',
  reader_default_zoom: 'fit',
  reader_density: 'comfortable',
  theme: null
}
const initial = { profile, revision: null, can_undo: false, pending: null }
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

it('previews an explicit command before any confirmed change', async () => {
  vi.mocked(api)
    .mockResolvedValueOnce(initial)
    .mockResolvedValueOnce(proposal)
    .mockResolvedValueOnce({
      profile: proposal.after,
      revision: 'c'.repeat(32),
      can_undo: true,
      pending: null
    })
  const changed = vi.fn()
  window.addEventListener('jarvis:mods-changed', changed)
  try {
    render(<ModsPanel />)
    expect(api).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Open experience mods' }))
    const command = await screen.findByLabelText('Experience command')
    fireEvent.change(command, { target: { value: '/mods arbitrary-script' } })
    expect(screen.getByRole('button', { name: 'Preview command' })).toBeDisabled()
    fireEvent.change(command, { target: { value: '/mods today plan-first' } })
    fireEvent.click(screen.getByRole('button', { name: 'Preview command' }))
    expect(await screen.findByRole('heading', { name: 'Review proposed change' })).toBeVisible()
    expect(api).toHaveBeenCalledWith('POST', '/mods/propose', {
      command: '/mods today plan-first',
      expected_revision: null
    })
    expect(changed).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Apply exact change' })).toBeDisabled()
    fireEvent.click(
      screen.getByRole('checkbox', { name: 'I approve these exact experience changes' })
    )
    fireEvent.click(screen.getByRole('button', { name: 'Apply exact change' }))
    await waitFor(() => expect(changed).toHaveBeenCalledTimes(1))
    expect(api).toHaveBeenLastCalledWith('POST', '/mods/confirm', {
      nonce: proposal.nonce,
      digest: proposal.digest,
      confirmed: true
    })
  } finally {
    window.removeEventListener('jarvis:mods-changed', changed)
  }
})

it('rejects the pending proposal without applying it', async () => {
  vi.mocked(api)
    .mockResolvedValueOnce({ ...initial, pending: proposal })
    .mockResolvedValueOnce(initial)
  render(<ModsPanel />)
  fireEvent.click(screen.getByRole('button', { name: 'Open experience mods' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Reject proposal' }))
  await waitFor(() =>
    expect(
      screen.queryByRole('heading', { name: 'Review proposed change' })
    ).not.toBeInTheDocument()
  )
  expect(api).toHaveBeenLastCalledWith('POST', '/mods/reject', {
    nonce: proposal.nonce,
    digest: proposal.digest
  })
  expect(vi.mocked(api).mock.calls.some((call) => call[1] === '/mods/confirm')).toBe(false)
})

it('requires an exact separate recovery preview and consent after a failed profile read', async () => {
  const fingerprint = 'd'.repeat(64)
  vi.mocked(api)
    .mockRejectedValueOnce(new Error('invalid local settings'))
    .mockResolvedValueOnce({ available: true, fingerprint })
    .mockResolvedValueOnce({ ...initial, revision: 'e'.repeat(32) })
  const changed = vi.fn()
  window.addEventListener('jarvis:mods-changed', changed)
  try {
    render(<ModsPanel />)
    fireEvent.click(screen.getByRole('button', { name: 'Open experience mods' }))
    await screen.findByRole('alert')
    expect(api).toHaveBeenCalledExactlyOnceWith('GET', '/mods')
    fireEvent.click(screen.getByRole('button', { name: 'Check recovery options' }))
    expect(await screen.findByText(/previous preferences are unavailable/i)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Recover default preferences' })).toBeDisabled()
    expect(changed).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('checkbox', { name: /I approve recovery to defaults/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Recover default preferences' }))
    await waitFor(() => expect(changed).toHaveBeenCalledTimes(1))
    expect(api).toHaveBeenLastCalledWith('POST', '/mods/recovery', { fingerprint, confirmed: true })
  } finally {
    window.removeEventListener('jarvis:mods-changed', changed)
  }
})

it('does not offer reset when the recovery fingerprint cannot be verified', async () => {
  vi.mocked(api)
    .mockRejectedValueOnce(new Error('invalid local settings'))
    .mockResolvedValueOnce({ available: true, fingerprint: 'not-valid' })
  render(<ModsPanel />)
  fireEvent.click(screen.getByRole('button', { name: 'Open experience mods' }))
  await screen.findByRole('alert')
  fireEvent.click(screen.getByRole('button', { name: 'Check recovery options' }))
  await screen.findByRole('alert')
  expect(
    screen.queryByRole('button', { name: 'Recover default preferences' })
  ).not.toBeInTheDocument()
  expect(vi.mocked(api).mock.calls.some(([method]) => method === 'POST')).toBe(false)
})

it('previews a natural owner phrase via the same local confirmation controller', async () => {
  vi.mocked(api)
    .mockResolvedValueOnce(initial)
    .mockResolvedValueOnce(proposal)
    .mockResolvedValueOnce(initial)
  render(<ModsPanel chatMode />)
  fireEvent.click(screen.getByRole('button', { name: 'Open experience mods' }))
  fireEvent.change(await screen.findByLabelText('Your customization request'), {
    target: { value: 'put planning first' }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Preview command' }))
  await screen.findByRole('heading', { name: 'Review proposed change' })
  expect(api).toHaveBeenCalledWith('POST', '/mods/propose', {
    command: 'put planning first',
    expected_revision: null
  })
  expect(screen.getByRole('button', { name: 'Apply exact change' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'Reject proposal' }))
  await waitFor(() =>
    expect(api).toHaveBeenLastCalledWith('POST', '/mods/reject', {
      nonce: proposal.nonce,
      digest: proposal.digest
    })
  )
  expect(vi.mocked(api).mock.calls.map((call) => call[1])).toEqual([
    '/mods',
    '/mods/propose',
    '/mods/reject'
  ])
})

const theme: Theme = {
  palette_version: 1,
  mode: 'custom',
  bg: '#101820',
  surface: '#171B2E',
  surface2: '#1F2440',
  fg: '#E8EAF2',
  accent: '#F4A340',
  muted: '#9AA1BD',
  accent_fg: '#0F1220',
  info: '#AADDFF',
  success: '#AAFFCC',
  warning: '#E5B13A',
  danger: '#FFBBBB',
  line: '#AAAAAA',
  font: 'system',
  text_scale: 125
}

it('previews custom theme swatches without changing the app until consent', async () => {
  const themed = { ...proposal, before: profile, after: { ...profile, theme } }
  vi.mocked(api)
    .mockResolvedValueOnce(initial)
    .mockResolvedValueOnce(themed)
    .mockResolvedValueOnce({
      profile: themed.after,
      revision: 'f'.repeat(32),
      pending: null,
      can_undo: true
    })
  const changed = vi.fn()
  window.addEventListener('jarvis:mods-changed', changed)
  try {
    render(<ModsPanel />)
    fireEvent.click(screen.getByRole('button', { name: 'Open experience mods' }))
    fireEvent.change(await screen.findByLabelText('Theme mode'), { target: { value: 'custom' } })
    fireEvent.change(screen.getByLabelText('Background color'), { target: { value: '#101820' } })
    fireEvent.change(screen.getByLabelText('Local font'), { target: { value: 'system' } })
    fireEvent.change(screen.getByLabelText('Text size'), { target: { value: '125' } })
    fireEvent.click(screen.getByRole('button', { name: 'Preview visual design' }))
    expect(await screen.findByRole('heading', { name: 'Review proposed change' })).toBeVisible()
    expect(screen.getByText('#101820')).toBeVisible()
    expect(api).toHaveBeenLastCalledWith('POST', '/mods/propose/patch', {
      patch: {
        theme: {
          mode: 'custom',
          bg: '#101820',
          surface: '#171B2E',
          surface2: '#1F2440',
          fg: '#E8EAF2',
          accent: '#F4A340',
          font: 'system',
          text_scale: 125
        }
      },
      expected_revision: null
    })
    expect(changed).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Apply exact change' })).toBeDisabled()
    fireEvent.click(
      screen.getByRole('checkbox', { name: 'I approve these exact experience changes' })
    )
    fireEvent.click(screen.getByRole('button', { name: 'Apply exact change' }))
    await waitFor(() => expect(changed).toHaveBeenCalledTimes(1))
  } finally {
    window.removeEventListener('jarvis:mods-changed', changed)
  }
})

it('keeps contrast-rejected visual design local and never applies it', async () => {
  vi.mocked(api)
    .mockResolvedValueOnce(initial)
    .mockRejectedValueOnce(Object.assign(new Error('contrast'), { status: 422 }))
  render(<ModsPanel />)
  fireEvent.click(screen.getByRole('button', { name: 'Open experience mods' }))
  fireEvent.change(await screen.findByLabelText('Theme mode'), { target: { value: 'custom' } })
  fireEvent.click(screen.getByRole('button', { name: 'Preview visual design' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/contrast/i)
  expect(screen.queryByRole('button', { name: 'Apply exact change' })).not.toBeInTheDocument()
  expect(vi.mocked(api).mock.calls.some(([, path]) => path === '/mods/confirm')).toBe(false)
})

it('rejects a low-contrast pending theme even if the local response is well-formed', async () => {
  const unsafe = { ...proposal, after: { ...profile, theme: { ...theme, fg: theme.bg } } }
  vi.mocked(api).mockResolvedValueOnce(initial).mockResolvedValueOnce(unsafe)
  render(<ModsPanel />)
  fireEvent.click(screen.getByRole('button', { name: 'Open experience mods' }))
  fireEvent.change(await screen.findByLabelText('Theme mode'), { target: { value: 'custom' } })
  fireEvent.click(screen.getByRole('button', { name: 'Preview visual design' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/could not verify/i)
  expect(screen.queryByRole('button', { name: 'Apply exact change' })).not.toBeInTheDocument()
})

it('renders 150% to 100% preview with independent absolute text sizes', () => {
  const root = document.documentElement
  const previous = root.style.fontSize
  root.style.fontSize = '150%'
  try {
    render(
      <>
        <ThemeSummary theme={{ ...theme, text_scale: 200 }} />
        <ThemeSummary theme={{ ...theme, text_scale: 175 }} />
        <ThemeSummary theme={{ ...theme, text_scale: 150 }} />
        <ThemeSummary theme={{ ...theme, text_scale: 100 }} />
        <ThemeSummary theme={null} />
      </>
    )
    const samples = screen.getAllByRole('group', { name: 'Study visual sample' })
    expect(samples.map((el) => el.style.fontSize)).toEqual(['32px', '28px', '24px', '16px', '16px'])
    expect(root.style.fontSize).toBe('150%')
  } finally {
    root.style.fontSize = previous
  }
})

it('shows paired-agent origin with exact owner review disabled until approval', async () => {
  vi.mocked(api).mockResolvedValueOnce({
    ...initial,
    pending: { ...proposal, origin: 'paired-agent' }
  })
  render(<ModsPanel />)
  fireEvent.click(screen.getByRole('button', { name: 'Open experience mods' }))
  expect(
    await screen.findByText(/suggested by your explicitly paired Antigravity agent/i)
  ).toBeVisible()
  expect(screen.getByRole('button', { name: 'Apply exact change' })).toBeDisabled()
  expect(api).toHaveBeenCalledExactlyOnceWith('GET', '/mods')
})

it('offers the 175% and 200% local size options and previews 200 without auto applying', async () => {
  const next = {
    ...proposal,
    after: {
      ...profile,
      theme: {
        ...theme,
        mode: 'light',
        text_scale: 200,
        bg: '#FFFFFF',
        surface: '#F5F5F5',
        surface2: '#EEEEEE',
        fg: '#111111',
        muted: '#333333',
        accent: '#003366',
        accent_fg: '#FFFFFF',
        info: '#003366',
        success: '#005500',
        warning: '#553300',
        danger: '#880000',
        line: '#555555',
        font: 'inter'
      }
    }
  }
  vi.mocked(api).mockResolvedValueOnce(initial).mockResolvedValueOnce(next)
  render(<ModsPanel />)
  fireEvent.click(screen.getByRole('button', { name: 'Open experience mods' }))
  fireEvent.change(await screen.findByLabelText('Theme mode'), { target: { value: 'light' } })
  const size = screen.getByLabelText('Text size')
  expect(screen.getByRole('option', { name: '175%' })).toBeInTheDocument()
  expect(screen.getByRole('option', { name: '200%' })).toBeInTheDocument()
  fireEvent.change(size, { target: { value: 200 } })
  fireEvent.click(screen.getByRole('button', { name: 'Preview visual design' }))
  expect(await screen.findByRole('heading', { name: 'Review proposed change' })).toBeVisible()
  expect(api).toHaveBeenLastCalledWith('POST', '/mods/propose/patch', {
    patch: { theme: { mode: 'light', font: 'inter', text_scale: 200 } },
    expected_revision: null
  })
  expect(screen.getByRole('button', { name: 'Apply exact change' })).toBeDisabled()
})

it('previews owner-only Hindi controls, without applying any locale until explicit confirmation', async () => {
  const before = { ...profile, locale: 'en' }
  const after = { ...before, locale: 'hi' }
  const change = { ...proposal, before, after }
  vi.mocked(api)
    .mockResolvedValueOnce({ ...initial, profile: before })
    .mockResolvedValueOnce(change)
    .mockResolvedValueOnce({ ...initial, profile: after, revision: 'e'.repeat(32), can_undo: true })
  const changed = vi.fn()
  window.addEventListener('jarvis:mods-changed', changed)
  try {
    render(<ModsPanel />)
    fireEvent.click(screen.getByRole('button', { name: 'Open experience mods' }))
    fireEvent.click(await screen.findByRole('button', { name: /Preview Hindi controls/ }))
    expect(api).toHaveBeenLastCalledWith('POST', '/mods/propose/patch', {
      patch: { locale: 'hi' },
      expected_revision: null
    })
    await screen.findByRole('heading', { name: 'Review proposed change' })
    expect(changed).not.toHaveBeenCalled()
    const apply = screen.getByRole('button', { name: 'Apply exact change' })
    expect(apply).toBeDisabled()
    fireEvent.click(
      screen.getByRole('checkbox', { name: 'I approve these exact experience changes' })
    )
    fireEvent.click(apply)
    await waitFor(() => expect(changed).toHaveBeenCalledOnce())
    expect(api).toHaveBeenLastCalledWith('POST', '/mods/confirm', {
      nonce: change.nonce,
      digest: change.digest,
      confirmed: true
    })
    expect(screen.getByRole('button', { name: /Preview Hindi controls/ })).toBeDisabled()
  } finally {
    window.removeEventListener('jarvis:mods-changed', changed)
  }
})
