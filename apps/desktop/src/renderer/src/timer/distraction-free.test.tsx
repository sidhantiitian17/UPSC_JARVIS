import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Shell } from '../Shell'
import { useDistractionFree } from './distraction-free'

describe('distraction-free mode', () => {
  it('hides the sidebar and Escape always brings it back', async () => {
    render(
      <MemoryRouter>
        <Shell />
      </MemoryRouter>
    )
    await userEvent.click(screen.getByRole('button', { name: 'Distraction-free mode' }))
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /leave distraction-free/i })).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.getByRole('navigation')).toBeInTheDocument()
  })

  it('exits full screen that only engages after the owner already left', async () => {
    let engage: () => void = () => undefined
    const request = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          engage = () => {
            Object.defineProperty(document, 'fullscreenElement', {
              configurable: true,
              get: () => document.documentElement
            })
            resolve()
          }
        })
    )
    const exit = vi.fn(async () => undefined)
    Object.defineProperty(document.documentElement, 'requestFullscreen', {
      configurable: true,
      value: request
    })
    Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exit })
    try {
      const { result } = renderHook(() => useDistractionFree())
      act(() => result.current.enter())
      expect(result.current.active).toBe(true)
      // Leave before the browser has actually entered full screen.
      act(() => result.current.leave())
      expect(result.current.active).toBe(false)
      expect(exit).not.toHaveBeenCalled()
      await act(async () => engage())
      expect(exit).toHaveBeenCalledTimes(1)
    } finally {
      Reflect.deleteProperty(document, 'fullscreenElement')
      Reflect.deleteProperty(document, 'exitFullscreen')
      Reflect.deleteProperty(document.documentElement, 'requestFullscreen')
    }
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })
})
