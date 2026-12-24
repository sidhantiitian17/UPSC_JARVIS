import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { BatchTagCard } from './batch-tag-card'

afterEach(() => {
  Reflect.deleteProperty(window, 'jarvis')
})

function mockApi(status: number, body: unknown): ReturnType<typeof vi.fn> {
  const api = vi.fn(async () => ({ status, body }))
  Object.assign(window, { jarvis: { api } })
  return api
}

const button = (): HTMLElement =>
  screen.getByRole('button', { name: 'Suggest tags for untagged questions' })

it('requests one batch only on click and reports the counts', async () => {
  const api = mockApi(200, {
    tagged: 20,
    skipped_no_text: 4,
    already_tagged: 6,
    remaining: 90
  })
  render(<BatchTagCard />)
  expect(screen.getByText(/count only after you accept them/i)).toBeInTheDocument()
  expect(api).not.toHaveBeenCalled()
  await userEvent.click(button())
  expect(api).toHaveBeenCalledWith({
    method: 'POST',
    path: '/pyq/suggest-tags',
    body: { limit: 20 }
  })
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Checked 20 questions in this batch. 90 more were waiting. 6 already had tags and 4 have no text.'
  )
})

it('shows the server message when the batch fails', async () => {
  mockApi(503, { detail: 'Local database is busy.' })
  render(<BatchTagCard />)
  await userEvent.click(button())
  expect(await screen.findByRole('alert')).toHaveTextContent('Local database is busy.')
  expect(button()).toBeEnabled()
})
