export interface FocusBookmark {
  name: string
  url: string
}

/** Important official UPSC sites, one click away in the Focus Browser. */
export const PRESET_BOOKMARKS: FocusBookmark[] = [
  { name: 'UPSC', url: 'https://upsc.gov.in' },
  { name: 'PIB', url: 'https://pib.gov.in' },
  { name: 'NCERT', url: 'https://ncert.nic.in' },
  { name: 'PRS Legislative', url: 'https://prsindia.org' },
  { name: 'India Code', url: 'https://www.indiacode.nic.in' },
  { name: 'e-Gazette', url: 'https://egazette.nic.in' },
  { name: 'Economic Survey', url: 'https://www.indiabudget.gov.in/economicsurvey' },
  { name: 'NITI Aayog', url: 'https://www.niti.gov.in' }
]

const KEY = 'jarvis.focus-bookmarks'

export function loadBookmarks(): FocusBookmark[] {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is FocusBookmark =>
        !!item &&
        typeof item === 'object' &&
        typeof (item as FocusBookmark).name === 'string' &&
        typeof (item as FocusBookmark).url === 'string' &&
        isBookmarkable((item as FocusBookmark).url)
    )
  } catch {
    return []
  }
}

/** Same rule the focus browser enforces: public HTTPS, no credentials/port. */
export function isBookmarkable(raw: string): boolean {
  try {
    const url = new URL(raw.trim())
    return url.protocol === 'https:' && !url.username && !url.password && !url.port
  } catch {
    return false
  }
}

export function saveBookmarks(bookmarks: FocusBookmark[]): void {
  try {
    if (bookmarks.length) localStorage.setItem(KEY, JSON.stringify(bookmarks))
    else localStorage.removeItem(KEY)
  } catch {
    // Storage unavailable: bookmarks simply do not persist.
  }
}
