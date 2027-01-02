import { useState } from 'react'
import { Button } from '../components/ui/button'
import { useBrowserCopy } from '../i18n/screens/browser-lecture'
import {
  PRESET_BOOKMARKS,
  isBookmarkable,
  loadBookmarks,
  saveBookmarks,
  type FocusBookmark
} from './focus-bookmarks-data'

export function FocusBookmarks({
  currentUrl,
  onOpen
}: {
  currentUrl: string
  onOpen: (url: string) => void
}): React.JSX.Element {
  const t = useBrowserCopy()
  const [mine, setMine] = useState<FocusBookmark[]>(loadBookmarks)
  const canSave =
    isBookmarkable(currentUrl) &&
    !PRESET_BOOKMARKS.some((b) => b.url === currentUrl.trim()) &&
    !mine.some((b) => b.url === currentUrl.trim())

  function add(): void {
    const url = currentUrl.trim()
    if (!isBookmarkable(url)) return
    const name = new URL(url).hostname.replace(/^www\./, '')
    const next = [...mine, { name, url }]
    setMine(next)
    saveBookmarks(next)
  }

  function remove(url: string): void {
    const next = mine.filter((b) => b.url !== url)
    setMine(next)
    saveBookmarks(next)
  }

  return (
    <div className="flex flex-wrap items-center gap-2" aria-label={t('bookmarks')}>
      <span className="text-sm font-medium">{t('bookmarks')}</span>
      {PRESET_BOOKMARKS.map((bookmark) => (
        <Button key={bookmark.url} onClick={() => onOpen(bookmark.url)}>
          {bookmark.name}
        </Button>
      ))}
      {mine.map((bookmark) => (
        <span key={bookmark.url} className="inline-flex items-center gap-1">
          <Button onClick={() => onOpen(bookmark.url)}>{bookmark.name}</Button>
          <Button
            aria-label={t('removeBookmark', { name: bookmark.name })}
            onClick={() => remove(bookmark.url)}
          >
            ×
          </Button>
        </span>
      ))}
      <Button disabled={!canSave} onClick={add}>
        {t('saveBookmark')}
      </Button>
    </div>
  )
}
