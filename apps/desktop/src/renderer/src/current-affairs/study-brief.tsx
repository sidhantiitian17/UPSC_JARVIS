import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useStudyBriefText } from '../i18n/screens/ca-study-brief'
import { StudyLinks } from './study-links'
import { EditionConfirmation } from './edition-confirmation'

type Brief = components['schemas']['StudyBriefOut']
type Entry = components['schemas']['BriefEntry']

function todayIst(): string {
  const parts = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date())
  return ['year', 'month', 'day'].map((type) => parts.find((p) => p.type === type)?.value).join('-')
}

function safeLink(url: string | null): string | null {
  try {
    if (!url) return null
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? url : null
  } catch {
    return null
  }
}

export function StudyBrief({
  revision = 0,
  onLinksChanged
}: {
  revision?: number
  onLinksChanged?: () => void
}): React.JSX.Element {
  const t = useStudyBriefText()
  const [day, setDay] = useState(todayIst)
  const key = `${day}:${revision}`
  const [loaded, setLoaded] = useState<{ key: string; data: Brief } | null>(null)
  const [chosen, setChosen] = useState<Entry | null>(null)
  const [errorKey, setErrorKey] = useState<string | null>(null)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [editionRefresh, setEditionRefresh] = useState(false)
  const seq = useRef(0)
  const result = loaded?.key === key ? loaded.data : null
  const busy = busyKey === key
  const error = errorKey === key

  useEffect(
    () => () => {
      seq.current += 1
    },
    []
  )

  async function load(page: number): Promise<void> {
    if (!day || busy) return
    const generation = ++seq.current
    setBusyKey(key)
    setEditionRefresh(false)
    setErrorKey(null)
    setLoaded(null)
    setChosen(null)
    try {
      const data = await api<Brief>(
        'GET',
        `/current-affairs/study-brief?day=${encodeURIComponent(day)}&page=${page}`
      )
      if (generation === seq.current) {
        if (data.day === day && data.page === page) setLoaded({ key, data })
        else setErrorKey(key)
      }
    } catch {
      if (generation === seq.current) setErrorKey(key)
    } finally {
      if (generation === seq.current) setBusyKey(null)
    }
  }

  const refreshEdition = (): void => {
    seq.current += 1
    setLoaded(null)
    setChosen(null)
    setBusyKey(null)
    setEditionRefresh(true)
    onLinksChanged?.()
  }
  return (
    <Card role="region" aria-label={t('brief')} className="space-y-3">
      <div>
        <h2 className="text-lg font-semibold">{t('brief')}</h2>
        <p className="text-sm text-muted">{t('briefHelp')}</p>
      </div>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void load(1)
        }}
      >
        <label className="flex flex-col gap-1 text-sm">
          {t('date')}
          <input
            type="date"
            min="0002-01-01"
            max="9998-12-31"
            required
            className="rounded border border-line bg-app-bg p-2"
            value={day}
            onChange={(event) => {
              seq.current += 1
              setDay(event.currentTarget.value)
              setLoaded(null)
              setChosen(null)
              setErrorKey(null)
              setEditionRefresh(false)
              setBusyKey(null)
            }}
          />
        </label>
        <Button type="submit" disabled={busy || !day}>
          {t(result ? 'refresh' : 'load')}
        </Button>
      </form>
      {busy && <p role="status">{t('loading')}</p>}
      {error && <p role="alert">{t('loadError')}</p>}
      {editionRefresh && <p role="status">{t('refreshEdition')}</p>}
      {loaded && !result && <p role="status">{t('changedLinks')}</p>}
      {result && (
        <div className="space-y-3">
          <div className="rounded-lg border border-line p-3 text-sm">
            <p className="font-medium">
              {t('count', { count: result.total, day: result.day, page: result.page })}
            </p>
            <p className="text-muted">
              {t('pageCounts', {
                single: result.page_counts.single,
                multiple: result.page_counts.multiple,
                pending: result.page_counts.pending,
                blocked: result.page_counts.blocked
              })}
            </p>
            <p className="text-muted">
              {t('editionCount', { count: result.edition_verified_count })}
            </p>
          </div>
          {!result.groups.length && <p className="text-sm text-muted">{t('empty')}</p>}
          {result.groups.map((group) => (
            <section
              key={`${group.classification}:${group.node_id ?? ''}`}
              className="space-y-2 rounded-lg border border-line p-3"
            >
              <h3 className="font-semibold">{group.title}</h3>
              <ul className="space-y-3">
                {group.items.map((entry) => {
                  const href = safeLink(entry.url)
                  const publishedAt = entry.published_at
                  return (
                    <li key={entry.entry_id} className="border-b border-line pb-3 last:border-0">
                      {href && entry.classification !== 'blocked' ? (
                        <a
                          className="break-words font-medium underline underline-offset-4"
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {entry.title}
                        </a>
                      ) : (
                        <p className="font-medium">{entry.title}</p>
                      )}
                      <p className="text-xs text-muted">
                        {entry.source_name}
                        {entry.published_at && (
                          <>
                            {' '}
                            ·{' '}
                            <time dateTime={entry.published_at}>
                              {new Date(entry.published_at).toLocaleString('en-IN', {
                                timeZone: 'Asia/Kolkata'
                              })}{' '}
                              IST
                            </time>
                          </>
                        )}
                      </p>
                      {entry.classification === 'blocked' ? (
                        <p className="text-sm text-muted">{t('blocked')}</p>
                      ) : (
                        <>
                          {href &&
                            publishedAt &&
                            entry.microthemes.map((tag) => (
                              <EditionConfirmation
                                key={`${key}:${entry.entry_id}:${tag.node_id}`}
                                tag={tag}
                                headline={{
                                  source_id: entry.source_id,
                                  source_name: entry.source_name,
                                  url: href,
                                  title: entry.title,
                                  published_at: publishedAt,
                                  provenance: entry.provenance
                                }}
                                onRefresh={refreshEdition}
                              />
                            ))}
                          {entry.classification === 'pending' && (
                            <p className="text-sm text-muted">{t('pendingGroup')}</p>
                          )}
                          {!!entry.other_node_links && (
                            <p className="text-xs text-muted">
                              {t('unresolvedNode', { count: entry.other_node_links })}
                            </p>
                          )}
                          {entry.classification === 'pending' &&
                            !!entry.reviewed_microtheme_links && (
                              <p className="text-xs text-muted">
                                {t('beyondList', { count: entry.reviewed_microtheme_links })}
                              </p>
                            )}

                          <p className="text-xs text-muted">
                            {t('linkCounts', {
                              indexed: entry.indexed_links ?? '',
                              unresolved: entry.unresolved_links ?? ''
                            })}
                          </p>
                          {href && (
                            <Button
                              className="mt-1"
                              variant="secondary"
                              onClick={() => setChosen(entry)}
                            >
                              {t('reviewLinks', { title: entry.title })}
                            </Button>
                          )}
                        </>
                      )}
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button disabled={result.page <= 1} onClick={() => void load(result.page - 1)}>
              {t('prevPage')}
            </Button>
            <Button disabled={!result.has_more} onClick={() => void load(result.page + 1)}>
              {t('nextPage')}
            </Button>
          </div>
          {chosen?.url && safeLink(chosen.url) && (
            <section className="rounded-lg border border-line p-3" aria-label={t('selectedRegion')}>
              <h3 className="font-medium">{t('selected', { title: chosen.title })}</h3>
              <p className="text-xs text-muted">{t('selectedHelp')}</p>
              <StudyLinks
                key={chosen.entry_id}
                sourceId={chosen.source_id}
                url={chosen.url}
                onLinksChanged={onLinksChanged}
              />
            </section>
          )}
        </div>
      )}
    </Card>
  )
}
