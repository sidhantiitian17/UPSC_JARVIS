import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ThemeDesign } from './theme-design'

const { getProgress } = vi.hoisted(() => ({ getProgress: vi.fn() }))
vi.mock('../api/client', () => ({ getProgress }))
afterEach(() => vi.resetAllMocks())

it('fills an earned accent only in the draft, preserves font, and requires preview', async () => {
  getProgress.mockResolvedValue({ level: 2 })
  const onPreview = vi.fn()
  render(<ThemeDesign theme={null} busy={false} onPreview={onPreview} />)
  expect(getProgress).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('Theme mode'), { target: { value: 'dark' } })
  fireEvent.change(screen.getByLabelText('Local font'), { target: { value: 'mono' } })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Check unlocked accents' }))
  })
  fireEvent.click(screen.getByRole('button', { name: 'Jade' }))
  expect(screen.getByRole('button', { name: 'Sunrise (level 3)' })).toBeDisabled()
  expect(onPreview).not.toHaveBeenCalled()
  fireEvent.submit(screen.getByLabelText('Theme mode').closest('form')!)
  expect(onPreview).toHaveBeenCalledWith(
    expect.objectContaining({
      mode: 'custom',
      font: 'mono',
      accent: '#70CBA9'
    })
  )
})
