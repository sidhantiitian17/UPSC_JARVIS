import { act, render, renderHook, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { LookBackdrop } from './look-backdrop'
import { showLookPictures, useLookPictures } from './use-look-pictures'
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

it('stands behind every screen, and is only a quiet light for one question or without distractions', () => {
  expect(backdrop('/today')).toHaveAttribute('data-on', 'today')
  for (const path of ['/syllabus', '/study', '/browser', '/pyq', '/settings'])
    expect(backdrop(path)).toHaveAttribute('data-on', 'work')
  // The Agent chat has the whole picture behind it, even in distraction-free mode.
  expect(backdrop('/agent')).toHaveAttribute('data-on', 'chat')
  expect(backdrop('/agent', true)).toHaveAttribute('data-on', 'chat')
  expect(backdrop('/pyq/question/4')).toHaveAttribute('data-on', 'quiet')
  expect(backdrop('/today', true)).toHaveAttribute('data-on', 'quiet')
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

it('takes pictures that arrive while the app runs, when the window comes to the front', async () => {
  const emblem = 'data:image/svg+xml;base64,PHN2Zy8+'
  const jpg = 'data:image/jpeg;base64,/9j/4A=='
  const pictures = vi.fn(async () => ({}))
  ;(window as unknown as { jarvis: unknown }).jarvis = { ext: { look: { pictures } } }
  renderHook(() => useLookPictures())
  await waitFor(() => expect(pictures).toHaveBeenCalledTimes(1))
  expect(root).not.toHaveAttribute('data-pictures')
  pictures.mockResolvedValue({ emblem, kaanch: jpg, graphite: jpg })
  act(() => void window.dispatchEvent(new Event('focus')))
  await waitFor(() => expect(root.dataset.pictures).toBe('emblem kaanch graphite'))
  act(() => void window.dispatchEvent(new Event('focus')))
  expect(pictures).toHaveBeenCalledTimes(2) // all there: nothing more to read
})
