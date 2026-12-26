import { useLocale } from '../i18n/locale-context'
import {
  SETTINGS_RESIDUAL_MESSAGES,
  type SettingsResidualKey
} from '../i18n/screens/settings-residual'
import { screenText } from '../i18n/screens/types'
import { useEffect, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

export type QuoteApiItem = {
  id: string
  text: string
  author: string
  source_title: string
  citation: string
  public_domain_basis: string
  source_excerpt: string
  mains_use_hint: string | null
  owner_verified: boolean
  created_at: string
}

function isEligiblePopup(item: QuoteApiItem): boolean {
  return (
    item.owner_verified === true &&
    item.text.trim().length > 0 &&
    item.citation.trim().length > 0 &&
    item.source_excerpt.includes(item.text)
  )
}

/** Shows only owner-verified verbatim public-domain quotes from GET /quotes/popups. */
export function QuotePopup(): React.JSX.Element | null {
  const { locale } = useLocale()
  const copy = (key: SettingsResidualKey, vars?: Record<string, string | number>): string =>
    screenText(SETTINGS_RESIDUAL_MESSAGES, locale, key, vars)
  const [quotes, setQuotes] = useState<QuoteApiItem[]>([])
  const [index, setIndex] = useState(0)
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    let alive = true
    api<QuoteApiItem[]>('GET', '/quotes/popups')
      .then((items) => {
        if (!alive) return
        const verified = Array.isArray(items) ? items.filter(isEligiblePopup) : []
        setQuotes(verified)
        setIndex(0)
        setDismissed(false)
      })
      .catch(() => {
        if (alive) setQuotes([])
      })
    return () => {
      alive = false
    }
  }, [])

  if (dismissed || quotes.length === 0) return null
  const current = quotes[index % quotes.length]

  return (
    <Card role="region" aria-label={copy('popupAria')} className="space-y-2 border-accent/40">
      <p className="text-base italic">“{current.text}”</p>
      <p className="text-xs text-muted">
        {current.author} — {current.source_title} ({current.citation})
      </p>
      {current.mains_use_hint && <p className="text-xs text-muted">{current.mains_use_hint}</p>}
      <div className="flex items-center gap-2">
        {quotes.length > 1 && (
          <Button onClick={() => setIndex((i) => (i + 1) % quotes.length)}>
            {copy('popupNext')}
          </Button>
        )}
        <Button onClick={() => setDismissed(true)}>{copy('popupDismiss')}</Button>
      </div>
    </Card>
  )
}
