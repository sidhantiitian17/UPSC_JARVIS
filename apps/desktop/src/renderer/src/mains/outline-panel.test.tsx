import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { OutlinePanel } from './outline-panel'
import { api } from '../api/client'

vi.mock('../api/client', () => ({ api: vi.fn(), ApiError: class extends Error {} }))

describe('private specialty outline', () => {
  it('saves an explicitly authorized manual outline without scoring', async () => {
    const fields = [{ id: 'directive', label: 'Question directive' }]
    vi.mocked(api).mockImplementation(async (method, path, body) => {
      if (method === 'GET') return { mode: 'sociology', fields, draft: null }
      expect(path).toBe('/mains/outlines/sociology')
      expect(body).toEqual({
        record_id: null,
        revision: null,
        prompt: 'Invented question',
        notes: { directive: 'Compare' },
        confirm: true,
        private_use: true
      })
      return {
        record_id: 'draft',
        revision: 0,
        prompt: 'Invented question',
        notes: { directive: 'Compare' }
      }
    })
    const user = userEvent.setup()
    render(<OutlinePanel />)
    await user.click(screen.getByText('Specialty outline workshop'))
    await user.type(await screen.findByLabelText('Practice question'), 'Invented question')
    await user.type(screen.getByLabelText('Question directive'), 'Compare')
    expect(screen.getByRole('button', { name: 'Save private outline' })).toBeDisabled()
    await user.click(screen.getByRole('checkbox', { name: /private use/ }))
    await user.click(screen.getByRole('button', { name: 'Save private outline' }))
    await waitFor(() => expect(screen.getByText('Private outline saved.')).toBeVisible())
    expect(screen.getByText(/No marks or XP/)).toBeVisible()
  })
  it('keeps unsaved text after a rejected update and prevents silent mode switching', async () => {
    const draft = { record_id: 'existing', revision: 1, prompt: 'Original', notes: {} }
    vi.mocked(api).mockReset()
    vi.mocked(api).mockImplementation(async (method) => {
      if (method === 'GET')
        return {
          mode: 'sociology',
          fields: [{ id: 'directive', label: 'Question directive' }],
          draft
        }
      throw new Error('stale')
    })
    const user = userEvent.setup()
    render(<OutlinePanel />)
    await user.click(screen.getByText('Specialty outline workshop'))
    const prompt = await screen.findByLabelText('Practice question')
    await user.clear(prompt)
    await user.type(prompt, 'Unsaved replacement')
    expect(screen.getByLabelText('Practice specialty')).toBeDisabled()
    await user.click(screen.getByRole('checkbox', { name: /private use/ }))
    await user.click(screen.getByRole('button', { name: 'Save private outline' }))
    await screen.findByText(/Your text stays here/)
    expect(prompt).toHaveValue('Unsaved replacement')
    await user.click(screen.getByRole('button', { name: 'Discard unsaved edits' }))
    expect(prompt).toHaveValue('Original')
    expect(screen.getByLabelText('Practice specialty')).not.toBeDisabled()
  })
})

it('starts only after a format and an explicit click; does not POST dirty edits', async () => {
  const draft = { record_id: 'selected', revision: 3, prompt: 'Saved prompt', notes: {} }
  const attempt = { id: 71 }
  const onAttempt = vi.fn()
  vi.mocked(api).mockReset()
  vi.mocked(api).mockImplementation(async (method) =>
    method === 'GET' ? { mode: 'sociology', fields: [], draft } : attempt
  )
  const user = userEvent.setup()
  render(<OutlinePanel onAttempt={onAttempt} />)
  await user.click(screen.getByText('Specialty outline workshop'))
  const prompt = await screen.findByLabelText('Practice question')
  const start = screen.getByRole('button', { name: 'Start timed practice' })
  expect(start).toBeDisabled()
  await user.selectOptions(screen.getByLabelText('Timed practice format'), '15')
  expect(api).toHaveBeenCalledTimes(1)
  await user.type(prompt, ' changed')
  expect(start).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Discard unsaved edits' }))
  await user.click(start)
  expect(api).toHaveBeenLastCalledWith('POST', '/mains/outlines/sociology/practice', {
    record_id: 'selected',
    revision: 3,
    marks: 15
  })
  expect(onAttempt).toHaveBeenCalledWith(attempt)
})

it('keeps unsaved prose across notes, requires explicit discard to switch topics, and never saves prose', async () => {
  vi.mocked(api).mockReset()
  vi.mocked(api).mockImplementation(async (method, path) => {
    if (method === 'PUT')
      return {
        record_id: 'first-essay',
        revision: 1,
        prompt: 'First essay topic',
        notes: { thesis: 'Refined argument' }
      }
    if (method !== 'GET') throw Error('Unexpected request')
    return {
      mode: path.endsWith('/essay') ? 'essay' : 'sociology',
      fields: [{ id: 'thesis', label: 'Own thesis notes' }],
      draft: null
    }
  })
  const user = userEvent.setup({ delay: null })
  render(<OutlinePanel onAttempt={vi.fn()} />)
  await user.click(screen.getByText('Specialty outline workshop'))
  await screen.findByLabelText('Practice question')
  await user.selectOptions(screen.getByLabelText('Practice specialty'), 'essay')
  await user.type(await screen.findByLabelText('Practice question'), 'First essay topic')
  await user.type(screen.getByLabelText('Essay draft', { exact: true }), 'Draft text')
  await user.type(screen.getByLabelText('Essay rewrite'), 'Rewrite text')
  await user.type(screen.getByLabelText('Own thesis notes'), 'Refined argument')
  expect(screen.getByLabelText('Essay draft', { exact: true })).toHaveValue('Draft text')
  expect(screen.getByLabelText('Essay rewrite')).toHaveValue('Rewrite text')
  expect(api).toHaveBeenCalledTimes(2)
  expect(screen.getByLabelText('Practice question')).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Discard unsaved edits' })).toBeDisabled()
  await user.click(screen.getByRole('checkbox', { name: /private use/ }))
  await user.click(screen.getByRole('button', { name: 'Save private outline' }))
  await screen.findByText('Private outline saved.')
  expect(api).toHaveBeenLastCalledWith('PUT', '/mains/outlines/essay', {
    record_id: null,
    revision: null,
    prompt: 'First essay topic',
    notes: { thesis: 'Refined argument' },
    confirm: true,
    private_use: true
  })
  expect(screen.getByLabelText('Essay draft', { exact: true })).toHaveValue('Draft text')
  expect(screen.getByLabelText('Essay rewrite')).toHaveValue('Rewrite text')
  expect(screen.getByLabelText('Practice specialty')).toBeDisabled()
  expect(screen.getByLabelText('Timed practice format')).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Remove saved outline' })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Discard essay draft and rewrite' }))
  expect(api).toHaveBeenCalledTimes(3)
  expect(screen.getByLabelText('Practice specialty')).toBeEnabled()
  expect(screen.getByLabelText('Timed practice format')).toBeEnabled()
  await user.clear(screen.getByLabelText('Practice question'))
  await user.type(screen.getByLabelText('Practice question'), 'Different essay topic')
  expect(screen.getByLabelText('Essay draft', { exact: true })).toHaveValue('')
  expect(screen.getByLabelText('Essay rewrite')).toHaveValue('')
})
