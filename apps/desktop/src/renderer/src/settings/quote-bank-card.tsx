import { useCallback, useEffect, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { QuotePopup, type QuoteApiItem } from '../quotes/quote-popup'

export function QuoteBankCard(): React.JSX.Element {
  const [entries, setEntries] = useState<QuoteApiItem[]>([])
  const [text, setText] = useState('')
  const [author, setAuthor] = useState('')
  const [sourceTitle, setSourceTitle] = useState('')
  const [citation, setCitation] = useState('')
  const [basis, setBasis] = useState('')
  const [excerpt, setExcerpt] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)

  const load = useCallback(async (): Promise<void> => {
    try {
      const data = await api<QuoteApiItem[]>('GET', '/quotes')
      setEntries(Array.isArray(data) ? data : [])
    } catch {
      setError('Could not load quotes from the local database.')
    }
  }, [])

  useEffect(() => {
    let alive = true
    api<QuoteApiItem[]>('GET', '/quotes')
      .then((data) => {
        if (alive) setEntries(Array.isArray(data) ? data : [])
      })
      .catch(() => {
        if (alive) setError('Could not load quotes from the local database.')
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
      setError('Fill all required citation and public-domain fields.')
      return
    }
    if (!excerpt.includes(text)) {
      setError('Quote must match the public-domain excerpt verbatim.')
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
      await load()
      setRefreshKey((k) => k + 1)
    } catch {
      setError('Could not save quote to the local database.')
    }
  }

  const toggleVerify = async (id: string, confirmed: boolean): Promise<void> => {
    try {
      await api<QuoteApiItem>('PUT', `/quotes/${encodeURIComponent(id)}/verify`, { confirmed })
      setError(null)
      await load()
      setRefreshKey((k) => k + 1)
    } catch {
      setError('Could not update verification status.')
    }
  }

  const handleDelete = async (id: string): Promise<void> => {
    try {
      await api<void>('DELETE', `/quotes/${encodeURIComponent(id)}`)
      setError(null)
      await load()
      setRefreshKey((k) => k + 1)
    } catch {
      setError('Could not delete quote.')
    }
  }

  const verifiedCount = entries.filter((item) => item.owner_verified).length

  return (
    <Card className="space-y-3" aria-label="Quote bank">
      <div>
        <h2 className="text-lg font-semibold">Verified quote bank</h2>
        <p className="text-sm text-muted">
          Quotes must match a public-domain excerpt verbatim with a citation. Popups show only
          owner-verified quotes ({verifiedCount} verified).
        </p>
      </div>
      <QuotePopup refreshKey={refreshKey} />
      <div className="grid gap-2 sm:grid-cols-2">
        <input
          aria-label="Quote text"
          placeholder="Exact quote text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="min-h-10 rounded-lg border border-line bg-app-bg px-3 text-sm"
        />
        <input
          aria-label="Quote author"
          placeholder="Author"
          value={author}
          onChange={(e) => setAuthor(e.target.value)}
          className="min-h-10 rounded-lg border border-line bg-app-bg px-3 text-sm"
        />
        <input
          aria-label="Source title"
          placeholder="Source title"
          value={sourceTitle}
          onChange={(e) => setSourceTitle(e.target.value)}
          className="min-h-10 rounded-lg border border-line bg-app-bg px-3 text-sm"
        />
        <input
          aria-label="Citation"
          placeholder="Citation (page/section/date)"
          value={citation}
          onChange={(e) => setCitation(e.target.value)}
          className="min-h-10 rounded-lg border border-line bg-app-bg px-3 text-sm"
        />
        <input
          aria-label="Public-domain basis"
          placeholder="Public-domain basis"
          value={basis}
          onChange={(e) => setBasis(e.target.value)}
          className="min-h-10 rounded-lg border border-line bg-app-bg px-3 text-sm sm:col-span-2"
        />
        <textarea
          aria-label="Source excerpt"
          placeholder="Public-domain source excerpt containing the quote verbatim"
          value={excerpt}
          onChange={(e) => setExcerpt(e.target.value)}
          className="min-h-20 rounded-lg border border-line bg-app-bg p-3 text-sm sm:col-span-2"
        />
      </div>
      {error && <p className="text-sm text-red-500">{error}</p>}
      <Button onClick={() => void handleAdd()}>Add unverified quote</Button>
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
                  {item.owner_verified ? 'Verified for popups' : 'Unverified'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button onClick={() => void toggleVerify(item.id, !item.owner_verified)}>
                  {item.owner_verified ? 'Revoke' : 'Verify'}
                </Button>
                <Button onClick={() => void handleDelete(item.id)}>Delete</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
