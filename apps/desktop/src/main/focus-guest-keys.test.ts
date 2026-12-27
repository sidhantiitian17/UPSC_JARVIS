import { expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { onFocusKeys } from './focus-guest'

vi.mock('electron', () => ({ app: {}, session: {} }))
vi.mock('./focus-ads', () => ({ adFilter: vi.fn() }))

it('relays only Escape and a non-repeated F11, and prevents only F11 native handling', () => {
  const on = vi.fn()
  const escape = vi.fn()
  const toggle = vi.fn()
  onFocusKeys({ on } as unknown as WebContents, escape, toggle)
  expect(on).toHaveBeenCalledTimes(1)
  expect(on.mock.calls[0][0]).toBe('before-input-event')
  const handle = on.mock.calls[0][1] as (
    event: { preventDefault: () => void },
    input: { type: 'keyDown' | 'keyUp'; key: string; isAutoRepeat?: boolean }
  ) => void
  const event = { preventDefault: vi.fn() }
  handle(event, { type: 'keyDown', key: 'Escape' })
  expect(escape).toHaveBeenCalledTimes(1)
  expect(event.preventDefault).not.toHaveBeenCalled()
  handle(event, { type: 'keyUp', key: 'F11' })
  handle(event, { type: 'keyDown', key: 'Enter' })
  expect(toggle).not.toHaveBeenCalled()
  expect(event.preventDefault).not.toHaveBeenCalled()
  handle(event, { type: 'keyDown', key: 'F11' })
  handle(event, { type: 'keyDown', key: 'F11', isAutoRepeat: true })
  expect(toggle).toHaveBeenCalledTimes(1)
  expect(event.preventDefault).toHaveBeenCalledTimes(2)
  expect(escape).toHaveBeenCalledTimes(1)
})
