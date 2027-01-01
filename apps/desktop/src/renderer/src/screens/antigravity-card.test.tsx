import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { AntigravityCard } from './antigravity-card'

afterEach(() => {
  vi.unstubAllGlobals()
})

it('keeps the status check disabled outside Windows and Linux', () => {
  const check = vi.fn()
  vi.stubGlobal('jarvis', { platform: 'darwin', checkAntigravityLogin: check })
  render(<AntigravityCard />)
  const button = screen.getByRole('button', { name: /choose cli and check sign-in/i })
  expect(button).toBeDisabled()
  expect(check).not.toHaveBeenCalled()
})

it('enables the status check on Linux and explains sign-in outside JARVIS', async () => {
  const check = vi.fn(async () => ({ kind: 'signed-out' as const }))
  vi.stubGlobal('jarvis', { platform: 'linux', checkAntigravityLogin: check })
  const user = userEvent.setup()
  render(<AntigravityCard />)

  expect(screen.getByText('Powered by Antigravity')).toBeInTheDocument()
  expect(screen.getByText(/install the official.*cli/i)).toBeInTheDocument()
  expect(screen.getByText(/AI accounts card/i)).toBeInTheDocument()
  expect(screen.getByText('agy login')).toBeInTheDocument()
  expect(screen.getByText(/browser oauth/i)).toBeInTheDocument()
  expect(screen.getByText(/operating system keyring/i)).toBeInTheDocument()
  expect(screen.getByText(/never entered in jarvis/i)).toBeInTheDocument()
  expect(screen.getByText(/ubuntu/i)).toBeInTheDocument()

  const button = screen.getByRole('button', { name: /choose cli and check sign-in/i })
  expect(button).toBeEnabled()
  await user.click(button)
  expect(check).toHaveBeenCalledExactlyOnceWith()
  expect(await screen.findByRole('status')).toHaveTextContent(/reported signed out/i)
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
})

it('reports the selected CLI status without exposing a prompt or study data', async () => {
  const check = vi.fn(async () => ({ kind: 'signed-in' as const }))
  vi.stubGlobal('jarvis', { platform: 'win32', checkAntigravityLogin: check })
  const user = userEvent.setup()
  render(<AntigravityCard />)

  await user.click(screen.getByRole('button', { name: /choose cli and check sign-in/i }))

  expect(check).toHaveBeenCalledExactlyOnceWith()
  expect(await screen.findByRole('status')).toHaveTextContent(/reported signed in/i)
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
})

it('fails closed when the native status check rejects', async () => {
  const check = vi.fn(async () => {
    throw new Error('native unavailable')
  })
  vi.stubGlobal('jarvis', { platform: 'win32', checkAntigravityLogin: check })
  const user = userEvent.setup()
  render(<AntigravityCard />)

  await user.click(screen.getByRole('button', { name: /choose cli and check sign-in/i }))

  expect(await screen.findByRole('status')).toHaveTextContent(/status could not be checked/i)
})
