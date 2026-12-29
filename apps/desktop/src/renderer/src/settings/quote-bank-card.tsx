import { useLocale } from '../i18n/locale-context'
import {
  SETTINGS_RESIDUAL_MESSAGES,
  type SettingsResidualKey
} from '../i18n/screens/settings-residual'
import { screenText } from '../i18n/screens/types'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { QuotePopup, type QuoteApiItem } from '../quotes/quote-popup'

export function QuoteBankCard(): React.JSX.Element {
  const { locale } = useLocale()
  const copy = (key: SettingsResidualKey, vars?: Record<string, string | number>): string =>
    screenText(SETTINGS_RESIDUAL_MESSAGES, locale, key, vars)
  const [entries, setEntries] = useState<QuoteApiItem[]>([])
  const [text, setText] = useState('')
  const [author, setAuthor] = useState('')
  const [sourceTitle, setSourceTitle] = useState('')
  const [citation, setCitation] = useState('')
  const [basis, setBasis] = useState('')
  const [excerpt, setExcerpt] = useState('')
  const [error, setError] = useState<SettingsResidualKey | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)

  const load = useCallback(async (): Promise<void> => {
    try {
      const data = await api<QuoteApiItem[]>('GET', '/quotes')
      setEntries(Array.isArray(data) ? data : [])
    } catch {
      setError('quoteLoadError')
    }
  }, [])

  useEffect(() => {
    let alive = true
    api<QuoteApiItem[]>('GET', '/quotes')
      .then((data) => {
        if (alive) setEntries(Array.isArray(data) ? data : [])
      })
      .catch(() => {
        if (alive) setError('quoteLoadError')
      })
    return () => {
      alive = false
    }
  }, [])

  const handleAdd = async (): Promise<void> => {
    if (
      !text.trim() ||
      !author.trim() ||
      !sourceTitle.trim() ||
      !citation.trim() ||
      !basis.trim() ||
      !excerpt.trim()
    ) {
      setError('quoteRequired')
      return
    }
    if (!excerpt.includes(text)) {
      setError('quoteExact')
      return
    }
    const id = `quote-${Date.now()}-${entries.length}`
    try {
      await api<QuoteApiItem>('POST', '/quotes', {
        id,
        text,
        author,
        source_title: sourceTitle,
        citation,
        public_domain_basis: basis,
        source_excerpt: excerpt
      })
      setError(null)
      setText('')
      setAuthor('')
      setSourceTitle('')
      setCitation('')
      setBasis('')
      setExcerpt('')
      setRefreshKey((k) => k + 1)
      await load()
    } catch {
      setError('quoteSaveError')
    }
  }

  const toggleVerify = async (id: string, confirmed: boolean): Promise<void> => {
    try {
      await api<QuoteApiItem>('PUT', `/quotes/${encodeURIComponent(id)}/verify`, { confirmed })
      setError(null)
      setRefreshKey((k) => k + 1)
      await load()
    } catch {
      setError('quoteVerifyError')
    }
  }

  const handleDelete = async (id: string): Promise<void> => {
    try {
      await api<void>('DELETE', `/quotes/${encodeURIComponent(id)}`)
      setError(null)
      setRefreshKey((k) => k + 1)
      await load()
    } catch {
      setError('quoteDeleteError')
    }
  }

  const verifiedCount = entries.filter((item) => item.owner_verified).length

  return (
    <Card className="space-y-3" aria-label={copy('quoteAria')}>
      <div>
        <h2 className="text-lg font-semibold">{copy('quoteHeading')}</h2>
        <p className="text-sm text-muted">{copy('quoteBody', { count: verifiedCount })}</p>
      </div>
      <QuotePopup key={refreshKey} />
      <div className="grid gap-2 sm:grid-cols-2">
        <input
          aria-label={copy('quoteText')}
          placeholder={copy('quoteTextPlaceholder')}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="min-h-10 rounded-lg border border-line bg-app-bg px-3 text-sm"
        />
        <input
          aria-label={copy('quoteAuthor')}
          placeholder={copy('quoteAuthorPlaceholder')}
          value={author}
          onChange={(e) => setAuthor(e.target.value)}
          className="min-h-10 rounded-lg border border-line bg-app-bg px-3 text-sm"
        />
        <input
          aria-label={copy('quoteTitle')}
          placeholder={copy('quoteTitle')}
          value={sourceTitle}
          onChange={(e) => setSourceTitle(e.target.value)}
          className="min-h-10 rounded-lg border border-line bg-app-bg px-3 text-sm"
        />
        <input
          aria-label={copy('quoteCitation')}
          placeholder={copy('quoteCitationPlaceholder')}
          value={citation}
          onChange={(e) => setCitation(e.target.value)}
          className="min-h-10 rounded-lg border border-line bg-app-bg px-3 text-sm"
        />
        <input
          aria-label={copy('quoteBasis')}
          placeholder={copy('quoteBasis')}
          value={basis}
          onChange={(e) => setBasis(e.target.value)}
          className="min-h-10 rounded-lg border border-line bg-app-bg px-3 text-sm sm:col-span-2"
        />
        <textarea
          aria-label={copy('quoteExcerpt')}
          placeholder={copy('quoteExcerptPlaceholder')}
          value={excerpt}
          onChange={(e) => setExcerpt(e.target.value)}
          className="min-h-20 rounded-lg border border-line bg-app-bg p-3 text-sm sm:col-span-2"
        />
      </div>
      {error && <p className="text-sm text-red-500">{copy(error)}</p>}
      <Button onClick={() => void handleAdd()}>{copy('quoteAdd')}</Button>
      {entries.length > 0 && (
        <ul className="space-y-2 text-sm">
          {entries.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line p-2"
            >
              <div>
                <p>“{item.text}”</p>
                <p className="text-xs text-muted">
                  {item.author} — {item.source_title} ({item.citation}) ·{' '}
                  {copy(item.owner_verified ? 'quoteVerified' : 'quoteUnverified')}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button onClick={() => void toggleVerify(item.id, !item.owner_verified)}>
                  {copy(item.owner_verified ? 'quoteRevoke' : 'quoteVerify')}
                </Button>
                <Button onClick={() => void handleDelete(item.id)}>{copy('quoteDelete')}</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
