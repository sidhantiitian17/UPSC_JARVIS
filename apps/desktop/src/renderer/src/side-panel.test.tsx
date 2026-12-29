import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LocaleProvider } from './i18n/locale-context'
import { Shell } from './Shell'
import { TimerProvider } from './timer/timer-context'
import { TIMER_KEY } from './timer/timer-persist'
import { SIDE_PANEL_KEY } from './use-side-panel'

const show = (): ReturnType<typeof render> =>
  render(
    <MemoryRouter>
      <TimerProvider>
        <Shell />
      </TimerProvider>
    </MemoryRouter>
  )
const hide = (): HTMLElement => screen.getByRole('button', { name: 'Hide side panel' })

afterEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('side panel button (specs/side-panel.feature)', () => {
  it('hides the panel and brings it back from the keyboard, keeping the focus', async () => {
    show()
    expect(hide()).toHaveAttribute('aria-expanded', 'true')
    act(() => hide().focus())
    await userEvent.keyboard('{Enter}')
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    const back = screen.getByRole('button', { name: 'Show side panel' })
    expect(back).toHaveFocus()
    expect(back).toHaveAttribute('aria-expanded', 'false')
    await userEvent.keyboard(' ')
    expect(screen.getByRole('navigation')).toBeInTheDocument()
    expect(hide()).toHaveFocus()
  })

  it('remembers the choice after a restart', async () => {
    const first = show()
    await userEvent.click(hide())
    first.unmount()
    const second = show()
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Show side panel' }))
    second.unmount()
    show()
    expect(screen.getByRole('navigation')).toBeInTheDocument()
  })

  it('asks for each choice to be written to disk at once, and goes on when that fails', async () => {
    const now = vi.fn().mockRejectedValue(new Error('no'))
    vi.stubGlobal('jarvis', { ext: { 'keep-choices': { now } } })
    show()
    await userEvent.click(hide())
    await userEvent.click(screen.getByRole('button', { name: 'Show side panel' }))
    expect(now).toHaveBeenCalledTimes(2)
    expect(hide()).toBeInTheDocument()
  })

  it('still works where nothing can be stored', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full')
    })
    show()
    await userEvent.click(hide())
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
  })

  it('keeps a running timer in sight while the panel is hidden', () => {
    localStorage.setItem(SIDE_PANEL_KEY, '1')
    const now = Date.now()
    localStorage.setItem(
      TIMER_KEY,
      JSON.stringify({
        savedAt: now,
        state: {
          status: 'running',
          kind: 'focus',
          totalMs: 60_000,
          endsAt: now + 60_000,
          segmentStart: now,
          bankedMs: 0
        }
      })
    )
    show()
    expect(screen.getAllByRole('timer')).toHaveLength(1)
    // It takes its own row, so it cannot lie over a screen's buttons.
    const chip = screen.getByRole('timer')
    expect(chip.closest('.fixed')).toBeNull()
    expect(chip.closest('.shell-timer-row')).not.toBeNull()
    expect(screen.getByRole('main')).not.toContainElement(chip)
  })

  it('leaves distraction-free mode as it was, and the panel as the owner left it', async () => {
    show()
    await userEvent.click(screen.getByRole('button', { name: 'Distraction-free mode' }))
    expect(screen.queryByRole('button', { name: /side panel/ })).not.toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(screen.getByRole('navigation')).toBeInTheDocument()
    expect(localStorage.getItem(SIDE_PANEL_KEY)).toBeNull()
  })

  it('says it in Hindi too', () => {
    render(
      <LocaleProvider locale="hi">
        <MemoryRouter>
          <Shell />
        </MemoryRouter>
      </LocaleProvider>
    )
    expect(screen.getByRole('button', { name: 'साइड पैनल छिपाएँ' })).toBeInTheDocument()
  })
})
