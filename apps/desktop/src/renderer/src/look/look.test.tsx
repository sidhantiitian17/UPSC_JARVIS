import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { LookBackdrop } from './look-backdrop'
import { showLookPictures } from './use-look-pictures'
import { WindowButtons } from './window-buttons'

const root = document.documentElement
const backdrop = (path: string, focused = false): Element | null => {
  const { container, unmount } = render(
    <MemoryRouter initialEntries={[path]}>
      <LookBackdrop focused={focused} />
    </MemoryRouter>
  )
  const found = container.querySelector('.look-backdrop')
  unmount()
  return found
}
afterEach(() => {
  showLookPictures(root, {})
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

it('stands behind Today, steps back on working screens and is gone while reading', () => {
  expect(backdrop('/today')).toHaveAttribute('data-on', 'today')
  expect(backdrop('/syllabus')).toHaveAttribute('data-on', 'work')
  for (const path of ['/study', '/browser', '/pyq/question/4']) expect(backdrop(path)).toBeNull()
  expect(backdrop('/today', true)).toBeNull()
})

it('uses only the pictures that are there, and only as pictures', () => {
  showLookPictures(root, {
    emblem: 'data:image/svg+xml;base64,PHN2Zy8+',
    kaanch: 'https://example.test/a.jpg'
  })
  expect(root.dataset.pictures).toBe('emblem')
  expect(root.style.getPropertyValue('--look-emblem')).toBe(
    'url("data:image/svg+xml;base64,PHN2Zy8+")'
  )
  expect(root.style.getPropertyValue('--look-kaanch')).toBe('')
  showLookPictures(root, {})
  expect(root).not.toHaveAttribute('data-pictures')
  expect(root.style.getPropertyValue('--look-emblem')).toBe('')
})

it('has three named window buttons that work from the keyboard', async () => {
  const press = vi.fn(async () => undefined)
  ;(window as unknown as { jarvis: unknown }).jarvis = { ext: { 'window-buttons': { press } } }
  render(<WindowButtons />)
  for (const name of ['Close', 'Minimise', 'Full size']) {
    await userEvent.tab()
    expect(screen.getByRole('button', { name })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
  }
  expect(press.mock.calls).toEqual([['close'], ['minimise'], ['full-size']])
})

it('draws no window buttons where the window has its own', () => {
  render(<WindowButtons />)
  expect(screen.queryByRole('group')).toBeNull()
})
