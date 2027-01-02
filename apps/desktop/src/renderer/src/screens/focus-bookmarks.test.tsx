import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { FocusBookmarks } from './focus-bookmarks'
import { PRESET_BOOKMARKS, isBookmarkable } from './focus-bookmarks-data'
import { LocaleProvider } from '../i18n/locale-context'

afterEach(() => localStorage.clear())

function show(currentUrl = '', onOpen = vi.fn()): ReturnType<typeof vi.fn> {
  render(
    <LocaleProvider locale="en">
      <FocusBookmarks currentUrl={currentUrl} onOpen={onOpen} />
    </LocaleProvider>
  )
  return onOpen
}

it('opens preset UPSC sites in one click', () => {
  const onOpen = show()
  for (const name of ['UPSC', 'PIB', 'NCERT', 'PRS Legislative', 'India Code', 'e-Gazette'])
    expect(screen.getByRole('button', { name })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'UPSC' }))
  expect(onOpen).toHaveBeenCalledWith('https://upsc.gov.in')
  expect(PRESET_BOOKMARKS.length).toBeGreaterThanOrEqual(7)
})

it('saves, persists and removes an owner bookmark', () => {
  show('https://www.thehindu.com/news/national')
  fireEvent.click(screen.getByRole('button', { name: /save bookmark/i }))
  expect(screen.getByRole('button', { name: 'thehindu.com' })).toBeTruthy()
  expect(localStorage.getItem('jarvis.focus-bookmarks')).toContain('thehindu.com')
  fireEvent.click(screen.getByRole('button', { name: /remove bookmark thehindu/i }))
  expect(screen.queryByRole('button', { name: 'thehindu.com' })).toBeNull()
  expect(localStorage.getItem('jarvis.focus-bookmarks')).toBeNull()
})

it('only public HTTPS URLs are bookmarkable', () => {
  expect(isBookmarkable('https://upsc.gov.in')).toBe(true)
  expect(isBookmarkable('http://upsc.gov.in')).toBe(false)
  expect(isBookmarkable('https://user:pass@upsc.gov.in')).toBe(false)
  expect(isBookmarkable('https://upsc.gov.in:8443')).toBe(false)
  expect(isBookmarkable('not a url')).toBe(false)
  show('http://example.com')
  expect(
    (screen.getByRole('button', { name: /save bookmark/i }) as HTMLButtonElement).disabled
  ).toBe(true)
})
