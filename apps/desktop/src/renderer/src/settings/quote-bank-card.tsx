import { useState } from 'react'
import { createQuoteBank, type QuoteEntry } from '@jarvis/shared'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

export const QUOTE_BANK_STORAGE_KEY = 'jarvis.quote_bank.v1'

function loadQuotes(): QuoteEntry[] {
  try {
    const raw = window.localStorage.getItem(QUOTE_BANK_STORAGE_KEY)
    const parsed = raw ? (JSON.parse(raw) as QuoteEntry[]) : []
    return Array.isArray(parsed) ? createQuoteBank(parsed).list() : []
  } catch {
    return []
  }
}

function saveQuotes(items: QuoteEntry[]): void {
  try {
    window.localStorage.setItem(QUOTE_BANK_STORAGE_KEY, JSON.stringify(items))
  } catch {
    /* ignore storage errors */
  }
}

export function QuoteBankCard(): React.JSX.Element {
  const [entries, setEntries] = useState<QuoteEntry[]>(() => loadQuotes())
  const [text, setText] = useState('')
  const [author, setAuthor] = useState('')
  const [sourceTitle, setSourceTitle] = useState('')
  const [citation, setCitation] = useState('')
  const [basis, setBasis] = useState('')
  const [excerpt, setExcerpt] = useState('')
  const [error, setError] = useState<string | null>(null)

  const sync = (bank: ReturnType<typeof createQuoteBank>): void => {
    const next = bank.list()
    saveQuotes(next)
    setEntries(next)
  }

  const handleAdd = (): void => {
    const bank = createQuoteBank(entries)
    const id = `quote-${Date.now()}-${entries.length}`
    const res = bank.add({
      id,
      text,
      author,
      sourceTitle,
      citation,
      publicDomainBasis: basis,
      sourceExcerpt: excerpt
    })
    if (!res.ok) {
      setError(
        res.reason === 'not_exact_match'
          ? 'Quote must match the public-domain excerpt verbatim.'
          : 'Fill all required citation and public-domain fields.'
      )
      return
    }
    setError(null)
    setText('')
    setAuthor('')
    setSourceTitle('')
    setCitation('')
    setBasis('')
    setExcerpt('')
    sync(bank)
  }

  const toggleVerify = (id: string, confirmed: boolean): void => {
    const bank = createQuoteBank(entries)
    if (!bank.verify(id, confirmed)) return
    sync(bank)
  }

  const verified = entries.filter((item) => item.ownerVerified)

  return (
    <Card className="space-y-3" aria-label="Quote bank">
      <div>
        <h2 className="text-lg font-semibold">Verified quote bank</h2>
        <p className="text-sm text-muted">
          Quotes must match a public-domain excerpt verbatim with a citation. Popups show only
          owner-verified quotes ({verified.length} verified).
        </p>
      </div>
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
      <Button onClick={handleAdd}>Add unverified quote</Button>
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
                  {item.author} — {item.sourceTitle} ({item.citation}) ·{' '}
                  {item.ownerVerified ? 'Verified for popups' : 'Unverified'}
                </p>
              </div>
              <Button onClick={() => toggleVerify(item.id, !item.ownerVerified)}>
                {item.ownerVerified ? 'Revoke' : 'Verify'}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
