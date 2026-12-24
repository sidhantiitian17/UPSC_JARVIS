import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { CustomizationWorkOrderCard } from './customization-workorder-card'

it('requires a valid owner description and commit, sends only local preview, clears stale output', async () => {
  const base_commit = 'a'.repeat(40)
  const payload = { area: 'revision', requirement: 'Add a shortcut', base_commit }
  const result = {
    ...payload,
    branch: 'custom/revision-test',
    execution: 'manual-isolated-review-only',
    repository: 'https://github.com/sidhantiitian17/UPSC_JARVIS'
  }
  const api = vi.fn().mockResolvedValue({ status: 200, body: result })
  vi.stubGlobal('jarvis', { api })
  try {
    render(<CustomizationWorkOrderCard />)
    const button = screen.getByRole('button', { name: 'Prepare work order' })
    expect(button).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Customization area'), { target: { value: 'revision' } })
    fireEvent.change(screen.getByLabelText('Feature request'), {
      target: { value: payload.requirement }
    })
    fireEvent.change(screen.getByLabelText('Reviewed base commit'), { target: { value: 'main' } })
    expect(button).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Reviewed base commit'), {
      target: { value: base_commit }
    })
    await act(async () => {
      fireEvent.click(button)
    })
    const output = screen.getByLabelText('Copyable work order') as HTMLTextAreaElement
    expect(JSON.parse(output.value)).toEqual(result)
    expect(api).toHaveBeenCalledExactlyOnceWith({
      method: 'POST',
      path: '/study-agent/customization/preview',
      body: payload
    })
    fireEvent.change(screen.getByLabelText('Feature request'), { target: { value: 'New change' } })
    expect(screen.queryByLabelText('Copyable work order')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /execute|push|launch/i })).not.toBeInTheDocument()
  } finally {
    vi.unstubAllGlobals()
  }
})

it('does not resurrect a pending preview after input edit', async () => {
  let finish!: (value: { status: number; body: unknown }) => void
  const api = vi.fn(
    () =>
      new Promise<{ status: number; body: unknown }>((resolve) => {
        finish = resolve
      })
  )
  vi.stubGlobal('jarvis', { api })
  try {
    render(<CustomizationWorkOrderCard />)
    fireEvent.change(screen.getByLabelText('Feature request'), { target: { value: 'First' } })
    fireEvent.change(screen.getByLabelText('Reviewed base commit'), {
      target: { value: 'a'.repeat(40) }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Prepare work order' }))
    fireEvent.change(screen.getByLabelText('Feature request'), { target: { value: 'Second' } })
    await act(async () => {
      finish({ status: 200, body: { requirement: 'First' } })
    })
    expect(screen.queryByLabelText('Copyable work order')).not.toBeInTheDocument()
  } finally {
    vi.unstubAllGlobals()
  }
})
