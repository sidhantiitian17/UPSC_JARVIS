import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { monthlyNotice, useMonthlyText, type MonthlyNotice } from '../i18n/screens/ca-monthly'
import { MonthlyCompilation } from './monthly-compilation'

type MonthlyReview = components['schemas']['MonthlyOut']
const categories = ['bill', 'scheme', 'index', 'report', 'other', null] as const

function currentMonth(): string {
  const parts = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit'
  }).formatToParts(new Date())
  return `${parts.find((part) => part.type === 'year')?.value}-${parts.find((part) => part.type === 'month')?.value}`
}

export function MonthlyPanel(): React.JSX.Element {
  const t = useMonthlyText()
  const [month, setMonth] = useState(currentMonth)
  const [review, setReview] = useState<MonthlyReview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<MonthlyNotice | null>(null)
  const [copyStatus, setCopyStatus] = useState<MonthlyNotice | null>(null)
  const request = useRef(0)

  useEffect(
    () => () => {
      request.current += 1
    },
    []
  )

  async function loadPage(page: number): Promise<void> {
    const selected = ++request.current
    setBusy(true)
    setReview(null)
    setCopyStatus(null)
    setError(null)
    try {
      const result = await api<MonthlyReview>(
        'GET',
        `/current-affairs/monthly?month=${encodeURIComponent(month)}&page=${page}`
      )
      if (request.current === selected) setReview(result)
    } catch {
      if (request.current === selected) setError(monthlyNotice('loadError'))
    } finally {
      if (request.current === selected) setBusy(false)
    }
  }

  async function copyPage(): Promise<void> {
    if (!review) return
    const selected = request.current
    try {
      await navigator.clipboard.writeText(review.markdown)
      if (request.current === selected) setCopyStatus(monthlyNotice('copyOk'))
    } catch {
      if (request.current === selected) setCopyStatus(monthlyNotice('copyError'))
    }
  }

  return (
    <Card role="region" aria-label={t('review')} className="min-w-0">
      <h2 className="text-lg font-semibold">{t('review')}</h2>
      <p className="mt-1 text-sm text-muted">{t('reviewHelp')}</p>
      <form
        className="mt-4 flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          if (month && !busy) void loadPage(1)
        }}
      >
        <label className="flex flex-col gap-1 text-sm">
          {t('month')}
          <input
            className="min-h-10 rounded-lg border border-line bg-app-bg px-3"
            type="month"
            min="0002-01"
            max="9998-12"
            required
            value={month}
            onChange={(event) => {
              request.current += 1
              setMonth(event.currentTarget.value)
              setReview(null)
              setBusy(false)
              setError(null)
              setCopyStatus(null)
            }}
          />
        </label>
        <Button type="submit" disabled={!month || busy}>
          {t(busy ? 'loading' : 'load')}
        </Button>
      </form>
      <MonthlyCompilation key={month} month={month} />
      {error && (
        <p className="mt-3 text-sm text-danger" role="alert">
          {t(error.key, error.vars)}
        </p>
      )}
      {review && (
        <div className="mt-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3 border-y border-line py-3">
            <div>
              <p className="font-medium">
                {review.items.length
                  ? t('entries', {
                      start: review.position_start,
                      end: review.position_end,
                      count: review.total
                    })
                  : t('pageEmpty', { count: review.total })}
              </p>
              <p className="text-xs text-muted">
                {t(review.items.length < review.total ? 'partial' : 'all', { page: review.page })}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                disabled={review.page <= 1}
                onClick={() => void loadPage(review.page - 1)}
              >
                {t('previous')}
              </Button>
              <Button
                type="button"
                disabled={!review.has_more}
                onClick={() => void loadPage(review.page + 1)}
              >
                {t('next')}
              </Button>
              <Button type="button" variant="ghost" onClick={() => void loadPage(review.page)}>
                {t('reload')}
              </Button>
            </div>
          </div>
          {categories.map((category) => {
            const items = review.items.filter((item) => item.category === category)
            return items.length ? (
              <section key={category ?? 'unclassified'} className="space-y-2">
                <h3 className="text-sm font-semibold">
                  {category ? t('category', { category: t(category) }) : t('unclassified')}
                </h3>
                <ul className="space-y-2">
                  {items.map((item) => (
                    <li
                      className="min-w-0 rounded-lg border border-line p-3"
                      key={`${item.source_id}:${item.url}`}
                    >
                      <p className="break-words text-sm font-medium">{item.title}</p>
                      <p className="mt-1 text-xs text-muted">
                        {item.source_name} ·{' '}
                        <time dateTime={item.published_at}>{item.publication_date_ist}</time> IST
                      </p>
                      <p className="mt-1 break-all text-xs text-muted">{item.url}</p>
                      {!!item.syllabus_links.length && (
                        <ul className="mt-2 flex flex-wrap gap-2" aria-label={t('links')}>
                          {item.syllabus_links.map((link) => (
                            <li
                              className="rounded-md border border-line px-2 py-1 text-xs"
                              key={link.node_id}
                            >
                              {link.title}
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null
          })}
          <div className="border-t border-line pt-3">
            <label className="block text-sm font-medium">
              {t('previewPage')}
              <textarea
                readOnly
                rows={8}
                value={review.markdown}
                className="mt-2 w-full resize-y rounded-lg border border-line bg-app-bg p-3 font-mono text-xs"
              />
            </label>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <Button type="button" variant="secondary" onClick={() => void copyPage()}>
                {t('copyPage')}
              </Button>
              <p className="text-xs text-muted">{t('localOnly')}</p>
            </div>
            {copyStatus && (
              <p className="mt-2 text-sm text-muted" role="status">
                {t(copyStatus.key, copyStatus.vars)}
              </p>
            )}
          </div>
        </div>
      )}
    </Card>
  )
}
