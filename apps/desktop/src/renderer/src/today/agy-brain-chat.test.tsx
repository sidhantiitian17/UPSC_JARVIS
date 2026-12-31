import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { AgyBrainChat } from './agy-brain-chat'

afterEach(() => {
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

it('not connected leaves prompt disabled and does not ask automatically', async () => {
  const ask = vi.fn()
  ;(window as unknown as { jarvis: unknown }).jarvis = {
    agyBrain: { status: async () => ({ kind: 'not_connected' }), ask }
  }
  const user = userEvent.setup()
  render(<AgyBrainChat />)
  await user.click(screen.getByRole('button', { name: 'Open Antigravity study brain' }))
  expect(screen.getByText('Powered by Antigravity')).toBeInTheDocument()
  expect(screen.getByText(/not connected/i)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Ask Antigravity' })).toBeDisabled()
  expect(ask).not.toHaveBeenCalled()
})

it('explicit consent returns text and cancelled response is discarded', async () => {
  let resolve: (result: unknown) => void = () => undefined
  const ask = vi.fn<
    (request: { requestId: string; question: string; approved: true }) => Promise<{
      kind: string
      text: string
    }>
  >(async () => ({
    kind: 'answer',
    text: 'Review first.'
  }))
  const cancel = vi.fn(async () => true)
  ;(window as unknown as { jarvis: unknown }).jarvis = {
    agyBrain: { status: async () => ({ kind: 'ready' }), ask, cancel }
  }
  const user = userEvent.setup()
  render(<AgyBrainChat />)
  await user.click(screen.getByRole('button', { name: 'Open Antigravity study brain' }))
  await user.type(screen.getByLabelText('Antigravity study question'), 'What next?')
  const button = screen.getByRole('button', { name: 'Ask Antigravity' })
  expect(button).toBeDisabled()
  await user.click(screen.getByRole('checkbox'))
  await user.click(button)
  expect(await screen.findByText('Review first.')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Read this reply with speech' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Generate speech' })).not.toBeInTheDocument()
  expect(ask).toHaveBeenCalledWith({
    requestId: expect.stringMatching(/^[a-f0-9]{32}$/),
    question: 'What next?',
    approved: true
  })
  expect(button).toBeDisabled()
  await user.click(screen.getByRole('checkbox'))
  ask.mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolve = r
      }) as never
  )
  await user.click(button)
  await user.click(await screen.findByRole('button', { name: 'Cancel Antigravity reply' }))
  const id = ask.mock.calls[1][0].requestId
  expect(cancel).toHaveBeenCalledWith(id)
  await act(async () => {
    resolve({ kind: 'answer', text: 'Late answer' })
  })
  expect(screen.queryByText('Late answer')).not.toBeInTheDocument()
})

it('invalid slash commands are routed locally even while Antigravity is not connected', async () => {
  const ask = vi.fn()
  const customize = vi.fn()
  ;(window as unknown as { jarvis: unknown }).jarvis = {
    agyBrain: { status: async () => ({ kind: 'not_connected' }), ask }
  }
  const user = userEvent.setup()
  render(<AgyBrainChat onCustomize={customize} />)
  await user.click(screen.getByRole('button', { name: 'Open Antigravity study brain' }))
  await user.type(screen.getByLabelText('Antigravity study question'), '/arbitrary command')
  await user.click(screen.getByRole('button', { name: 'Preview local command' }))
  expect(customize).toHaveBeenCalledExactlyOnceWith('/arbitrary command')
  expect(ask).not.toHaveBeenCalled()
})
