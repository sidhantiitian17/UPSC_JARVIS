import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Link, MemoryRouter } from 'react-router-dom'
import { LocaleProvider } from '../i18n/locale-context'
import { AppZoom } from './app-zoom'

function setup(path = '/today'): void {
  render(
    <LocaleProvider locale="en">
      <MemoryRouter initialEntries={[path]}>
        <AppZoom />
        <Link to="/Browser">Browser</Link>
        <Link to="/today">Today</Link>
        <div data-testid="surface">Surface</div>
        <input aria-label="Editable" />
        <div className="reader-screen" data-testid="reader">
          Reader
        </div>
      </MemoryRouter>
    </LocaleProvider>
  )
}
function zoom(): string {
  return document.documentElement.style.zoom
}
function wheel(target: Element, ctrlKey: boolean, deltaY: number): boolean {
  return fireEvent.wheel(target, { ctrlKey, deltaY, cancelable: true })
}
afterEach(() => {
  cleanup()
  document.documentElement.style.zoom = ''
})

describe('global owned app zoom', () => {
  it('zooms with Ctrl-wheel and conventional keyboard controls but preserves ordinary scroll', () => {
    setup()
    const surface = screen.getByTestId('surface')
    expect(wheel(surface, false, -90)).toBe(true)
    expect(zoom()).toBe('1')
    expect(wheel(surface, true, -90)).toBe(false)
    expect(zoom()).toBe('1.1')
    expect(wheel(surface, true, 90)).toBe(false)
    expect(zoom()).toBe('1')
    fireEvent.keyDown(surface, { ctrlKey: true, key: '=' })
    expect(zoom()).toBe('1.1')
    fireEvent.keyDown(surface, { ctrlKey: true, key: '0' })
    expect(zoom()).toBe('1')
  })
  it('clamps steps and leaves Reader and editable gestures alone', () => {
    setup()
    const surface = screen.getByTestId('surface')
    for (let i = 0; i < 20; i++) fireEvent.keyDown(surface, { ctrlKey: true, key: '+' })
    expect(zoom()).toBe('2')
    for (let i = 0; i < 20; i++) fireEvent.keyDown(surface, { ctrlKey: true, key: '-' })
    expect(zoom()).toBe('0.75')
    expect(wheel(screen.getByTestId('reader'), true, -90)).toBe(true)
    expect(wheel(screen.getByRole('textbox'), true, -90)).toBe(true)
    expect(zoom()).toBe('0.75')
  })
  it('resets before entering the native page even through a case-insensitive route', () => {
    setup()
    fireEvent.keyDown(screen.getByTestId('surface'), { ctrlKey: true, key: '+' })
    expect(zoom()).toBe('1.1')
    fireEvent.click(screen.getByText('Browser'))
    expect(zoom()).toBe('1')
    wheel(screen.getByTestId('surface'), true, -90)
    expect(zoom()).toBe('1')
    fireEvent.click(screen.getByText('Today'))
    expect(zoom()).toBe('1')
    fireEvent.keyDown(screen.getByTestId('surface'), { ctrlKey: true, shiftKey: true, key: '+' })
    expect(zoom()).toBe('1.1')
  })
  it('disables owned app zoom on the native Focus Browser route', () => {
    setup('/browser')
    expect(wheel(screen.getByTestId('surface'), true, -90)).toBe(false)
    expect(zoom()).toBe('1')
    expect(screen.getByRole('status')).toHaveTextContent(/Focus Browser/)
  })
})
