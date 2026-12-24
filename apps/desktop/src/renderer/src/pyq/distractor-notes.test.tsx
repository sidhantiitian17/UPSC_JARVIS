import { render, screen, fireEvent } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { DistractorNotes } from './distractor-notes'
afterEach(() => {
  Reflect.deleteProperty(window, 'jarvis')
})
it('opens private reasons only on request, and saves explicit exact-version edits', async () => {
  const initial = {
    revision: 'a'.repeat(64),
    version: 0,
    options: [{ choice: 'a', text: 'Example', note: '' }]
  }
  const api = vi.fn(async () => ({ status: 200, body: initial }))
  Object.defineProperty(window, 'jarvis', { configurable: true, value: { api } })
  render(<DistractorNotes attemptId="synthetic" />)
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Open private distractor notes' }))
  fireEvent.change(await screen.findByLabelText('A. Example'), { target: { value: 'My reason' } })
  const save = screen.getByRole('button', { name: 'Save my reasons' })
  expect(save).toBeDisabled()
  fireEvent.click(screen.getByLabelText('These are my own reasons'))
  fireEvent.click(save)
  expect(api).toHaveBeenLastCalledWith({
    method: 'PUT',
    path: '/pyq/practice/synthetic/distractors',
    body: { version: 0, revision: initial.revision, notes: { a: 'My reason' }, confirmed: true }
  })
})
