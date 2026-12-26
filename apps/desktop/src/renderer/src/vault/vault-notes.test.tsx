import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import VaultDueDates from './vault-due-dates'
import { VaultNotes } from './vault-notes'

afterEach(() => vi.unstubAllGlobals())

it('updates the notes only on request and shows what was left alone', async () => {
  const api = vi.fn(async () => ({
    status: 200,
    body: { written: 3, unchanged: 700, left: 1, reasons: ['JARVIS/Topics/T.md: You changed it'] }
  }))
  vi.stubGlobal('jarvis', { api })
  const view = render(<VaultNotes configured={false} />)
  expect(screen.getByRole('button', { name: 'Update vault notes' })).toBeDisabled()
  view.rerender(<VaultNotes configured />)
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Update vault notes' }))
  expect(await screen.findByRole('status')).toHaveTextContent(
    '3 written · 700 unchanged · 1 left as they were'
  )
  expect(screen.getByText('JARVIS/Topics/T.md: You changed it')).toBeInTheDocument()
  expect(api).toHaveBeenCalledExactlyOnceWith({ method: 'POST', path: '/vault/notes' })
})

it('says why the notes could not be updated', async () => {
  vi.stubGlobal('jarvis', {
    api: async () => ({ status: 409, body: { detail: 'The vault folder does not exist.' } })
  })
  render(<VaultNotes configured />)
  fireEvent.click(screen.getByRole('button', { name: 'Update vault notes' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('The vault folder does not exist.')
})

it('refreshes due dates when the owner leaves the app or the screen, and survives a failure', () => {
  const api = vi.fn(async () => {
    throw new Error('offline')
  })
  vi.stubGlobal('jarvis', { api })
  const view = render(<VaultDueDates />)
  expect(api).not.toHaveBeenCalled()
  fireEvent.blur(window)
  expect(api).toHaveBeenCalledTimes(1)
  view.unmount()
  expect(api).toHaveBeenCalledTimes(2)
  expect(api).toHaveBeenLastCalledWith({ method: 'POST', path: '/vault/due-dates' })
  fireEvent.blur(window)
  expect(api).toHaveBeenCalledTimes(2)
})
