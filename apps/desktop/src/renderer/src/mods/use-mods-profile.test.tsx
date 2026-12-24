import { act, renderHook, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { useModsProfile } from './use-mods-profile'

vi.mock('../api/client', () => ({ api: vi.fn() }))

it('uses only approved closed enums and ignores older racing responses and proposal payloads', async () => {
  let oldResponse: (value: unknown) => void = () => {}
  const call = vi.mocked(api)
  call.mockReset()
  call.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        oldResponse = resolve
      })
  )
  call.mockResolvedValueOnce({
    profile: {
      today_priority: 'review-first',
      reader_default_zoom: '125',
      reader_density: 'compact',
      theme: null
    },
    pending: { profile: { today_priority: 'plan-first' } }
  })
  const { result } = renderHook(() => useModsProfile())
  expect(result.current.profile.today_priority).toBe('balanced')
  act(() => window.dispatchEvent(new Event('jarvis:mods-changed')))
  await waitFor(() => expect(result.current.profile.today_priority).toBe('review-first'))
  await act(async () =>
    oldResponse({
      profile: {
        today_priority: 'plan-first',
        reader_default_zoom: '100',
        reader_density: 'comfortable',
        theme: null
      }
    })
  )
  expect(result.current.profile.today_priority).toBe('review-first')
  call.mockResolvedValueOnce({
    profile: {
      today_priority: 'plan-first',
      reader_default_zoom: '200',
      reader_density: 'compact',
      theme: null
    }
  })
  act(() => window.dispatchEvent(new Event('jarvis:mods-changed')))
  await waitFor(() =>
    expect(result.current.profile).toEqual({
      today_priority: 'balanced',
      reader_default_zoom: 'fit',
      reader_density: 'comfortable'
    })
  )
  expect(call.mock.calls).toEqual([
    ['GET', '/mods'],
    ['GET', '/mods'],
    ['GET', '/mods']
  ])
})
